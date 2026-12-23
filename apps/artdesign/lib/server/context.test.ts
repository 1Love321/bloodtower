import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/workbench/route.ts";
import { storyPackJson } from "../fixtures.ts";
import { creativeContext, scope } from "./context.ts";
import { connection, createLink, pinAsset, visiblePin } from "./pair.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let ws: TestPacks;
beforeEach(() => {
  ws = makeTestPacks();
});
afterEach(() => ws.cleanup());
const origin = "http://localhost:4799";
const watching = { pack: "ruined-keep", row: "assets:bd.egans-end.watching" };
const herald = { pack: "base", row: "assets:sage-portrait" };
async function pair(thread: string) {
  const link = await createLink(ws.root, thread, watching.pack, watching.row, origin);
  const key = link.split("#pair=")[1] ?? "";
  const tab = await connection(ws.root, "pair", key, origin, watching.pack, watching.row);
  if (!tab) throw new Error("No session");
  return tab.session;
}
const read = (thread: string) => creativeContext(ws.root, thread, ws.config);
it("isolates simultaneous conversations and reads only the pinned pack's saved context", async () => {
  const story = storyPackJson();
  const file = join(ws.storyDir, "pack.json");
  writeFileSync(
    file,
    JSON.stringify({
      ...story,
      assets: {
        ...story.assets,
        "pool-line": { type: "atomic", kind: "voice", text: "Mind the gate." },
        "gate-lines": { type: "pool", refs: ["pool-line"] },
        "gate-call": {
          type: "composite",
          layers: { speaker: { character: "guard" }, voice: "gate-lines" },
        },
        greeting: {
          type: "composite",
          layers: { speaker: { character: "sage" }, voice: "hall-line" },
        },
        "bd.egans-end.watching": { type: "atomic", kind: "image", prompt: "Unlit keep" },
      },
    }),
  );
  const before = readFileSync(file);
  const [a, b] = await Promise.all([pair("a"), pair("b")]);
  await expect(read("a")).rejects.toThrow(/Work with T3/);
  await Promise.all([
    pinAsset(ws.root, a, origin, scope(ws.config), watching),
    pinAsset(ws.root, b, origin, scope(ws.config), herald),
  ]);
  const result = await read("a");
  expect(result).toMatchObject({
    ...watching,
    prompt: "Unlit keep",
    story: { name: "The Ruined Keep" },
  });
  expect(result.missing).toContain(watching.row);
  expect(result.dialogue).toContainEqual(
    expect.objectContaining({ text: "Begone.", character: "sage" }),
  );
  expect(result.dialogue).toContainEqual(
    expect.objectContaining({ text: "Mind the gate.", character: "guard", speakers: ["guard"] }),
  );
  expect(result.characters).toContainEqual(expect.objectContaining({ id: "sage" }));
  expect(result.references).toContainEqual(
    expect.objectContaining({ row: herald.row, readOnly: true }),
  );
  expect(await read("b")).toMatchObject({ ...herald, story: null, readOnly: false });
  expect(await visiblePin(ws.root, "b", "other")).toBeNull();
  expect(await visiblePin(ws.root, "b", scope(ws.config))).toEqual(herald);
  await expect(creativeContext(ws.root, "b", { ...ws.config, packsRoot: "other" })).rejects.toThrow(
    /same packs/,
  );
  await connection(ws.root, "disconnect", b, origin, "", "");
  await expect(read("b")).rejects.toThrow();
  await expect(pinAsset(ws.root, b, origin, scope(ws.config), herald)).rejects.toThrow();
  expect((await read("a")).row).toBe(watching.row);
  expect(readFileSync(file)).toEqual(before);
  writeFileSync(file, JSON.stringify(story));
  await expect(read("a")).rejects.toThrow(/unavailable/);
});

it("pairs and resumes after switching packs folders without exposing the old pin", async () => {
  const other = makeTestPacks();
  const root = join(ws.root, ".artdesign");
  const thread = "same-thread";
  const request = async (action: string, key: string) => {
    const response = await POST(
      new Request(origin + "/api/workbench", {
        method: "POST",
        headers: { origin, host: "localhost:4799", "content-type": "application/json" },
        body: JSON.stringify({ action, key, ...herald }),
      }),
    );
    expect(response.status).toBe(200);
    return response.json();
  };
  const fresh = async () => {
    const link = await createLink(root, thread, herald.pack, herald.row, origin);
    return request("pair", link.split("#pair=")[1] ?? "");
  };
  try {
    vi.stubEnv("BLOODTOWER_HOME", ws.root);
    vi.stubEnv("ARTDESIGN_BASE_DIR", "");
    vi.stubEnv("ARTDESIGN_PACKS_ROOT", ws.config.packsRoot);
    const first = await fresh();
    expect(await request("pin", first.session)).toEqual(herald);
    vi.stubEnv("ARTDESIGN_PACKS_ROOT", other.config.packsRoot);
    expect(await request("resume", first.session)).toMatchObject({ thread, pin: null });
    const next = await fresh();
    expect(next).toMatchObject({ thread, pin: null });
    await expect(creativeContext(root, thread, other.config)).rejects.toThrow(/same packs/);
    expect(await request("pin", next.session)).toEqual(herald);
    expect(await request("resume", next.session)).toMatchObject({ thread, pin: herald });
  } finally {
    vi.unstubAllEnvs();
    other.cleanup();
  }
});
