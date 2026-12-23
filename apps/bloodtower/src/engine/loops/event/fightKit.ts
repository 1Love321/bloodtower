/** TEST ONLY (C4/04): a game through the shell, driven to an event or a quest with Fight on. */

import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../../protocols/opening.ts";
import type { PressEvent } from "../../events.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import { TEST_SEAT_TOGETHER } from "../chapter/playState.ts";
import { ensureClock, heroSheet } from "../day/clock.ts";
import { openDayWait, openMovesWait } from "../day/wait.ts";
import { applyQuestTestSeed } from "../quest/testSeed.ts";
import { enterWithoutEvents } from "../session/enterKit.ts";
import type { ShellEvent } from "../session/events.ts";
import { TEST_STORY } from "../session/pack.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { stepShell } from "../session/stepShell.ts";
import { projectShellView } from "../session/view.ts";

export const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];
const VILLAGE = "N-egans-end";

const press = (promptId: string, actionId: string, deviceId = "ipad-0"): PressEvent => ({
  kind: "press",
  v: 1,
  deviceId,
  promptId,
  actionId,
});

export const step = (state: ShellState, ...events: ShellEvent[]): ShellState =>
  events.reduce((cursor, event) => stepShell(cursor, event).state, state);

const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning, Fireball", fight: 2, hitPoints: 9 },
  })),
};

/** Four heroes at the opening: the next press starts day 1. `tuning` is the story pack's own. */
export const reachOpening = (tuning?: unknown): ShellState => {
  const seed = `fight${TEST_SEAT_TOGETHER}`;
  const story =
    tuning === undefined
      ? STORY
      : { ...STORY, play: { quests: { chapters: [], scenes: [] }, chapters: null, tuning } };
  let state = stepShell(initialShellState({ sessionId: "s", seed, stories: [story] }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sess-1",
  }).state;
  state = step(state, ...enterWithoutEvents());
  state = step(
    state,
    press("continue-pick-story-test", "continue"),
    press("continue-game-settings", "continue"),
  );
  for (const [index, heroId] of HEROES.entries()) {
    const deviceId = `ipad-${index}`;
    state = step(
      state,
      { kind: "device-join", v: 1, deviceId },
      { kind: "hero-hold", v: 1, deviceId, heroId, action: "take" },
    );
  }
  state = step(state, press("continue-claim-heroes", "continue"));
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = step(state, press(`spin-setup-${setup.id}`, "spin"));
    state = step(state, press(`continue-setup-${setup.id}`, "continue"));
  }
  return state;
};

export const skipOpening = (state: ShellState): ShellState =>
  step(state, press(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION));

/** Four heroes in one group, day 1's moves on the TV, Fight on. */
export const reachMoves = (): ShellState => {
  const state = skipOpening(reachOpening());
  if (!state.play) throw new Error("No play state.");
  state.play.content = {
    ...state.play.content,
    tuning: { ...tuningRoot(30), fight_enabled: true },
  };
  return state;
};

export const offers = (state: ShellState) => state.offered.filter((row) => row.open);

export const offer = (state: ShellState, suffix: string) => {
  const found = offers(state).find((row) => row.promptId.endsWith(suffix));
  if (!found) {
    throw new Error(`No offer ends with ${suffix}: ${offers(state).map((o) => o.promptId)}`);
  }
  return found;
};

/** A press on the open offer ending `suffix`, from the iPad that holds `heroId`. */
export const pressOn = (state: ShellState, suffix: string, heroId = "hero-a"): ShellState => {
  const found = offer(state, suffix);
  return step(state, press(found.promptId, found.actionId, state.holdings[heroId] ?? ""));
};

const seeded = (state: ShellState, markers: string): ShellState =>
  step(state, { kind: "test-seed", v: 1, markers });

/** The TV has shown the day's moves: the first group's turn starts. */
export const endMoves = (state: ShellState): ShellState => {
  const wait = openMovesWait(state.loops.stack);
  if (!wait) throw new Error("The day's moves are not on the TV.");
  return step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
};

const everyHero = (marker: string, value: string) =>
  `${marker}${HEROES.map((id) => `${id}=${value}`).join(",")}`;

/** The first group ends its turn into the forced event. */
export const reachEvent = (type: "foes" | "disaster", markers = ""): ShellState => {
  let state = endMoves(reachMoves());
  const skulls = state.play?.content.board.spaces
    .filter((space) => space.building)
    .map((space) => `${space.id}=1`)
    .join(",");
  const hp = markers.includes("~test-hp:") ? "" : everyHero("~test-hp:", "9/9");
  state = seeded(state, `~test-event:${type}~test-skulls:${skulls}${hp}${markers}`);
  return pressOn(state, "end-turn--hero-a");
};

/** The group stands on the village, enters it and picks Quest: `quest` is open there. */
export const reachQuest = (quest: string, markers = ""): ShellState => {
  let state = reachMoves();
  const play = state.play;
  const group = play?.groups[0];
  if (!play || !group) throw new Error("No group.");
  group.spaceId = VILLAGE;
  applyQuestTestSeed(play, `~test-quest:${VILLAGE}=${quest}`);
  state = endMoves(state);
  state = seeded(state, `~test-event:none${everyHero("~test-hp:", "9/9")}${markers}`);
  state = pressOn(state, `enter--hero-a--${VILLAGE}`);
  return pickQuestRow(state);
};

/** The building menu's Quest row. */
export const pickQuestRow = (state: ShellState): ShellState => pressOn(state, "--pick--quest");

export const battleOf = (state: ShellState) => projectShellView(state).table?.battle ?? null;
export const eventOf = (state: ShellState) => projectShellView(state).table?.event ?? null;
export const buildingOf = (state: ShellState) => projectShellView(state).table?.building ?? null;
export const goldOf = (state: ShellState): number => {
  const play = state.play;
  if (!play) throw new Error("No play state.");
  return HEROES.reduce((sum, id) => sum + (heroSheet(ensureClock(play), id).gold ?? 0), 0);
};

/** Fight, every hero attacks, then every beat ends; a waiting reward card goes to hero A. */
export const winBattle = (state: ShellState): ShellState => {
  let next = pressOn(state, "--r0--fight");
  for (const heroId of HEROES) next = pressOn(next, `battle-act--${heroId}--r1--attack`, heroId);
  return closeBattle(next);
};

export const closeBattle = (state: ShellState): ShellState => {
  let next = state;
  for (let guard = 0; guard < 8 && battleOf(next); guard += 1) {
    const wait = openDayWait(next.loops.stack);
    next = wait
      ? step(next, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" })
      : pressOn(next, "battle-give--hero-a--r1");
  }
  if (battleOf(next)) throw new Error("The battle never ended.");
  return next;
};
