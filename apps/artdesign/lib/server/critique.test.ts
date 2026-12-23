// Issue #1250: an opinion that says what it read. GameFoundry is simulated.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pin } from "./board.ts";
import { ask, opinion } from "./critique.ts";
import type { Source } from "./gamefoundry/request.ts";
import { type Simulated, simulated } from "./gamefoundry/simulated.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const piece = { pack: "ruined-keep", row: "assets:keep-bg" };
let packs: TestPacks;
let sim: Simulated;
let source: Source;
const root = () => packs.root;
const posts = () => sim.asked.filter((line) => !line.startsWith("GET"));
beforeEach(() => {
  packs = makeTestPacks();
  sim = simulated();
  source = {
    url: "http://gamefoundry.test",
    fetch: (input, init) => sim.handle(new Request(String(input), init)),
  };
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});

it("gives an opinion only when a model reads, and records what it read", async () => {
  const pack = join(packs.storyDir, "pack.json");
  const before = readFileSync(pack);
  const about = { title: "The keep", take: { id: "t", name: "Take 2" }, brief: "A keep." };
  const question = () => ask(root(), packs.config, piece, about, source);
  await expect(question()).rejects.toThrow(/No language model is installed\. Nothing was asked/);
  expect(posts()).toEqual([]);
  expect(await opinion(root(), piece)).toBeNull();

  const [pinned] = await pin(
    root(),
    packs.config,
    piece,
    { from: "library", id: 2 },
    false,
    (job) => job(),
    source,
  );
  sim.model = true;
  sim.fails = "slow";
  await expect(question()).rejects.toThrow(/took too long.*Nothing changed.*less to read/);
  sim.fails = "unreachable";
  await expect(question()).rejects.toThrow(/did not answer in a form that can be used/);
  expect(await opinion(root(), piece)).toBeNull();
  sim.fails = null;
  const note = await question();
  expect(note.read).toMatchObject({ take: about.take, brief: "A keep.", board: [pinned?.id] });
  expect(await opinion(root(), piece)).toEqual(note);
  await question();
  // One project for the pack, however many questions.
  expect(posts().filter((line) => line === "POST /api/projects")).toHaveLength(1);
  expect(readFileSync(pack)).toEqual(before);
});
