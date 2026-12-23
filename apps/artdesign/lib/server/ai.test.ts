// The optional local AI helper against a mocked OpenAI-compatible server, and its offline
// fallback: no server means `available: false`, a debug line and no error.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as aiGet, POST as aiPost } from "../../app/api/ai/route.ts";
import { GfError } from "../errors.ts";
import { basePackJson } from "../fixtures.ts";
import {
  aiStatus,
  askJson,
  brainstormVariants,
  draftPrompt,
  type Fetch,
  identifyDrop,
  parseJsonAnswer,
} from "./ai.ts";
import type { AiConfig } from "./config.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const config: AiConfig = {
  url: "http://ai.test/v1",
  healthTimeoutMs: 500,
  timeoutMs: 2000,
};

let packs: TestPacks;
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  packs = makeTestPacks();
  // A profile, a beat binding and an art direction for the prompt context.
  const base = basePackJson() as Record<string, unknown> & {
    characters: { sage: Record<string, unknown> };
  };
  base.characters.sage.profile = { race: "elf", attire: "grey robes" };
  base.beats = [
    {
      id: "arrive-portrait",
      beat: "space.arrive",
      scope: {},
      pool: { refs: ["sage-portrait"] },
    },
  ];
  packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(base));
  packs.write(
    "src/bloodtower-pack-base/gamefoundry.json",
    JSON.stringify({ version: 1, artDirection: "ink and watercolour, muted greens" }),
  );
  errors = vi.spyOn(console, "error");
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => {
  packs.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Call = { url: string; body: Record<string, unknown> };

/** A fake OpenAI-compatible server that answers every chat with `answer`. */
function server(answer: unknown, models: string[] = ["qwen3"]) {
  const calls: Call[] = [];
  const fetch: Fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/models")) return Response.json({ data: models.map((id) => ({ id })) });
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    const content = typeof answer === "string" ? answer : JSON.stringify(answer);
    return Response.json({ choices: [{ message: { role: "assistant", content } }] });
  });
  return { fetch, calls };
}

const offline: Fetch = async () => {
  throw new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:11434");
};

const codeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return undefined;
};

const userText = (call: Call | undefined): string => {
  const messages = call?.body.messages as Array<{ role: string; content: unknown }>;
  const content = messages.find((message) => message.role === "user")?.content;
  if (typeof content === "string") return content;
  return (content as Array<{ type: string; text?: string }>)
    .map((part) => part.text ?? "")
    .join("\n");
};

describe("aiStatus", () => {
  it("is available with the server's first model, or the configured one", async () => {
    const { fetch } = server({}, ["llama3", "qwen3"]);
    expect(await aiStatus(config, fetch)).toEqual({
      available: true,
      url: config.url,
      model: "llama3",
      models: ["llama3", "qwen3"],
    });
    expect((await aiStatus({ ...config, model: "qwen3" }, fetch)).available).toBe(true);
    expect(await aiStatus(config, fetch, "picked")).toMatchObject({ model: "picked" });
  });

  it("degrades cleanly with no server: unavailable, no error logged", async () => {
    const status = await aiStatus(config, offline);
    expect(status.available).toBe(false);
    if (status.available) throw new Error("available");
    expect(status.reason).toContain("ECONNREFUSED");
    expect(errors).not.toHaveBeenCalled();
  });

  it("is unavailable when the server answers an error or lists no models", async () => {
    const down: Fetch = async () => new Response("nope", { status: 404 });
    expect((await aiStatus(config, down)).available).toBe(false);
    expect((await aiStatus(config, server({}, []).fetch)).available).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("askJson", () => {
  it("reads the JSON object out of a fenced answer", () => {
    expect(parseJsonAnswer('Sure!\n```json\n{"prompt": "x"}\n```')).toEqual({ prompt: "x" });
  });

  it("is GF_AI_OFFLINE with no server and GF_AI_RESPONSE for a bad answer", async () => {
    const messages = [{ role: "user" as const, content: "hi" }];
    expect(await codeOf(() => askJson(config, messages, { fetch: offline }))).toBe("GF_AI_OFFLINE");
    expect(
      await codeOf(() => askJson(config, messages, { fetch: server("no json here").fetch })),
    ).toBe("GF_AI_RESPONSE");
    const broken: Fetch = async (url) =>
      url.endsWith("/models")
        ? Response.json({ data: [{ id: "m" }] })
        : new Response("overloaded", { status: 500 });
    expect(await codeOf(() => askJson(config, messages, { fetch: broken }))).toBe("GF_AI_RESPONSE");
  });
});

describe("draftPrompt", () => {
  it("combines profile, art direction, beat context and mood into an image prompt", async () => {
    const before = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
    const ws = await openWorkspace(packs.config, "base");
    const { fetch, calls } = server({ prompt: "An elf sage in grey robes, angry, ink wash." });
    const draft = await draftPrompt(config, ws, "assets:sage-portrait", "angry", { fetch });
    expect(draft).toMatchObject({
      target: "image",
      prompt: "An elf sage in grey robes, angry, ink wash.",
    });
    const sent = userText(calls[0]);
    expect(sent).toContain("race: elf");
    expect(sent).toContain("attire: grey robes");
    expect(sent).toContain("Art direction: ink and watercolour, muted greens");
    expect(sent).toContain("space.arrive: A party token lands on a board space");
    expect(sent).toContain("Target mood: angry.");
    expect(calls[0]?.body.model).toBe("qwen3");
    // A suggestion only: nothing is written.
    expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(before);
  });

  it("drafts a TTS delivery style for a voice line and refuses a caption", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const { fetch } = server({ prompt: "Low, slow, weary." });
    expect((await draftPrompt(config, ws, "assets:hall-voice", undefined, { fetch })).target).toBe(
      "voice",
    );
    expect(
      await codeOf(() => draftPrompt(config, ws, "assets:hall-line", undefined, { fetch })),
    ).toBe("GF_NOT_EDITABLE");
  });
});

describe("identifyDrop", () => {
  it("cleans the suggestion: valid unique id, allowed kind, known character, capped tags", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const { fetch, calls } = server({
      id: "sage-portrait",
      kind: "music",
      character: "nobody",
      mood: "Angry",
      tags: ["a", "b", "c", "d", "e", "f", "g"],
      caption: "The sage, scowling.",
    });
    const suggestion = await identifyDrop(
      config,
      ws,
      { name: "Sage Angry.png", type: "image/png", size: 100, image: "data:image/png;base64,AA" },
      { fetch },
    );
    expect(suggestion).toEqual({
      id: "sage-portrait-2",
      kind: "image",
      mood: "angry",
      tags: ["a", "b", "c", "d", "e", "f"],
      caption: "The sage, scowling.",
    });
    const messages = (calls[0]?.body.messages ?? []) as Array<{ content: unknown }>;
    const content = messages[1]?.content;
    expect(content).toContainEqual({
      type: "image_url",
      image_url: { url: "data:image/png;base64,AA" },
    });
  });

  it("keeps a known character and falls back to the file name for a bad id", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const { fetch } = server({ id: "!!!", kind: "sfx", character: "guard", tags: [] });
    expect(
      await identifyDrop(
        config,
        ws,
        { name: "Door Slam.ogg", type: "audio/ogg", size: 9 },
        { fetch },
      ),
    ).toEqual({ id: "door-slam", kind: "sfx", character: "guard", tags: [] });
  });

  it("refuses a file that is not an image or audio", async () => {
    const ws = await openWorkspace(packs.config, "base");
    expect(
      await codeOf(() =>
        identifyDrop(
          config,
          ws,
          { name: "notes.txt", type: "text/plain", size: 1 },
          { fetch: server({}).fetch },
        ),
      ),
    ).toBe("GF_DROP_INVALID");
  });
});

describe("brainstormVariants", () => {
  it("suggests variants of the pool's kind with unique ids", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const { fetch, calls } = server({
      variants: [
        { id: "hall-line", text: "Well met." },
        { id: "greetings-2", text: "Hail, traveller." },
        { id: "empty-one" },
      ],
    });
    const ideas = await brainstormVariants(config, ws, "assets:greetings", 3, { fetch });
    expect(ideas).toEqual([
      { id: "hall-line-2", kind: "caption", text: "Well met." },
      { id: "greetings-2", kind: "caption", text: "Hail, traveller." },
    ]);
    expect(userText(calls[0])).toContain("hall-line: Welcome.");
  });

  it("refuses a row that is not a pool", async () => {
    const ws = await openWorkspace(packs.config, "base");
    expect(
      await codeOf(() =>
        brainstormVariants(config, ws, "assets:hall-line", 2, { fetch: server({}).fetch }),
      ),
    ).toBe("GF_NOT_EDITABLE");
  });
});

describe("Gamefoundry game-art presets", () => {
  const models = ["qwen3", "gameart-vision", "gameart-prompt"];

  it("answers text tasks with gameart-prompt and dropped pictures with gameart-vision", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const text = server({ prompt: "An elf sage." }, models);
    await draftPrompt(config, ws, "assets:sage-portrait", undefined, { fetch: text.fetch });
    expect(text.calls[0]?.body.model).toBe("gameart-prompt");
    expect((await aiStatus(config, text.fetch)).available).toBe(true);

    const vision = server({ id: "x", kind: "image", tags: [] }, models);
    await identifyDrop(
      config,
      ws,
      { name: "x.png", type: "image/png", size: 1, image: "data:image/png;base64,AA" },
      { fetch: vision.fetch },
    );
    expect(vision.calls[0]?.body.model).toBe("gameart-vision");
    // Without a picture the vision preset is not needed.
    const audio = server({ id: "y", kind: "sfx", tags: [] }, models);
    await identifyDrop(
      config,
      ws,
      { name: "y.ogg", type: "audio/ogg", size: 1 },
      { fetch: audio.fetch },
    );
    expect(audio.calls[0]?.body.model).toBe("gameart-prompt");
  });

  it("lets the author's model choice win over a preset, and falls back to the first model", async () => {
    const ws = await openWorkspace(packs.config, "base");
    const picked = server({ prompt: "p" }, models);
    await draftPrompt(config, ws, "assets:sage-portrait", undefined, {
      fetch: picked.fetch,
      model: "qwen3",
    });
    expect(picked.calls[0]?.body.model).toBe("qwen3");
    const plain = server({ prompt: "p" }, ["llama3"]);
    await draftPrompt(config, ws, "assets:sage-portrait", undefined, { fetch: plain.fetch });
    expect(plain.calls[0]?.body.model).toBe("llama3");
  });
});

describe("AI route with no local server", () => {
  it("stays silent with Gamefoundry stopped: off, a /v1 URL from GAMEFOUNDRY_URL, no error", async () => {
    vi.stubEnv("ARTDESIGN_AI_URL", "");
    vi.stubEnv("GAMEFOUNDRY_URL", "http://127.0.0.1:9");
    const response = await aiGet(new Request("http://artdesign.test/api/ai"));
    expect(await response.json()).toMatchObject({ available: false, url: "http://127.0.0.1:9/v1" });
    expect(errors).not.toHaveBeenCalled();
  });

  it("GET reports available: false with zero errors", async () => {
    vi.stubEnv("ARTDESIGN_AI_URL", "http://127.0.0.1:9/v1");
    const response = await aiGet(new Request("http://artdesign.test/api/ai"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ available: false, url: "http://127.0.0.1:9/v1" });
    expect(errors).not.toHaveBeenCalled();
  });

  it("POST answers GF_AI_OFFLINE with its code", async () => {
    vi.stubEnv("ARTDESIGN_PACKS_ROOT", packs.config.packsRoot);
    vi.stubEnv("ARTDESIGN_AI_URL", "http://127.0.0.1:9/v1");
    errors.mockImplementation(() => {});
    const response = await aiPost(
      new Request("http://artdesign.test/api/ai", {
        method: "POST",
        body: JSON.stringify({ pack: "base", task: "prompt", row: "assets:sage-portrait" }),
      }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("GF_AI_OFFLINE");
  });
});
