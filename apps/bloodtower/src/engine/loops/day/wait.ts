import { AUTO_ADVANCE_MS } from "../../../protocols/v2/views.ts";
import type { LoopFrame } from "../../loop/types.ts";
import { openBattleWait } from "../battle/play.ts";
import { openBuildingWait } from "../encounter/loop.ts";
import { openTombWait } from "../tomb/loop.ts";

/**
 * The effects panel's wait, as data (C3/20, C3/11 ruling 1). The engine holds no clock: it names
 * the wait and its longest length, and the host runs it. The panel ends on the narration's
 * audio-end event when it has a line (never on a timer), or when `maxMs` are up when it has none.
 * Either way the host sends one `wait-end` event, and the day loop moves on only then.
 */
export type EffectsWait = {
  /** One id per day, so a late or repeated end for another wait is refused. */
  id: string;
  /** The longest the panel stays with no audio, in ms. Always `AUTO_ADVANCE_MS`. */
  maxMs: number;
  /** The narration line whose audio end ends the wait early, or null when there is no audio. */
  lineId: string | null;
};

export const effectsWaitFor = (day: number, lineId: string | null): EffectsWait => ({
  id: `effects-day-${day}`,
  maxMs: AUTO_ADVANCE_MS,
  lineId,
});

/** The wait the day loop is in now and has not finished, or null. The host reads this and runs it. */
export const openEffectsWait = (stack: readonly LoopFrame[]): EffectsWait | null => {
  const frame = stack.find((row) => row.loopId === "day");
  const local = frame?.local as { phase?: string; wait?: EffectsWait | null; waitDone?: boolean };
  if (local && local.phase === "effects" && !local.waitDone && local.wait) return local.wait;
  // A building result with no Next waits the same way (C3/13, EV-15, EV-16): same host timer.
  return openBuildingWait(stack);
};

/**
 * The day's moves on the TV (DEC-108): shown with no press, then the first group's turn starts. The
 * groups card of a day that began with a Split or Rejoin goes first, for as long again.
 */
export const movesWaitFor = (day: number, afterGroupsCard: boolean): EffectsWait => ({
  id: `moves-day-${day}`,
  maxMs: afterGroupsCard ? 2 * AUTO_ADVANCE_MS : AUTO_ADVANCE_MS,
  lineId: null,
});

/** The start-of-day wait the day loop is in now and has not finished, or null. */
export const openMovesWait = (stack: readonly LoopFrame[]): EffectsWait | null => {
  const local = stack.find((row) => row.loopId === "day")?.local as
    | { phase?: string; wait?: EffectsWait | null; waitDone?: boolean }
    | undefined;
  if (!local || local.phase !== "roll" || local.waitDone || !local.wait) return null;
  return local.wait;
};

/** The event scene's result step waits the same way (C3/12): one id per day and group. */
export const eventWaitFor = (day: number, groupId: string, lineId: string | null): EffectsWait => ({
  id: `event-day-${day}-${groupId}`,
  maxMs: AUTO_ADVANCE_MS,
  lineId,
});

/** The event result wait the day loop is in now and has not finished, or null. */
export const openEventWait = (stack: readonly LoopFrame[]): EffectsWait | null => {
  const frame = stack.find((row) => row.loopId === "day");
  const local = frame?.local as
    | { phase?: string; wait?: EffectsWait | null; waitDone?: boolean }
    | undefined;
  if (!local || local.phase !== "event" || local.waitDone || !local.wait) return null;
  return local.wait;
};

/**
 * The night's skulls are in the Tower (DEC-1004): the TV says to put them on the Board and the night
 * goes on without a press. `serial` keeps a second go, after a count was undone, from ending early.
 */
export const placeWaitFor = (day: number, serial: number): EffectsWait => ({
  id: `skull-put-day-${day}-${serial}`,
  maxMs: 2 * AUTO_ADVANCE_MS,
  lineId: null,
});

/** The skulls' wait the day loop is in now and has not finished, or null. */
export const openPlaceWait = (stack: readonly LoopFrame[]): EffectsWait | null => {
  const local = stack.find((row) => row.loopId === "day")?.local as
    | { phase?: string; wait?: EffectsWait | null; waitDone?: boolean }
    | undefined;
  if (!local || local.phase !== "skull-put" || local.waitDone || !local.wait) return null;
  return local.wait;
};

/** Whichever wait the day loop is in: the day's moves, the night's skulls, the effects panel's or an event's. The host runs it. */
export const openDayWait = (stack: readonly LoopFrame[]): EffectsWait | null =>
  openMovesWait(stack) ??
  openPlaceWait(stack) ??
  openEffectsWait(stack) ??
  openEventWait(stack) ??
  openBattleWait(stack) ??
  openTombWait(stack);
