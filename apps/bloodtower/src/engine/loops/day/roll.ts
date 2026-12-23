import { virtuesCount } from "../../rules/corruption/index.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { type GroupState, groupById, nextPlayRng, type PlayState } from "../chapter/playState.ts";
import { type DayClock, ensureClock, heroSheet, type MoveShift } from "./clock.ts";
import { applyMoveTotal } from "./rules.ts";

/**
 * A day's moves with a broken seal's boon (DEC-303) and, from before #1220, the split term (PT-06).
 * A record without them reads as 0.
 */
export type SplitMoveShift = MoveShift & { split?: number; boon?: number };

/** The split term of a day under the old rule: 0 when the party was not split, and for every new day. */
export const splitShiftOf = (shift: SplitMoveShift): number =>
  typeof shift.split === "number" ? shift.split : 0;

let replayingRolledDays = false;

/**
 * Runs `step` under the rule from before #1220, for events an older engine logged: a day that starts
 * in them had its moves rolled, and the presses after it only fit those moves. Nothing live uses it.
 */
export const withRolledMoves = <T>(step: () => T): T => {
  const before = replayingRolledDays;
  replayingRolledDays = true;
  try {
    return step();
  } finally {
    replayingRolledDays = before;
  }
};

const times = (count: number, each: number): number => (count === 0 ? 0 : count * each);

/** DEC-998 to DEC-1001: 3, plus the group's helping cards, less every corruption its heroes hold. */
const fixedMoves = (clock: DayClock, group: GroupState): SplitMoveShift => ({
  raw: clock.tuning.moveBase,
  // DEC-474: a Feeble holder's cards add nothing.
  virtue: times(
    group.heroIds.reduce((sum, heroId) => sum + virtuesCount(clock, heroId), 0),
    clock.tuning.perVirtue,
  ),
  corruption: times(
    group.heroIds.reduce((sum, heroId) => sum + heroSheet(clock, heroId).corruptions, 0),
    clock.tuning.perCorruption,
  ),
  total: 0,
});

/** The rule from before #1220: seeded dice, the most corrupted hero only, and a shift while split. */
const rolledMoves = (
  play: PlayState,
  seed: string,
  clock: DayClock,
  group: GroupState,
): SplitMoveShift => {
  const split = play.groups.length > 1 ? (clock.tuning.perSplitGroup ?? -1) : 0;
  return {
    ...fixedMoves(clock, group),
    raw: nextPlayRng(seed, play).roll(clock.tuning.moveDice ?? "2d3").total,
    corruption: times(
      Math.max(0, ...group.heroIds.map((heroId) => heroSheet(clock, heroId).corruptions)),
      clock.tuning.perCorruption,
    ),
    ...(split === 0 ? {} : { split }),
  };
};

/** Sets every group's moves for the day that starts now (MEC-034 .2). */
export const setDayMoves = (play: PlayState, seed: string): void => {
  const clock = ensureClock(play);
  play.dayRolls = {};
  clock.shifts = {};
  // A broken seal's boon is for this one day, for every group, then it is spent (DEC-1002).
  const chapters = tryChapters(play);
  const boon = chapters?.rollBonus ?? 0;
  if (chapters && boon !== 0) chapters.rollBonus = 0;
  for (const groupId of play.turnOrder) {
    const group = groupById(play, groupId);
    if (!group) continue;
    const parts = replayingRolledDays
      ? rolledMoves(play, seed, clock, group)
      : fixedMoves(clock, group);
    const total = applyMoveTotal(
      parts.raw + boon,
      parts.virtue,
      parts.corruption,
      splitShiftOf(parts),
      clock.tuning.moveFloor,
    );
    play.dayRolls[groupId] = total;
    clock.shifts[groupId] = { ...parts, total, ...(boon === 0 ? {} : { boon }) } as SplitMoveShift;
  }
};
