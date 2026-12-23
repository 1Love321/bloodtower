import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { marks, setMark } from "./marks.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "marks-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const piece = { pack: "keep", row: "assets:bd.end" };

it("keeps a favourite and a note apart, per take and per piece", async () => {
  expect(await marks(root, piece)).toEqual({});
  await setMark(root, piece, "one", { favourite: true });
  await setMark(root, piece, "one", { note: "The light is right." });
  await setMark(root, piece, "media/two.png", { note: "Too busy." });
  expect(await marks(root, piece)).toEqual({
    one: { favourite: true, note: "The light is right." },
    "media/two.png": { note: "Too busy." },
  });
  expect(await marks(root, { ...piece, row: "assets:other" })).toEqual({});
  await setMark(root, piece, "one", { favourite: false, note: "" });
  expect(await marks(root, piece)).toEqual({ "media/two.png": { note: "Too busy." } });
});

it("refuses an endless note, and never writes over a file it cannot read", async () => {
  await expect(setMark(root, piece, "one", { note: "x".repeat(4001) })).rejects.toMatchObject({
    code: "GF_BAD_REQUEST",
  });
  await setMark(root, piece, "one", { favourite: true });
  const file = join(root, "marks", readdirSync(join(root, "marks"))[0] ?? "");
  writeFileSync(file, "{");
  await expect(setMark(root, piece, "two", { favourite: true })).rejects.toThrow("Cannot read");
});
