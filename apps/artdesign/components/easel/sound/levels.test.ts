// Issue #1252: takes are matched for loudness without changing a file.
import { expect, it } from "vitest";
import { clock, gainOf, levels } from "./levels.ts";

it("turns louder takes down to the quietest, and never one up", () => {
  const found = levels([
    { id: "loud", lufs: -14 },
    { id: "quiet", lufs: -20 },
    { id: "click", lufs: undefined },
  ]);
  expect(found).toEqual({ loud: -6, quiet: 0 });
  expect(gainOf(found.loud ?? 0)).toBeCloseTo(0.501, 3);
  expect(gainOf(0)).toBe(1);
});

it("leaves takes alone when there is nothing to match them to", () => {
  expect(levels([{ id: "one", lufs: -14 }])).toEqual({});
  expect(
    levels([
      { id: "one", lufs: -14 },
      { id: "click", lufs: undefined },
    ]),
  ).toEqual({});
});

it("reads a position the way a person would", () => {
  expect([clock(0), clock(4.26), clock(64.2), clock(-1)]).toEqual([
    "0.0 s",
    "4.2 s",
    "1:04.2",
    "0.0 s",
  ]);
});
