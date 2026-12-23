import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../app/api/authoring/route.ts";
import { PUT } from "../../app/api/entry/route.ts";
import { mergeEdits } from "./merge.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const image = { type: "atomic", kind: "image", file: "a.png", prompt: "dusk", lore: "old" };

describe("mergeEdits", () => {
  it("keeps both edits of different fields, additions and removals included", () => {
    const { lore: _, ...noLore } = image;
    expect(mergeEdits(image, { ...image, prompt: "dawn", camera: 1 }, noLore)).toEqual({
      value: { ...noLore, prompt: "dawn", camera: 1 },
      conflicts: [],
    });
  });

  it("leaves the file's own order of fields alone", () => {
    const { value } = mergeEdits(image, { ...image, prompt: "dawn" }, { ...image, lore: "mine" });
    expect(Object.keys(value as object)).toEqual(Object.keys(image));
  });

  it("names a field both changed, and agrees when both made the same change", () => {
    const mine = { ...image, lore: "mine" };
    expect(mergeEdits(image, { ...image, lore: "theirs" }, mine)).toEqual({
      value: mine,
      conflicts: ["lore"],
    });
    expect(mergeEdits(image, mine, { ...mine, prompt: "x" }).conflicts).toEqual([]);
  });

  it("treats a take and its status as one thing", () => {
    const theirs = { ...image, file: "b.png", status: "draft", rejects: ["a.png"] };
    expect(mergeEdits(image, theirs, { ...image, rejects: ["c.png"] }).conflicts).toEqual(["take"]);
    expect(mergeEdits(image, theirs, { ...image, lore: "mine" })).toEqual({
      value: { ...theirs, lore: "mine" },
      conflicts: [],
    });
  });

  it("merges inside a story override, and refuses when the override changed kind", () => {
    const wrap = (value: unknown, op = "extend") => ({ op, value });
    expect(
      mergeEdits(wrap({ name: "a" }), wrap({ name: "a", notes: "n" }), wrap({ name: "b" })),
    ).toEqual({ value: wrap({ name: "b", notes: "n" }), conflicts: [] });
    expect(
      mergeEdits(wrap({ name: "a" }), wrap({ name: "a" }, "replace"), wrap({ name: "b" }))
        .conflicts,
    ).toEqual(["entry"]);
  });
});

describe("saving from a stale tab", () => {
  let packs: TestPacks;
  const pack = "ruined-keep";
  const row = "assets:keep-bg";
  beforeEach(() => {
    packs = makeTestPacks();
    vi.stubEnv("ARTDESIGN_PACKS_ROOT", packs.config.packsRoot);
    vi.stubEnv("PACKS_DIR", packs.config.packsDir);
    vi.stubEnv("BLOODTOWER_HOME", packs.root);
    vi.stubEnv("ARTDESIGN_AUTO_COMPILE", "0");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    packs.cleanup();
  });
  const stored = () =>
    JSON.parse(readFileSync(join(packs.storyDir, "pack.json"), "utf8")).assets["keep-bg"];
  const send = async (handler: typeof PUT, method: string, body: unknown) => {
    const response = await handler(
      new Request("http://127.0.0.1/api", { method, body: JSON.stringify(body) }),
    );
    return { status: response.status, body: await response.json() };
  };
  const put = (value: unknown, seen: Record<string, unknown>) =>
    send(PUT, "PUT", { pack, row, value, ...seen });

  it("keeps both edits, then refuses a real clash until the author chooses", async () => {
    const opened = stored();
    expect((await put({ ...opened, lore: "tab A" }, { opened })).status).toBe(200);
    expect((await put({ ...opened, prompt: "tab B" }, { opened })).status).toBe(200);
    expect(stored()).toMatchObject({ lore: "tab A", prompt: "tab B" });

    const clash = await put({ ...opened, lore: "tab C" }, { opened });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatchObject({
      code: "GF_EDIT_CONFLICT",
      conflict: { fields: ["lore"], stored: { lore: "tab A", prompt: "tab B" } },
    });
    expect(stored().lore).toBe("tab A");

    // Keeping mine replaces only the field in question, and only the version the author saw.
    const over = clash.body.error.conflict.stored;
    const mine = { ...opened, lore: "tab C" };
    expect((await put(mine, { opened, over: { ...over, lore: "older" } })).status).toBe(409);
    expect((await put(mine, { opened, over })).status).toBe(200);
    expect(stored()).toMatchObject({ lore: "tab C", prompt: "tab B" });
    // Sending the same save again, as after a failure further on, is not a clash.
    expect((await put(mine, { opened })).status).toBe(200);
  });

  it("refuses a brief written over a newer one and leaves its history alone", async () => {
    const opened = stored().prompt ?? "";
    const post = (prompt: string, seen: Record<string, unknown>) =>
      send(POST, "POST", { pack, op: "prompt", row, prompt, ...seen });
    expect((await post("first", { opened })).status).toBe(200);
    const clash = await post("second", { opened });
    expect(clash.status).toBe(409);
    expect(clash.body.error.conflict).toEqual({ fields: [], stored: "first" });
    expect(clash.body.error.message).toContain("The brief of keep-bg changed");
    expect((await post("second", { opened, over: "first" })).status).toBe(200);
    const ws = await openWorkspace(packs.config, pack);
    expect(ws.active.authoring.history["keep-bg"]?.map((h) => h.prompt)).toEqual([
      "first",
      "second",
    ]);
  });

  it("refuses a second first mouth anchor, set in another tab", async () => {
    const post = (x: number) =>
      send(POST, "POST", { pack, op: "anchor", row, x, y: 0.5, opened: null });
    expect((await post(0.2)).status).toBe(200);
    expect((await post(0.8)).status).toBe(409);
    expect((await openWorkspace(packs.config, pack)).active.authoring.anchors["keep-bg"]).toEqual({
      x: 0.2,
      y: 0.5,
    });
  });

  it("refuses a save that does not say what it opened", async () => {
    const result = await put({ ...stored(), lore: "blind" }, {});
    expect(result.body.error.code).toBe("GF_BAD_REQUEST");
    expect(stored().lore).toBeUndefined();
  });
});
