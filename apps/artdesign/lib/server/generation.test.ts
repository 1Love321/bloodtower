import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pin as pinToBoard } from "./board.ts";
import { candidates } from "./candidates.ts";
import { creativeContext, scope } from "./context.ts";
import { simulated } from "./gamefoundry/simulated.ts";
import { generate, generationState, type Renderer } from "./generation.ts";
import { connection, createLink, pinAsset } from "./pair.ts";
import { capability, type Tool } from "./providers.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const target = { pack: "ruined-keep", row: "assets:keep-bg" };
const origin = "http://localhost:4799";
const thread = "watching";
let ws: TestPacks;
let path: string;
beforeEach(() => {
  ws = makeTestPacks();
  path = join(ws.storyDir, "pack.json");
  const pack = JSON.parse(readFileSync(path, "utf8"));
  pack.assets["keep-bg"].prompt = "Original";
  writeFileSync(path, JSON.stringify(pack));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
/** Nothing is paired unless a test pairs it: painting needs no T3 conversation. */
async function pair(): Promise<string> {
  const key =
    (await createLink(ws.root, thread, target.pack, target.row, origin)).split("#pair=")[1] ?? "";
  const session = await connection(ws.root, "pair", key, origin, target.pack, target.row);
  return session?.session ?? "";
}
const pin = (session: string, asset = target) =>
  pinAsset(ws.root, session, origin, scope(ws.config), asset);
const state = () => generationState(ws.root, ws.config, target);
const request = async () => ({ ...(await state()), ...model, confirm: true });
const run = (body: Record<string, unknown>, render: Renderer) =>
  generate(ws.root, ws.config, target, body, { Gemini: render }, async () => model);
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
  const session = await pair();
  await pin(session);
  const body = await request();
  const other = { pack: "base", row: "assets:sage-portrait" };
  await run(body, async (snapshot) => {
    expect(await state()).toMatchObject({ status: "busy" });
    await pin(session, other);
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
  { pictureKind: "portrait" },
  { tool: "OpenAI" },
])("rejects changed terms %j before rendering", async (change) => {
  const render = vi.fn(async () => image);
  await expect(run({ ...(await request()), ...change }, render)).rejects.toThrow();
  expect(render).not.toHaveBeenCalled();
});
it("paints only a picture the author can edit", async () => {
  for (const row of ["assets:gate-sfx", "assets:sage-portrait", "assets:nothing"])
    await expect(generationState(ws.root, ws.config, { ...target, row })).rejects.toThrow(
      /Only a picture you can edit/,
    );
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

const models = { Gemini: "gemini-3.1-flash-image", OpenAI: "gpt-image-2.5-flare" };
function offline(tool: Tool, reply: () => Response) {
  const name = models[tool];
  vi.stubEnv(`${tool.toUpperCase()}_API_KEY`, "secret-fixture");
  vi.stubEnv(`ARTDESIGN_${tool.toUpperCase()}_MODEL`, name);
  vi.stubEnv(`ARTDESIGN_${tool.toUpperCase()}_PRICE`, "0.24");
  vi.stubEnv(`ARTDESIGN_${tool.toUpperCase()}_CURRENCY`, "USD");
  const calls = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "GET")
      return Response.json(
        tool === "Gemini"
          ? { name: `models/${name}`, supportedGenerationMethods: ["generateContent"] }
          : { id: name },
      );
    return reply();
  });
  vi.stubGlobal("fetch", calls);
  return calls;
}
const submit = async (tool: Tool) =>
  generate(ws.root, ws.config, target, {
    ...(await state()),
    tool,
    model: models[tool],
    cost: "Estimate per image · 0.24 USD",
    confirm: true,
  });
for (const tool of ["Gemini", "OpenAI"] as const) {
  const gemini = tool === "Gemini";
  const response = (data: string) =>
    gemini
      ? {
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ inlineData: { mimeType: "image/png", data } }] },
            },
          ],
        }
      : { data: [{ b64_json: data }] };
  it(`${tool} sends one isolated 16:9 request and returns a validated gallery image`, async () => {
    const original = readFileSync(path);
    const png = await getSharp(
      undefined,
      undefined,
    )(image)
      .resize(1536, 864, { fit: "fill" })
      .png()
      .toBuffer();
    const calls = offline(tool, () => Response.json(response(png.toString("base64"))));
    const item = await submit(tool);
    expect(calls).toHaveBeenCalledTimes(2);
    const sent = calls.mock.calls[1];
    if (!sent) throw new Error("Expected generation POST");
    const [url, init] = sent;
    expect(url).toBe(
      gemini
        ? `https://generativelanguage.googleapis.com/v1beta/models/${models[tool]}:generateContent`
        : "https://api.openai.com/v1/images/generations",
    );
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(new Headers(init.headers).get(gemini ? "x-goog-api-key" : "authorization")).toBe(
      gemini ? "secret-fixture" : "Bearer secret-fixture",
    );
    expect(JSON.parse(String(init.body))).toEqual(
      gemini
        ? {
            contents: [
              { parts: [{ text: "Paint a picture, 1920x1080 pixels.\nSubject: Original" }] },
            ],
            generationConfig: {
              candidateCount: 1,
              responseModalities: ["IMAGE"],
              imageConfig: { aspectRatio: "16:9" },
            },
          }
        : {
            model: models[tool],
            prompt: "Original",
            size: "1536x864",
            n: 1,
            quality: "medium",
            output_format: "png",
          },
    );
    const items = await candidates(ws.root, target);
    expect(items).toMatchObject([
      {
        id: item.id,
        width: 1536,
        height: 864,
        missing: false,
        generation: { tool, model: models[tool] },
      },
    ]);
    expect(JSON.stringify(items)).not.toContain("secret-fixture");
    expect(readFileSync(path)).toEqual(original);
  });
  it(`${tool} refuses missing credentials and unsupported models without network activity`, async () => {
    const calls = offline(tool, () => {
      throw new Error("unexpected fetch");
    });
    vi.stubEnv(`${tool.toUpperCase()}_API_KEY`, "");
    expect((await capability(tool, true)).note).toMatch(/Missing API key/);
    await expect(submit(tool)).rejects.toThrow(/Verify/);
    vi.stubEnv(`${tool.toUpperCase()}_API_KEY`, "secret-fixture");
    vi.stubEnv(`ARTDESIGN_${tool.toUpperCase()}_MODEL`, "chat-only");
    expect((await capability(tool, true)).note).toMatch(/Unsupported/);
    await expect(submit(tool)).rejects.toThrow(/Verify/);
    expect(calls).not.toHaveBeenCalled();
  });
  it.each([
    [403, /access/],
    [429, /quota/],
    [400, /rejected/],
    [500, /unavailable/],
    [200, /Expected one/],
  ] as const)(
    `${tool} handles HTTP %i without leaking provider details or retrying`,
    async (status, pattern) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const calls = offline(tool, () => Response.json({ error: "secret-fixture" }, { status }));
      const result = submit(tool);
      await expect(result).rejects.toThrow(pattern);
      await expect(result).rejects.not.toThrow(/secret-fixture/);
      expect(JSON.stringify(log.mock.calls)).not.toContain("secret-fixture");
      expect(calls).toHaveBeenCalledTimes(2);
      expect((await state()).status).toBe("uncertain");
      expect(await candidates(ws.root, target)).toEqual([]);
    },
  );
  it.each(["!", image.toString("base64"), "bm90IGFuIGltYWdl"])(
    `${tool} refuses malformed or wrong-shaped content, case %#`,
    async (data) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      offline(tool, () => Response.json(response(data)));
      await expect(submit(tool)).rejects.toThrow(/Expected one/);
      expect(await candidates(ws.root, target)).toEqual([]);
    },
  );
}

it("sends a provider the brief alone: nothing from the board goes with it", async () => {
  const sim = simulated();
  const source = {
    url: "http://gamefoundry.test",
    fetch: (input: unknown, init?: RequestInit) => sim.handle(new Request(String(input), init)),
  };
  for (const ref of [
    { from: "library", id: 1 },
    { from: "library", id: 2 },
  ] as const)
    await pinToBoard(ws.root, ws.config, target, ref, false, (job) => job(), source);
  const render = vi.fn<Renderer>(async () => image);
  await run(await request(), render);
  const [sent] = render.mock.calls[0] ?? [];
  expect(Object.keys(sent ?? {}).sort()).toEqual([
    "brief",
    "cost",
    "id",
    "model",
    "pack",
    "pictureKind",
    "revision",
    "row",
    "tool",
  ]);
  expect(sent?.brief).toBe("Original");
  // Nor does what T3 is told about the piece.
  await pin(await pair());
  expect(JSON.stringify(await creativeContext(ws.root, thread, ws.config))).not.toMatch(/library/i);
});
