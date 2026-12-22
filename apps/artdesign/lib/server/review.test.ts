import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { basePackJson } from "../fixtures.ts";
import { APPROVE_CONFIRM, approveAsset } from "./approve.ts";
import { compileOpenPack } from "./compile.ts";
import { openWorkspace } from "./packs.ts";
import { releaseSnapshot, takeRevision } from "./review.ts";
import { makeTestPacks, png } from "./test-packs.ts";

it("checks two inherited lanterns without writing and rechecks one approval", async () => {
  const packs = makeTestPacks();
  try {
    const base = basePackJson();
    base.assets["sage-mouth"].status = "final";
    const assets: Record<string, unknown> = { ...base.assets };
    for (const id of ["board.lantern", "board.lantern~extinguished"]) {
      assets[id] = { type: "atomic", kind: "image", file: `img/${id}.png`, status: "draft" };
      packs.write(`src/bloodtower-pack-base/img/${id}.png`, png(24, 48));
    }
    const file = join(packs.baseDir, "pack.json");
    const source = JSON.stringify({ ...base, assets });
    packs.write("src/bloodtower-pack-base/pack.json", source);
    const check = async () => releaseSnapshot(await openWorkspace(packs.config, "ruined-keep"));
    const first = await check();
    expect(
      first.errors.filter((i) => i.code === "asset-draft").map((i) => [i.pack, i.path]),
    ).toEqual([
      ["base", "assets.board.lantern"],
      ["base", "assets.board.lantern~extinguished"],
    ]);
    expect(first.revisions).toEqual({});
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(existsSync(packs.config.packsDir)).toBe(false);
    expect(readdirSync(packs.storyDir)).toEqual(["pack.json"]);
    expect((await compileOpenPack(packs.config, "ruined-keep")).ok).toBe(true);
    const manifest = join(packs.config.packsDir, "ruined-keep", "manifest.json");
    const preview = readFileSync(manifest);
    const ws = await openWorkspace(packs.config, "base");
    await expect(takeRevision(ws, "img/absent.png")).rejects.toThrow();
    await approveAsset(
      packs.config,
      "base",
      "assets:board.lantern",
      APPROVE_CONFIRM,
      await takeRevision(ws, "img/board.lantern.png"),
    );
    expect((await check()).errors.filter((i) => i.code === "asset-draft")).toHaveLength(1);
    expect(readFileSync(manifest)).toEqual(preview);
  } finally {
    packs.cleanup();
  }
});
