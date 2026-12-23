// Two edits of one entry: the one being saved and one written since its editor opened. Pure.
import { isDeepStrictEqual } from "node:util";
import { isObject, type Json } from "../objects.ts";

/** Fields that only make sense together: an edit of one is an edit of all. */
const GROUPS: readonly { name: string; fields: readonly string[] }[] = [
  { name: "take", fields: ["file", "status", "rejects", "redo"] },
  { name: "variants", fields: ["refs", "weights", "mode", "replace"] },
  { name: "type", fields: ["type", "kind"] },
];
const NAMES: Record<string, string> = { prompt: "brief", text: "words", camera: "camera move" };

export type Merge = { value: unknown; conflicts: string[] };

/** As JSON stores it: a key holding `undefined` is no key. */
export const plain = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value));

const pick = (value: Json, fields: readonly string[]): Json =>
  Object.fromEntries(fields.filter((f) => Object.hasOwn(value, f)).map((f) => [f, value[f]]));

/**
 * Keep both edits when they touch different fields. A field both changed goes in `conflicts`, and
 * `value` then holds mine for it: the caller refuses the save, or keeps it when the author chose to.
 */
export function mergeEdits(opened: unknown, stored: unknown, mine: unknown): Merge {
  const base = plain(opened);
  const theirs = plain(stored);
  const next = plain(mine);
  if (isDeepStrictEqual(theirs, base) || isDeepStrictEqual(theirs, next)) {
    return { value: next, conflicts: [] };
  }
  if (isDeepStrictEqual(next, base)) return { value: theirs, conflicts: [] };
  if (!isObject(base) || !isObject(theirs) || !isObject(next)) {
    return { value: next, conflicts: ["entry"] };
  }
  // A story override wraps the entry: merge what it holds, unless its kind changed.
  if ([base, theirs, next].some((value) => "op" in value)) {
    if (base.op !== theirs.op || base.op !== next.op) return { value: next, conflicts: ["entry"] };
    const inner = mergeEdits(base.value, theirs.value, next.value);
    return { value: { ...next, value: inner.value }, conflicts: inner.conflicts };
  }
  const grouped = new Set(GROUPS.flatMap((group) => group.fields));
  const single = [...new Set([base, theirs, next].flatMap(Object.keys))]
    .filter((field) => !grouped.has(field))
    .map((field) => ({ name: NAMES[field] ?? field, fields: [field] }));
  const value: Json = {};
  const conflicts: string[] = [];
  for (const { name, fields } of [...GROUPS, ...single]) {
    const [was, now, own] = [pick(base, fields), pick(theirs, fields), pick(next, fields)];
    if (isDeepStrictEqual(own, was)) Object.assign(value, now);
    else {
      Object.assign(value, own);
      if (!isDeepStrictEqual(now, was) && !isDeepStrictEqual(now, own)) conflicts.push(name);
    }
  }
  // In the order the file has them, so a merge does not shuffle an entry nobody reordered.
  const order = new Set([...Object.keys(theirs), ...Object.keys(next)]);
  return { value: pick(value, [...order]), conflicts };
}
