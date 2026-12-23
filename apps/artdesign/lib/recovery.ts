// Unsaved edits, kept in this browser until they are saved or discarded (#1240). A copy holds only
// the fields the author changed, each with what it was, so it can go back on top of a newer version
// and say where the two differ.
import { isObject, type Json } from "./objects.ts";

/** One changed field. A missing `mine` is a field the author removed. */
export type Edit = { was?: unknown; mine?: unknown };
export type Edits = Record<string, Edit>;
export type Copy = { key: string; page: string; at: number; edits: Edits };

/** Fields that only make sense together go back together. */
const GROUPS: Readonly<Record<string, readonly string[]>> = {
  take: ["file", "status", "rejects", "redo"],
  variants: ["refs", "weights", "mode", "replace"],
};
const groupOf = (field: string) =>
  Object.keys(GROUPS).find((name) => GROUPS[name]?.includes(field)) ?? field;

/** As text with its keys in order, so two equal values are equal however they were written. */
const text = (value: unknown): string =>
  JSON.stringify(value, (_, item) =>
    isObject(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  ) ?? "";
export const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** One field of an entry, or one group of them. */
export function fieldOf(entry: unknown, name: string): unknown {
  if (!isObject(entry)) return undefined;
  const group = GROUPS[name];
  if (group === undefined) return Object.hasOwn(entry, name) ? entry[name] : undefined;
  const held = group.filter((field) => entry[field] !== undefined);
  return held.length === 0
    ? undefined
    : Object.fromEntries(held.map((field) => [field, entry[field]]));
}

/** What the author changed in an entry. */
export function changes(saved: unknown, mine: unknown): Edits {
  const names = new Set(
    [saved, mine].flatMap((entry) => (isObject(entry) ? Object.keys(entry).map(groupOf) : [])),
  );
  const edits: Edits = {};
  for (const name of names) {
    const [was, now] = [fieldOf(saved, name), fieldOf(mine, name)];
    if (!same(was, now)) edits[name] = { was, mine: now };
  }
  return edits;
}

/** The entry with the edits on top. Everything else stays as it is saved now. */
export function withChanges<T>(saved: T, edits: Edits): T {
  if (!isObject(saved)) return saved;
  const next: Json = { ...saved };
  for (const [name, { mine }] of Object.entries(edits)) {
    const group = GROUPS[name];
    for (const field of group ?? [name]) {
      const value = group === undefined ? mine : fieldOf(mine, field);
      if (value === undefined) delete next[field];
      else next[field] = value;
    }
  }
  return next as T;
}

// The browser's store. It can be blocked or full: then nothing is kept, and the editor says so.

const PREFIX = "artdesign.unsaved ";

/** This page. Another tab, or this one after a reload, is another page. */
export const PAGE = Math.random().toString(36).slice(2);
let made = 0;
/** A new name for one editor's copy. */
export const copyKey = (piece: string): string => `${PREFIX}${piece} ${PAGE}.${made++}`;
/** The lock a page holds while it is open, so its copies are not offered to another. */
export const lockName = (page: string): string => `artdesign.page.${page}`;

const failed = (what: string, error: unknown): false => {
  console.error(`[GF_INTERNAL] unsaved edits: cannot ${what}: ${String(error)}`);
  return false;
};

/** False when this browser cannot keep a copy. */
export function keep(key: string, edits: Edits): boolean {
  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), edits }));
    return true;
  } catch (error) {
    return failed("keep a copy", error);
  }
}

export function drop(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    failed("remove a copy", error);
  }
}

/** Every copy kept for a piece, newest first. One that cannot be read is removed. */
export function copies(piece: string): Copy[] {
  const found: Copy[] = [];
  try {
    const start = `${PREFIX}${piece} `;
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(start));
    for (const key of keys) {
      try {
        const { at, edits } = JSON.parse(localStorage.getItem(key) ?? "null");
        if (typeof at !== "number" || !isObject(edits)) throw new Error("not a copy");
        const page = key.slice(start.length).split(".")[0] ?? "";
        found.push({ key, page, at, edits: edits as Edits });
      } catch (error) {
        failed(`read ${key}`, error);
        drop(key);
      }
    }
  } catch (error) {
    failed("look for copies", error);
  }
  return found.sort((a, b) => b.at - a.at);
}

// The copies of the editors on screen, so that leaving one on purpose leaves nothing behind.

const live = new Map<string, string>();
export const setLive = (piece: string, key: string): void => {
  live.set(piece, key);
};
export const endLive = (piece: string, key: string): void => {
  if (live.get(piece) === key) live.delete(piece);
};
/** An editor that is still open holds this copy, on screen or behind a nested one. */
export const isLive = (key: string): boolean => [...live.values()].includes(key);
/** The piece was saved. */
export function forget(piece: string): void {
  const key = live.get(piece);
  if (key !== undefined) drop(key);
}
/** The author chose to discard what is on screen. */
export function forgetAll(): void {
  for (const key of live.values()) drop(key);
}
