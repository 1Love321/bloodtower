// Edits that touch the open pack's `gamefoundry.json` sidecar (and, for a prompt or a variant
// switch, its pack.json too; beat bindings go to pack.json's `beats` since #969). Server-only. The same read-only base rule as `saveEntry` applies:
// story mode writes only the story pack's files, and only for rows the story owns.
import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AUTHORING_FILE,
  type Authoring,
  type AuthoringOp,
  bindingIssues,
  opTarget,
  own,
  type PackBinding,
  parseAuthoring,
  type StoredBinding,
  toPackBinding,
} from "../authoring.ts";
import { editableEntry, storedValueFor } from "../edit-target.ts";
import { errorText, GfError } from "../errors.ts";
import type { Row } from "../rows.ts";
import type { Config } from "./config.ts";
import { isObject, type Opened, rawOf, refuseStale, rowOf, setIn, writePack } from "./edit.ts";
import { openWorkspace, type Workspace } from "./packs.ts";

const isUnit = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/** Check a request body and return it as an op, or throw GF_BAD_REQUEST. */
export function parseOp(body: Record<string, unknown>): AuthoringOp {
  const str = (name: string): string => {
    const value = body[name];
    if (typeof value !== "string" || value === "") {
      throw new GfError("GF_BAD_REQUEST", `"${name}" must be a non-empty string.`);
    }
    return value;
  };
  switch (body.op) {
    case "anchor":
      if (!isUnit(body.x) || !isUnit(body.y)) {
        throw new GfError("GF_BAD_REQUEST", '"x" and "y" must be numbers from 0 to 1.');
      }
      return { op: "anchor", row: str("row"), x: body.x, y: body.y };
    case "prompt": {
      if (typeof body.prompt !== "string") {
        throw new GfError("GF_BAD_REQUEST", '"prompt" must be a string.');
      }
      if (body.seed !== undefined && typeof body.seed !== "string") {
        throw new GfError("GF_BAD_REQUEST", '"seed" must be a string.');
      }
      const seed = typeof body.seed === "string" && body.seed !== "" ? body.seed : undefined;
      return { op: "prompt", row: str("row"), prompt: body.prompt, seed };
    }
    case "variant":
      if (typeof body.enabled !== "boolean") {
        throw new GfError("GF_BAD_REQUEST", '"enabled" must be true or false.');
      }
      return { op: "variant", row: str("row"), ref: str("ref"), enabled: body.enabled };
    case "binding.put":
      if (!isObject(body.binding)) {
        throw new GfError("GF_BAD_REQUEST", '"binding" must be an object.');
      }
      return { op: "binding.put", binding: body.binding as StoredBinding };
    case "binding.delete":
      return { op: "binding.delete", id: str("id") };
    case "art":
      if (typeof body.text !== "string") {
        throw new GfError("GF_BAD_REQUEST", '"text" must be a string.');
      }
      return { op: "art", text: body.text };
    default:
      throw new GfError(
        "GF_BAD_REQUEST",
        '"op" must be anchor, prompt, variant, binding.put, binding.delete or art.',
      );
  }
}

/** The row, refused if story mode inherits it from base or it is otherwise read-only. */
export function editableRow(ws: Workspace, key: string): Row {
  const row = rowOf(ws, key);
  if (row.readOnly && ws.mode === "story" && row.section !== "beats") {
    throw new GfError(
      "GF_BASE_READONLY",
      `${row.key} comes from base, which is read-only in story mode. Extend or override it in this story, or switch to base to edit.`,
    );
  }
  if (row.readOnly || row.editPath === undefined) {
    throw new GfError("GF_READONLY", `${row.key} is read-only.`);
  }
  return row;
}

/** An atomic or pool asset row and the asset it edits. */
export function assetOf(row: Row, type: "atomic" | "pool"): Record<string, unknown> {
  const entry = editableEntry(row);
  if (row.section !== "assets" || !isObject(entry) || entry.type !== type) {
    throw new GfError("GF_NOT_EDITABLE", `${row.key} is not an editable ${type} asset.`);
  }
  return structuredClone(entry);
}

/** The raw pack's `beats` list (pack.json has been validated, so the entries are bindings). */
const packBeats = (raw: Record<string, unknown>): PackBinding[] =>
  Array.isArray(raw.beats) ? (raw.beats as PackBinding[]) : [];

export async function writeAuthoring(ws: Workspace, next: Authoring): Promise<void> {
  if (ws.mode === "story" && ws.active.dir === ws.base.dir) {
    throw new GfError("GF_BASE_READONLY", "story mode never writes the base pack.");
  }
  const parsed = parseAuthoring(next);
  if (!parsed.ok) {
    throw new GfError("GF_AUTHORING_INVALID", `not saved: ${parsed.issues.join("; ")}`);
  }
  const file = join(ws.active.dir, AUTHORING_FILE);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch((cleanup: unknown) => {
      console.error(`[GF_AUTHORING_WRITE] cannot remove ${temp}: ${errorText(cleanup)}`);
    });
    throw new GfError("GF_AUTHORING_WRITE", `cannot write ${file}: ${errorText(error)}`, {
      cause: error,
    });
  }
}

/** Write a row's edited asset into the pack (validated), keeping the row's storage shape. */
export async function saveAsset(ws: Workspace, row: Row, asset: unknown): Promise<void> {
  const next = rawOf(ws);
  if (row.editPath === undefined) throw new GfError("GF_READONLY", `${row.key} is read-only.`);
  setIn(next, row.editPath, storedValueFor(row, asset));
  await writePack(ws, next);
}

/** Apply one authoring edit to the open pack. */
export async function applyAuthoring(
  config: Config,
  packId: string,
  op: AuthoringOp,
  seen?: Opened | undefined,
): Promise<void> {
  const ws = await openWorkspace(config, packId);
  const target = opTarget(op, ws.rows, { ...ws.active.authoring, bindings: ws.active.bindings });
  // Nothing stored is nothing to lose: a first anchor, or a binding deleted earlier in this save.
  if (seen !== undefined && target !== undefined && target.value !== null) {
    refuseStale(target.what, seen, target.value, target.next);
  }
  const next: Authoring = structuredClone(ws.active.authoring);
  switch (op.op) {
    case "anchor": {
      const row = editableRow(ws, op.row);
      const asset = assetOf(row, "atomic");
      if (asset.kind !== "portrait" && asset.kind !== "image") {
        throw new GfError(
          "GF_NOT_EDITABLE",
          `${row.key} is a ${String(asset.kind)}, not a portrait.`,
        );
      }
      next.anchors[row.id] = { x: op.x, y: op.y };
      await writeAuthoring(ws, next);
      return;
    }
    case "prompt": {
      const row = editableRow(ws, op.row);
      const asset = assetOf(row, "atomic");
      if (op.prompt === "") delete asset.prompt;
      else asset.prompt = op.prompt;
      // pack.json first: it is validated against the pack-v3 schema. The history follows it.
      await saveAsset(ws, row, asset);
      const entry = {
        at: new Date().toISOString(),
        prompt: op.prompt,
        ...(op.seed ? { seed: op.seed } : {}),
      };
      next.history[row.id] = [...(own(next.history, row.id) ?? []), entry];
      await writeAuthoring(ws, next);
      return;
    }
    case "variant": {
      const row = editableRow(ws, op.row);
      const pool = assetOf(row, "pool");
      const refs = Array.isArray(pool.refs) ? (pool.refs as string[]) : [];
      const weights = Array.isArray(pool.weights) ? (pool.weights as number[]) : undefined;
      const disabled = own(next.disabled, row.id) ?? [];
      if (op.enabled) {
        if (!disabled.includes(op.ref)) {
          throw new GfError("GF_BAD_REQUEST", `${op.ref} is not a disabled variant of ${row.id}.`);
        }
        pool.refs = [...refs, op.ref];
        if (weights !== undefined) pool.weights = [...weights, 1];
        const left = disabled.filter((ref) => ref !== op.ref);
        if (left.length > 0) next.disabled[row.id] = left;
        else delete next.disabled[row.id];
      } else {
        const index = refs.indexOf(op.ref);
        if (index < 0)
          throw new GfError("GF_BAD_REQUEST", `${op.ref} is not a variant of ${row.id}.`);
        pool.refs = refs.filter((_, i) => i !== index);
        if (weights !== undefined) pool.weights = weights.filter((_, i) => i !== index);
        next.disabled[row.id] = [...disabled.filter((ref) => ref !== op.ref), op.ref];
      }
      await saveAsset(ws, row, pool);
      await writeAuthoring(ws, next);
      return;
    }
    case "art": {
      const text = op.text.trim();
      if (text === "") delete next.artDirection;
      else next.artDirection = text;
      await writeAuthoring(ws, next);
      return;
    }
    case "binding.put": {
      const assetIds = new Set(
        ws.rows.filter((r) => r.section === "assets" && !r.suppressed).map((r) => r.id),
      );
      const issues = bindingIssues(op.binding, assetIds);
      if (issues.length > 0) {
        throw new GfError("GF_BINDING_INVALID", `not saved: ${issues.join(" ")}`);
      }
      // pack.json's `beats` holds bindings since #969, so a compiled pack carries them.
      const raw = rawOf(ws);
      const beats = packBeats(raw);
      const index = beats.findIndex((entry) => entry.id === op.binding.id);
      const entry = toPackBinding(op.binding, index < 0 ? undefined : beats[index]);
      raw.beats = index < 0 ? [...beats, entry] : beats.map((b, i) => (i === index ? entry : b));
      await writePack(ws, raw);
      // A legacy sidecar binding with this id has moved to pack.json.
      if (next.bindings.some((binding) => binding.id === op.binding.id)) {
        next.bindings = next.bindings.filter((binding) => binding.id !== op.binding.id);
        await writeAuthoring(ws, next);
      }
      return;
    }
    case "binding.delete": {
      const raw = rawOf(ws);
      const beats = packBeats(raw);
      const inPack = beats.some((entry) => entry.id === op.id);
      const inSidecar = next.bindings.some((binding) => binding.id === op.id);
      if (!inPack && !inSidecar) {
        const inBase = ws.mode === "story" && ws.base.bindings.some((b) => b.id === op.id);
        throw new GfError(
          inBase ? "GF_BASE_READONLY" : "GF_BAD_REQUEST",
          inBase
            ? `binding ${op.id} belongs to ${ws.base.id}, which is read-only in story mode.`
            : `no binding "${op.id}" in ${ws.active.id}.`,
        );
      }
      if (inPack) {
        raw.beats = beats.filter((entry) => entry.id !== op.id);
        await writePack(ws, raw);
      }
      if (inSidecar) {
        next.bindings = next.bindings.filter((binding) => binding.id !== op.id);
        await writeAuthoring(ws, next);
      }
      return;
    }
  }
}
