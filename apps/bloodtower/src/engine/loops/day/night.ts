import type { PlayState } from "../chapter/playState.ts";
import { eventState } from "../event/index.ts";
import { tryShellState } from "../session/shellRef.ts";
import {
  type DayClock,
  ensureClock,
  heroCount,
  isGameLost,
  spendTowerSkulls,
  unspendTowerSkull,
} from "./clock.ts";
import type { DayPhase } from "./loop.ts";
import { dropsThisNight } from "./rules.ts";
import { pressesDrops } from "./skull.ts";

/** The parts of the day in which its groups still play, so tonight's skulls are read from the count. */
const BEFORE_CLOSE: readonly DayPhase[] = ["regroup", "roll", "groups", "event"];

/** A new day: nothing is in yet, and a skull last night still missed is asked for again. */
export const openNight = (clock: DayClock): void => {
  const { night } = clock;
  if (night.due !== null) night.owed += Math.max(0, night.due - night.taken);
  clock.night = { ...night, due: null, taken: 0, toPlace: false, battle: 0 };
};

/** Skulls the night asks for (DEC-1005): none when a quest was won, else the schedule's. */
export const skullsDueTonight = (play: PlayState, phase: DayPhase): number => {
  const clock = ensureClock(play);
  if (clock.night.due !== null) return clock.night.due;
  const heroes = heroCount(play);
  if (!BEFORE_CLOSE.includes(phase) || heroes < 1) return 0;
  if (clock.questsWon > 0 && clock.tuning.questSkips) return 0;
  return dropsThisNight(heroes, clock.nightsCounted + 1, clock.tuning) + clock.night.owed;
};

export const skullsLeftTonight = (play: PlayState, phase: DayPhase): number =>
  Math.max(0, skullsDueTonight(play, phase) - ensureClock(play).night.taken);

/** True when no group from `index` on takes a turn today. One that lost its turn is passed over. */
export const noTurnFrom = (play: PlayState, index: number): boolean => {
  const lost = eventState(play).lostTurns;
  return play.turnOrder.slice(index).every((groupId) => lost.includes(groupId));
};

/** The day's last turn: the one tonight's skull ends (DEC-1004). */
export const isLastTurn = (play: PlayState, groupId: string): boolean => {
  const index = play.turnOrder.indexOf(groupId);
  return index >= 0 && noTurnFrom(play, index + 1);
};

/** With the Tower, a due skull ends the last turn, so nobody gets End turn for it (DEC-1004). */
export const dropEndsTurn = (play: PlayState, groupId: string): boolean =>
  tryShellState()?.towerLinked === true &&
  !pressesDrops() &&
  isLastTurn(play, groupId) &&
  skullsLeftTonight(play, "groups") > 0;

/** One skull is in: tonight's while one is due, else one too many. Returns which. */
export const countSkull = (play: PlayState, phase: DayPhase | null): "tonight" | "extra" | null => {
  if (isGameLost(play)) return null;
  const clock = ensureClock(play);
  const { night } = clock;
  if (phase === null || skullsLeftTonight(play, phase) < 1) {
    night.extra += 1;
    night.serial += 1;
    return "extra";
  }
  if (spendTowerSkulls(play, 1) < 1) return null;
  night.taken += 1;
  night.serial += 1;
  const before = night.last?.day === play.dayNumber ? night.last.count : 0;
  night.last = { day: play.dayNumber, count: before + 1 };
  return "tonight";
};

/** "Not a skull" (DEC-1006): the last count never happened. False when there is none to undo. */
export const undoSkull = (play: PlayState): boolean => {
  const clock = ensureClock(play);
  const { night } = clock;
  if (night.extra > 0) {
    night.extra -= 1;
    night.serial += 1;
    return true;
  }
  if (!night.last || isGameLost(play)) return false;
  unspendTowerSkull(clock);
  // Its night is over: the next one asks for that skull again.
  if (night.last.day < play.dayNumber) night.owed += 1;
  else night.taken = Math.max(0, night.taken - 1);
  const count = night.last.count - 1;
  night.last = count > 0 ? { ...night.last, count } : null;
  night.serial += 1;
  return true;
};

/** The extra skull is back in the reserve, which it never left, or stuck in the Tower for good. */
export const settleExtra = (play: PlayState, stuck: boolean): boolean => {
  const { night } = ensureClock(play);
  if (night.extra < 1 || isGameLost(play)) return false;
  night.extra -= 1;
  night.serial += 1;
  if (stuck) spendTowerSkulls(play, 1);
  return true;
};
