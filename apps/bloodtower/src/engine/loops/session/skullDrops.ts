import type { SkullCueView } from "../../../protocols/v2/views.ts";
import { SKULL_CUE } from "../../views/day.ts";
import { type DayClock, isGameLost, peekClock, reportFallen } from "../day/clock.ts";
import type { DayLocal, DayPhase } from "../day/loop.ts";
import {
  countSkull,
  isLastTurn,
  noTurnFrom,
  settleExtra,
  skullsDueTonight,
  skullsLeftTonight,
  undoSkull,
} from "../day/night.ts";
import { fellPromptId, parseFellPrompt, pressesDrops } from "../day/skull.ts";
import { isOnOutcome } from "../game/loop.ts";
import { endTurnNow, type GroupTurnLocal, isBetweenMoves } from "../group-turn/loop.ts";
import { reofferLoopPrompts } from "./reoffer.ts";
import type { ShellState } from "./state.ts";
import { towerReady } from "./tower.ts";

/**
 * Skulls in the Tower (#1188, DEC-1004 to DEC-1006). Every count comes through here: the Tower
 * sensed a skull, or the table said one is in. The clock keeps the count, and the loops read it.
 */

const dayOf = (state: ShellState): DayLocal | null =>
  (state.loops.stack.find((frame) => frame.loopId === "day")?.local as DayLocal | undefined) ??
  null;

/** The turn on the Board, between moves, or null: inside a building, a fight or the Tower. */
const openTurn = (state: ShellState): GroupTurnLocal | null => {
  const top = state.loops.stack.at(-1);
  if (!state.play || top?.loopId !== "group-turn") return null;
  const local = top.local as GroupTurnLocal;
  return isBetweenMoves(state.play, local) ? local : null;
};

/**
 * Why a sensed skull must not count now, or null. The host asks before it logs the drop, so a replay
 * holds only the ones that counted. A missing player's pause still counts: the skull did go in.
 */
export const skullDropRefusal = (state: ShellState): string | null => {
  if (!state.play) return "no game is being played";
  if (state.pieceCheck) return "the table is setting the game back up";
  if (state.skullCount) return "the table is counting the skulls";
  const playing = state.screen === "play" && state.stage === "playing" && !state.pause;
  if (state.reconnect || !(playing || state.pause?.cause === "disconnect")) {
    return "the game is not being played";
  }
  if (!state.towerLinked || !towerReady(state.tower)) return "the Tower is not in play";
  if (isGameLost(state.play) || isOnOutcome(state.loops.stack)) return "the game is over";
  return null;
};

/** One skull is in. The one that is due on the last turn ends it, and the day with it (DEC-1004). */
const oneSkull = (state: ShellState): void => {
  const { play } = state;
  if (!play) return;
  const day = dayOf(state);
  const turn = openTurn(state);
  const last = turn !== null && isLastTurn(play, turn.groupId);
  if (countSkull(play, day?.phase ?? null) !== "tonight") return;
  const { night } = peekClock(play) as DayClock;
  const top = state.loops.stack.at(-1);
  if (turn && last && top) {
    top.local = endTurnNow(turn);
    night.toPlace = true;
  } else if (day && day.phase !== "groups" && noTurnFrom(play, day.groupIndex)) {
    night.toPlace = true;
  }
};

/** The Tower sensed this many. A battle's skull was paid for when its card landed (DEC-1011). */
export const senseSkulls = (state: ShellState, count: number): void => {
  const clock = state.play ? peekClock(state.play) : null;
  if (!state.play || !clock) return;
  for (let at = 0; at < count && !isGameLost(state.play); at += 1) {
    if (clock.night.battle > 0) clock.night.battle -= 1;
    else oneSkull(state);
  }
};

/** A saved game was set back up: its pieces were all put away, so nothing is waiting any more. */
export const settleLooseSkulls = (state: ShellState): void => {
  const night = state.play ? peekClock(state.play)?.night : undefined;
  if (!night) return;
  night.battle = 0;
  night.extra = 0;
};

export const SKULL_PRESSES = ["in", "undo", "back", "stuck"] as const;
export type SkullPress = (typeof SKULL_PRESSES)[number];

/** The serial makes each one good for one count: a second iPad's press finds it gone. */
const pressId = (press: SkullPress, serial: number): string => `skull-${press}--${serial}`;

export const parseSkullPress = (promptId: string): SkullPress | null => {
  const found = /^skull-(in|undo|back|stuck)--\d+$/.exec(promptId)?.[1];
  return (found as SkullPress | undefined) ?? null;
};

export const SKULL_PRESS_LABEL: Record<SkullPress, string> = {
  in: "Already dropped",
  undo: "Not a skull",
  back: "It’s back in the reserve",
  stuck: "It’s stuck",
};

/** Where the night's own presses may stand: on the Board, and while the night runs. */
const ON_THE_BOARD: readonly DayPhase[] = ["roll", "skull-prompt", "skull-put"];
const onTheBoard = (state: ShellState): boolean => {
  const top = state.loops.stack.at(-1);
  return top?.loopId === "day"
    ? ON_THE_BOARD.includes((top.local as DayLocal).phase)
    : openTurn(state) !== null;
};

/** What the iPads may say about tonight's skulls, beside what the loops offer. */
const skullOffers = (state: ShellState): string[] => {
  const { play } = state;
  const clock = play ? peekClock(play) : null;
  if (!play || !clock || pressesDrops() || isGameLost(play) || !onTheBoard(state)) return [];
  const { night } = clock;
  const phase = dayOf(state)?.phase ?? "done";
  const turn = openTurn(state);
  const due = turn
    ? state.towerLinked && isLastTurn(play, turn.groupId) && skullsLeftTonight(play, phase) > 0
    : phase === "skull-prompt";
  const undo = night.extra > 0 || night.last !== null;
  return [
    ...(due ? [pressId("in", night.serial)] : []),
    ...(night.extra > 0 ? [pressId("back", night.serial), pressId("stuck", night.serial)] : []),
    ...(undo ? [pressId("undo", night.serial)] : []),
    // While a counted skull is fresh, it can have been a building's 4th (DEC-1003). A save from
    // before #1188 stands at the placing step with no count of its own.
    ...(night.last || phase === "skull-put"
      ? play.content.board.spaces
          .filter((space) => space.building && (clock.skulls[space.id] ?? 0) < 4)
          .map((space) => fellPromptId(play.dayNumber, space.id))
      : []),
  ];
};

export const ensureSkullOffers = (state: ShellState): void => {
  for (const promptId of skullOffers(state)) {
    if (state.offered.some((row) => row.promptId === promptId)) continue;
    state.offered.push({ promptId, actionId: "record", open: true });
  }
};

/** Takes a press about the skulls. False when it is a loop's: the drawn skull's, or a seal's. */
export const pressSkulls = (state: ShellState, promptId: string): boolean => {
  const { play } = state;
  if (!play || pressesDrops()) return false;
  const press = parseSkullPress(promptId);
  const fell = parseFellPrompt(promptId);
  if (press === null && (fell === null || !onTheBoard(state))) return false;
  if (press === "in") oneSkull(state);
  else if (press === "undo") undo(state);
  else if (press !== null) settleExtra(play, press === "stuck");
  else if (fell?.day === play.dayNumber) reportFallen(play, fell.spaceId);
  reofferLoopPrompts(state);
  return true;
};

const undo = (state: ShellState): void => {
  const { play } = state;
  const clock = play ? peekClock(play) : null;
  if (!play || !clock) return;
  const last = clock.night.extra > 0 ? null : clock.night.last;
  if (!undoSkull(play) || !last || clock.night.last) return;
  // That night's only skull was none, so the game's count of nights with a drop loses it again.
  const { tally } = state;
  if (tally.skullDay !== last.day || !tally.skulls) return;
  tally.skulls -= 1;
  tally.skullDay = null;
};

/**
 * What the TV says about the Tower while a turn runs. Null: nothing to say. The night's own panel
 * says the rest, so there only a skull too many adds a line.
 */
export const skullCue = (state: ShellState): SkullCueView | null => {
  const { play } = state;
  const clock = play ? peekClock(play) : null;
  if (!play || !clock || state.screen !== "play" || isOnOutcome(state.loops.stack)) return null;
  const { night } = clock;
  if (isGameLost(play)) return null;
  if (night.extra > 0) return { state: "extra", text: SKULL_CUE.extra(night.extra) };
  const day = dayOf(state);
  if (!state.towerLinked || day?.phase !== "groups") return null;
  const due = skullsDueTonight(play, day.phase);
  const left = skullsLeftTonight(play, day.phase);
  const turn = openTurn(state);
  if (turn && left > 0 && isLastTurn(play, turn.groupId)) {
    return { state: "ready", text: SKULL_CUE.ready(left, night.taken) };
  }
  if (night.taken > 0) return { state: "has", text: SKULL_CUE.has(night.taken, due) };
  if (turn && due === 0 && isLastTurn(play, turn.groupId)) {
    return { state: "quiet", text: SKULL_CUE.quiet };
  }
  return null;
};
