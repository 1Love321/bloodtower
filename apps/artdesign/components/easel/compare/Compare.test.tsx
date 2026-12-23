import { expect, it } from "vitest";
import type { Take } from "../takes.ts";
import { otherOf, shapesNote } from "./Compare.tsx";

const take = (id: string, now = false): Take => ({
  id,
  name: id,
  url: id,
  small: id,
  now,
  missing: false,
});

it("holds a take against the one in use, else its neighbour", () => {
  const [a, b, c] = [take("a"), take("b", true), take("c")];
  expect(otherOf([a, b, c], c)).toBe(b);
  expect(otherOf([a, b, c], b)).toBe(a);
  expect(otherOf([b, c], b)).toBe(c);
  expect(otherOf([a], a)).toBeUndefined();
  expect(otherOf([], undefined)).toBeUndefined();
});

it("says when two pictures have different shapes, and not when only their size differs", () => {
  const wide = { width: 1600, height: 900 };
  expect(shapesNote(wide, { width: 3840, height: 2160 })).toBeNull();
  expect(shapesNote(wide, { width: 1024, height: 1024 })).toMatch("16:9 and square");
  expect(shapesNote(wide, undefined)).toBeNull();
});
