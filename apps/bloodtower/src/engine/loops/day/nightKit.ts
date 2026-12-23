// TEST ONLY: a night with the Tower for tests that drive the day loop alone, without the shell.
import type { PlayState } from "../chapter/playState.ts";
import { ensureClock } from "./clock.ts";
import type { DayLocal } from "./loop.ts";
import { countSkull } from "./night.ts";

/** The Tower senses one skull at the night's step, as `skullDrops.ts` counts it. */
export const dropAtNight = (play: PlayState, local: DayLocal): void => {
  if (countSkull(play, local.phase) !== "tonight") throw new Error("No skull was due.");
  ensureClock(play).night.toPlace = true;
};
