import { describe, expect, it } from "vitest";
import { openChapterWait } from "../../engine/loops/chapter/chapters.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { activeOutcome, openOutcomeWait } from "../../engine/loops/game/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { enterWithoutEvents } from "../../engine/loops/session/enterKit.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../../engine/loops/session/stepShell.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { openVoteSilence } from "../../engine/loops/tower/loop.ts";
import { project } from "../../engine/views/project.ts";
import { OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { deserializeShellState, serializeShellState } from "./serialize.ts";

/**
 * C5 / 09: the last choice as the table sees it, the "Vote for <hero>" offer (DEC-954) and the
 * order of the two endings, through the session step shell on the real packs.
 */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);

type Event = Parameters<typeof stepShell>[1];

/** Every `outcome-shown` effect the steps asked for. */
const shown: { gameId: string; sceneId: string }[] = [];

const step = (state: ShellState, ...events: Event[]) => {
  let cursor = state;
  for (const event of events) {
    const stepped = stepShell(cursor, event);
    for (const effect of stepped.effects) {
      if (effect.kind === "outcome-shown") {
        shown.push({ gameId: effect.gameId, sceneId: effect.sceneId });
      }
    }
    cursor = stepped.state;
  }
  return cursor;
};

const open = (state: ShellState) => state.offered.filter((offer) => offer.open);

const press = (state: ShellState, suffix: string, deviceId = "ipad-0"): ShellState => {
  const offer = open(state).find((row) => row.promptId.endsWith(suffix));
  if (!offer) {
    throw new Error(`No offer ends with ${suffix}: ${open(state).map((row) => row.promptId)}`);
  }
  const { promptId, actionId } = offer;
  return step(state, { kind: "press", v: 1, deviceId, promptId, actionId });
};

const endWaits = (start: ShellState): ShellState => {
  let state = start;
  for (let turns = 0; turns < 40; turns += 1) {
    const wait = openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack);
    if (!wait) return state;
    state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
  }
  throw new Error("The waits never ended.");
};

const SHATTER = "break-the-seal";
const SWEAR = "swear-the-oath";

const FOUR = ["hero-a", "hero-b", "hero-c", "hero-d"];

/**
 * The Warden fallen and the last choice open. `pads[at]` is the iPad that holds hero `at`, so
 * `["ipad-0"]` is a solo hero and four names are four iPads.
 */
const toVote = (pads: string[]): ShellState => {
  const heroes = FOUR.slice(0, pads.length);
  const hp = `~test-hp:${FOUR.map((id) => `${id}=60/60`).join(",")}`;
  const seed = `c509${hp}~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w+cards=claw-1~test-seat-together`;
  let state = stepShell(initialShellState({ sessionId: "s", seed, stories: catalog.stories }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sess-1",
  }).state;
  state = step(state, ...enterWithoutEvents());
  state = press(state, "continue-pick-story-test");
  state = step(state, {
    kind: "set-setting",
    v: 1,
    deviceId: "ipad-0",
    settingId: "party-size",
    optionId: `n-${pads.length}`,
  });
  state = press(state, "continue-game-settings");
  for (const [at, heroId] of heroes.entries()) {
    const deviceId = pads[at] ?? "ipad-0";
    state = step(
      state,
      { kind: "device-join", v: 1, deviceId },
      { kind: "hero-hold", v: 1, deviceId, heroId, action: "take" },
    );
  }
  state = press(state, "continue-claim-heroes");
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = press(state, `spin-setup-${setup.id}`);
    state = press(state, `continue-setup-${setup.id}`);
  }
  state = press(state, OPENING_SKIP_PROMPT);
  state = endWaits(press(endWaits(state), "day-1-roll-done"));
  state = press(press(press(state, "--enter"), "--open"), "--fight");
  state = press(state, "--fight");
  for (const [at, heroId] of heroes.entries()) {
    state = press(state, `${heroId}--r1--attack`, pads[at]);
  }
  state = endWaits(state);
  return state.hint ? step(state, { kind: "hint-end", v: 1, hintId: state.hint }) : state;
};

const FOUR_PADS = ["ipad-0", "ipad-1", "ipad-2", "ipad-3"];

const vote = (state: ShellState, heroId: string, option: string, deviceId?: string): ShellState =>
  press(state, `vote--${roundOf(state)}--${heroId}--${option}`, deviceId ?? padOf(state, heroId));

const padOf = (state: ShellState, heroId: string): string => state.holdings[heroId] ?? "ipad-0";

const choice = (state: ShellState) => {
  const found = projectShellView(state).table?.lastChoice;
  if (!found) throw new Error("There is no last choice on the table.");
  return found;
};

const roundOf = (state: ShellState): number => choice(state).round;

const silent = (state: ShellState): ShellState => {
  const clock = openVoteSilence(state.loops.stack);
  if (!clock) throw new Error("No silence clock runs.");
  return step(state, { kind: "battle-silent", v: 1, key: clock.key });
};

const voteFor = (state: ShellState) => choice(state).voteFor;

/** The "Vote for" presses one iPad is sent. */
const offeredTo = (state: ShellState, deviceId: string): string[] =>
  project(projectShellView(state), { kind: "device", deviceId })
    .actions.filter((row) => row.promptId.startsWith("votefor--"))
    .map((row) => row.promptId);

const flags = (state: ShellState): string[] => (state.play ? ensureQuests(state.play).flags : []);

const restart = (state: ShellState): ShellState => {
  const restored = deserializeShellState(serializeShellState(state));
  refreshOffersAfterRestore(restored);
  return restored;
};

describe("C5/09 the last choice on the table", () => {
  it("EV-01: asks each hero with both options, and takes the Tower's room off the screens", () => {
    const state = toVote(FOUR_PADS.slice(0, 3));
    const table = projectShellView(state).table;
    expect(table?.tower).toBeNull();
    expect(table?.battle).toBeNull();
    expect(choice(state)).toMatchObject({
      round: 1,
      options: [
        { id: SHATTER, label: "Shatter the shard" },
        { id: SWEAR, label: "Swear the oath" },
      ],
    });
    expect(choice(state).voters.map((row) => [row.heroId, row.voted, row.prompts.length])).toEqual([
      ["hero-a", false, 2],
      ["hero-b", false, 2],
      ["hero-c", false, 2],
    ]);
  });

  it("ticks who has voted without saying what they chose", () => {
    const state = vote(toVote(FOUR_PADS), "hero-a", SWEAR);
    expect(choice(state).voters[0]).toMatchObject({ voted: true, prompts: [] });
    expect(choice(state).voters[1]?.voted).toBe(false);
    expect(JSON.stringify(choice(state).voters[0])).not.toContain(SWEAR);
  });
});

describe("C5/09 DEC-954 a silent seat draws 'Vote for <hero>'", () => {
  /** Three heroes have voted; hero-d is the silent seat. */
  const threeVoted = () =>
    [SHATTER, SHATTER, SWEAR].reduce(
      (state, option, at) => vote(state, FOUR[at] ?? "", option),
      toVote(FOUR_PADS),
    );

  it("offers nothing before the tuned seconds, and nothing votes by itself after them", () => {
    const before = threeVoted();
    expect(voteFor(before)).toEqual([]);
    expect(offeredTo(before, "ipad-0")).toEqual([]);
    expect(openVoteSilence(before.loops.stack)?.seconds).toBe(30);
    const after = silent(before);
    expect(choice(after).voters[3]?.voted).toBe(false);
    expect(flags(after)).not.toContain("seal-broken");
    expect(flags(after)).not.toContain("oath-sworn");
  });

  it("offers both choices on the other iPads and not on the silent seat's own", () => {
    const state = silent(threeVoted());
    expect(voteFor(state)).toMatchObject([
      { heroId: "hero-d", name: expect.any(String), shownTo: ["hero-a", "hero-b", "hero-c"] },
    ]);
    expect(offeredTo(state, "ipad-1")).toEqual([
      `votefor--1--hero-d--${SHATTER}`,
      `votefor--1--hero-d--${SWEAR}`,
    ]);
    const own = press(state, `votefor--1--hero-d--${SWEAR}`, "ipad-3");
    expect(choice(own).voters[3]?.voted).toBe(false);
  });

  it("casts the choice the presser picks, for that hero", () => {
    const state = press(silent(threeVoted()), `votefor--1--hero-d--${SHATTER}`, "ipad-2");
    expect(flags(state)).toContain("seal-broken");
  });

  it("starts the clock again at 0 for the re-vote and after a restart", () => {
    const split = [SHATTER, SHATTER, SWEAR, SWEAR].reduce(
      (state, option, at) => vote(state, FOUR[at] ?? "", option),
      silent(toVote(FOUR_PADS)),
    );
    expect(roundOf(split)).toBe(2);
    expect(voteFor(split)).toEqual([]);
    const restored = restart(silent(split));
    expect(voteFor(restored)).toEqual([]);
    expect(openVoteSilence(restored.loops.stack)?.seconds).toBe(30);
  });

  it("a solo hero's offer is the Story board's, with no press on any iPad", () => {
    const state = silent(toVote(["ipad-0"]));
    expect(voteFor(state)).toMatchObject([{ heroId: "hero-a", shownTo: [], prompts: [] }]);
    expect(offeredTo(state, "ipad-0")).toEqual([]);
    expect(choice(state).voters[0]?.voted).toBe(false);
  });

  it("offers a vote for a seat no iPad holds on every iPad of the group", () => {
    const state = toVote(FOUR_PADS.slice(0, 2));
    state.holdings["hero-b"] = null;
    const after = silent(state);
    expect(voteFor(after).find((row) => row.heroId === "hero-b")?.shownTo).toEqual(["hero-a"]);
  });
});

/** Every outcome beat from here, each ended on its own wait. */
const walkOutcome = (start: ShellState) => {
  let state = start;
  const seen: { stage: string; caption: string | null; lead: string | null }[] = [];
  for (let turns = 0; turns < 8; turns += 1) {
    const view = projectShellView(state).table?.outcome;
    const wait = openOutcomeWait(state.loops.stack);
    if (!view || !wait) break;
    seen.push({ stage: view.stage, caption: view.caption, lead: view.lead ?? null });
    state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
  }
  return { state, seen };
};

const all = (state: ShellState, options: readonly string[]): ShellState =>
  endWaits(options.reduce((next, option, at) => vote(next, FOUR[at] ?? "", option), state));

const SHATTERED = "The shard shatters. The Tower's call goes quiet, and the roads are yours.";
const HOLDS =
  "You swear his oath and take up his watch. The Tower called to him once. It will call to you.";

describe("C5/09 the two endings", () => {
  for (const [option, line] of [
    [SHATTER, SHATTERED],
    [SWEAR, HOLDS],
  ] as const) {
    it(`EV-03, EV-04: ${option} plays its line straight into the outcome scene`, () => {
      const decided = all(toVote(FOUR_PADS), [option, option, option, option]);
      const { seen } = walkOutcome(decided);
      expect(seen.map((row) => row.stage)).toEqual(["closing", "scene", "summary"]);
      expect(seen[0]).toMatchObject({ lead: "The choice is made.", caption: line });
    });
  }

  it("EV-02: a second tie says so, then that the choice is made, naming no result", () => {
    const split = [SHATTER, SHATTER, SWEAR, SWEAR];
    const again = all(toVote(FOUR_PADS), split);
    expect(roundOf(again)).toBe(2);
    const { seen } = walkOutcome(all(again, split));
    expect(seen.map((row) => row.stage)).toEqual(["drawn", "closing", "scene", "summary"]);
    expect(seen[0]).toEqual({
      stage: "drawn",
      caption: "Tied again. The draw decides.",
      lead: null,
    });
    expect(seen[1]?.lead).toBe("The choice is made.");
  });

  it("EV-12: the outcome scene is entered once, with a restart on the line and on the scene", () => {
    shown.length = 0;
    const decided = all(toVote(FOUR_PADS), [SHATTER, SHATTER, SHATTER, SHATTER]);
    expect(activeOutcome(decided.loops.stack)?.stage).toBe("closing");
    expect(shown).toEqual([]);
    const onLine = restart(decided);
    expect(activeOutcome(onLine.loops.stack)?.stage).toBe("closing");
    const wait = openOutcomeWait(onLine.loops.stack);
    const scene = step(onLine, {
      kind: "wait-end",
      v: 1,
      waitId: wait?.id ?? "",
      cause: "timeout",
    });
    walkOutcome(restart(scene));
    expect(shown.map((row) => row.sceneId)).toEqual(["win"]);
  });
});
