import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SourceAsset } from "../assets.ts";
import { type RuntimePack, runtimePackSchema } from "../runtime.ts";
import { PACK_V3_FORMAT, type SourcePack, sourcePackSchema } from "../source.ts";
import {
  type CompileMode,
  cycleIssues,
  draftIssues,
  emptyPoolIssues,
  storyIssues,
} from "./checks.ts";
import { type CompileIssue, issue, schemaIssues } from "./issues.ts";
import { type MediaSync, mediaIssues, mediaPath, syncMedia, writeAtomic } from "./media.ts";
import { type MergedPack, mergePacks } from "./merge.ts";

/** A source pack folder holds its pack here; media paths are relative to the folder. */
export const SOURCE_FILE = "pack.json";
/** The compiled pack's manifest, in `<outDir>/<pack id>/`. */
export const MANIFEST_FILE = "manifest.json";

export interface CompileOptions {
  /** The Source Pack folder to compile (a base or a story pack). */
  sourceDir: string;
  /** The base pack folder a story pack extends. Needed for a story pack. */
  baseDir?: string | undefined;
  /** The compiled pack goes to `<outDir>/<pack id>/`. */
  outDir: string;
  checkOnly?: false;
  /** `release` fails on drafts and missing media; `dev` (the default) only warns. */
  mode?: CompileMode | undefined;
}

export interface CompileResult {
  /** True when the compile had no errors and wrote the manifest (or passed checkOnly). */
  ok: boolean;
  packId?: string | undefined;
  outPath?: string | undefined;
  errors: CompileIssue[];
  warnings: CompileIssue[];
  media: MediaSync;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function readSource(dir: string, issues: CompileIssue[]): Promise<SourcePack | undefined> {
  const file = join(dir, SOURCE_FILE);
  let input: unknown;
  try {
    input = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "pack-read",
        dir,
        SOURCE_FILE,
        `cannot read ${file}: ${errorText(error)}`,
      ),
    );
    return undefined;
  }
  const parsed = sourcePackSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const id = (input as { id?: unknown } | null)?.id;
  const label = typeof id === "string" ? id : dir;
  const format = (input as { format?: unknown } | null)?.format;
  if (format !== PACK_V3_FORMAT) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "pack-schema",
        label,
        "format",
        `${file} is not a ${PACK_V3_FORMAT} source pack.`,
      ),
    );
    return undefined;
  }
  issues.push(...schemaIssues(parsed.error, label, "pack-schema"));
  return undefined;
}

/** Drop authoring-only fields: prompts, lore, review status, redo notes and rejected drafts. */
function runtimeAsset(id: string, asset: SourceAsset, pack: MergedPack): unknown {
  if (asset.type !== "atomic") return asset;
  const { prompt: _p, lore: _l, status: _s, redo: _r, rejects: _x, file, ...kept } = asset;
  const owner = pack.assetOwner[id] ?? pack.id;
  return file === undefined ? kept : { ...kept, file: mediaPath(owner, file) };
}

/** The runtime pack: flat, stripped, media paths inside the compiled folder. Not yet validated. */
function runtimeOf(pack: MergedPack): unknown {
  return {
    format: "pack-v3-runtime",
    id: pack.id,
    version: pack.version,
    name: pack.name,
    compiledFrom: pack.compiledFrom,
    board: pack.board,
    characters: Object.fromEntries(
      Object.entries(pack.characters).map(([id, { profile: _profile, ...kept }]) => [id, kept]),
    ),
    assets: Object.fromEntries(
      Object.entries(pack.assets).map(([id, asset]) => [id, runtimeAsset(id, asset, pack)]),
    ),
    quests: pack.quests,
    cover: pack.cover,
    building_types: pack.building_types,
    quest_types: pack.quest_types,
    heroes: pack.heroes,
    tuning: pack.tuning,
    seal_boons: pack.seal_boons,
    settings: pack.settings,
    tower: pack.tower,
    scenes: pack.scenes,
    items: pack.items,
    endings: pack.endings,
    playable: pack.playable,
    tagline: pack.tagline,
    engine_min: pack.engine_min,
    players: pack.players,
    day: pack.day,
    start: pack.start,
    setup: pack.setup,
    game: pack.game,
    chapters: pack.chapters,
    seals: pack.seals,
    // Authoring notes on a binding stay in the source pack.
    beats: {
      story: pack.beats.story.map(({ notes: _notes, ...kept }) => kept),
      base: pack.beats.base.map(({ notes: _notes, ...kept }) => kept),
    },
  };
}

/**
 * Compile a Source Pack folder into a Compiled Runtime Pack folder, `<outDir>/<pack id>/`:
 * `manifest.json` plus the media it names under `media/<source pack>/`. A story pack is merged over
 * the base pack it extends. Any error blocks the compile and leaves the output as it was;
 * warnings do not. Media is copied incrementally. Never throws for a bad pack.
 */
export async function compilePack(
  options: CompileOptions | (Omit<CompileOptions, "outDir" | "checkOnly"> & { checkOnly: true }),
): Promise<CompileResult> {
  const mode = options.mode ?? "dev";
  const issues: CompileIssue[] = [];
  const media: MediaSync = { copied: [], skipped: [], removed: [] };
  const finish = (packId?: string, outPath?: string): CompileResult => {
    const errors = issues.filter((item) => item.severity === "error");
    return {
      ok:
        errors.length === 0 &&
        (outPath !== undefined || (options.checkOnly === true && packId !== undefined)),
      packId,
      outPath: errors.length === 0 ? outPath : undefined,
      errors,
      warnings: issues.filter((item) => item.severity === "warning"),
      media,
    };
  };

  const source = await readSource(options.sourceDir, issues);
  if (!source) return finish();
  const dirs: Record<string, string> = { [source.id]: options.sourceDir };

  let merged: ReturnType<typeof mergePacks>;
  if (source.kind === "story") {
    if (options.baseDir === undefined) {
      issues.push(
        issue(
          "error",
          "P2-2",
          "pack-no-base",
          source.id,
          "extends",
          `story ${source.id} extends ${source.extends}; pass its base pack folder.`,
        ),
      );
      return finish(source.id);
    }
    const base = await readSource(options.baseDir, issues);
    if (!base) return finish(source.id);
    if (base.kind !== "base" || base.id !== source.extends) {
      issues.push(
        issue(
          "error",
          "P2-2",
          "pack-wrong-base",
          source.id,
          "extends",
          `story ${source.id} extends ${source.extends}, but ${options.baseDir} is ${base.kind} pack ${base.id}.`,
        ),
      );
      return finish(source.id);
    }
    dirs[base.id] = options.baseDir;
    merged = mergePacks(base, source);
  } else {
    merged = mergePacks(source);
  }
  const { pack } = merged;
  issues.push(
    ...merged.issues,
    ...storyIssues(pack),
    ...cycleIssues(pack),
    ...draftIssues(pack, mode),
    ...emptyPoolIssues(pack),
  );

  const runtime = runtimePackSchema.safeParse(runtimeOf(pack));
  if (!runtime.success) issues.push(...schemaIssues(runtime.error, pack.id, "runtime-schema"));

  const files = await mediaIssues(pack, dirs, mode);
  issues.push(...files.issues);

  if (options.checkOnly) return finish(pack.id);
  const outPath = join(options.outDir, pack.id);
  if (!runtime.success || issues.some((item) => item.severity === "error")) {
    return finish(pack.id, outPath);
  }

  const synced = await syncMedia(outPath, files.copies, pack.id, issues);
  Object.assign(media, synced);
  if (issues.some((item) => item.severity === "error")) return finish(pack.id, outPath);

  const manifest: RuntimePack = runtime.data;
  try {
    await writeAtomic(join(outPath, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  } catch (error) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "manifest-write",
        pack.id,
        MANIFEST_FILE,
        `cannot write ${MANIFEST_FILE}: ${errorText(error)}`,
      ),
    );
  }
  return finish(pack.id, outPath);
}
