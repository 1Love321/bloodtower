import {
  type MoodCuts,
  moodCutsFrom,
  moodFromReserve,
  type TowerMood,
} from "@dark-tower/pack-core";
import type { PlayState } from "../chapter/playState.ts";
import { captureClock, type DayClock } from "./clock.ts";

/** Public mood from a day clock. Missing cuts on an old save use the provisional defaults. */
export const moodOfClock = (clock: DayClock | null): TowerMood | null => {
  if (!clock) return null;
  const cuts: MoodCuts = clock.tuning.moodCuts ?? moodCutsFrom();
  return moodFromReserve(clock.supply, cuts);
};

/**
 * DEC-971: the public Tower mood for this play. Unknown reserve (no clock) is null,
 * never a guessed mood. Does not draw RNG or name a Board target.
 */
export const publicMood = (play: PlayState | null | undefined): TowerMood | null => {
  if (!play) return null;
  return moodOfClock(captureClock(play));
};
