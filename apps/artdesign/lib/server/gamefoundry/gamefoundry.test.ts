// The contract with GameFoundry, checked against answers recorded from a live 0.2.0 service with
// read-only requests on 2026-12-23. Their shape is real. Names, words and links are replaced: the
// library is private and this repository is not. `health-0.1.json` is not a recording: it follows
// the published 0.1.0 source.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "./contract.ts";
import { gamefoundryStatus } from "./health.ts";
import type { Source } from "./request.ts";

const recorded = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));
const ORIGIN = "http://gamefoundry.test:8000";

type Reply = (url: URL) => Response | Promise<Response>;
/** A GameFoundry that gives one answer, and remembers what it was asked and how. */
function serving(reply: Reply) {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  const source: Source = {
    url: ORIGIN,
    fetch: async (input, init) => {
      asked.push({ url: String(input), init });
      return reply(new URL(String(input)));
    },
  };
  return { source, asked };
}
const answering = (body: unknown) => serving(() => Response.json(body)).source;

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Path = (string | number)[];
const CONTRACT: [name: string, read: (source: Source) => Promise<unknown>, needs: Path[]][] = [
  [
    "art-search",
    (s) => api.searchArt({ kind: "image" }, s),
    [
      ["total"],
      ["hasMore"],
      ["items"],
      ["items", 0, "id"],
      ["items", 0, "previewUrls"],
      ["items", 0, "files", 0, "cached"],
      ["items", 0, "attribution", "creditLine"],
    ],
  ],
  [
    "art-item",
    (s) => api.artItem(1, s),
    [
      ["title"],
      ["modality"],
      ["description"],
      ["tags"],
      ["files"],
      ["files", 0, "name"],
      ["files", 0, "mediaType"],
      ["attribution"],
      ["attribution", "required"],
      ["attribution", "author"],
      ["attribution", "licenses"],
      ["attribution", "sourceUrl"],
    ],
  ],
  [
    "collections",
    (s) => api.referenceCollections(s),
    [["collections"], ["collections", 0, "name"], ["collections", 0, "itemsCount"]],
  ],
  [
    "reference-search",
    (s) => api.searchReferences({}, s),
    [
      ["total"],
      ["hasMore"],
      ["items", 0, "id"],
      ["items", 0, "title"],
      ["items", 0, "collection"],
      ["items", 0, "modality"],
      ["items", 0, "path"],
      ["items", 0, "tags"],
      ["items", 0, "summary"],
    ],
  ],
  [
    "reference-item",
    (s) => api.referenceItem(1, 0, s),
    [["content"], ["offsetChars"], ["totalChars"], ["hasMoreText"]],
  ],
  [
    "concepts",
    (s) => api.concepts(s),
    [
      ["items"],
      ["items", 0, "id"],
      ["items", 0, "subject"],
      ["items", 0, "turnCount"],
      ["items", 0, "updatedAt"],
    ],
  ],
  [
    "concept",
    (s) => api.concept("concept-1", s),
    [
      ["id"],
      ["initialPrompt"],
      ["brief", "subject"],
      ["brief", "traits"],
      ["brief", "mood"],
      ["brief", "palette"],
      ["brief", "audioFeel"],
      ["brief", "styleNotes"],
      ["brief", "negativeNotes"],
      ["turns", 0, "input"],
      ["turns", 0, "timestamp"],
      ["pinnedIds"],
      ["rejectedIds"],
      ["modelUsed"],
      ["candidates"],
    ],
  ],
  [
    "concept-sample",
    (s) => api.conceptHandoff("concept-1", s),
    [
      ["schemaVersion"],
      ["sessionId"],
      ["brief"],
      ["prompts", "imagePrompt"],
      ["prompts", "negativePrompt"],
      ["prompts", "audioPrompt"],
      ["references"],
    ],
  ],
];

const without = (body: unknown, path: Path): unknown => {
  const copy = structuredClone(body) as Record<string | number, unknown>;
  const last = path.at(-1) as string | number;
  const parent = path
    .slice(0, -1)
    .reduce((value, key) => value[key] as Record<string | number, unknown>, copy);
  expect(parent).toHaveProperty([last]);
  delete parent[last];
  return copy;
};

describe("the contract", () => {
  for (const [name, read, needs] of CONTRACT) {
    it(`reads ${name} as recorded`, async () => {
      expect(await read(answering(recorded(name)))).toMatchSnapshot();
    });
    it.each(needs.map((path) => [path.join("."), path] as const))(
      `fails by name when ${name} loses %s`,
      async (_, path) => {
        await expect(read(answering(without(recorded(name), path)))).rejects.toMatchObject({
          code: "GF_AI_RESPONSE",
          message: expect.stringContaining(String(path.at(-1))),
        });
      },
    );
  }

  it("keeps the service's own paths and addresses to itself", async () => {
    for (const [name, read] of CONTRACT) {
      const text = JSON.stringify(await read(answering(recorded(name))));
      expect(text).not.toMatch(/\/data\/|streamUrl|host\.docker/);
    }
  });

  it("offers previews from the catalog's own site only", async () => {
    const body = recorded("art-item");
    const good = "https://opengameart.org/sites/default/files/a.png";
    body.previewUrls = [
      good,
      "http://opengameart.org/a.png",
      "https://opengameart.org.evil.example/a.png",
      "javascript:alert(1)",
      "not a link",
    ];
    expect((await api.artItem(1, answering(body))).previews).toEqual([good]);
  });

  it("gives a credit no link that could run a script", async () => {
    const body = recorded("art-item");
    body.attribution.sourceUrl = "javascript:alert(1)";
    expect((await api.artItem(1, answering(body))).credit).not.toHaveProperty("page");
  });

  it("reads the pieces pinned to a concept", async () => {
    const body = { ...recorded("concept-sample"), references: [recorded("art-item")] };
    const { pinned } = await api.conceptHandoff("concept-1", answering(body));
    expect(pinned.map((item) => item.id)).toEqual([1]);
  });

  it("refuses a handoff in a format it does not know", async () => {
    const body = { ...recorded("concept-sample"), schemaVersion: "gamefoundry.sample.v2" };
    await expect(api.conceptHandoff("concept-1", answering(body))).rejects.toThrow("sample.v2");
  });
});

describe("the request", () => {
  it("asks only the configured origin, reads only, and refuses redirects", async () => {
    const { source, asked } = serving(() => Response.json(recorded("art-search")));
    await api.searchArt({ q: "a & b", kind: "audio", offset: 20 }, source);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe(`${ORIGIN}/api/art/search?q=a+%26+b&type=audio&limit=20&offset=20`);
    expect(asked[0]?.init).toMatchObject({ redirect: "error" });
    expect(asked[0]?.init?.method).toBeUndefined();
  });

  it("really does refuse a redirect", async () => {
    let followed = false;
    const server = createServer((request, response) => {
      if (request.url === "/elsewhere") followed = true;
      response.writeHead(302, { location: "/elsewhere" }).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await expect(api.concepts({ url })).rejects.toMatchObject({ code: "GF_AI_OFFLINE" });
      expect(followed).toBe(false);
    } finally {
      server.close();
    }
  });

  it.each(["../secrets.png", "a/../../b.png", "a//b.png", "a\\b.png", "./a.png"])(
    "never sends the path %s",
    async (path) => {
      const { source, asked } = serving(() => new Response("x"));
      await expect(api.referenceFile(path, source)).rejects.toMatchObject({
        code: "GF_BAD_REQUEST",
      });
      expect(asked).toEqual([]);
    },
  );

  it("sends pictures and sounds with its own type, and nothing else", async () => {
    const { source, asked } = serving(
      () => new Response("bytes", { headers: { "content-type": "text/html" } }),
    );
    const found = await api.referenceFile("study-a/big tower#1.jpg", source);
    expect(found.type).toBe("image/jpeg");
    expect(asked[0]?.url).toBe(`${ORIGIN}/api/references/files/study-a/big%20tower%231.jpg`);
    await expect(api.artFile(1, "tower.svg", source)).rejects.toMatchObject({
      code: "GF_BAD_REQUEST",
    });
    await expect(api.artItem(1.5, source)).rejects.toMatchObject({ code: "GF_BAD_REQUEST" });
    expect(asked).toHaveLength(1);
  });

  it("stops reading an answer that never ends", async () => {
    let sent = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const { source } = serving(() => new Response(endless));
    await expect(api.concepts(source)).rejects.toThrow("larger than 4 MB");
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(10);
  });

  it("says what went wrong: stopped, missing, busy, failed or not JSON", async () => {
    const read = (reply: Reply) => api.artItem(1, serving(reply).source);
    const refuse = () => {
      throw new TypeError("fetch failed");
    };
    await expect(read(refuse)).rejects.toMatchObject({ code: "GF_AI_OFFLINE" });
    await expect(read(() => new Response("", { status: 503 }))).rejects.toMatchObject({
      code: "GF_AI_OFFLINE",
    });
    await expect(read(() => new Response("", { status: 404 }))).rejects.toThrow("has no");
    await expect(read(() => new Response("", { status: 500 }))).rejects.toThrow("answered 500");
    await expect(read(() => new Response("<html>"))).rejects.toThrow("not JSON");
  });

  it("says a slow answer is slow, not that GameFoundry is stopped", async () => {
    const { source } = serving(() => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    await expect(api.artItem(1, source)).rejects.toMatchObject({
      code: "GF_AI_OFFLINE",
      message: "GameFoundry did not finish /api/art/assets/1 within 15 seconds.",
    });
  });

  it.each([
    ["before it answers", false],
    ["half way through an answer", true],
  ])("gives up on a service that hangs %s", async (_, begins) => {
    const server = createServer((_request, response) => {
      if (begins)
        response.writeHead(200, { "content-type": "application/json" }).write('{"items":');
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await expect(api.concepts({ url, timeoutMs: 100 })).rejects.toMatchObject({
        code: "GF_AI_OFFLINE",
        message: "GameFoundry did not finish /api/concepts within 0.1 seconds.",
      });
      const status = await gamefoundryStatus({ url, timeoutMs: 100 });
      expect(status.answering).toBe(false);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("gives every request a time limit", async () => {
    const { source, asked } = serving(() => new Response("x"));
    const limits = vi.spyOn(AbortSignal, "timeout");
    await api.referenceFile("study-a/a.png", source);
    await api.conceptHandoff("concept-1", source).catch(() => undefined);
    await api.concepts(source).catch(() => undefined);
    expect(limits.mock.calls.flat()).toEqual([60_000, 120_000, 15_000]);
    expect(asked.every(({ init }) => init?.signal instanceof AbortSignal)).toBe(true);
  });

  it("refuses an address that is not http", async () => {
    vi.stubEnv("GAMEFOUNDRY_URL", "file:///etc");
    await expect(api.concepts()).rejects.toMatchObject({ code: "GF_AI_OFFLINE" });
  });
});

describe("what GameFoundry can do right now", () => {
  const status = (health: unknown, concepts: unknown = recorded("concepts")) =>
    gamefoundryStatus(
      serving((url) => Response.json(url.pathname === "/health" ? health : concepts)).source,
    );

  it("has art, references and concepts ready while no language model is installed", async () => {
    expect(await status(recorded("health"))).toEqual({
      answering: true,
      version: "0.2.0",
      capabilities: {
        art: { state: "ready", note: "Search works. No catalog files are downloaded yet." },
        references: { state: "ready" },
        concepts: { state: "ready" },
        writing: { state: "off", why: "No language model is installed." },
      },
    });
    expect(errors).not.toHaveBeenCalled();
  });

  it("has writing ready once a model is there", async () => {
    const health = recorded("health");
    health.modelHost.models = ["a-model"];
    expect((await status(health)).capabilities.writing).toEqual({ state: "ready" });
  });

  it("reads the older version, which has no reference library", async () => {
    const { capabilities, version } = await status(recorded("health-0.1"));
    expect(version).toBeUndefined();
    expect(capabilities).toMatchObject({
      art: { state: "ready" },
      references: { state: "off" },
      concepts: { state: "ready" },
      writing: { state: "off", why: "The language model is not running." },
    });
  });

  it("keeps one broken part from taking the others down", async () => {
    const health = recorded("health");
    health.references = { ready: "yes" };
    const { capabilities } = await status(health, { items: [{}] });
    expect(capabilities.references).toMatchObject({
      state: "unusable",
      why: "The reference library sent an answer ArtDesign cannot use.",
    });
    expect(capabilities.concepts.state).toBe("unusable");
    expect(capabilities.art.state).toBe("ready");
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("references.ready"));
  });

  const PARTS = [
    ["art", "gameart"],
    ["references", "references"],
    ["writing", "modelHost"],
  ] as const;
  it.each(PARTS)("judges %s by itself: broken, switched off or absent", async (name, field) => {
    const flag = name === "writing" ? "available" : "ready";
    const others = (found: Awaited<ReturnType<typeof status>>) =>
      Object.entries(found.capabilities)
        .filter(([key]) => key !== name && key !== "writing")
        .every(([, item]) => item.state === "ready");
    const reason = "no route to http://inside.example/v1 for /data/x.db";
    for (const [value, state] of [
      [{ [flag]: "yes" }, "unusable"],
      [{ [flag]: false, reason }, "off"],
      [undefined, "off"],
    ] as const) {
      const found = await status({ ...recorded("health"), [field]: value });
      expect(found.capabilities[name].state).toBe(state);
      expect(others(found)).toBe(true);
      expect(JSON.stringify(found)).not.toMatch(/inside\.example|\/data\//);
    }
  });

  it.each([
    [404, "off"],
    [503, "off"],
    [500, "unusable"],
  ])("judges the Concept Lab by itself when it answers %s", async (code, state) => {
    const { source } = serving((url) =>
      url.pathname === "/health"
        ? Response.json(recorded("health"))
        : new Response("", { status: code }),
    );
    const { capabilities } = await gamefoundryStatus(source);
    expect(capabilities.concepts.state).toBe(state);
    expect(JSON.stringify(capabilities)).not.toContain("/api/");
    expect(capabilities.art.state).toBe("ready");
  });

  it("does not fall over a version that is not text", async () => {
    const found = await status({ ...recorded("health"), version: 2 });
    expect(found.capabilities.art.state).toBe("unusable");
  });

  it("is quietly off when GameFoundry is stopped", async () => {
    const { source } = serving(() => {
      throw new TypeError("fetch failed");
    });
    const found = await gamefoundryStatus(source);
    expect(found.answering).toBe(false);
    expect(Object.values(found.capabilities).map((item) => item.state)).toEqual(
      Array(4).fill("off"),
    );
    expect(errors).not.toHaveBeenCalled();
  });

  it("does not take another program on that port for GameFoundry", async () => {
    const found = await status({ ok: true });
    expect(found.capabilities.art).toMatchObject({ state: "unusable" });
    expect(found.capabilities.concepts).toMatchObject({ state: "unusable" });
  });
});
