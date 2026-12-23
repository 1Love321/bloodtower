import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/authoring/route.ts";
import * as authoring from "./authoring.ts";
import { propose, recoverBrief, reviewBrief } from "./brief.ts";
import * as configuration from "./config.ts";
import { creativeContext, scope } from "./context.ts";
import * as http from "./http.ts";
import { openWorkspace } from "./packs.ts";
import * as pair from "./pair.ts";
import { connection, createLink, pinAsset } from "./pair.ts";
import { serialize } from "./serialize.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const target = { pack: "ruined-keep", row: "assets:keep-bg" };
const origin = "http://localhost:4799";
const thread = "watching";
let ws: TestPacks;
let session: string;
let path: string;
const pin = (asset = target) => pinAsset(ws.root, session, origin, scope(ws.config), asset);
const context = () => creativeContext(ws.root, thread, ws.config);
const read = () => reviewBrief(ws.root, ws.config, thread, target, { action: "review" });
const send = async (c: Awaited<ReturnType<typeof context>>) =>
  propose(ws.root, ws.config, thread, c.pinId, c.briefRevision, "Intermediate");
const accept = (item: { id: string; revision: string }, text = "Edited proposal") =>
  reviewBrief(ws.root, ws.config, thread, target, {
    action: "accept",
    id: item.id,
    revision: item.revision,
    text,
  });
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
async function delivered() {
  await send(await context());
  const proposal = await read();
  if (!proposal) throw new Error("Missing proposal");
  return proposal;
}
it("preserves the old brief without history and never records the suggestion", async () => {
  const original = JSON.parse(readFileSync(path, "utf8"));
  const proposal = await delivered();
  await expect(send(await context())).rejects.toThrow(/existing proposal/);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(original);
  await accept(proposal);
  const result = await openWorkspace(ws.config, target.pack);
  expect(result.active.authoring.history["keep-bg"]?.map((h) => h.prompt)).toEqual([
    "Original",
    "Edited proposal",
  ]);
  original.assets["keep-bg"].prompt = "Edited proposal";
  expect(result.active.raw).toEqual(original);
  expect(await read()).toBeNull();
});
it("does not redirect a delivery or acceptance on a switch, including away and back", async () => {
  const stale = await context();
  const proposal = await delivered();
  await pin({ pack: "base", row: "assets:sage-portrait" });
  await expect(send(stale)).rejects.toThrow();
  await expect(accept(proposal)).rejects.toThrow();
  await pin();
  await expect(send(stale)).rejects.toThrow();
  expect(await read()).toBeNull();
  expect((await context()).prompt).toBe("Original");
});
it("refuses inherited images and disconnected senders", async () => {
  await pin({ pack: target.pack, row: "assets:sage-portrait" });
  await expect(send(await context())).rejects.toThrow(/read-only/);
  await pin();
  const c = await context();
  await connection(ws.root, "disconnect", session, origin, "", "");
  await expect(send(c)).rejects.toThrow();
});
it("rejects stale deliveries and asks for comparison again before replacing simultaneous edits", async () => {
  const stale = await context();
  const proposal = await delivered();
  await authoring.applyAuthoring(ws.config, target.pack, {
    op: "prompt",
    row: target.row,
    prompt: "Concurrent",
  });
  await expect(send(stale)).rejects.toThrow(/changed/);
  const update = await accept(proposal);
  expect(update).toMatchObject({ saved: "Concurrent", conflict: true });
  expect((await context()).prompt).toBe("Concurrent");
  if (!update) throw new Error("Expected conflict");
  await accept(update);
  expect((await context()).prompt).toBe("Edited proposal");
});
it("finishes an interrupted history write exactly once from the reviewed text", async () => {
  const item = await delivered();
  vi.spyOn(authoring, "writeAuthoring").mockRejectedValueOnce(new Error("disk full"));
  await expect(accept(item)).rejects.toThrow("disk full");
  await connection(ws.root, "disconnect", session, origin, "", "");
  const link = await createLink(ws.root, thread, target.pack, target.row, origin);
  session =
    (
      await connection(
        ws.root,
        "pair",
        link.split("#pair=")[1] ?? "",
        origin,
        target.pack,
        target.row,
      )
    )?.session ?? "";
  await pin();
  const pending = await read();
  expect(pending).toMatchObject({ interrupted: true, text: "Edited proposal" });
  if (!pending) throw new Error("Missing recovery");
  await expect(
    reviewBrief(ws.root, ws.config, thread, target, { action: "discard", id: item.id }),
  ).rejects.toThrow(/Finish/);
  await accept(pending);
  await expect(accept(pending)).rejects.toThrow();
  const result = await openWorkspace(ws.config, target.pack);
  expect(result.active.authoring.history["keep-bg"]?.map((h) => h.prompt)).toEqual([
    "Original",
    "Edited proposal",
  ]);
});
it("serializes concurrent accepts without a second overwrite", async () => {
  const item = await delivered();
  const results = await Promise.allSettled(
    ["First", "Second"].map((text) => serialize(() => accept(item, text))),
  );
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect((await context()).prompt).toBe("First");
});

it("a failed pack write cannot turn a later matching prompt into an accepted proposal", async () => {
  const item = await delivered();
  vi.spyOn(authoring, "saveAsset").mockRejectedValueOnce(new Error("disk full"));
  await expect(accept(item)).rejects.toThrow("disk full");
  await authoring.applyAuthoring(ws.config, target.pack, {
    op: "prompt",
    row: target.row,
    prompt: "Edited proposal",
  });
  expect(await read()).toMatchObject({ interrupted: false, text: "Intermediate", conflict: true });
});
it("the ordinary editor finishes interrupted history before writing the next prompt", async () => {
  const item = await delivered();
  vi.spyOn(authoring, "writeAuthoring").mockRejectedValueOnce(new Error("disk full"));
  await expect(accept(item)).rejects.toThrow("disk full");
  vi.spyOn(pair, "workRoot").mockReturnValue(ws.root);
  vi.spyOn(configuration, "loadConfig").mockReturnValue(ws.config);
  vi.spyOn(http, "saved").mockResolvedValue({ ok: true, compile: { status: "off" } });
  const response = await POST(
    new Request(`${origin}/api/authoring`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...target, op: "prompt", prompt: "Later", opened: "Edited proposal" }),
    }),
  );
  expect(response.status).toBe(200);
  expect(await read()).toBeNull();
  const result = await openWorkspace(ws.config, target.pack);
  expect(result.active.authoring.history["keep-bg"]?.map((h) => h.prompt)).toEqual([
    "Original",
    "Edited proposal",
    "Later",
  ]);
});
it("silently clears a completed receipt after a crash following the history rename", async () => {
  const item = await delivered();
  const write = authoring.writeAuthoring;
  vi.spyOn(authoring, "writeAuthoring").mockImplementationOnce(async (...args) => {
    await write(...args);
    throw new Error("interrupted after rename");
  });
  await expect(accept(item)).rejects.toThrow("interrupted");
  expect(await read()).toBeNull();
  const result = await openWorkspace(ws.config, target.pack);
  expect(result.active.authoring.history["keep-bg"]).toHaveLength(2);
});
it.each([true, false])(
  "unblocks external changes during recovery, editor first = %s",
  async (editorFirst) => {
    const item = await delivered();
    vi.spyOn(authoring, "writeAuthoring").mockRejectedValueOnce(new Error("disk full"));
    await expect(accept(item)).rejects.toThrow("disk full");
    const pack = JSON.parse(readFileSync(path, "utf8"));
    pack.assets["keep-bg"].prompt = "External";
    writeFileSync(path, JSON.stringify(pack));
    if (editorFirst)
      await expect(recoverBrief(ws.root, ws.config, target)).rejects.toThrow(/Reopen the image/);
    const review = await read();
    expect(review).toMatchObject({
      conflict: true,
      interrupted: false,
      saved: "External",
      text: "Edited proposal",
    });
    expect(await recoverBrief(ws.root, ws.config, target)).toBeNull();
    expect((await context()).prompt).toBe("External");
    if (!review) throw new Error("Expected review");
    await accept(review);
    expect((await context()).prompt).toBe("Edited proposal");
  },
);
