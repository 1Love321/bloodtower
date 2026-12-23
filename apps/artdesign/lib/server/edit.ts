// Writes to the open pack's pack.json. Server-only. In story mode the base pack is read-only: every
// write goes to the story pack, and only to rows the story owns (its own entries and overrides).
import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sourcePackSchema } from "@dark-tower/pack-core";
import { errorText, GfError } from "../errors.ts";
import { isObject, type Json } from "../objects.ts";
import type { Row } from "../rows.ts";
import type { Config } from "./config.ts";
import { mergeEdits, plain } from "./merge.ts";
import { openWorkspace, PACK_FILE, type Workspace } from "./packs.ts";

export { isObject, type Json };

/** Set `value` at `path`, making any missing objects on the way. Mutates `target`. */
export function setIn(target: Json, path: readonly string[], value: unknown): void {
  let node = target;
  for (const key of path.slice(0, -1)) {
    const next = Object.hasOwn(node, key) ? node[key] : undefined;
    if (isObject(next)) {
      node = next;
    } else {
      const made: Json = {};
      node[key] = made;
      node = made;
    }
  }
  const last = path.at(-1);
  if (last !== undefined) node[last] = value;
}

export function rowOf(ws: Workspace, key: string): Row {
  const row = ws.rows.find((item) => item.key === key);
  if (row === undefined) throw new GfError("GF_ROW_UNKNOWN", `no row "${key}" in ${ws.active.id}.`);
  return row;
}

/** Validate and write the open pack. The base pack is never the target in story mode. */
export async function writePack(ws: Workspace, next: Json): Promise<void> {
  if (ws.mode === "story" && ws.active.dir === ws.base.dir) {
    throw new GfError("GF_BASE_READONLY", "story mode never writes the base pack.");
  }
  const parsed = sourcePackSchema.safeParse(next);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(pack)"}: ${issue.message}`)
      .join("; ");
    throw new GfError("GF_PACK_INVALID", `not saved: ${issues}`);
  }
  if (parsed.data.id !== ws.active.id) {
    throw new GfError("GF_PACK_INVALID", `not saved: the pack id must stay ${ws.active.id}.`);
  }
  const file = join(ws.active.dir, PACK_FILE);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch((cleanup: unknown) => {
      console.error(`[GF_PACK_WRITE] cannot remove ${temp}: ${errorText(cleanup)}`);
    });
    throw new GfError("GF_PACK_WRITE", `cannot write ${file}: ${errorText(error)}`, {
      cause: error,
    });
  }
}

export const rawOf = (ws: Workspace): Json => {
  const raw = structuredClone(ws.active.raw);
  if (!isObject(raw)) throw new GfError("GF_PACK_INVALID", `${ws.active.id} is not an object.`);
  return raw;
};

/** The value an editor opened with, and the newer one its author chose to replace. */
export type Opened = { opened: unknown; over?: unknown };

/**
 * What to store for `mine` when `stored` may have changed since the editor opened: both edits when
 * they touch different fields, mine when the author saw this newer version and chose to keep theirs,
 * or GF_EDIT_CONFLICT with nothing written.
 */
export function settle(what: string, seen: Opened, stored: unknown, mine: unknown): unknown {
  const { value, conflicts } = mergeEdits(seen.opened, stored, mine);
  if (conflicts.length > 0 && !chosen(seen, stored)) {
    throw conflict(`The ${conflicts.join(" and ")} of ${what}`, conflicts, stored);
  }
  return value;
}

/** The same rule for a single value (a brief, an anchor, a binding): there is nothing to merge. */
export function refuseStale(what: string, seen: Opened, stored: unknown, mine: unknown): void {
  const now = plain(stored);
  if (isDeepStrictEqual(now, plain(seen.opened)) || isDeepStrictEqual(now, plain(mine))) return;
  if (!chosen(seen, stored)) throw conflict(what, [], stored);
}

const chosen = (seen: Opened, stored: unknown): boolean =>
  Object.hasOwn(seen, "over") && isDeepStrictEqual(plain(seen.over), plain(stored));

const conflict = (what: string, fields: string[], stored: unknown): GfError =>
  new GfError(
    "GF_EDIT_CONFLICT",
    `${what} changed after you opened it. Nothing was replaced, and your version is still in the editor.`,
    { conflict: { fields, stored: plain(stored) } },
  );

/** Replace the value a row edits. Refuses read-only rows (inherited base rows, beats). */
export async function saveEntry(
  config: Config,
  packId: string,
  rowKey: string,
  value: unknown,
  seen?: Opened | undefined,
): Promise<void> {
  const ws = await openWorkspace(config, packId);
  const row = rowOf(ws, rowKey);
  if (row.section !== "beats" && row.readOnly && ws.mode === "story") {
    throw new GfError(
      "GF_BASE_READONLY",
      `${row.key} comes from base, which is read-only in story mode. Extend or override it in this story, or switch to base to edit.`,
    );
  }
  if (row.readOnly || row.editPath === undefined) {
    throw new GfError("GF_READONLY", `${row.key} is read-only.`);
  }
  const next = rawOf(ws);
  setIn(
    next,
    row.editPath,
    seen === undefined ? value : settle(row.id, seen, row.editValue ?? row.value, value),
  );
  await writePack(ws, next);
}

export type StoryAction = "extend" | "override";

/** Start a story-side change of an inherited base row: an `extend` or a `replace` override. */
export async function applyStoryAction(
  config: Config,
  packId: string,
  rowKey: string,
  action: StoryAction,
): Promise<void> {
  const ws = await openWorkspace(config, packId);
  if (ws.mode !== "story") {
    throw new GfError("GF_NOT_STORY", `${ws.active.id} is a base pack; edit its rows directly.`);
  }
  const row = rowOf(ws, rowKey);
  if (row.section === "beats" || row.origin !== "base" || !row.readOnly) {
    throw new GfError("GF_NOT_INHERITED", `${row.key} is not an inherited base row.`);
  }
  const section = row.section;
  const baseRaw = ws.base.raw;
  const baseSection = isObject(baseRaw) ? baseRaw[section] : undefined;
  const baseValue = isObject(baseSection) ? baseSection[row.id] : undefined;
  if (baseValue === undefined) {
    throw new GfError("GF_NOT_INHERITED", `${row.key} is not in ${ws.base.id}'s pack.json.`);
  }
  const next = rawOf(ws);
  if (section === "assets") {
    if (action === "extend") {
      if (!isObject(baseValue) || baseValue.type !== "pool") {
        throw new GfError(
          "GF_EXTEND_ASSET",
          `${row.id} is not a pool; only a pool can be extended. Override it instead.`,
        );
      }
      // A story pool with the base pool's id appends its refs (replace: false).
      setIn(next, ["assets", row.id], { type: "pool", refs: [] });
    } else {
      setIn(next, ["overrides", "assets", row.id], {
        op: "replace",
        value: structuredClone(baseValue),
      });
    }
  } else {
    setIn(
      next,
      ["overrides", section, row.id],
      action === "extend"
        ? { op: "extend", value: {} }
        : { op: "replace", value: structuredClone(baseValue) },
    );
  }
  await writePack(ws, next);
}
