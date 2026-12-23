import { describe, expect, it } from "vitest";
import { neighborsOf } from "../chapter/board.ts";
import { ensureClock } from "../day/clock.ts";
import {
  battleOf,
  closeBattle,
  endMoves,
  offers,
  pressOn,
  reachMoves,
  step,
} from "../event/fightKit.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { applyQuestTestSeed } from "../quest/testSeed.ts";
import type { ShellState } from "../session/state.ts";
import { projectShellView } from "../session/view.ts";

/* #830: a retreat in a group's turn costs a move and falls back (DEC-313). */

const playOf = (state: ShellState) => {
  if (!state.play) throw new Error("No play state.");
  return state.play;
};
const groupOf = (state: ShellState) => {
  const group = playOf(state).groups[0];
  if (!group) throw new Error("No group.");
  return group;
};
const turn = (state: ShellState) =>
  state.loops.stack.find((row) => row.loopId === "group-turn")?.local as GroupTurnLocal | undefined;
const movesShown = (state: ShellState) => projectShellView(state).table?.movesLeft;

/** A space with no building, and two spaces beside it. */
const wildSpot = (state: ShellState) => {
  const { board } = playOf(state).content;
  const wild = board.spaces.find((s) => !s.building && neighborsOf(board, s.id).length > 1);
  if (!wild) throw new Error("The board has no wild space with two neighbours.");
  const [from, other] = neighborsOf(board, wild.id);
  if (!from || !other) throw new Error("No neighbours.");
  return { wild: wild.id, from: from.id, other: other.id };
};

type Start = { moves?: number; at?: "from" | "wild"; cameFrom?: "other"; building?: boolean };

/** Day 1 with the Ambush open, the group's turn not yet walked. */
const dayOne = (start: Start = {}) => {
  let state = reachMoves();
  const spot = wildSpot(state);
  const village = "N-egans-end";
  const beside = neighborsOf(playOf(state).content.board, village)[0]?.id;
  if (!beside) throw new Error("The village has no neighbour.");
  const place = start.building ? { wild: village, from: beside, other: spot.other } : spot;
  groupOf(state).spaceId = start.at === "wild" ? place.wild : place.from;
  if (start.cameFrom) groupOf(state).cameFrom = place.other;
  applyQuestTestSeed(playOf(state), `~test-quest:${place.wild}=ambush`);
  state = endMoves(state);
  const hp = ["hero-a", "hero-b", "hero-c", "hero-d"].map((id) => `${id}=9/9`).join(",");
  state = step(state, { kind: "test-seed", v: 1, markers: `~test-event:none~test-hp:${hp}` });
  const local = turn(state);
  if (start.moves !== undefined && local) local.movesLeft = start.moves;
  return { state, ...place };
};

const walk = (state: ShellState, to: string) => pressOn(state, `walk--${groupOf(state).id}--${to}`);

/** Enters the place, picks the Quest and takes the Ambush's Fight: the battle is up. */
const fightHere = (state: ShellState) => {
  const enter = offers(state).find((row) => row.actionId === "enter");
  if (!enter) throw new Error("Enter is not offered here.");
  const entered = pressOn(state, enter.promptId);
  return pressOn(pressOn(entered, "--pick--quest"), "--qopt--fight");
};

const retreat = (state: ShellState) => pressOn(state, "--retreat");
const retreatOpen = (state: ShellState) =>
  offers(state).some((row) => row.promptId.endsWith("--retreat"));

describe("#830 a quest battle's retreat in a group's turn", () => {
  it("costs a move, shown with the retreat, and falls back to the space the group came from", () => {
    const start = dayOne({ moves: 4 });
    let state = fightHere(walk(start.state, start.wild));
    // The walk and the Quest pick each took one.
    expect(movesShown(state)).toBe(2);
    state = retreat(state);
    expect(battleOf(state)?.end).toMatchObject({ kind: "retreated", moveSpent: true });
    expect(movesShown(state)).toBe(1);
    expect(groupOf(state).spaceId).toBe(start.from);
    state = closeBattle(state);
    // DEC-821: the quest left, the turn is over, and the group is out on the board.
    expect(turn(state)?.groupId).not.toBe(groupOf(state).id);
    expect(groupOf(state).insideBuilding).toBe(false);
    expect(ensureClock(playOf(state)).events.some((row) => row.kind === "move.spent")).toBe(true);
  });

  it("stays at a building", () => {
    const start = dayOne({ moves: 4, building: true });
    const state = retreat(fightHere(walk(start.state, start.wild)));
    expect(battleOf(state)?.end).toMatchObject({ moveSpent: true });
    expect(groupOf(state).spaceId).toBe(start.wild);
  });

  it("falls back to the last space moved from when the group has not moved this turn", () => {
    const start = dayOne({ moves: 3, at: "wild", cameFrom: "other" });
    const state = retreat(fightHere(start.state));
    expect(groupOf(state).spaceId).toBe(start.other);
  });

  it("stays put when the group has never moved", () => {
    const start = dayOne({ moves: 3, at: "wild" });
    const state = retreat(fightHere(start.state));
    expect(groupOf(state).spaceId).toBe(start.wild);
  });

  it("forgets a step Back took back", () => {
    const start = dayOne({ moves: 4, cameFrom: "other" });
    let state = walk(start.state, start.wild);
    state = pressOn(state, `back--${groupOf(state).id}`);
    expect(groupOf(state).cameFrom).toBe(start.other);
    state = retreat(fightHere(walk(state, start.wild)));
    expect(groupOf(state).spaceId).toBe(start.from);
  });

  it("is not offered once the Quest pick took the last move", () => {
    const start = dayOne({ moves: 1, at: "wild" });
    expect(retreatOpen(fightHere(start.state))).toBe(false);
  });
});
