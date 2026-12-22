import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runtimePackSchema } from "../index.ts";
import { type CompileOptions, compilePack } from "./index.ts";
import { writeAtomic } from "./media.ts";

/** A PNG header with the given size: enough for the compiler's size reader. */
const png = (width: number, height: number, seed = 0): Buffer => {
  const buf = Buffer.alloc(33 + seed);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "latin1");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
};

let root: string;
const write = (path: string, data: string | Buffer): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};
const writePack = (dir: string, pack: object): void =>
  write(`${dir}/pack.json`, JSON.stringify(pack));

const pool = (refs: string[]) => ({ type: "pool", refs });

const basePack = () => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  characters: {
    sage: {
      name: "Sage",
      profile: { race: "elf", notes: "lore only" },
      voice: { voice: "v1" },
      presentation: {
        default: {
          portrait: pool(["sage-portrait"]),
          mouths: pool(["sage-mouth"]),
          anchor: pool([]),
        },
      },
    },
  },
  assets: {
    "sage-portrait": {
      type: "atomic",
      kind: "portrait",
      file: "img/sage.png",
      prompt: "an old elf",
      status: "final",
    },
    "sage-mouth": { type: "atomic", kind: "mouth_set", file: "img/sage-mouth.png" },
    "hall-voice": {
      type: "atomic",
      kind: "voice",
      file: "vo/hall.ogg",
      lore: "said at the hall",
      redo: "slower please",
      rejects: ["vo/hall-take1.ogg"],
    },
    "hall-line": { type: "atomic", kind: "caption", text: "Welcome. [pause 1] Sit." },
    "hall-scene": {
      type: "composite",
      layers: { speaker: { character: "sage" }, voice: "hall-voice" },
    },
    greetings: pool(["hall-scene"]),
  },
  quests: {
    "q-tomb": { name: "Tomb", type: "tomb", place: { kingdom: "N", space: "random" } },
  },
});

const storyPack = () => ({
  format: "pack-v3",
  kind: "story",
  id: "ruined-keep",
  extends: "base",
  version: "0.1.0",
  name: "The Ruined Keep",
  tower: { unlock: { quest_done: "q-keep" } },
  assets: {
    "keep-bg": { type: "atomic", kind: "image", file: "img/keep.png" },
    "keep-scene": { type: "composite", layers: { backdrop: "keep-bg" } },
    greetings: pool(["keep-bg"]),
  },
  quests: {
    "q-keep": {
      name: "The Keep",
      type: "ruins",
      place: { kingdom: "S", space: "S-keep" },
      scene: "keep-scene",
    },
  },
  overrides: { characters: { sage: { op: "extend", value: { name: "Old Sage" } } } },
});

const writeBaseMedia = (): void => {
  write("src/base/img/sage.png", png(64, 64));
  write("src/base/img/sage-mouth.png", png(64, 64, 1));
  write("src/base/vo/hall.ogg", "OggS voice");
  write("src/base/vo/hall-take1.ogg", "OggS rejected take");
};

const opts = (over: Partial<CompileOptions> = {}): CompileOptions => ({
  sourceDir: join(root, "src/base"),
  outDir: join(root, "out"),
  ...over,
});
const storyOpts = (over: Partial<CompileOptions> = {}): CompileOptions =>
  opts({ sourceDir: join(root, "src/story"), baseDir: join(root, "src/base"), ...over });

const manifestOf = (id: string): unknown =>
  JSON.parse(readFileSync(join(root, "out", id, "manifest.json"), "utf8"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pack-compiler-"));
  writePack("src/base", basePack());
  writeBaseMedia();
  writePack("src/story", storyPack());
  write("src/story/img/keep.png", png(1920, 1080));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("full compile", () => {
  it("validates release inputs without creating output", async () => {
    const before = readdirSync(root, { recursive: true });
    const result = await compilePack({
      sourceDir: opts().sourceDir,
      mode: "release",
      checkOnly: true,
    });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.outPath).toBeUndefined();
    expect(readdirSync(root, { recursive: true })).toEqual(before);
  });
  it("compiles a base pack into a valid runtime manifest and media folder", async () => {
    const result = await compilePack(opts());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.outPath).toBe(join(root, "out", "base"));

    const manifest = runtimePackSchema.parse(manifestOf("base"));
    expect(manifest.compiledFrom).toEqual(["base"]);
    expect(manifest.assets["sage-portrait"]).toEqual({
      type: "atomic",
      kind: "portrait",
      file: "media/base/img/sage.png",
    });
    expect(existsSync(join(root, "out/base/media/base/img/sage.png"))).toBe(true);
    expect(existsSync(join(root, "out/base/media/base/vo/hall.ogg"))).toBe(true);
    // Rejected drafts are authoring files: never copied.
    expect(existsSync(join(root, "out/base/media/base/vo/hall-take1.ogg"))).toBe(false);
  });

  it("strips authoring-only metadata: profiles, prompts, lore, status, redo notes, rejects", async () => {
    await compilePack(opts());
    const text = readFileSync(join(root, "out/base/manifest.json"), "utf8");
    for (const field of ["profile", "prompt", "lore", "status", "redo", "rejects"]) {
      expect(text).not.toContain(`"${field}"`);
    }
    expect(text).not.toContain("an old elf");
  });

  it("compiles a story pack over its base: merged, overridden, pools appended", async () => {
    const result = await compilePack(storyOpts());
    expect(result.errors).toEqual([]);
    const manifest = runtimePackSchema.parse(manifestOf("ruined-keep"));
    expect(manifest.compiledFrom).toEqual(["base", "ruined-keep"]);
    expect(manifest.name).toBe("The Ruined Keep");
    expect(manifest.characters.sage?.name).toBe("Old Sage");
    expect(manifest.assets.greetings).toMatchObject({ refs: ["hall-scene", "keep-bg"] });
    expect(manifest.assets["keep-bg"]).toMatchObject({ file: "media/ruined-keep/img/keep.png" });
    expect(manifest.assets["hall-voice"]).toMatchObject({ file: "media/base/vo/hall.ogg" });
    expect(existsSync(join(root, "out/ruined-keep/media/ruined-keep/img/keep.png"))).toBe(true);
    expect(existsSync(join(root, "out/ruined-keep/media/base/img/sage.png"))).toBe(true);
  });

  it("a story pool with replace: true replaces the base pool's refs", async () => {
    const story = storyPack();
    story.assets.greetings = {
      ...pool(["keep-bg"]),
      replace: true,
    } as typeof story.assets.greetings;
    writePack("src/story", story);
    await compilePack(storyOpts());
    const manifest = runtimePackSchema.parse(manifestOf("ruined-keep"));
    expect(manifest.assets.greetings).toMatchObject({ refs: ["keep-bg"] });
  });

  it("refuses a story whose base is not the pack it extends", async () => {
    writePack("src/story", { ...storyPack(), extends: "other-base" });
    const result = await compilePack(storyOpts());
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain("pack-wrong-base");
  });

  it("reports an unreadable pack.json as an error, not a throw", async () => {
    write("src/base/pack.json", "{ not json");
    const result = await compilePack(opts());
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({ code: "pack-read", severity: "error" });
  });
});

describe("incremental rebuilds", () => {
  it("copies only changed media and removes media no longer used", async () => {
    const first = await compilePack(opts());
    expect(first.media.copied.sort()).toEqual([
      "media/base/img/sage-mouth.png",
      "media/base/img/sage.png",
      "media/base/vo/hall.ogg",
    ]);

    const second = await compilePack(opts());
    expect(second.media.copied).toEqual([]);
    expect(second.media.skipped).toHaveLength(3);

    write("src/base/vo/hall.ogg", "OggS voice, take two");
    const third = await compilePack(opts());
    expect(third.media.copied).toEqual(["media/base/vo/hall.ogg"]);
    expect(readFileSync(join(root, "out/base/media/base/vo/hall.ogg"), "utf8")).toContain("two");

    // A touched file with the same bytes is not copied again.
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(root, "src/base/img/sage.png"), later, later);
    const fourth = await compilePack(opts());
    expect(fourth.media.copied).toEqual([]);

    const base = basePack();
    const { "hall-voice": _gone, ...assets } = base.assets;
    writePack("src/base", {
      ...base,
      assets: {
        ...assets,
        "hall-scene": { type: "composite", layers: { speaker: { character: "sage" } } },
      },
    });
    const fifth = await compilePack(opts());
    expect(fifth.errors).toEqual([]);
    expect(fifth.media.removed).toEqual(["media/base/vo/hall.ogg"]);
    expect(existsSync(join(root, "out/base/media/base/vo/hall.ogg"))).toBe(false);
  });

  it("copies again when an output file was deleted", async () => {
    await compilePack(opts());
    rmSync(join(root, "out/base/media/base/img/sage.png"));
    const again = await compilePack(opts());
    expect(again.media.copied).toEqual(["media/base/img/sage.png"]);
  });
});

// A read-only output folder makes a copy fail. Root ignores file modes, so these skip as root.
const asRoot = process.getuid?.() === 0;
const readOnly = async <T>(dir: string, run: () => Promise<T>): Promise<T> => {
  chmodSync(join(root, dir), 0o555);
  try {
    return await run();
  } finally {
    chmodSync(join(root, dir), 0o755);
  }
};
const cacheOf = (id: string): Record<string, { sha256: string }> =>
  JSON.parse(readFileSync(join(root, "out", id, ".compile-cache.json"), "utf8"));

describe("a failed media copy (review round 1)", () => {
  it.skipIf(asRoot)("is copied cleanly by the next compile, never skipped", async () => {
    await compilePack(opts());
    const before = cacheOf("base")["media/base/vo/hall.ogg"]?.sha256;
    write("src/base/vo/hall.ogg", "OggS voice, take two");

    const failed = await readOnly("out/base/media/base/vo", () => compilePack(opts()));
    expect(failed.ok).toBe(false);
    expect(failed.errors).toContainEqual(expect.objectContaining({ code: "media-copy" }));
    // The cache still describes the old output file, and the old file is whole.
    expect(cacheOf("base")["media/base/vo/hall.ogg"]?.sha256).toBe(before);
    expect(readFileSync(join(root, "out/base/media/base/vo/hall.ogg"), "utf8")).toBe("OggS voice");

    const next = await compilePack(opts());
    expect(next.ok).toBe(true);
    expect(next.media.copied).toEqual(["media/base/vo/hall.ogg"]);
    expect(readFileSync(join(root, "out/base/media/base/vo/hall.ogg"), "utf8")).toContain("two");
  });

  it.skipIf(asRoot)("leaves the last good manifest, media and cache in place", async () => {
    await compilePack(opts());
    const manifest = readFileSync(join(root, "out/base/manifest.json"), "utf8");
    const cache = cacheOf("base");

    // hall.ogg is no longer used, and the changed sage.png cannot be copied.
    const base = basePack();
    const { "hall-voice": _gone, ...assets } = base.assets;
    writePack("src/base", {
      ...base,
      assets: {
        ...assets,
        "hall-scene": { type: "composite", layers: { speaker: { character: "sage" } } },
      },
    });
    write("src/base/img/sage.png", png(64, 64, 7));
    const failed = await readOnly("out/base/media/base/img", () => compilePack(opts()));
    expect(failed.ok).toBe(false);
    expect(failed.media.removed).toEqual([]);
    expect(existsSync(join(root, "out/base/media/base/vo/hall.ogg"))).toBe(true);
    expect(readFileSync(join(root, "out/base/manifest.json"), "utf8")).toBe(manifest);
    expect(cacheOf("base")).toEqual(cache);

    const next = await compilePack(opts());
    expect(next.ok).toBe(true);
    expect(next.media.copied).toEqual(["media/base/img/sage.png"]);
    expect(next.media.removed).toEqual(["media/base/vo/hall.ogg"]);
  });
});

describe("writeAtomic", () => {
  it("uses a temp file of its own, so two writes to one file do not collide", async () => {
    const file = join(root, "out/x/manifest.json");
    await Promise.all(Array.from({ length: 8 }, (_, i) => writeAtomic(file, `${i}\n`)));
    expect(readFileSync(file, "utf8")).toMatch(/^\d\n$/);
    expect(readdirSync(join(root, "out/x"))).toEqual(["manifest.json"]);
  });
});

describe("blocking errors write nothing", () => {
  const failsWith = async (pack: object, code: string, o = opts()) => {
    writePack("src/base", pack);
    const result = await compilePack(o);
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain(code);
    expect(existsSync(join(root, "out/base/manifest.json"))).toBe(false);
    return result;
  };

  it("rejects a pool cycle", async () => {
    const base = basePack();
    const result = await failsWith(
      { ...base, assets: { ...base.assets, a: pool(["b"]), b: pool(["c"]), c: pool(["a"]) } },
      "asset-cycle",
    );
    const cycle = result.errors.find((e) => e.code === "asset-cycle");
    expect(cycle?.rule).toBe("P2-2");
    expect(cycle?.message).toContain("a → b → c → a");
  });

  it("rejects a chain and composite cycle", async () => {
    const base = basePack();
    await failsWith(
      {
        ...base,
        assets: {
          ...base.assets,
          loop: { type: "chain", steps: [{ ref: "frame" }] },
          frame: { type: "composite", layers: { backdrop: "loop" } },
        },
      },
      "asset-cycle",
    );
  });

  it("rejects a self-referencing pool", async () => {
    const base = basePack();
    await failsWith({ ...base, assets: { ...base.assets, me: pool(["me"]) } }, "asset-cycle");
  });

  it("rejects a reference to a missing asset", async () => {
    const writeStory = () => {
      const story = storyPack();
      story.assets["keep-scene"] = { type: "composite", layers: { backdrop: "nope" } };
      writePack("src/story", story);
    };
    writeStory();
    const result = await compilePack(storyOpts());
    expect(result.ok).toBe(false);
    const missing = result.errors.find((e) => e.message.includes('"nope"'));
    expect(missing).toMatchObject({ rule: "P2-2", code: "pack-missing-ref" });
  });

  it("rejects an override that has no base entry to extend, naming the id and error code", async () => {
    const story = storyPack();
    writePack("src/story", {
      ...story,
      overrides: { characters: { ghost: { op: "extend", value: { name: "Ghost" } } } },
    });
    const result = await compilePack(storyOpts());
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        rule: "P2-2",
        code: "pack-override-no-base",
        path: "overrides.characters.ghost",
      }),
    );
    expect(result.errors[0]?.message).toContain("ghost");
  });

  it("rejects a story entry that reuses a base id instead of an override", async () => {
    const story = storyPack();
    writePack("src/story", {
      ...story,
      quests: { ...story.quests, "q-tomb": { ...basePack().quests["q-tomb"] } },
    });
    const result = await compilePack(storyOpts());
    expect(result.errors.map((e) => e.code)).toContain("pack-duplicate-id");
  });

  it("rejects quests sharing a space (P2-1)", async () => {
    const story = storyPack();
    writePack("src/story", {
      ...story,
      quests: {
        ...story.quests,
        "q-twin": { name: "Twin", type: "cave", place: { kingdom: "S", space: "S-keep" } },
      },
    });
    const result = await compilePack(storyOpts());
    expect(result.errors).toContainEqual(expect.objectContaining({ rule: "P2-1" }));
  });

  it("rejects a story with no Tower unlock, or one naming an unknown quest", async () => {
    const { tower: _t, ...noTower } = storyPack();
    writePack("src/story", noTower);
    const none = await compilePack(storyOpts());
    expect(none.errors).toContainEqual(
      expect.objectContaining({ rule: "P2-1", path: "tower.unlock" }),
    );

    writePack("src/story", { ...storyPack(), tower: { unlock: { quest_done: "q-none" } } });
    const unknown = await compilePack(storyOpts());
    expect(unknown.errors).toContainEqual(
      expect.objectContaining({ rule: "P2-2", path: "tower.unlock" }),
    );
  });

  it("rejects a flag read that nothing sets (P2-3)", async () => {
    writePack("src/story", {
      ...storyPack(),
      endings: {
        win: [{ id: "win", when: { type: "flag", flag: "saved-the-sage" }, text: "You win." }],
        loss: [
          { way: "corruption", text: "Lost." },
          { way: "skulls", text: "Lost." },
          { way: "buildings", text: "Lost." },
        ],
      },
    });
    const result = await compilePack(storyOpts());
    expect(result.errors).toContainEqual(expect.objectContaining({ rule: "P2-3" }));
  });

  it("rejects a schema error with its rule (an over-long caption is A1-13)", async () => {
    const base = basePack();
    const result = await failsWith(
      {
        ...base,
        assets: {
          ...base.assets,
          long: { type: "atomic", kind: "caption", text: "a".repeat(121) },
        },
      },
      "pack-schema",
    );
    expect(result.errors[0]?.rule).toBe("A1-13");
  });

  it("rejects a mouth frame that is not the portrait's size (A1-10)", async () => {
    write("src/base/img/sage-mouth.png", png(32, 64));
    const result = await compilePack(opts());
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({ rule: "A1-10" }));
  });

  it("rejects a media file of the wrong type for its kind, or an unreadable image (A1-15)", async () => {
    const base = basePack();
    await failsWith(
      {
        ...base,
        assets: {
          ...base.assets,
          "hall-voice": { type: "atomic", kind: "voice", file: "img/sage.png" },
        },
      },
      "media-kind",
    );
    write("src/base/img/sage.png", "not an image");
    writePack("src/base", basePack());
    const bad = await compilePack(opts());
    expect(bad.errors).toContainEqual(
      expect.objectContaining({ rule: "A1-15", code: "media-kind" }),
    );
  });
});

describe("release vs dev mode", () => {
  const withDraft = () => {
    const base = basePack();
    base.assets["sage-mouth"] = { ...base.assets["sage-mouth"], status: "draft" } as never;
    writePack("src/base", base);
  };

  it("A1-20: a draft asset fails a release compile", async () => {
    withDraft();
    const result = await compilePack(opts({ mode: "release" }));
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ rule: "A1-20", path: "assets.sage-mouth", severity: "error" }),
    );
    expect(existsSync(join(root, "out/base/manifest.json"))).toBe(false);
  });

  it("A1-20: a draft asset only warns in a dev compile", async () => {
    withDraft();
    const result = await compilePack(opts({ mode: "dev" }));
    expect(result.ok).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ rule: "A1-20", severity: "warning" }),
    );
    expect(existsSync(join(root, "out/base/manifest.json"))).toBe(true);
  });

  it("A1-19: a missing media file fails a release and warns in dev", async () => {
    rmSync(join(root, "src/base/vo/hall.ogg"));
    const release = await compilePack(opts({ mode: "release" }));
    expect(release.errors).toContainEqual(expect.objectContaining({ rule: "A1-19" }));

    const dev = await compilePack(opts());
    expect(dev.ok).toBe(true);
    expect(dev.warnings).toContainEqual(expect.objectContaining({ rule: "A1-19" }));
    const manifest = runtimePackSchema.parse(manifestOf("base"));
    expect(manifest.assets["hall-voice"]).toMatchObject({ file: "media/base/vo/hall.ogg" });
  });

  it("warns on an empty pool without blocking", async () => {
    const base = basePack();
    writePack("src/base", { ...base, assets: { ...base.assets, empty: pool([]) } });
    const result = await compilePack(opts({ mode: "release" }));
    expect(result.ok).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "pool-empty", path: "assets.empty" }),
    );
  });
});
