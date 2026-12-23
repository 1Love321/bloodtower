// The one-asset renderer `setup:machine` points `PACK_STUDIO_RENDERER` at (#1044). Every test runs
// the real executable against a stub asset-studio, so nothing here can reach a provider.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePacks, png } from "./fixtures.ts";
import { commandRenderer, loadStudioPack, renderAsset, renderGlow } from "./index.ts";

const ADAPTER = fileURLToPath(new URL("./asset-studio-renderer.ts", import.meta.url));

/**
 * Stands in for asset-studio's built CLI. `render` logs its arguments and the job it was given;
 * `export` writes one file per job asset, as the real `export --drafts` does.
 */
const STUB = `
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { extname, join } = require("node:path");
const args = process.argv.slice(2);
const [command, jobPath] = args;
const job = JSON.parse(readFileSync(jobPath, "utf8"));
appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, job }) + "\\n");
if (command === "render" && process.env.STUB_FAIL) {
  process.stderr.write(process.env.STUB_FAIL + "\\n");
  process.exit(1);
}
if (command === "render" && job.pictures.some((picture) => picture.glow)) {
  // The model's mask is the size of its painting; here, a copy of the painting.
  const masters = join(args[args.indexOf("--work-folder") + 1], job.story, "masters", "ai");
  mkdirSync(masters, { recursive: true });
  writeFileSync(join(masters, "glow.take.png"), readFileSync(job.pictures[0].source));
}
if (command === "export") {
  const out = args[args.indexOf("--out") + 1];
  mkdirSync(out, { recursive: true });
  const assets = {};
  const add = (id, ext) => {
    writeFileSync(join(out, "made." + ext), "made " + id);
    assets[id] = { file: "made." + ext, status: "draft" };
  };
  for (const line of job.lines) add(line.id, "m4a");
  for (const picture of job.pictures) add(picture.id, "webp");
  for (const sound of job.sounds) add(sound.id, extname(sound.source).slice(1));
  writeFileSync(join(out, "export-index.json"), JSON.stringify({ schema: 1, assets }));
}
`;

let packs: ReturnType<typeof makePacks>;
let log: string;
beforeEach(() => {
  packs = makePacks();
  log = join(packs.root, "stub.log");
  const bin = join(packs.root, "asset-studio/packages/cli/dist/bin/main.js");
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, STUB);
});
afterEach(() => {
  rmSync(packs.root, { recursive: true, force: true });
});

interface Call {
  args: string[];
  job: Record<string, unknown>;
}
const calls = (): Call[] =>
  readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Call);

const assetOf = (id: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(packs.base, "pack.json"), "utf8")).assets[id];

/** Change (or add) one asset of the base pack. */
const edit = (id: string, fields: Record<string, unknown>): void => {
  const file = join(packs.base, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  pack.assets[id] = { ...pack.assets[id], ...fields };
  writeFileSync(file, JSON.stringify(pack));
};

const write = (path: string, data: Buffer | string): void => {
  mkdirSync(dirname(join(packs.base, path)), { recursive: true });
  writeFileSync(join(packs.base, path), data);
};

const renderer = (env: Record<string, string> = {}, program = ADAPTER) =>
  commandRenderer(program, {
    env: {
      ...process.env,
      ASSET_STUDIO_DIR: join(packs.root, "asset-studio"),
      STUB_LOG: log,
      ...env,
    },
    out: () => {},
    err: () => {},
  });

const render = async (
  id: string,
  mode: "studio" | "ai" = "studio",
  env: Record<string, string> = {},
  program = ADAPTER,
) => renderAsset(await loadStudioPack(packs.base), id, renderer(env, program), { mode });

describe("asset-studio renderer", () => {
  it("renders one voice line, as its speaker, into a draft", async () => {
    const result = await render("hall-voice-1");

    expect(result.file).toBe("voice/hall-voice-1.m4a");
    expect(readFileSync(join(packs.base, result.file), "utf8")).toBe("made line.take");
    expect(assetOf("hall-voice-1").status).toBe("draft");

    const [first, second] = calls();
    expect(first?.args.slice(0, 1)).toEqual(["render"]);
    expect(first?.args).toContain("voice");
    expect(first?.args).not.toContain("--ai");
    expect(second?.args.slice(0, 1)).toEqual(["export"]);
    expect(second?.args).toContain("--drafts");
    expect(first?.job).toMatchObject({
      cast: [
        {
          id: "speaker",
          name: "Sage",
          voice: { provider: "gemini-tts", voiceId: "v1", style: "sharp" },
          moods: [],
        },
      ],
      lines: [{ id: "line.take", speaker: "speaker", text: "Welcome. [pause 1] Sit." }],
      pictures: [],
      sounds: [],
    });
  });

  it("adds a redo note to the voice's delivery", async () => {
    edit("hall-voice-1", { redo: "slower" });
    await render("hall-voice-1");
    expect(calls()[0]?.job).toMatchObject({ cast: [{ voice: { style: "sharp. slower" } }] });
  });

  it("paints a picture from its prompt with --ai", async () => {
    const result = await render("sage-sad", "ai");

    expect(result.file).toBe("portraits/sage-sad.webp");
    expect(assetOf("sage-sad").status).toBe("draft");
    const [first] = calls();
    expect(first?.args).toEqual(expect.arrayContaining(["--only", "picture", "--ai"]));
    expect(first?.job).toMatchObject({
      profiles: { take: { width: 720, height: 900 } },
      pictures: [{ id: "painting.take", profiles: ["take"], prompt: "an old elf, weeping" }],
      cast: [],
      lines: [],
    });
  });

  it("builds a studio picture from the author's master, at the master's size", async () => {
    write("masters/sage-sad.png", png(64, 96));
    await render("sage-sad");

    const [first] = calls();
    expect(first?.args).not.toContain("--ai");
    expect(first?.job).toMatchObject({
      profiles: { take: { width: 64, height: 96 } },
      pictures: [{ source: join(packs.base, "masters/sage-sad.png") }],
    });
  });

  it("refuses a studio picture with no master, and calls nothing", async () => {
    await expect(render("sage-sad")).rejects.toMatchObject({
      code: "AS-PICTURE-1",
      message: expect.stringContaining("masters/sage-sad"),
    });
    expect(existsSync(log)).toBe(false);
    expect(assetOf("sage-sad").file).toBeUndefined();
  });

  it("takes a sound only from the author's master", async () => {
    edit("door", { type: "atomic", kind: "sfx" });
    await expect(render("door")).rejects.toMatchObject({ code: "AS-VOICE-8" });
    expect(existsSync(log)).toBe(false);

    write("masters/door.wav", "RIFF");
    const result = await render("door");
    expect(result.file).toBe("sfx/door.wav");
    expect(calls()[0]?.job).toMatchObject({
      sounds: [{ id: "sound.take", source: join(packs.base, "masters/door.wav") }],
    });
  });

  it("paints a glow mask over its picture and keeps asset-studio's mask PNG", async () => {
    edit("painting.hall", { type: "atomic", kind: "image", file: "img/hall.png" });
    write("img/hall.png", png(64, 48));

    await renderGlow(await loadStudioPack(packs.base), "painting.hall", renderer(), {
      mode: "ai",
    });

    expect(readFileSync(join(packs.base, "masters/glow.hall.png"))).toEqual(png(64, 48));
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.job).toMatchObject({
      profiles: { take: { width: 64, height: 48 } },
      pictures: [{ source: join(packs.base, "img/hall.png"), glow: true }],
    });
  });

  it("passes on asset-studio's own failure code and leaves the pack as it was", async () => {
    await expect(
      render("hall-voice-1", "studio", { STUB_FAIL: "AS-VOICE-1: no GEMINI_API_KEY" }),
    ).rejects.toMatchObject({ code: "AS-VOICE-1" });
    expect(assetOf("hall-voice-1").file).toBeUndefined();
  });

  it("says how to build asset-studio when it is not built", async () => {
    await expect(
      render("hall-voice-1", "studio", { ASSET_STUDIO_DIR: join(packs.root, "nowhere") }),
    ).rejects.toMatchObject({
      code: "AS-RENDER-0",
      message: expect.stringContaining("setup:machine"),
    });
  });

  it("finds asset-studio beside its checkout, the setup:machine layout", async () => {
    // A copy of the adapter in a throwaway checkout: its sibling is this test's stub.
    const src = join(packs.root, "bloodtower/packages/pack-core/src");
    for (const file of [
      "studio/asset-studio-renderer.ts",
      "studio/picture-profile.ts",
      "compiler/image-size.ts",
    ]) {
      mkdirSync(dirname(join(src, file)), { recursive: true });
      cpSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), join(src, file));
    }
    writeFileSync(join(src, "../package.json"), '{"type":"module"}');
    const copy = join(src, "studio/asset-studio-renderer.ts");

    const result = await render("hall-voice-1", "studio", { ASSET_STUDIO_DIR: "" }, copy);
    expect(result.file).toBe("voice/hall-voice-1.m4a");
  });
});
