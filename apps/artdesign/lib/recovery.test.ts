import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  changes,
  copies,
  copyKey,
  drop,
  endLive,
  forget,
  forgetAll,
  keep,
  PAGE,
  same,
  setLive,
  withChanges,
} from "./recovery.ts";

const store = new Map<string, string>();
beforeEach(() => {
  // As a browser has it: the keys are the object's own.
  vi.stubGlobal(
    "localStorage",
    new Proxy(
      {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
      {
        ownKeys: () => [...store.keys()],
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      },
    ),
  );
});
afterEach(() => {
  store.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const saved = { type: "atomic", text: "Old.", lore: "L", file: "a.png", status: "final" };

it("holds only what changed, with what it was", () => {
  expect(changes(saved, { ...saved, text: "New." })).toEqual({
    text: { was: "Old.", mine: "New." },
  });
  const { lore: _, ...without } = saved;
  expect(changes(saved, without)).toEqual({ lore: { was: "L", mine: undefined } });
  expect(changes(saved, { ...saved })).toEqual({});
  expect(changes(undefined, undefined)).toEqual({});
});

it("puts the changes on top of a newer version and keeps the rest of it", () => {
  const edits = JSON.parse(JSON.stringify(changes(saved, { ...saved, text: "Mine." })));
  const newer = { ...saved, text: "Theirs.", lore: "Newer", file: "b.png" };
  expect(withChanges(newer, edits)).toEqual({ ...newer, text: "Mine." });
});

it("puts a removed field and a whole take back through storage", () => {
  const mine = { type: "atomic", text: "Old.", file: "c.png", status: "draft", rejects: ["a.png"] };
  const edits = JSON.parse(JSON.stringify(changes(saved, mine)));
  expect(Object.keys(edits).sort()).toEqual(["lore", "take"]);
  expect(withChanges(saved, edits)).toEqual(mine);
  // A take goes back as one: no field of the newer one is left in it.
  expect(withChanges({ ...saved, redo: true }, edits)).toEqual(mine);
});

it("calls two values equal whatever order their keys are in", () => {
  expect(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
  expect(same([1, 2], [2, 1])).toBe(false);
  expect(same(undefined, null)).toBe(false);
});

it("keeps, lists newest first and drops the copies of one piece", () => {
  vi.spyOn(Date, "now").mockReturnValueOnce(1).mockReturnValueOnce(2).mockReturnValueOnce(3);
  const [one, two] = [copyKey("base assets:a"), copyKey("base assets:a")];
  expect(keep(one, { text: { mine: "1" } })).toBe(true);
  expect(keep(two, { text: { mine: "2" } })).toBe(true);
  keep(copyKey("base assets:ab"), { text: { mine: "other piece" } });
  expect(copies("base assets:a").map((copy) => [copy.at, copy.page])).toEqual([
    [2, PAGE],
    [1, PAGE],
  ]);
  drop(two);
  expect(copies("base assets:a").map((copy) => copy.edits)).toEqual([{ text: { mine: "1" } }]);
});

it("forgets a saved piece, or everything on screen, and nothing else", () => {
  const [a, b, closed] = [copyKey("p a"), copyKey("p b"), copyKey("p c")];
  for (const [piece, key] of [
    ["p a", a],
    ["p b", b],
    ["p c", closed],
  ] as const) {
    keep(key, { text: { mine: piece } });
    setLive(piece, key);
  }
  endLive("p c", closed);
  forget("p a");
  expect([...store.keys()]).toEqual([b, closed]);
  forgetAll();
  expect([...store.keys()]).toEqual([closed]);
  endLive("p a", a);
  endLive("p b", b);
});

it("says so when the browser keeps nothing, and never throws", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("localStorage", undefined);
  expect(keep("k", {})).toBe(false);
  expect(copies("p a")).toEqual([]);
  drop("k");
  expect(log).toHaveBeenCalledTimes(3);
});

it("removes a copy it cannot read, and still offers the good ones", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const [bad, good] = [copyKey("p a"), copyKey("p a")];
  store.set(bad, "{broken");
  keep(good, { text: { mine: "Good." } });
  expect(copies("p a").map((copy) => copy.key)).toEqual([good]);
  expect(store.has(bad)).toBe(false);
});
