import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { adopt } from "./adopt.ts";
import { addCandidate, candidates } from "./candidates.ts";
import { compileOpenPack } from "./compile.ts";
import * as edit from "./edit.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
const target = { pack: "ruined-keep", row: "assets:keep-bg" };
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const read = () => JSON.parse(readFileSync(join(packs.storyDir, "pack.json"), "utf8"));
const apply = (id: string, expected: unknown, final = true) =>
  adopt(packs.root, packs.config, target, id, expected, final);
beforeEach(() => {
  packs = makeTestPacks();
  mkdirSync(join(packs.storyDir, "img"), { recursive: true });
  writeFileSync(join(packs.storyDir, "img/keep.png"), png);
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});
it("reopens and compiles only the selected draft, keeping history and all candidates", async () => {
  const before = read();
  const b = await getSharp(
    undefined,
    undefined,
  )(png)
    .resize(16, 9, { fit: "fill" })
    .png()
    .toBuffer();
  const selected = await addCandidate(packs.root, target, "B.png", "revision-B", b, "At dusk");
  await addCandidate(packs.root, target, "A.png", null, png);
  const expected = before.assets["keep-bg"];
  await apply(selected.id, expected);
  const ws = await openWorkspace(packs.config, target.pack);
  const entry = read().assets["keep-bg"];
  expect(ws.active.pack.assets?.["keep-bg"]).toMatchObject({ status: "draft", file: entry.file });
  expect(read()).toEqual({
    ...before,
    assets: {
      ...before.assets,
      "keep-bg": { ...expected, status: "draft", file: entry.file, rejects: [expected.file] },
    },
  });
  expect(readFileSync(join(packs.storyDir, expected.file))).toEqual(png);
  expect(
    JSON.parse(readFileSync(join(packs.storyDir, dirname(entry.file), "source.json"), "utf8")),
  ).toEqual({ candidate: selected, previous: expected });
  expect(await candidates(packs.root, target)).toHaveLength(2);
  const result = await compileOpenPack(packs.config, target.pack);
  expect(result.errors).toEqual([]);
  const out = join(packs.config.packsDir, target.pack);
  const runtime = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  expect(readFileSync(join(out, runtime.assets["keep-bg"].file))).toEqual(b);
  await expect(apply(selected.id, expected)).rejects.toMatchObject({ code: "GF_NOT_EDITABLE" });
  await expect(apply(selected.id, entry)).rejects.toThrow(/already/);
  expect(readdirSync(join(packs.storyDir, "media"))).toHaveLength(1);
});
it("rejects inherited, stale, missing and unconfirmed final selections before writing", async () => {
  const before = read();
  const expected = before.assets["keep-bg"];
  const a = await addCandidate(packs.root, target, "a.png", null, png);
  await expect(apply(a.id, expected, false)).rejects.toThrow(/final/);
  await expect(apply(a.id, { ...expected, prompt: "other" })).rejects.toThrow(/changed/);
  await expect(apply("missing", expected)).rejects.toThrow();
  await expect(
    adopt(
      packs.root,
      packs.config,
      { ...target, row: "assets:sage-portrait" },
      a.id,
      expected,
      true,
    ),
  ).rejects.toMatchObject({ code: "GF_BASE_READONLY" });
  expect(read()).toEqual(before);
});
it("removes the uncommitted take if pack publication fails", async () => {
  const before = read();
  const a = await addCandidate(packs.root, target, "a.png", null, png);
  vi.spyOn(edit, "writePack").mockRejectedValueOnce(new Error("interrupted"));
  await expect(apply(a.id, before.assets["keep-bg"])).rejects.toThrow("interrupted");
  expect(read()).toEqual(before);
  expect(readdirSync(join(packs.storyDir, "media"))).toEqual([]);
  expect(readFileSync(join(packs.storyDir, "img/keep.png"))).toEqual(png);
});
it("updates a story replacement without touching the base portrait", async () => {
  const portrait = { ...target, row: "assets:sage-portrait" };
  const base = join(packs.baseDir, "pack.json");
  const before = readFileSync(base);
  await edit.applyStoryAction(packs.config, target.pack, portrait.row, "override");
  const entry = read().overrides.assets["sage-portrait"].value;
  const item = await addCandidate(packs.root, portrait, "portrait.png", null, png);
  await adopt(packs.root, packs.config, portrait, item.id, entry, true);
  expect(read().overrides.assets["sage-portrait"]).toMatchObject({
    op: "replace",
    value: { status: "draft", file: expect.stringContaining(item.id) },
  });
  expect(readFileSync(base)).toEqual(before);
});
