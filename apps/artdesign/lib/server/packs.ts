// Finds and opens source packs. Server-only (node:fs).
import { readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  type SourceBasePack,
  type SourcePack,
  type SourceStoryPack,
  sourcePackSchema,
} from "@dark-tower/pack-core";
import {
  AUTHORING_FILE,
  type Authoring,
  emptyAuthoring,
  fromPackBinding,
  mergeBindings,
  type PackBinding,
  parseAuthoring,
  type StoredBinding,
} from "../authoring.ts";
import { errorText, GfError } from "../errors.ts";
import { buildRows, type Mode, type Row } from "../rows.ts";
import type { Config } from "./config.ts";

export const PACK_FOLDER = /^bloodtower-pack-/;
export const PACK_FILE = "pack.json";

export type PackSummary = {
  dir: string;
  id?: string | undefined;
  kind?: "base" | "story" | undefined;
  name?: string | undefined;
  extends?: string | undefined;
  /** Why the folder's pack.json could not be read. */
  error?: string | undefined;
};

type Loaded<T extends SourcePack> = {
  id: string;
  dir: string;
  pack: T;
  raw: unknown;
  /** The pack's `gamefoundry.json` (empty when the file does not exist). */
  authoring: Authoring;
  /**
   * The layer's beat bindings: `pack.json`'s `beats`, then legacy `gamefoundry.json` bindings
   * whose ids pack.json does not have.
   */
  bindings: StoredBinding[];
};

export type Workspace = {
  mode: Mode;
  /** The open pack: every write goes here. */
  active: Loaded<SourcePack>;
  /** The base pack. In story mode it is mounted read-only underneath. */
  base: Loaded<SourceBasePack>;
  rows: Row[];
};

async function readRaw(dir: string): Promise<unknown> {
  const file = join(dir, PACK_FILE);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    throw new GfError("GF_PACK_READ", `cannot read ${file}: ${errorText(error)}`, { cause: error });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new GfError("GF_PACK_READ", `${file} is not JSON: ${errorText(error)}`, { cause: error });
  }
}

async function summarize(dir: string): Promise<PackSummary> {
  try {
    const raw = (await readRaw(dir)) as Record<string, unknown> | null;
    const str = (value: unknown) => (typeof value === "string" ? value : undefined);
    const kind = raw?.kind === "base" || raw?.kind === "story" ? raw.kind : undefined;
    return {
      dir,
      id: str(raw?.id),
      kind,
      name: str(raw?.name),
      extends: str(raw?.extends),
      ...(kind === undefined || str(raw?.id) === undefined
        ? { error: `${join(dir, PACK_FILE)} has no pack id or kind.` }
        : {}),
    };
  } catch (error) {
    return { dir, error: errorText(error) };
  }
}

/**
 * Every pack Artdesign can open: the configured base folder (if any), then each
 * `bloodtower-pack-*` folder in `packsRoot`. Base packs first. A folder that cannot be read is
 * listed with its error, never hidden.
 */
export async function listPacks(config: Config): Promise<PackSummary[]> {
  let names: string[];
  try {
    const entries = await readdir(config.packsRoot, { withFileTypes: true });
    names = entries
      .filter((entry) => entry.isDirectory() && PACK_FOLDER.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    throw new GfError(
      "GF_PACKS_ROOT",
      `cannot read the packs folder ${config.packsRoot}: ${errorText(error)}. Set ARTDESIGN_PACKS_ROOT.`,
      { cause: error },
    );
  }
  const dirs = names.map((name) => join(config.packsRoot, name));
  if (config.baseDir !== undefined) dirs.unshift(config.baseDir);
  const all = await Promise.all(dirs.map(summarize));
  // A configured base folder wins over a discovered pack with the same id.
  const seen = new Set<string>();
  const unique = all.filter((pack) => {
    if (pack.id === undefined) return true;
    if (seen.has(pack.id)) return false;
    seen.add(pack.id);
    return true;
  });
  const rank = (pack: PackSummary) => (pack.kind === "base" ? 0 : pack.kind === "story" ? 1 : 2);
  return unique.sort((a, b) => rank(a) - rank(b));
}

/** Read a pack folder's `gamefoundry.json`. No file is an empty sidecar; a bad one is an error. */
export async function readAuthoring(dir: string): Promise<Authoring> {
  const file = join(dir, AUTHORING_FILE);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyAuthoring();
    throw new GfError("GF_AUTHORING_READ", `cannot read ${file}: ${errorText(error)}`, {
      cause: error,
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new GfError("GF_AUTHORING_INVALID", `${file} is not JSON: ${errorText(error)}`, {
      cause: error,
    });
  }
  const parsed = parseAuthoring(raw);
  if (!parsed.ok) {
    throw new GfError("GF_AUTHORING_INVALID", `${file}: ${parsed.issues.join("; ")}`);
  }
  return parsed.value;
}

async function load(dir: string): Promise<Loaded<SourcePack>> {
  const raw = await readRaw(dir);
  const parsed = sourcePackSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(pack)"}: ${issue.message}`)
      .join("; ");
    throw new GfError("GF_PACK_INVALID", `${join(dir, PACK_FILE)}: ${issues}`);
  }
  const authoring = await readAuthoring(dir);
  const packBindings = (parsed.data.beats as PackBinding[]).map(fromPackBinding);
  return {
    id: parsed.data.id,
    dir,
    pack: parsed.data,
    raw,
    authoring,
    bindings: mergeBindings(packBindings, authoring.bindings),
  };
}

/** Open a pack by id: `base` mode for a base pack, `story` mode (base underneath) for a story. */
export async function openWorkspace(
  config: Config,
  packId: string | undefined,
): Promise<Workspace> {
  const id = packId ?? config.defaultPack;
  const packs = await listPacks(config);
  const summary = packs.find((pack) => pack.id === id);
  if (summary === undefined) {
    throw new GfError("GF_PACK_UNKNOWN", `no pack "${id}" in ${config.packsRoot}.`);
  }
  const active = await load(summary.dir);
  if (active.pack.kind === "base") {
    const base = active as Loaded<SourceBasePack>;
    return {
      mode: "base",
      active,
      base,
      rows: buildRows({
        mode: "base",
        base: base.pack,
        bindings: { story: [], base: base.bindings },
      }),
    };
  }
  const story = active.pack as SourceStoryPack;
  const baseSummary = packs.find((pack) => pack.kind === "base" && pack.id === story.extends);
  if (baseSummary === undefined) {
    throw new GfError(
      "GF_BASE_MISSING",
      `story ${story.id} extends ${story.extends}, but no base pack "${story.extends}" was found.`,
    );
  }
  const base = await load(baseSummary.dir);
  if (base.pack.kind !== "base") {
    throw new GfError("GF_BASE_MISSING", `${baseSummary.dir} is not a base pack.`);
  }
  return {
    mode: "story",
    active,
    base: base as Loaded<SourceBasePack>,
    rows: buildRows({
      mode: "story",
      base: base.pack,
      story,
      bindings: { story: active.bindings, base: base.bindings },
    }),
  };
}

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) && !rel.includes(`..${sep}`);
};

/** The absolute path of a media file in a pack folder. Refuses any path that leaves the folder. */
export async function resolveMediaFile(
  config: Config,
  packId: string,
  file: string,
): Promise<string> {
  const summary = (await listPacks(config)).find((pack) => pack.id === packId);
  if (summary === undefined) throw new GfError("GF_PACK_UNKNOWN", `no pack "${packId}".`);
  return resolveInside(summary, file);
}

export async function resolveInside(
  summary: { dir: string; id?: string | undefined },
  file: string,
) {
  const packId = summary.id;
  if (isAbsolute(file) || file.split(/[\\/]/).includes("..")) {
    throw new GfError("GF_MEDIA_PATH", `"${file}" is not a relative path inside ${packId}.`);
  }
  const path = resolve(summary.dir, file);
  if (!inside(summary.dir, path)) {
    throw new GfError("GF_MEDIA_PATH", `"${file}" is not inside ${packId}.`);
  }
  // A symlink must not lead out of the pack either.
  let real: string;
  try {
    real = await realpath(path);
  } catch (error) {
    throw new GfError("GF_MEDIA_READ", `cannot read ${path}: ${errorText(error)}`, {
      cause: error,
    });
  }
  if (!inside(await realpath(summary.dir), real)) {
    throw new GfError("GF_MEDIA_PATH", `"${file}" links outside ${packId}.`);
  }
  return path;
}
