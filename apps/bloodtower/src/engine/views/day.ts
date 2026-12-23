import { type DayTuning, daysLeft, dropsThisNight } from "../loops/day/rules.ts";
import type { DayPhaseView, DayRollView } from "./state.ts";

/** Day fields for the board (C3 feature 11). */
export type DayClockView = {
  daysLeft: number;
  effects: readonly string[];
};

export const projectDayClock = (input: {
  supply: number;
  heroes: number;
  night: number;
  effects?: readonly string[];
  tuning: DayTuning;
}): DayClockView => ({
  daysLeft: daysLeft(input.supply, input.heroes, input.night, input.tuning),
  effects: input.effects ?? [],
});

/** The words of a night with the Tower (DEC-1003): drop the skulls, then place them. */
export const NIGHT_COPY = {
  drop: (count: number, taken = 0) =>
    taken > 0
      ? `Drop ${count === 1 ? "one more skull" : `${count} more skulls`} into the Tower.`
      : `Drop ${count} ${count === 1 ? "skull" : "skulls"} into the Tower.`,
  put: "Put each skull that came out on a building in that kingdom. If one stays inside, leave it.",
} as const;

/** What the TV says about the Tower during a turn (DEC-1004 to DEC-1006). */
export const SKULL_CUE = {
  ready: (left: number, taken: number) =>
    taken > 0
      ? `The Tower is ready for ${left === 1 ? "one more skull. Drop it" : `${left} more skulls. Drop them`} to end the day.`
      : left === 1
        ? "The Tower is ready for a skull. Drop it to end the day."
        : `The Tower is ready for ${left} skulls. Drop them to end the day.`,
  has: (taken: number, due: number) =>
    taken >= due
      ? `The Tower has tonight’s ${due === 1 ? "skull" : "skulls"}. Put what came out on the Board, and play on.`
      : `The Tower has ${taken} of tonight’s ${due} skulls. Put what came out on the Board, and play on.`,
  quiet: "The Tower is quiet tonight. End the turn on the iPad.",
  extra: (count: number) =>
    count === 1
      ? "That is one skull too many. Put it back in the reserve, or say on the iPad that it’s stuck."
      : `That is ${count} skulls too many. Put them back in the reserve, or say on the iPad that they’re stuck.`,
} as const;

/** Day loop phase to the panel the board paints. Null when no day panel applies. */
export const dayPhaseView = (
  phase: string | undefined,
  hasEffects: boolean,
): DayPhaseView | null => {
  switch (phase) {
    case "regroup":
      return "regroup";
    case "roll":
      return "roll";
    case "groups":
      return "turn";
    case "skull-prompt":
    case "skull-put":
    case "skull-place":
      return "skull";
    case "skull-sim":
      return "skull-sim";
    case "effects":
      return "effects";
    case "check":
      return hasEffects ? "effects" : "turn";
    // Once the day is done the panel is gone; it must not linger into the next screen (Review A).
    case "done":
      return null;
    default:
      return null;
  }
};

/**
 * The coming drop only (Q-C3-19). A won quest skips the night's drop (DEC-699), so the bar
 * reads 0 then. Null when there are no heroes to count.
 */
export const comingDrop = (input: {
  heroes: number;
  night: number;
  questWon: boolean;
  tuning: DayTuning;
}): number | null => {
  if (input.heroes < 1) return null;
  if (input.questWon && input.tuning.questSkips) return 0;
  return dropsThisNight(input.heroes, input.night, input.tuning);
};

/** One group's moves for the day. Terrain is not a modifier the engine has yet, so it is always 0 (no term shown). */
export const rollView = (input: {
  groupId: string;
  name: string;
  shift: {
    raw: number;
    virtue: number;
    corruption: number;
    split?: number;
    boon?: number;
    total: number;
  };
}): DayRollView => ({
  groupId: input.groupId,
  name: input.name,
  rolled: input.shift.raw,
  virtue: input.shift.virtue,
  terrain: 0,
  corruption: input.shift.corruption,
  ...(input.shift.split ? { split: input.shift.split } : {}),
  ...(input.shift.boon ? { boon: input.shift.boon } : {}),
  total: input.shift.total,
});

const signed = (n: number, word: string): string =>
  n < 0 ? `(−${Math.abs(n)} ${word})` : `(+${n} ${word})`;

/**
 * `<Group name>: <total> moves`, then what changed them (EV-01, UI-021): one term per modifier, and
 * the lowest total when it held the number up (DEC-1000). A split term is only on a day from before #1220.
 */
export const rollLine = (roll: DayRollView): string => {
  const terms: string[] = [];
  if (roll.virtue !== 0) terms.push(signed(roll.virtue, "virtue"));
  if (roll.terrain !== 0) terms.push(signed(roll.terrain, "terrain"));
  if (roll.corruption !== 0) terms.push(signed(roll.corruption, "corruption"));
  if (roll.split) terms.push(signed(roll.split, "split"));
  if (roll.boon) terms.push(signed(roll.boon, "boon"));
  const sum =
    roll.rolled +
    roll.virtue +
    roll.terrain +
    roll.corruption +
    (roll.split ?? 0) +
    (roll.boon ?? 0);
  if (sum < roll.total) terms.push(`(never below ${roll.total})`);
  return [`${roll.name}: ${roll.total} ${roll.total === 1 ? "move" : "moves"}`, ...terms].join(" ");
};
