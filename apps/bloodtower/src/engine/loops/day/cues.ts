import type { TowerMood } from "@dark-tower/pack-core";
import { requestTowerCommand, shellState } from "../session/shellRef.ts";
import { DEFAULT_TOWER_VOLUME } from "../session/sound.ts";
import { publicMood } from "./mood.ts";

/** CUE-006 / DEC-108: one short sound when the day's move rolls are applied. Index TBD on Bob's sound feel notes. */
export const MOVE_ROLL_CUE_SOUND_INDEX = 1;

/** Mood resolved for the latest move-roll cue. Null when the reserve was unknown. */
let lastCueMood: TowerMood | null = null;

export const lastMoveRollMood = (): TowerMood | null => lastCueMood;

/**
 * The move-roll cue plays at the volume an iPad kept on Pick story (EV-09).
 * DEC-970 / DEC-971: the public mood is resolved from the reserve at cue time so a
 * later Cleanse can calm the next cue. The sanctioned command names no Board target.
 * Light and mood-specific sound stay with #1140.
 */
export const requestMoveRollCue = (): void => {
  const shell = shellState();
  lastCueMood = publicMood(shell.play);
  if (!shell.towerLinked) return;
  requestTowerCommand("sound.play-stateful", {
    soundIndex: MOVE_ROLL_CUE_SOUND_INDEX,
    volume: shell.keptVolume ?? DEFAULT_TOWER_VOLUME,
  });
};
