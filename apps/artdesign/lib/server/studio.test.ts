// Asset-studio actions from Artdesign (needs, render, redo) and the author's Approve, with the
// DEC-384 guardrail: render and redo only ever make drafts, and only a confirmed Approve makes
// an asset final. Story mode never writes the base pack.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Renderer, StudioError } from "@dark-tower/pack-core/studio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GfError } from "../errors.ts";
import { APPROVE_CONFIRM, approveAsset } from "./approve.ts";
import { rememberLookOnly } from "./look-only.ts";
import { openWorkspace } from "./packs.ts";
import { workRoot } from "./pair.ts";
import { takeRevision } from "./review.ts";
import {
  studioAttachGlow,
  studioGlow,
  studioLineTiming,
  studioNeeds,
  studioRedo,
  studioRender,
  studioRenderAsset,
  studioRenderGlow,
} from "./studio.ts";
import { makeTestPacks, png, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let baseBefore: string;
beforeEach(() => {
  packs = makeTestPacks();
  baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
});
afterEach(() => {
  packs.cleanup();
  vi.restoreAllMocks();
});

const json = (dir: string) => JSON.parse(readFileSync(join(dir, "pack.json"), "utf8"));
const asset = (dir: string, id: string) => json(dir).assets[id];
const baseUnchanged = () =>
  expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(baseBefore);

const codeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return undefined;
};

/** A renderer that writes a tiny file with the kind's first extension. */
const fakeRenderer: Renderer = async (request) => {
  writeFileSync(`${request.out}${request.extensions[0]}`, "take");
};

describe("studio needs", () => {
  it("lists the base pack's missing media, missing files and drafts", async () => {
    const needs = await studioNeeds(packs.config, "base");
    const by = (id: string) => needs.find((need) => need.id === id)?.gap;
    expect(by("gate-sfx")).toBe("media-missing");
    expect(by("hall-voice")).toBe("file-missing");
    expect(by("sage-portrait")).toBeUndefined();
  });

  it("reports only the story's own assets in story mode", async () => {
    const ids = (await studioNeeds(packs.config, "ruined-keep")).map((need) => need.id);
    expect(ids).toContain("keep-bg");
    expect(ids).not.toContain("hall-voice");
  });
});

describe("studio render", () => {
  it("records every new take as a draft, never final (DEC-384)", async () => {
    const result = await studioRender(packs.config, "base", {}, fakeRenderer);
    expect(result.failed).toEqual([]);
    expect(result.made.map((made) => made.id).sort()).toEqual(
      ["gate-sfx", "hall-voice", "sage-mouth"].sort(),
    );
    for (const { id, file } of result.made) {
      expect(asset(packs.baseDir, id)).toMatchObject({ status: "draft", file });
    }
    // hall-voice had no status (final, R-AST-ORG-7); its new take is a draft.
    expect(asset(packs.baseDir, "hall-voice").status).toBe("draft");
  });

  it("renders only the story's assets in story mode and leaves base alone", async () => {
    const result = await studioRender(packs.config, "ruined-keep", {}, fakeRenderer);
    expect(result.made.map((made) => made.id)).toEqual(["keep-bg"]);
    expect(asset(packs.storyDir, "keep-bg").status).toBe("draft");
    baseUnchanged();
  });

  it("refuses to render with no renderer, but a dry run needs none", async () => {
    expect(await codeOf(() => studioRender(packs.config, "base"))).toBe("GF_RENDERER_MISSING");
    const dry = await studioRender(packs.config, "base", { dryRun: true });
    expect(dry.made).toEqual([]);
    expect(dry.skipped.length).toBeGreaterThan(0);
    baseUnchanged();
  });

  it("reports and logs a failed asset with its code and goes on", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await studioRender(packs.config, "base", { only: "voice" }, async () => {
      throw new Error("engine down");
    });
    expect(result.made).toEqual([]);
    expect(result.failed).toContainEqual({
      id: "hall-voice",
      code: "PS-RENDER-2",
      message: "engine down",
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("PS-RENDER-2 hall-voice"));
  });
});

describe("studio redo", () => {
  it("needs the final flag for a final asset, then leaves it a draft with the take rejected", async () => {
    const code = await codeOf(() => studioRedo(packs.config, "base", "sage-portrait", "too dark"));
    expect(code).toBe("GF_STUDIO");
    const result = await studioRedo(packs.config, "base", "sage-portrait", "too dark", {
      final: true,
    });
    expect(result).toEqual({ id: "sage-portrait", rejected: "img/sage.png", wasFinal: true });
    expect(asset(packs.baseDir, "sage-portrait")).toEqual({
      type: "atomic",
      kind: "portrait",
      status: "draft",
      redo: "too dark",
      rejects: ["img/sage.png"],
    });
  });

  it("refuses a base asset in story mode (GF_BASE_READONLY)", async () => {
    expect(
      await codeOf(() =>
        studioRedo(packs.config, "ruined-keep", "sage-portrait", "x", { final: true }),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
  });

  it("treats a prototype-named id as an unknown asset, not a base one", async () => {
    for (const pack of ["base", "ruined-keep"]) {
      expect(await codeOf(() => studioRedo(packs.config, pack, "constructor", "x"))).toBe(
        "GF_STUDIO",
      );
    }
    baseUnchanged();
  });
});

describe("single-asset render", () => {
  const paid = { mode: "studio" as const, confirm: "paid" };

  it("dispatches only the asked asset, in the asked mode, and records a draft", async () => {
    const asked: [string, string | undefined][] = [];
    const answer = await studioRenderAsset(
      packs.config,
      "base",
      { id: "gate-sfx", mode: "ai", confirm: "paid" },
      async (request) => {
        asked.push([request.item.id, request.mode]);
        await fakeRenderer(request);
      },
    );
    expect(asked).toEqual([["gate-sfx", "ai"]]);
    expect(answer).toMatchObject({ made: { id: "gate-sfx" } });
    expect(asset(packs.baseDir, "gate-sfx").status).toBe("draft");
    expect(asset(packs.baseDir, "sage-mouth").status).toBe("draft");
    expect(asset(packs.baseDir, "hall-voice").status).toBeUndefined();
  });

  it("needs the author's confirmation before a paid render", async () => {
    for (const confirm of [undefined, true, "yes"]) {
      expect(
        await codeOf(() =>
          studioRenderAsset(
            packs.config,
            "base",
            { id: "gate-sfx", mode: "studio", confirm },
            fakeRenderer,
          ),
        ),
      ).toBe("GF_BAD_REQUEST");
    }
    baseUnchanged();
  });

  it("answers a renderer failure with its own code, logs it and changes nothing", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = await studioRenderAsset(
      packs.config,
      "base",
      { id: "gate-sfx", ...paid },
      async () => {
        throw new StudioError("AS-CONFIG-1", "no work folder");
      },
    );
    expect(answer).toEqual({
      failed: { id: "gate-sfx", code: "AS-CONFIG-1", message: "no work folder" },
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("AS-CONFIG-1 gate-sfx"));
    baseUnchanged();
  });

  it("refuses a base asset in story mode (GF_BASE_READONLY)", async () => {
    expect(
      await codeOf(() =>
        studioRenderAsset(packs.config, "ruined-keep", { id: "sage-mouth", ...paid }, fakeRenderer),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
  });

  it("refuses with no renderer set", async () => {
    expect(
      await codeOf(() => studioRenderAsset(packs.config, "base", { id: "gate-sfx", ...paid })),
    ).toBe("GF_RENDERER_MISSING");
  });
});

describe("voice lines and line.json", () => {
  const timing = {
    lineId: "hall-voice",
    text: "Welcome.",
    audio: "hall.wav",
    cues: [{ time: 0, shape: "AH" }],
    words: [],
    captionTiming: "fallback",
  };
  const speaks: Renderer = async (request) => {
    writeFileSync(`${request.out}${request.extensions[0]}`, "take");
    if (request.timing) writeFileSync(request.timing, JSON.stringify(timing));
  };

  it("records a draft take and serves the timing that came with it", async () => {
    const answer = await studioRenderAsset(
      packs.config,
      "base",
      { id: "hall-voice", mode: "studio", confirm: "paid", final: true },
      speaks,
    );
    const file = "made" in answer ? answer.made.file : "";
    expect(asset(packs.baseDir, "hall-voice")).toMatchObject({ file, status: "draft" });
    await expect(studioLineTiming(packs.config, "base", file)).resolves.toEqual({ timing });
  });

  it("answers null for a take with no timing", async () => {
    await expect(studioLineTiming(packs.config, "base", "vo/hall.ogg")).resolves.toEqual({
      timing: null,
    });
  });

  it("fails on a bad line.json, with the studio's code", async () => {
    packs.write("src/bloodtower-pack-base/vo/hall.line.json", "{}");
    await expect(studioLineTiming(packs.config, "base", "vo/hall.ogg")).rejects.toMatchObject({
      code: "GF_STUDIO",
      message: expect.stringContaining("PS-LINE-1"),
    });
  });

  it("refuses a path outside the pack and an unknown pack", async () => {
    expect(await codeOf(() => studioLineTiming(packs.config, "base", "../x.ogg"))).toBe(
      "GF_MEDIA_PATH",
    );
    expect(await codeOf(() => studioLineTiming(packs.config, "nope", "vo/hall.ogg"))).toBe(
      "GF_PACK_UNKNOWN",
    );
  });
});

describe("glow masks", () => {
  beforeEach(() => {
    const pack = json(packs.baseDir);
    pack.assets["painting.hall"] = { type: "atomic", kind: "image", file: "img/hall.png" };
    packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(pack, null, 2));
    packs.write("src/bloodtower-pack-base/img/hall.png", png(64, 64));
    baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
  });

  it("says a hand-placed mask is needed in studio mode (AS-GLOW-2), with no renderer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = await studioRenderGlow(packs.config, "base", {
      id: "painting.hall",
      mode: "studio",
    });
    expect(answer).toMatchObject({ failed: { code: "AS-GLOW-2" } });
    baseUnchanged();
  });

  it("attaches a mask as a draft and then shows it", async () => {
    await studioAttachGlow(packs.config, "base", "painting.hall", png(64, 64));
    expect(asset(packs.baseDir, "glow.hall").status).toBe("draft");
    await expect(studioGlow(packs.config, "base", "painting.hall")).resolves.toMatchObject({
      file: "masters/glow.hall.png",
      exists: true,
      status: "draft",
      pack: "base",
    });
  });

  it("refuses a mask from the reference library", async () => {
    vi.stubEnv("BLOODTOWER_HOME", packs.root);
    try {
      await rememberLookOnly(workRoot(), "study-a/mask.png", png(64, 64));
      expect(
        await codeOf(() => studioAttachGlow(packs.config, "base", "painting.hall", png(64, 64))),
      ).toBe("GF_LOOK_ONLY");
      baseUnchanged();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("renders an AI mask only with confirmation", async () => {
    const mask: Renderer = async (request) => {
      writeFileSync(`${request.out}.png`, png(64, 64));
    };
    const options = { id: "painting.hall", mode: "ai" as const };
    expect(await codeOf(() => studioRenderGlow(packs.config, "base", options, mask))).toBe(
      "GF_BAD_REQUEST",
    );
    const answer = await studioRenderGlow(
      packs.config,
      "base",
      { ...options, confirm: "paid" },
      mask,
    );
    expect(answer).toMatchObject({ made: { id: "glow.hall" } });
    expect(asset(packs.baseDir, "glow.hall").status).toBe("draft");
  });

  it("shows a base mask from a story but never writes it", async () => {
    await expect(studioGlow(packs.config, "ruined-keep", "painting.hall")).resolves.toMatchObject({
      pack: "base",
      exists: false,
    });
    expect(
      await codeOf(() =>
        studioAttachGlow(packs.config, "ruined-keep", "painting.hall", png(64, 64)),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
  });
});

describe("approve to final (DEC-384)", () => {
  it("refuses without the author's explicit confirmation", async () => {
    for (const confirm of [undefined, true, "yes", "FINAL"]) {
      expect(
        await codeOf(() => approveAsset(packs.config, "base", "assets:sage-mouth", confirm)),
      ).toBe("GF_APPROVE_CONFIRM");
    }
    baseUnchanged();
  });

  it("approves a draft with a file when the author confirms", async () => {
    packs.write("src/bloodtower-pack-base/img/sage-mouth.png", png(16, 16));
    const ws = await openWorkspace(packs.config, "base");
    const before = await takeRevision(ws, "img/sage-mouth.png");
    packs.write("src/bloodtower-pack-base/img/sage-mouth.png", png(32, 32));
    await expect(
      approveAsset(packs.config, "base", "assets:sage-mouth", APPROVE_CONFIRM, before),
    ).rejects.toThrow(/changed/);
    baseUnchanged();
    await approveAsset(
      packs.config,
      "base",
      "assets:sage-mouth",
      APPROVE_CONFIRM,
      await takeRevision(ws, "img/sage-mouth.png"),
    );
    expect(asset(packs.baseDir, "sage-mouth").status).toBe("final");
  });

  it("refuses an asset that is not a draft or has no file", async () => {
    expect(
      await codeOf(() =>
        approveAsset(packs.config, "base", "assets:sage-portrait", APPROVE_CONFIRM),
      ),
    ).toBe("GF_NOT_EDITABLE");
    expect(
      await codeOf(() => approveAsset(packs.config, "base", "assets:gate-sfx", APPROVE_CONFIRM)),
    ).toBe("GF_NOT_EDITABLE");
  });

  it("keeps base read-only in story mode and approves the story's own draft", async () => {
    expect(
      await codeOf(() =>
        approveAsset(packs.config, "ruined-keep", "assets:sage-mouth", APPROVE_CONFIRM),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
    await studioRender(packs.config, "ruined-keep", {}, fakeRenderer);
    await approveAsset(
      packs.config,
      "ruined-keep",
      "assets:keep-bg",
      APPROVE_CONFIRM,
      await takeRevision(
        await openWorkspace(packs.config, "ruined-keep"),
        asset(packs.storyDir, "keep-bg").file,
      ),
    );
    expect(asset(packs.storyDir, "keep-bg").status).toBe("final");
    baseUnchanged();
  });

  it("refuses a prototype-named row key", async () => {
    expect(
      await codeOf(() => approveAsset(packs.config, "base", "assets:constructor", APPROVE_CONFIRM)),
    ).toBe("GF_ROW_UNKNOWN");
  });
});
