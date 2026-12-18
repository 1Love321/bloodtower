import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { packIssues, type RuntimePack, runtimePackSchema } from "@dark-tower/pack-core";
import { MANIFEST_FILE, SOURCE_FILE } from "@dark-tower/pack-core/compiler";

/*
 * Runtime pack discovery (#952). Bloodtower reads only Compiled Runtime Packs: each folder under
 * `PACKS_DIR` that holds a `manifest.json` written by the pack-v3 compiler (Artdesign, or
 * `pnpm --dir apps/bloodtower fixture:compile`). A runtime pack is already merged and flat, so
 * nothing here reads YAML, merges a base, or rebuilds anything: a new compile is picked up by the
 * next scan (host start, and each time the table opens Pick story).
 */

/** A manifest bigger than this is refused rather than parsed. */
const MAX_MANIFEST_BYTES = 16_000_000;

/** One problem with a pack folder: the rule, the file and dotted path, and plain text. */
export interface PackLoadIssue {
  rule: string;
  file: string;
  path: string;
  message: string;
}

export type CompiledPackKind = "base" | "story";

export interface CompiledPack {
  id: string;
  /** The folder, as a real path. Every file served for this pack is inside it. */
  dir: string;
  /** `story` when the pack was compiled from a story over its base; `base` for a lone base pack. */
  kind: CompiledPackKind;
  manifest: RuntimePack;
  /** Asset id → absolute media file, for every atomic asset whose file is on disk. */
  files: ReadonlyMap<string, string>;
  /** Pack-relative media path → absolute file: the `/packs/<id>/media/<path>` route. */
  media: ReadonlyMap<string, string>;
  /** A media file's base name → absolute file, for the older by-name routes (covers, beds). */
  byBasename: ReadonlyMap<string, string>;
  /** The cover image, when the manifest names one and it is on disk. */
  cover?: string;
}

export interface PackScan {
  packsDir: string;
  packs: CompiledPack[];
  issues: PackLoadIssue[];
}

const issue = (file: string, path: string, rule: string, message: string): PackLoadIssue => ({
  rule,
  file,
  path,
  message: message.startsWith(`${rule}:`) ? message : `${rule}: ${message}`,
});

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isInside = (root: string, file: string) => file === root || file.startsWith(`${root}${sep}`);

export const formatPackIssues = (issues: readonly PackLoadIssue[]): string[] =>
  issues.map(
    (item) => `file=${item.file} path=${item.path} rule=${item.rule} message=${item.message}`,
  );

/** The real path of a pack-relative file, or an issue when it is missing or leaves the folder. */
const mediaFile = (
  dir: string,
  folder: string,
  rel: string,
  path: string,
): { file: string } | PackLoadIssue => {
  let real: string;
  try {
    real = realpathSync(join(dir, rel));
  } catch (error) {
    return issue(`${folder}/${rel}`, path, "A1-19", `media file missing: ${errorText(error)}`);
  }
  if (!isInside(dir, real)) {
    return issue(`${folder}/${rel}`, path, "P2-1", "A media file stays inside the pack folder.");
  }
  try {
    if (!statSync(real).isFile()) {
      return issue(`${folder}/${rel}`, path, "A1-19", "The media path is not a file.");
    }
  } catch (error) {
    return issue(`${folder}/${rel}`, path, "A1-19", errorText(error));
  }
  return { file: real };
};

/**
 * Reads one compiled pack folder. A folder with no `manifest.json` is not a runtime pack: one that
 * still holds an uncompiled `pack.json` or a pack-v2 `pack.yaml` is reported (it needs compiling),
 * anything else is skipped quietly.
 */
export const readCompiledPack = (
  dir: string,
  folder: string,
): { pack?: CompiledPack; issues: PackLoadIssue[] } => {
  const issues: PackLoadIssue[] = [];
  const manifestPath = join(dir, MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    const source = [SOURCE_FILE, "pack.yaml", "pack.yml"].find((name) =>
      existsSync(join(dir, name)),
    );
    if (source) {
      issues.push(
        issue(
          `${folder}/${source}`,
          "(file)",
          "P2-1",
          source === SOURCE_FILE
            ? "This is a pack-v3 source folder. Bloodtower reads compiled packs: compile it into PACKS_DIR with Artdesign."
            : "This is a pack-v2 folder. Bloodtower now reads compiled pack-v3 packs only (#956); see #957 for the migration.",
        ),
      );
    }
    return { issues };
  }
  let root: string;
  try {
    root = realpathSync(dir);
  } catch (error) {
    return {
      issues: [issue(folder, "(folder)", "P2-1", errorText(error))],
    };
  }
  let text: string;
  try {
    const size = statSync(manifestPath).size;
    if (size > MAX_MANIFEST_BYTES) {
      return {
        issues: [issue(`${folder}/${MANIFEST_FILE}`, "(file)", "P2-1", "The manifest is too big.")],
      };
    }
    text = readFileSync(manifestPath, "utf8");
  } catch (error) {
    return {
      issues: [issue(`${folder}/${MANIFEST_FILE}`, "(file)", "P2-1", errorText(error))],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return {
      issues: [
        issue(`${folder}/${MANIFEST_FILE}`, "(file)", "P2-1", `not JSON: ${errorText(error)}`),
      ],
    };
  }
  const parsed = runtimePackSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      issues: packIssues(parsed.error).map((item) =>
        issue(`${folder}/${MANIFEST_FILE}`, item.path || "(file)", item.rule, item.message),
      ),
    };
  }
  const manifest = parsed.data;

  const files = new Map<string, string>();
  const media = new Map<string, string>();
  const byBasename = new Map<string, string>();
  const addMedia = (rel: string, file: string) => {
    media.set(rel, file);
    const name = basename(rel);
    // Two files with one base name: the first wins for the by-name routes, and it is reported.
    const seen = byBasename.get(name);
    if (seen === undefined) byBasename.set(name, file);
    else if (seen !== file) {
      issues.push(
        issue(
          `${folder}/${rel}`,
          "(file)",
          "W-asset",
          `two media files are named ${name}; the by-name route serves ${seen}.`,
        ),
      );
    }
  };
  for (const [id, asset] of Object.entries(manifest.assets)) {
    if (asset.type !== "atomic" || asset.file === undefined) continue;
    const found = mediaFile(root, folder, asset.file, `assets.${id}.file`);
    if ("rule" in found) {
      issues.push(found);
      continue;
    }
    files.set(id, found.file);
    addMedia(asset.file, found.file);
  }
  let cover: string | undefined;
  if (manifest.cover !== undefined) {
    const found = mediaFile(root, folder, manifest.cover, "cover");
    if ("rule" in found) issues.push(found);
    else {
      cover = found.file;
      // The cover is often also a still under media/ with the same name: that one keeps the name.
      media.set(manifest.cover, found.file);
      const name = basename(manifest.cover);
      if (!byBasename.has(name)) byBasename.set(name, found.file);
    }
  }
  // A story pack is compiled from its base and itself; a base pack from itself alone.
  const kind: CompiledPackKind =
    manifest.compiledFrom.length > 1 || manifest.chapters !== undefined ? "story" : "base";
  if (manifest.id !== folder) {
    issues.push(
      issue(
        `${folder}/${MANIFEST_FILE}`,
        "id",
        "W-asset",
        `pack ${manifest.id} is in folder ${folder}; the compiler writes it to ${manifest.id}/.`,
      ),
    );
  }
  return {
    pack: {
      id: manifest.id,
      dir: root,
      kind,
      manifest,
      files,
      media,
      byBasename,
      ...(cover ? { cover } : {}),
    },
    issues,
  };
};

/**
 * Scans `PACKS_DIR` for compiled packs: `base/` and every story folder. Never throws: a missing
 * folder, an unreadable manifest or a broken pack is an issue the host logs (decision 0003), and
 * the rest still load. Two packs with one id: the first by folder name wins.
 */
export const scanPacks = (packsDir: string): PackScan => {
  const issues: PackLoadIssue[] = [];
  const packs: CompiledPack[] = [];
  let root: string;
  let names: string[];
  try {
    root = realpathSync(resolve(packsDir));
    names = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    return {
      packsDir,
      packs,
      issues: [issue(packsDir, "(folder)", "P2-1", `cannot read PACKS_DIR: ${errorText(error)}`)],
    };
  }
  const seen = new Set<string>();
  for (const name of names) {
    let dir: string;
    try {
      dir = realpathSync(join(root, name));
    } catch (error) {
      issues.push(issue(name, "(folder)", "P2-1", errorText(error)));
      continue;
    }
    const read = readCompiledPack(dir, name);
    issues.push(...read.issues);
    if (!read.pack) continue;
    if (seen.has(read.pack.id)) {
      issues.push(
        issue(name, "id", "P2-1", `pack ${read.pack.id} is already loaded from another folder.`),
      );
      continue;
    }
    seen.add(read.pack.id);
    packs.push(read.pack);
  }
  return { packsDir: root, packs, issues };
};
