// Issue #1249: a conversation that loses nothing. GameFoundry is simulated.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { say, startOver, talk } from "./concept.ts";
import type { Source } from "./gamefoundry/request.ts";
import { type Simulated, simulated } from "./gamefoundry/simulated.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const piece = { pack: "ruined-keep", row: "assets:keep-bg" };
let packs: TestPacks;
let sim: Simulated;
let source: Source;
const root = () => packs.root;
const tell = (text: string) => say(root(), piece, text, "image", source);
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

it("starts, goes on after a restart and says when only keywords were used", async () => {
  const first = await tell("A burnt mill.");
  expect(first.concept).toMatchObject({ subject: "A burnt mill.", byModel: false });
  // Nothing is held in memory: the next turn reads what was kept.
  expect(await talk(root(), piece)).toEqual({ ...first, thinking: false });
  sim.model = true;
  const second = await tell("Colder.");
  expect(second.concept?.byModel).toBe(true);
  expect(second.concept?.turns.map(({ input }) => input)).toEqual(["A burnt mill.", "Colder."]);
  expect(posts()).toEqual(["POST /api/concepts", "POST /api/concepts/concept-1/refine"]);
  expect(await talk(root(), { ...piece, row: "assets:other" })).toMatchObject({ concept: null });
});

it("tells a slow language model from none", async () => {
  expect((await tell("A burnt mill.")).concept?.tooSlow).toBe(false);
  sim.model = true;
  sim.fails = "slow";
  expect((await tell("Colder.")).concept).toMatchObject({ byModel: false, tooSlow: true });
  sim.fails = null;
  expect((await tell("Darker.")).concept).toMatchObject({ byModel: true, tooSlow: false });
});

it("keeps the words of a lost answer, and never says them twice", async () => {
  for (const text of ["A burnt mill.", "Colder."]) {
    sim.dropNext = true;
    await expect(tell(text)).rejects.toMatchObject({ code: "GF_AI_OFFLINE" });
    expect((await talk(root(), piece)).pending?.text).toBe(text);
    const sent = posts().length;
    // It arrived after all, so sending it again only fetches the answer.
    const answer = await tell(text);
    expect(posts()).toHaveLength(sent);
    expect(answer.pending).toBeNull();
    expect(answer.concept?.turns.at(-1)?.input).toBe(text);
  }
  expect(sim.sessions.size).toBe(1);
  expect([...sim.sessions.values()][0]?.turns).toHaveLength(2);
});

it("takes one turn at a time, and keeps the old conversation readable when GameFoundry lost it", async () => {
  const both = await Promise.allSettled([tell("One."), tell("Two.")]);
  expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  sim.sessions.clear();
  await expect(tell("More.")).rejects.toThrow(/no longer has this conversation/);
  expect((await talk(root(), piece)).concept?.subject).toBe("One.");
  await startOver(root(), piece);
  expect((await tell("Again.")).concept?.subject).toBe("Again.");
});
