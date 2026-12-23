// A SIMULATED GameFoundry for the tests, never used by the app. It answers in the shapes recorded in
// `fixtures/`, and follows the published 0.2.0 contract for the requests that change something. Its
// pictures are drawn here: nothing in it comes from the real catalog or library.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";

// biome-ignore lint/suspicious/noExplicitAny: recorded JSON, reshaped freely
type Json = Record<string, any>;

const recorded = (name: string): Json =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));

/** A picture with enough in it to be told from any other. */
export function drawn(seed: number, width = 640, height = 360): Promise<Buffer> {
  const hue = (n: number) => `hsl(${(seed * 97 + n * 60) % 360} 60% ${25 + n * 12}%)`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 640 360"><rect width="640" height="360" fill="${hue(0)}"/><circle cx="${(seed * 131) % 640}" cy="120" r="90" fill="${hue(3)}"/><rect x="${(seed * 53) % 500}" y="190" width="150" height="170" fill="${hue(1)}"/></svg>`;
  return getSharp(undefined, undefined)(Buffer.from(svg)).png().toBuffer();
}

/** A short recording, told from the others by its samples. */
export function played(seed: number): Buffer {
  const bytes = Buffer.alloc(44 + 16_000);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(16_000, 40);
  for (let i = 0; i < 8000; i++)
    bytes.writeInt16LE(Math.round(Math.sin(i * seed * 0.01) * 9000), 44 + i * 2);
  return bytes;
}

export type Simulated = {
  handle: (request: Request) => Promise<Response>;
  /** Every request, as "METHOD /path". */
  asked: string[];
  /** Whether a language model is installed. */
  model: boolean;
  /** Why the installed model gives no answer: too slow for GameFoundry, or not to be reached. */
  fails: "slow" | "unreachable" | null;
  /** Lose the answer to the next request that changes something, after it was carried out. */
  dropNext: boolean;
  sessions: Map<string, Json>;
};

export function simulated(): Simulated {
  const downloaded = new Set<number>();
  const sim: Simulated = {
    handle,
    asked: [],
    model: false,
    fails: null,
    dropNext: false,
    sessions: new Map(),
  };
  const art = (id: number): Json => {
    const item = structuredClone(recorded("art-item"));
    item.id = id;
    item.title = `Open piece ${id}`;
    item.attribution.creditLine = `"Open piece ${id}" by A. Maker (CC-BY 3.0)`;
    item.files[0].name = `piece-${id}.${id === 4 ? "wav" : "png"}`;
    item.files[0].cached = downloaded.has(id);
    item.previewUrls = id === 3 ? [] : item.previewUrls;
    return item;
  };
  const kinds: [string, string][] = [
    ["png", "image"],
    ["md", "document"],
    ["psd", "image"],
    ["wav", "audio"],
  ];
  const reference = (id: number): Json => {
    const [ext, modality] = kinds[id - 1] ?? ["png", "image"];
    return {
      ...structuredClone(recorded("reference-item")),
      id,
      title: `Library page ${id}`,
      path: `study-a/items/page-${id}.${ext}`,
      modality,
      summary: `What library page ${id} is about.`,
      content: `The opening of library page ${id}.`,
    };
  };
  const thinks = () => sim.model && sim.fails === null;
  // Both reasons as the real 0.2.0 words them.
  const why = (none: string) =>
    thinks()
      ? null
      : sim.model && sim.fails === "slow"
        ? "Timed out waiting for model host at http://models.example/v1"
        : none;
  const page = (items: Json[]) => ({ total: items.length, hasMore: false, items });
  const turn = (session: Json, input: string) => {
    session.turns.push({
      turn: session.turns.length + 1,
      kind: session.turns.length === 0 ? "initial" : "refinement",
      input,
      modelUsed: thinks(),
      fallbackReason: why("Unable to reach model host"),
      timestamp: new Date(0).toISOString(),
    });
    session.modelUsed = thinks();
    session.fallbackReason = why("Unable to reach model host");
    session.brief.traits.push(input);
    session.brief.mood = ["quiet dread"];
    session.brief.negativeNotes = ["lettering"];
    session.candidates = [art(1), art(2)];
    return session;
  };

  async function handle(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const path = decodeURIComponent(pathname);
    sim.asked.push(`${request.method} ${path}`);
    const missing = () => Response.json({ detail: "not found" }, { status: 404 });
    const png = async (bytes: Promise<Buffer>) =>
      new Response(new Uint8Array(await bytes), { headers: { "content-type": "image/png" } });
    const wav = (seed: number) =>
      new Response(new Uint8Array(played(seed)), { headers: { "content-type": "audio/wav" } });
    const body: Json = request.method === "GET" ? {} : ((await request.json()) as Json);
    if (path === "/health") {
      const health = recorded("health");
      health.modelHost = sim.model
        ? { available: true, url: "http://models.example/v1", models: ["example"] }
        : { available: true, url: "http://models.example/v1", models: [] };
      return Response.json(health);
    }
    if (path === "/api/references/search") {
      const q = searchParams.get("q") ?? "";
      const kind = searchParams.get("modality");
      const found = [1, 2, 3, 4]
        .map(reference)
        .filter(({ modality }) => !kind || modality === kind);
      return Response.json(page(q === "nothing" ? [] : found));
    }
    if (path === "/api/art/search") {
      const ids = searchParams.get("type") === "audio" ? [4] : [1, 2, 3];
      return Response.json(page(ids.map(art)));
    }
    let match = path.match(/^\/api\/references\/items\/(\d+)$/);
    if (match) return Response.json(reference(Number(match[1])));
    match = path.match(/^\/api\/references\/files\/study-a\/items\/page-(\d+)\.png$/);
    if (match) return png(drawn(100 + Number(match[1])));
    if (path === "/api/references/files/study-a/items/page-4.wav") return wav(104);
    match = path.match(/^\/api\/art\/assets\/(\d+)(\/.*)?$/);
    if (match) {
      const id = Number(match[1]);
      if (!match[2]) return Response.json(art(id));
      if (match[2] === "/cache" && request.method === "POST") {
        // Piece 3 stands for one whose site no longer has the file.
        if (id !== 3) downloaded.add(id);
        return Response.json({ assetId: id, cachedFilesCount: id === 3 ? 0 : 1 });
      }
      if (!downloaded.has(id)) return missing();
      return id === 4 ? wav(id) : png(drawn(id));
    }
    if (path.startsWith("/api/concepts") || path.startsWith("/api/projects")) {
      const answer = path.startsWith("/api/concepts")
        ? concepts(path, body, request.method)
        : project(path, body, request.method);
      if (request.method === "GET" || !sim.dropNext) return answer;
      sim.dropNext = false;
      return Response.json({ detail: "interrupted" }, { status: 503 });
    }
    return missing();
  }

  function concepts(path: string, body: Json, method: string): Response {
    if (path === "/api/concepts") {
      if (method === "GET") {
        const items = [...sim.sessions.values()].reverse().map((session) => ({
          id: session.id,
          subject: session.brief.subject,
          turnCount: session.turns.length,
          updatedAt: session.updatedAt,
        }));
        return Response.json({ items, total: items.length });
      }
      const session = structuredClone(recorded("concept"));
      session.id = `concept-${sim.sessions.size + 1}`;
      session.initialPrompt = body.prompt;
      session.brief = { ...session.brief, subject: body.prompt, traits: [], styleNotes: [] };
      session.turns = [];
      sim.sessions.set(session.id, turn(session, body.prompt));
      return Response.json(session, { status: 201 });
    }
    const [, id = "", rest] = path.match(/^\/api\/concepts\/([^/]+)(?:\/(.+))?$/) ?? [];
    const session = sim.sessions.get(id);
    if (!session) return Response.json({ detail: "not found" }, { status: 404 });
    if (rest === "refine") turn(session, body.feedback);
    return Response.json(session);
  }

  const projects = new Map<string, Json>();
  function project(path: string, body: Json, method: string): Response {
    if (path === "/api/projects") {
      if (method === "GET")
        return Response.json({ items: [...projects.values()], total: projects.size });
      const made = {
        id: `project-${projects.size + 1}`,
        name: body.name,
        artDirection: body.artDirection ?? {},
      };
      projects.set(made.id, made);
      return Response.json(made, { status: 201 });
    }
    const [, id = "", rest] = path.match(/^\/api\/projects\/([^/]+)(?:\/(.+))?$/) ?? [];
    const found = projects.get(id);
    if (!found) return Response.json({ detail: "not found" }, { status: 404 });
    if (rest === "art-direction") found.artDirection = body;
    if (rest !== "critique") return Response.json(found);
    return Response.json({
      projectId: id,
      subject: body.subject,
      notes: body.notes,
      citations: [],
      critique: {
        summary: thinks()
          ? "The well and the sack compete."
          : `Heuristic critique for '${body.subject}'.`,
        findings: ["Two things ask to be seen first."],
        recommendations: ["Let the sack fall into shadow."],
        consistency: {},
      },
      modelUsed: thinks(),
      fallbackReason: why("Model host unavailable; used deterministic critique"),
    });
  }
  return sim;
}

/** The same over HTTP, for the browser specs. Resolves to a way to stop it. */
export async function serveSimulated(sim: Simulated, port: number): Promise<() => Promise<void>> {
  const server: Server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
      const answer = await sim.handle(
        new Request(`http://127.0.0.1:${port}${incoming.url}`, {
          method: incoming.method ?? "GET",
          ...(incoming.method !== "GET" ? { body: Buffer.concat(chunks) } : {}),
        }),
      );
      outgoing.writeHead(answer.status, Object.fromEntries(answer.headers));
      outgoing.end(Buffer.from(await answer.arrayBuffer()));
    } catch (error) {
      console.error("[simulated GameFoundry]", error);
      outgoing.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return () =>
    new Promise((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
}
