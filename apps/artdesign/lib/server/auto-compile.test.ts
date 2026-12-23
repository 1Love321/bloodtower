// Compile-on-save: the write routes compile the open pack into PACKS_DIR and return the result.
// Compiler errors come back as a failed report and a thrown failure as an error with its code;
// neither undoes the save, and both are logged (decision 0003).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUT as entryPut } from "../../app/api/entry/route.ts";
import { POST as approvePost } from "../../app/api/studio/approve/route.ts";
import { POST as studioPost } from "../../app/api/studio/route.ts";
import { GfError } from "../errors.ts";
import { autoCompile } from "./auto-compile.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
});
afterEach(() => {
  packs.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const on = () => ({ ...packs.config, autoCompile: true });
const manifest = (id: string) => join(packs.config.packsDir, id, "manifest.json");

const useEnv = () => {
  vi.stubEnv("ARTDESIGN_PACKS_ROOT", packs.config.packsRoot);
  vi.stubEnv("PACKS_DIR", packs.config.packsDir);
  vi.stubEnv("ARTDESIGN_AUTO_COMPILE", "1");
  vi.stubEnv("PACK_STUDIO_RENDERER", "");
};

const request = (method: string, body: unknown) =>
  new Request("http://artdesign.test/api", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("autoCompile", () => {
  it("does nothing when switched off", async () => {
    expect(await autoCompile(packs.config, "ruined-keep")).toEqual({ status: "off" });
    expect(existsSync(manifest("ruined-keep"))).toBe(false);
  });

  it("compiles the open pack into PACKS_DIR", async () => {
    const result = await autoCompile(on(), "ruined-keep");
    expect(result.status).toBe("ok");
    expect(existsSync(manifest("ruined-keep"))).toBe(true);
  });

  it("returns and logs a failed compile with its issues", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    // The fixture base has an sfx with no file: an A1-19 error in a base-only compile.
    const result = await autoCompile(on(), "base");
    expect(result.status).toBe("failed");
    if (result.status !== "failed") throw new Error("not failed");
    expect(result.report.errors.length).toBeGreaterThan(0);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining("[GF_COMPILE] auto-compile of base"),
    );
  });

  it("returns and logs a compiler that throws, with its code", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await autoCompile(on(), "base", async () => {
      throw new GfError("GF_COMPILE", "boom");
    });
    expect(result).toEqual({ status: "error", error: { code: "GF_COMPILE", message: "boom" } });
    expect(logged).toHaveBeenCalledWith("[GF_COMPILE] auto-compile of base: boom");
  });
});

describe("write routes compile on save", () => {
  it("PUT /api/entry saves the row and compiles the story into PACKS_DIR", async () => {
    useEnv();
    const response = await entryPut(
      request("PUT", {
        pack: "ruined-keep",
        row: "assets:keep-bg",
        opened: JSON.parse(readFileSync(join(packs.storyDir, "pack.json"), "utf8")).assets[
          "keep-bg"
        ],
        value: { type: "atomic", kind: "image", file: "img/keep.png", prompt: "a ruined keep" },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.compile.status).toBe("ok");
    expect(existsSync(manifest("ruined-keep"))).toBe(true);
  });

  it("the studio route compiles after a redo, and the approve route needs confirmation", async () => {
    useEnv();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const redo = await studioPost(
      request("POST", {
        pack: "ruined-keep",
        action: "redo",
        id: "keep-bg",
        note: "brighter",
        final: true,
      }),
    );
    const body = await redo.json();
    expect(body.result).toMatchObject({ id: "keep-bg", rejected: "img/keep.png" });
    expect(body.compile.status).not.toBe("off");
    const story = JSON.parse(readFileSync(join(packs.storyDir, "pack.json"), "utf8"));
    expect(story.assets["keep-bg"].status).toBe("draft");

    const refused = await approvePost(
      request("POST", { pack: "ruined-keep", row: "assets:keep-bg" }),
    );
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("GF_APPROVE_CONFIRM");
  });

  it("render with no renderer is refused with its code", async () => {
    useEnv();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await studioPost(request("POST", { pack: "base", action: "render" }));
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("GF_RENDERER_MISSING");
  });
});
