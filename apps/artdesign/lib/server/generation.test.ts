import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { candidates } from "./candidates.ts";
import { scope } from "./context.ts";
import { generate, generationState, type Renderer } from "./generation.ts";
import { connection, createLink, pinAsset } from "./pair.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const target = { pack: "ruined-keep", row: "assets:keep-bg" };
const origin = "http://localhost:4799";
const thread = "watching";
let ws: TestPacks;
let session: string;
let path: string;
const pin = (asset = target) => pinAsset(ws.root, session, origin, scope(ws.config), asset);
beforeEach(async () => {
  ws = makeTestPacks();
  path = join(ws.storyDir, "pack.json");
  const pack = JSON.parse(readFileSync(path, "utf8"));
  pack.assets["keep-bg"].prompt = "Original";
  writeFileSync(path, JSON.stringify(pack));
  const key =
    (await createLink(ws.root, thread, target.pack, target.row, origin)).split("#pair=")[1] ?? "";
  session =
    (await connection(ws.root, "pair", key, origin, target.pack, target.row))?.session ?? "";
  await pin();
});
afterEach(() => {
  vi.restoreAllMocks();
  ws.cleanup();
});
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const model = {
  tool: "Gemini",
  model: "example",
  state: "verified",
  cost: "Estimate per image · 1 USD",
  note: "Verified",
} as const;
const state = () => generationState(ws.root, ws.config, target, thread);
const request = async () => ({ ...(await state()), ...model, confirm: true });
const run = (body: Record<string, unknown>, render: Renderer) =>
  generate(ws.root, ws.config, target, thread, body, { Gemini: render }, async () => model);
it("claims a slot once across concurrent submissions, refresh and replay", async () => {
  const before = readFileSync(path);
  const body = await request();
  const render = vi.fn(async () => image);
  const results = await Promise.allSettled([run(body, render), run(body, render)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(run(body, render)).rejects.toThrow();
  expect(render).toHaveBeenCalledTimes(1);
  expect(await candidates(ws.root, target)).toMatchObject([
    {
      brief: "Original",
      generation: {
        id: body.id,
        model: model.model,
        tool: "Gemini",
        revision: body.revision,
        cost: model.cost,
      },
    },
  ]);
  expect(readFileSync(path)).toEqual(before);
});
it("keeps a running request on the original asset after pin changes", async () => {
  const body = await request();
  const other = { pack: "base", row: "assets:sage-portrait" };
  await run(body, async (snapshot) => {
    expect(await state()).toMatchObject({ status: "busy" });
    await pin(other);
    expect(snapshot).toMatchObject({ ...target, brief: "Original" });
    return image;
  });
  expect(await candidates(ws.root, other)).toEqual([]);
  expect(await candidates(ws.root, target)).toHaveLength(1);
});
it.each([
  { confirm: false },
  { revision: "stale" },
  { model: "switched" },
  { cost: "free" },
  { pinId: "old" },
  { tool: "OpenAI" },
])("rejects changed terms %j before rendering", async (change) => {
  const render = vi.fn(async () => image);
  await expect(run({ ...(await request()), ...change }, render)).rejects.toThrow();
  expect(render).not.toHaveBeenCalled();
});
it("preserves prior work and requires a new acknowledged request after a timeout", async () => {
  await run(await request(), async () => image);
  const before = await candidates(ws.root, target);
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const failed = await request();
  const render = vi.fn(async () => {
    throw new Error("private provider response");
  });
  await expect(run(failed, render)).rejects.toThrow(/Charges/);
  expect(log.mock.calls).toEqual([
    [`[GF_AI_RESPONSE] Could not complete image request ${failed.id}`],
  ]);
  expect(await candidates(ws.root, target)).toEqual(before);
  const next = await state();
  expect(next.status).toBe("uncertain");
  await expect(run(failed, render)).rejects.toThrow();
  await expect(run({ ...next, ...model, confirm: true }, render)).rejects.toThrow(/previous/);
  expect(render).toHaveBeenCalledTimes(1);
  await run({ ...next, ...model, confirm: true, acknowledge: failed.id }, async () => image);
  expect(await candidates(ws.root, target)).toHaveLength(2);
});
