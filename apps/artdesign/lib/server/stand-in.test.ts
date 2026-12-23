import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openWorkspace } from "./packs.ts";
import { markStandIns } from "./stand-in.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});

const sharp = getSharp(undefined, undefined);
const flat = (alpha = 1) =>
  sharp({
    create: { width: 320, height: 180, channels: 4, background: { r: 60, g: 70, b: 90, alpha } },
  });
const painted = () =>
  sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#345"/><circle cx="90" cy="90" r="60" fill="#fc8"/></svg>',
    ),
  );
const BASE = "src/bloodtower-pack-base";

async function addAssets(add: Record<string, { kind: string; status?: string; data: Buffer }>) {
  const path = join(packs.baseDir, "pack.json");
  const pack = JSON.parse(readFileSync(path, "utf8"));
  for (const [id, { data, ...rest }] of Object.entries(add)) {
    pack.assets[id] = { type: "atomic", file: `img/${id}`, ...rest };
    packs.write(`${BASE}/img/${id}`, data);
  }
  return { pack, save: () => packs.write(`${BASE}/pack.json`, JSON.stringify(pack)) };
}

it("marks flat pictures, and leaves paintings, masks and sounds alone", async () => {
  const png = await flat().png().toBuffer();
  const { pack, save } = await addAssets({
    "bd.flat": { kind: "image", data: png },
    "bd.flat-jpeg": { kind: "image", data: await flat().jpeg().toBuffer() },
    "bd.flat-draft": { kind: "image", status: "draft", data: png },
    "por.flat": { kind: "portrait", data: png },
    "bd.painting": { kind: "image", data: await painted().png().toBuffer() },
    "glow.eyes": { kind: "image", data: png },
    "mask.head": { kind: "image", data: png },
    "sfx.bell": { kind: "sfx", data: png },
  });
  const [character] = Object.keys(pack.characters);
  pack.characters[character as string].presentation.default.anchor = {
    type: "pool",
    refs: ["mask.head"],
  };
  pack.characters[character as string].presentation.default.portrait = {
    type: "pool",
    refs: ["por.flat"],
  };
  save();
  const before = readFileSync(join(packs.baseDir, "pack.json"));
  vi.spyOn(console, "error").mockImplementation(() => {});

  const ws = await openWorkspace(packs.config, "base");
  const { rows } = await markStandIns(ws);
  expect(
    rows
      .filter((row) => row.standIn)
      .map((row) => row.key)
      .sort(),
  ).toEqual([
    "assets:bd.flat",
    "assets:bd.flat-draft",
    "assets:bd.flat-jpeg",
    "assets:por.flat",
    `characters:${character}`,
  ]);
  // It is a mark beside the status, which stays what the pack says.
  expect(rows.find((row) => row.id === "bd.flat")?.status).toBe("final");
  expect(readFileSync(join(packs.baseDir, "pack.json"))).toEqual(before);
});

it("notices when a painting replaces the flat file", async () => {
  const { save } = await addAssets({
    "bd.hill": { kind: "image", data: await flat().png().toBuffer() },
  });
  save();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const marked = async () =>
    (await markStandIns(await openWorkspace(packs.config, "base"))).rows.find(
      (row) => row.id === "bd.hill",
    )?.standIn;
  expect(await marked()).toBe(true);
  packs.write(`${BASE}/img/bd.hill`, await painted().png().toBuffer());
  expect(await marked()).toBeUndefined();
});

it("reports a picture it cannot read instead of guessing", async () => {
  const pointer = Buffer.from("version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 9\n");
  const { save } = await addAssets({ "bd.pointer": { kind: "image", data: pointer } });
  save();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { rows, unreadable } = await markStandIns(await openWorkspace(packs.config, "base"));
  expect(rows.find((row) => row.id === "bd.pointer")?.standIn).toBeUndefined();
  expect(unreadable).toContainEqual(
    expect.objectContaining({ pack: "base", key: "assets:bd.pointer", file: "img/bd.pointer" }),
  );
  expect(log).toHaveBeenCalledWith(expect.stringContaining("[GF_MEDIA_READ] base/img/bd.pointer"));
});
