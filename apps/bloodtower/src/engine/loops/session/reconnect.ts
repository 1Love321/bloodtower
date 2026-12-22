import type { EngineEffect } from "../../effects.ts";
import type { GameLocal } from "../game/loop.ts";
import type { ShellEffect } from "./effects.ts";
import { forgetFacing } from "./facing.ts";
import { dropTowerStepsFromPieceCheck } from "./pieceCheck.ts";
import { reofferLoopPrompts } from "./reoffer.ts";
import { CHOOSING_SCREENS } from "./screens.ts";
import type { PauseReturn, ShellState } from "./state.ts";

type Effects = Array<EngineEffect | ShellEffect>;

/** The pause's three presses, in the order the iPad shows them (DEC-301). */
export const pauseReconnectPrompt = (serial: number): string => `pause-${serial}-reconnect`;
export const pauseGoWithoutPrompt = (serial: number): string => `pause-${serial}-go-without`;
export const pauseQuitPrompt = (serial: number): string => `pause-${serial}-quit`;

/** The gear Tower panel's two picks (Bob 2026-10-31, DEC-229). The pick text is what the board mirrors. */
export const TOWER_PICK_RECONNECT = "Reconnect";
export const RECONNECT_CANCEL_PROMPT = "reconnect-cancel";

export const TOWER_PICK_WITHOUT = "Go on without";

/** The screen a tower-lost pause came from, or null when a game is not in a state that pauses. */
export const pauseReturnOf = (state: ShellState): PauseReturn | null => {
  const { screen } = state;
  if (screen === "play" || screen === "setup" || screen === "piece-check") return screen;
  return CHOOSING_SCREENS.find((row) => row === screen) ?? null;
};

/**
 * Pause stopped the loops, so the offers they made are gone. Every waiting loop offers again
 * once play goes on; nothing is pressed for the table.
 */
export const reofferPlayPrompts = (state: ShellState): void => {
  for (const frame of state.loops.stack) {
    if (frame.loopId === "game") {
      frame.local = { ...(frame.local as GameLocal), awaitingPress: false };
    }
  }
  reofferLoopPrompts(state);
};

/** Ends a tower-lost pause: the game goes back to the node it paused at. */
export const resumeAfterTowerPause = (state: ShellState): void => {
  const back = state.pause?.returnTo ?? (state.pieceCheck ? "piece-check" : "play");
  state.pause = null;
  state.reconnect = null;
  state.screen = back;
  state.stage = back === "play" || back === "piece-check" ? "playing" : "lobby";
  reofferPlayPrompts(state);
};

/**
 * Go on without the tower, confirmed (DEC-301, DEC-305). The rest of the game uses the stand-ins.
 * Tonight's choice reads "without", so the session screen's tower line does too.
 */
export const goOnWithout = (state: ShellState): void => {
  state.towerWithout = true;
  state.towerLinked = false;
  state.towerChoice = "without";
  forgetFacing(state);
  if (state.pause?.cause === "tower-lost") resumeAfterTowerPause(state);
  if (state.pieceCheck) dropTowerStepsFromPieceCheck(state);
};

/** Reconnect, on a press only: connect the tower, then the tower check (MEC-018) before play goes on. */
export const startReconnect = (
  state: ShellState,
  origin: "pause" | "menu",
  effects: Effects,
): void => {
  if (state.reconnect) return;
  if (!state.pause) {
    state.pause = { cause: "tower-lost", returnTo: pauseReturnOf(state) ?? "play" };
    state.pauseSerial += 1;
  }
  state.stage = "paused";
  state.towerLinked = true;
  state.reconnect = { step: "connecting", origin };
  state.screen = "tower-wake";
  effects.push({ kind: "tower-command", v: 1, capabilityId: "tower.connect", params: {} });
};

/**
 * Cancel on a Reconnect the Menu started: the game keeps playing without the tower and the
 * iPad that pressed is back on the Tower panel. The pause path has no Cancel (EV-13).
 */
export const cancelMenuReconnect = (state: ShellState, deviceId: string): void => {
  if (state.reconnect?.origin !== "menu") return;
  state.towerLinked = false;
  forgetFacing(state);
  resumeAfterTowerPause(state);
  state.gearPanel = "tower";
  state.gearOwner = deviceId;
  state.gearPaused = true;
  state.gearPicked = null;
};

/** The connect or the tower check ended. Success goes on; failure goes back to where it began. */
export const endReconnect = (state: ShellState, ok: boolean): void => {
  const running = state.reconnect;
  if (!running) return;
  if (ok) {
    state.towerWithout = false;
    state.towerLinked = true;
    state.towerChoice = "connect";
    resumeAfterTowerPause(state);
    return;
  }
  state.reconnect = null;
  if (running.origin === "pause") {
    state.screen = "pause";
    return;
  }
  // The game was playing without the tower and still is.
  state.towerLinked = false;
  resumeAfterTowerPause(state);
};

/** The Menu's Tower panel: Yes on Reconnect, or Done on Go on without. */
export const applyTowerPick = (state: ShellState, pick: string, effects: Effects): void => {
  if (pick === TOWER_PICK_RECONNECT) {
    if (state.pause?.cause === "tower-lost") startReconnect(state, "pause", effects);
    else if (state.screen === "play" && state.stage === "playing") {
      startReconnect(state, "menu", effects);
    } else {
      effects.push({
        kind: "press-error",
        v: 1,
        code: "invalid-state",
        message: "The tower can only be reconnected in a game.",
      });
    }
    return;
  }
  if (pick === TOWER_PICK_WITHOUT) {
    if (state.pause?.cause === "tower-lost" || pauseReturnOf(state) !== null) goOnWithout(state);
    else {
      effects.push({
        kind: "press-error",
        v: 1,
        code: "invalid-state",
        message: "The tower can only be set aside in a game.",
      });
    }
  }
};
