// What a focus editor edits for a row, and how an edited entry goes back into the value stored at
// the row's `editPath`. Pure and client-safe.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { isObject } from "./objects.ts";
import type { Row } from "./rows.ts";

/** How the open pack stores the row's value. */
export type Storage =
  /** Read-only: an inherited base row in story mode, or a beat. */
  | { kind: "readonly" }
  /** A story `suppress` override: nothing to edit until it is removed. */
  | { kind: "suppressed" }
  /** The entry itself (base mode, a story's own entry, or a story pool that appends). */
  | { kind: "direct" }
  /** A story `replace` override holding the whole entry. */
  | { kind: "replace" }
  /** A story `extend` override holding only the fields it changes. */
  | { kind: "extend"; fields: Record<string, unknown> };

export function storageOf(row: Row): Storage {
  if (row.readOnly || row.editPath === undefined) return { kind: "readonly" };
  const stored = row.editValue;
  if (row.editPath[0] === "overrides" && isObject(stored)) {
    if (stored.op === "suppress") return { kind: "suppressed" };
    if (stored.op === "replace") return { kind: "replace" };
    if (stored.op === "extend") {
      return { kind: "extend", fields: isObject(stored.value) ? stored.value : {} };
    }
  }
  return { kind: "direct" };
}

/**
 * The entry an editor starts from. A story pool that appends to its base pool edits only the
 * story's own refs (the row's `value` shows base + story); everything else edits the effective
 * value.
 */
export function editableEntry(row: Row): unknown {
  const storage = storageOf(row);
  if (storage.kind === "direct" && row.editValue !== undefined) return row.editValue;
  if (storage.kind === "replace" && isObject(row.editValue)) return row.editValue.value;
  return row.value;
}

/**
 * The value to store at `editPath` for an edited entry. For an `extend` override only the
 * top-level fields it already holds plus the ones `touched` are kept, so untouched fields keep
 * inheriting from base.
 */
export function storedValueFor(row: Row, next: unknown, touched: readonly string[] = []): unknown {
  const storage = storageOf(row);
  switch (storage.kind) {
    case "readonly":
    case "suppressed":
      throw new Error(`${row.key} is not editable here.`);
    case "direct":
      return next;
    case "replace":
      return { op: "replace", value: next };
    case "extend": {
      if (!isObject(next)) throw new Error(`${row.key}: an extend override needs an object.`);
      const keys = new Set([...Object.keys(storage.fields), ...touched]);
      const value: Record<string, unknown> = {};
      for (const key of keys) if (Object.hasOwn(next, key)) value[key] = next[key];
      return { op: "extend", value };
    }
  }
}

export const asAsset = (value: unknown): SourceAsset | undefined =>
  isObject(value) && typeof value.type === "string" ? (value as SourceAsset) : undefined;

export const asCharacter = (value: unknown): SourceCharacter | undefined =>
  isObject(value) && isObject(value.presentation) && isObject(value.voice)
    ? (value as SourceCharacter)
    : undefined;
