// New draft assets: a dropped file the author accepted (drop-in identification) or a brainstormed
// variant. Server-only. Every asset made here is `status: "draft"` whatever the request says
// (DEC-384): approving it to final is the author's Approve button. Story mode writes only the
// story pack; an id the open pack can already see (base included) is refused.
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { type AtomicKind, assetIdSchema, atomicKindSchema } from "@dark-tower/pack-core";
import { MEDIA_EXTENSIONS } from "@dark-tower/pack-core/compiler";
import { KIND_DIR } from "@dark-tower/pack-core/studio";
import { type AssetTags, own } from "../authoring.ts";
import { storedValueFor } from "../edit-target.ts";
import { errorText, GfError } from "../errors.ts";
import { assetOf, editableRow, writeAuthoring } from "./authoring.ts";
import type { Config } from "./config.ts";
import { rawOf, setIn, writePack } from "./edit.ts";
import { refuseLookOnly } from "./look-only.ts";
import { openWorkspace } from "./packs.ts";
import { workRoot } from "./pair.ts";

/** The largest file a drop may add, in bytes. */
export const DROP_MAX_BYTES = 50 * 1024 * 1024;

export type DraftInput = {
  id: string;
  kind: AtomicKind;
  /** The dropped file: its name (for the extension) and bytes. */
  file?: { name: string; bytes: Uint8Array } | undefined;
  /** Caption text or a line's spoken text. */
  text?: string | undefined;
  /** The image prompt or TTS delivery style to render it from. */
  prompt?: string | undefined;
  tags?: AssetTags | undefined;
  /** A pool row key: append the new asset to that pool's refs. */
  pool?: string | undefined;
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw new GfError("GF_DROP_INVALID", `cannot check ${path}: ${errorText(error)}`, {
      cause: error,
    });
  }
};

/** Check a draft request before anything is written. */
export function checkDraft(input: DraftInput): { ext?: string } {
  if (!assetIdSchema.safeParse(input.id).success) {
    throw new GfError("GF_DROP_INVALID", `"${input.id}" is not a valid asset id.`);
  }
  if (!atomicKindSchema.safeParse(input.kind).success) {
    throw new GfError("GF_DROP_INVALID", `"${String(input.kind)}" is not an atomic kind.`);
  }
  if (input.kind === "tower_cue") {
    throw new GfError("GF_DROP_INVALID", "a tower cue is not a drop-in asset.");
  }
  if (input.kind === "caption") {
    if (input.file !== undefined) throw new GfError("GF_DROP_INVALID", "a caption has no file.");
    if (input.text === undefined || input.text.trim() === "") {
      throw new GfError("GF_DROP_INVALID", "a caption needs text.");
    }
    return {};
  }
  if (input.file === undefined) return {};
  const allowed = own(MEDIA_EXTENSIONS, input.kind) ?? [];
  const ext = extname(input.file.name).toLowerCase();
  if (!allowed.includes(ext)) {
    throw new GfError(
      "GF_DROP_INVALID",
      `a ${input.kind} file must be ${allowed.join(", ")}; "${input.file.name}" is not.`,
    );
  }
  if (input.file.bytes.byteLength === 0 || input.file.bytes.byteLength > DROP_MAX_BYTES) {
    throw new GfError(
      "GF_DROP_INVALID",
      `"${input.file.name}" must be between 1 byte and ${DROP_MAX_BYTES / 1024 / 1024} MB.`,
    );
  }
  return { ext };
}

/** Add one draft atomic asset to the open pack (and to a pool, when `pool` names one). */
export async function addDraftAsset(
  config: Config,
  packId: string,
  input: DraftInput,
): Promise<{ id: string; file?: string | undefined }> {
  const { ext } = checkDraft(input);
  if (input.file !== undefined) await refuseLookOnly(workRoot(), input.file.bytes);
  const ws = await openWorkspace(config, packId);
  if (ws.rows.some((row) => row.section === "assets" && row.id === input.id)) {
    throw new GfError("GF_ASSET_EXISTS", `${ws.active.id} already has an asset "${input.id}".`);
  }
  const raw = rawOf(ws);
  const entry: Record<string, unknown> = { type: "atomic", kind: input.kind };
  if (input.text !== undefined && input.text !== "") entry.text = input.text;
  if (input.prompt !== undefined && input.prompt !== "") entry.prompt = input.prompt;
  // DEC-384: a new asset is always a draft.
  entry.status = "draft";
  let file: string | undefined;
  if (input.file !== undefined && ext !== undefined) {
    file = `${own(KIND_DIR, input.kind) ?? "media"}/${input.id}${ext}`;
    entry.file = file;
  }
  setIn(raw, ["assets", input.id], entry);
  if (input.pool !== undefined) {
    const row = editableRow(ws, input.pool);
    const pool = assetOf(row, "pool");
    const refs = Array.isArray(pool.refs) ? (pool.refs as string[]) : [];
    pool.refs = [...refs, input.id];
    if (Array.isArray(pool.weights)) pool.weights = [...(pool.weights as number[]), 1];
    if (row.editPath === undefined) throw new GfError("GF_READONLY", `${row.key} is read-only.`);
    setIn(raw, row.editPath, storedValueFor(row, pool));
  }

  // The file first (never over an existing one), then pack.json; a failed pack write removes it.
  let written: string | undefined;
  if (input.file !== undefined && file !== undefined) {
    const target = join(ws.active.dir, file);
    if (await exists(target)) {
      throw new GfError("GF_ASSET_EXISTS", `${file} already exists in ${ws.active.id}.`);
    }
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(temp, input.file.bytes);
      await rename(temp, target);
      written = target;
    } catch (error) {
      await rm(temp, { force: true }).catch((cleanup: unknown) => {
        console.error(`[GF_PACK_WRITE] cannot remove ${temp}: ${errorText(cleanup)}`);
      });
      throw new GfError("GF_PACK_WRITE", `cannot write ${target}: ${errorText(error)}`, {
        cause: error,
      });
    }
  }
  try {
    await writePack(ws, raw);
  } catch (error) {
    if (written !== undefined) {
      const path = written;
      await rm(path, { force: true }).catch((cleanup: unknown) => {
        console.error(`[GF_PACK_WRITE] cannot remove ${path}: ${errorText(cleanup)}`);
      });
    }
    throw error;
  }
  const tags = input.tags;
  if (tags !== undefined && (tags.tags.length > 0 || tags.character || tags.mood || tags.caption)) {
    const next = structuredClone(ws.active.authoring);
    next.tags = { ...(next.tags ?? {}), [input.id]: tags };
    await writeAuthoring(ws, next);
  }
  return { id: input.id, ...(file === undefined ? {} : { file }) };
}
