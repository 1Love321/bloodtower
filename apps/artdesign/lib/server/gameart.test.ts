// The GameArt client: search through Gamefoundry, a quiet "off" state when it is stopped, media
// only ever from its own origin, and imports that are always drafts with their attribution.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GfError } from "../errors.ts";
import { gameArtMedia, importGameArt, searchGameArt } from "./gameart.ts";
import { makeTestPacks, png, type TestPacks } from "./test-packs.ts";

const URL_ = "http://gamefoundry.test:8000";

const file = (name: string, cached = true) => ({
  name,
  url: `https://opengameart.example/${name}`,
  size: 33,
  mediaType: name.endsWith(".png") ? "image/png" : "audio/ogg",
  cached,
  streamUrl: `https://evil.example/${name}`,
});

const item = {
  id: 7,
  title: "Stone Hall",
  artType: "2d art",
  modality: "image",
  author: "Ada",
  url: "https://opengameart.example/stone-hall",
  tags: ["hall", "stone"],
  licenses: ["CC-BY 4.0"],
  attribution: {
    required: true,
    creditLine: "Stone Hall by Ada (CC-BY 4.0)",
    sourceUrl: "https://opengameart.example/stone-hall",
  },
  previewUrls: ["https://evil.example/preview.png"],
  files: [file("hall.png"), file("dir/big hall.png"), file("hall.zip"), file("far.png", false)],
};

/** A fake Gamefoundry; remembers what was asked. */
function gamefoundry() {
  const asked: string[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(url.href);
    expect(init?.redirect).toBe("error");
    if (url.pathname === "/api/art/search") {
      return Response.json({ total: 1, hasMore: false, items: [item] });
    }
    if (url.pathname === "/api/art/assets/7") return Response.json(item);
    return new Response(new Uint8Array(png(8, 8)));
  });
  return { asked, source: { url: URL_, fetch: fetch as typeof globalThis.fetch } };
}

const stopped = {
  url: URL_,
  fetch: (async () => {
    throw new TypeError("fetch failed");
  }) as typeof globalThis.fetch,
};

const codeOf = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return "no error";
};

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});

const json = (dir: string, name = "pack.json") => JSON.parse(readFileSync(join(dir, name), "utf8"));
const wanted = { gameartId: 7, file: "hall.png", id: "hall-art", kind: "image" };

describe("search", () => {
  it("asks Gamefoundry and offers only the cached files an editor can use", async () => {
    const { asked, source } = gamefoundry();
    const answer = await searchGameArt(
      { q: "hall", modality: "image", tags: "stone", offset: 20 },
      source,
    );
    expect(asked).toEqual([
      `${URL_}/api/art/search?q=hall&type=image&tags=stone&limit=20&offset=20`,
    ]);
    expect(answer).toMatchObject({
      available: true,
      total: 1,
      items: [{ id: 7, title: "Stone Hall", author: "Ada", licenses: ["CC-BY 4.0"] }],
    });
    expect(answer.available && answer.items[0]?.files.map((f) => f.name)).toEqual([
      "hall.png",
      "dir/big hall.png",
    ]);
  });

  it("is quietly off when Gamefoundry is stopped or has no art catalog", async () => {
    const error = vi.spyOn(console, "error");
    vi.spyOn(console, "debug").mockImplementation(() => {});
    await expect(searchGameArt({ modality: "audio" }, stopped)).resolves.toMatchObject({
      available: false,
    });
    const noDb = {
      url: URL_,
      fetch: (async () =>
        new Response('{"detail":"oga.db missing"}', { status: 503 })) as typeof globalThis.fetch,
    };
    await expect(searchGameArt({ modality: "audio" }, noDb)).resolves.toMatchObject({
      available: false,
    });
    expect(error).not.toHaveBeenCalled();
  });

  it("offers the offline retry path after timeout", async () => {
    const source = {
      url: URL_,
      fetch: (async () => {
        throw new DOMException("timed out", "TimeoutError");
      }) as typeof globalThis.fetch,
    };
    await expect(searchGameArt({ modality: "audio" }, source)).resolves.toMatchObject({
      available: false,
      reason: expect.stringContaining("timed out"),
    });
  });

  it("reports an answer it cannot use", async () => {
    const broken = {
      url: URL_,
      fetch: (async () => new Response("no", { status: 500 })) as typeof globalThis.fetch,
    };
    expect(await codeOf(() => searchGameArt({ modality: "image" }, broken))).toBe("GF_AI_RESPONSE");
  });
});

describe("media", () => {
  it("is fetched from the Gamefoundry origin only, with the name encoded", async () => {
    const { asked, source } = gamefoundry();
    const media = await gameArtMedia(7, "dir/big hall.png", source);
    expect(media.type).toBe("image/png");
    expect(asked).toEqual([`${URL_}/api/art/assets/7/files/dir/big%20hall.png`]);
  });

  it("refuses a name that could leave the asset, or a type it does not play", async () => {
    const { asked, source } = gamefoundry();
    for (const name of ["../x.png", "/etc/x.png", "a\\b.png", "a//b.png", "x.svg", ""]) {
      expect(await codeOf(() => gameArtMedia(7, name, source))).toBe("GF_BAD_REQUEST");
    }
    expect(await codeOf(() => gameArtMedia(1.5, "x.png", source))).toBe("GF_BAD_REQUEST");
    expect(asked).toEqual([]);
  });
});

describe("add as draft", () => {
  it("imports a draft with its attribution in the sidecar", async () => {
    const { asked, source } = gamefoundry();
    await expect(importGameArt(packs.config, "base", wanted, source)).resolves.toEqual({
      id: "hall-art",
      file: "images/hall-art.png",
    });
    expect(asked.every((url) => url.startsWith(`${URL_}/`))).toBe(true);
    expect(json(packs.baseDir).assets["hall-art"]).toEqual({
      type: "atomic",
      kind: "image",
      status: "draft",
      file: "images/hall-art.png",
    });
    expect(json(packs.baseDir, "gamefoundry.json").tags["hall-art"]).toMatchObject({
      tags: ["gameart", "hall", "stone"],
      source: {
        gameartId: 7,
        file: "hall.png",
        author: "Ada",
        licenses: ["CC-BY 4.0"],
        creditLine: "Stone Hall by Ada (CC-BY 4.0)",
        sourceUrl: "https://opengameart.example/stone-hall",
      },
    });
  });

  it("can join a pool of the open pack", async () => {
    await importGameArt(
      packs.config,
      "base",
      { ...wanted, pool: "assets:greetings" },
      gamefoundry().source,
    );
    expect(json(packs.baseDir).assets.greetings.refs).toContain("hall-art");
  });

  it("writes only the story in story mode", async () => {
    const before = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
    await importGameArt(packs.config, "ruined-keep", wanted, gamefoundry().source);
    expect(json(packs.storyDir).assets["hall-art"].status).toBe("draft");
    expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(before);
    expect(existsSync(join(packs.baseDir, "images/hall-art.png"))).toBe(false);
    // A base id cannot be taken over by an import.
    expect(
      await codeOf(() =>
        importGameArt(
          packs.config,
          "ruined-keep",
          { ...wanted, id: "sage-portrait" },
          gamefoundry().source,
        ),
      ),
    ).toBe("GF_ASSET_EXISTS");
    expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(before);
  });

  it("refuses a file that is not listed and cached, or does not fit the kind", async () => {
    const { source } = gamefoundry();
    for (const patch of [{ file: "far.png" }, { file: "other.png" }, { kind: "sfx" }]) {
      expect(
        await codeOf(() => importGameArt(packs.config, "base", { ...wanted, ...patch }, source)),
      ).toBe("GF_DROP_INVALID");
    }
    expect(json(packs.baseDir).assets["hall-art"]).toBeUndefined();
  });

  it("says Gamefoundry is not running", async () => {
    expect(await codeOf(() => importGameArt(packs.config, "base", wanted, stopped))).toBe(
      "GF_AI_OFFLINE",
    );
  });
});
