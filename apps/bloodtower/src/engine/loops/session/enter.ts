import type { EngineEffect } from "../../effects.ts";
import type { LoopContext } from "../../loop/types.ts";
import type { ShellEffect } from "./effects.ts";
import { applyFacingLight, askFacing, facingOffers } from "./facing.ts";
import { beginContinue, beginNewGame, beginPlayAgain, toPickStory } from "./hub.ts";
import { endReconnect } from "./reconnect.ts";
import { recordOffer } from "./shellRef.ts";
import type { EnterStep, ShellState } from "./state.ts";

/** Prompt ids the Enter offers. One press each, from any joined iPad (DEC-278). */
export const BOARD_SET_UP_PROMPT = "base-board-done";
export const TOWER_CONNECT_PROMPT = "tower-connect";
export const TOWER_CALIBRATE_PROMPT = "tower-calibrate";
export const PLAY_WITHOUT_TOWER_PROMPT = "play-without-tower";

type Offer = (promptId: string, actionId: string) => void;

const offerer =
  (ctx: Pick<LoopContext<unknown>, "offerPrompt">): Offer =>
  (promptId, actionId) => {
    ctx.offerPrompt(promptId, actionId);
    recordOffer(promptId, actionId);
  };

const SCREEN: Record<EnterStep, ShellState["screen"]> = {
  join: "table-join",
  board: "base-board",
  choice: "tower-choice",
  connecting: "tower-wake",
  calibrate: "tower-wake",
  calibrating: "tower-wake",
  facing: "tower-wake",
  lighting: "tower-wake",
  "facing-pick": "tower-wake",
};

/**
 * Sets the screen for the Enter step and offers its presses. The Enter is driven by
 * `state.enter`; this only reads it. Nothing physical is offered except by a press (SCR-005).
 */
export const renderEnter = (
  state: ShellState,
  ctx: Pick<LoopContext<unknown>, "offerPrompt">,
): void => {
  const enter = state.enter;
  if (!enter) return;
  const offer = offerer(ctx);
  state.screen = SCREEN[enter.step];
  state.stage = "lobby";
  if (enter.step === "board") offer(BOARD_SET_UP_PROMPT, "board-set-up");
  if (enter.step === "choice") {
    offer(TOWER_CONNECT_PROMPT, "tower-connect");
    offer(PLAY_WITHOUT_TOWER_PROMPT, "play-without-tower");
  }
  if (enter.step === "calibrate") offer(TOWER_CALIBRATE_PROMPT, "tower-calibrate");
  for (const row of facingOffers(state)) offer(row.promptId, row.actionId);
};

/** An iPad is here and the TV is not: the night has not begun, and the iPad says so (#1195). */
export const waitingForTv = (state: ShellState): boolean =>
  state.enter?.step === "join" && !state.tvOpen;

/**
 * The first device to join moves the session on; later iPads may still join (DEC-274). It takes
 * both the TV and an iPad, whichever comes last.
 */
export const firstDeviceJoined = (state: ShellState): boolean => {
  if (state.enter?.step !== "join" || !state.tvOpen || state.devices.size === 0) return false;
  state.enter = { step: "board", failed: false };
  return true;
};

/**
 * The Enter is done. Pick story follows, with Continue above the stories while an autosave waits.
 * When the session screen ran the tower block again, the New game or Continue it came from goes on.
 */
export const finishEnter = (
  state: ShellState,
  effects: Array<EngineEffect | ShellEffect>,
): void => {
  const then = state.enterThen;
  state.enter = null;
  state.enterThen = null;
  if (then === "continue") {
    beginContinue(state);
    return;
  }
  if (then === "play-again") beginPlayAgain(state, effects);
  else if (then === "new-game") beginNewGame(state);
  else if (state.games.length > 0) toSessionScreen(state);
  else toPickStory(state);
};

/**
 * A night that began again after a crash (#1255) keeps tonight's games, so it lands on the session
 * screen: Continue for the unfinished game, New game, and the games so far. Nothing of a game is on it.
 */
const toSessionScreen = (state: ShellState): void => {
  state.confirm = null;
  state.statsGame = null;
  state.screen = "session";
  state.stage = "lobby";
};

/** The facing is known: the Enter's tower block, or the Reconnect, is done. */
export const finishFacing = (
  state: ShellState,
  effects: Array<EngineEffect | ShellEffect>,
): void => {
  if (state.reconnect) {
    endReconnect(state, true);
    return;
  }
  state.towerChoice = "connect";
  finishEnter(state, effects);
};

/** The link went while the facing question was open: back to where the connect began. */
export const failFacing = (state: ShellState): void => {
  if (state.reconnect) {
    endReconnect(state, false);
    return;
  }
  state.enter = { step: "choice", failed: true };
  state.towerLinked = false;
};

/** A connect, calibrate or facing light has ended. */
export const applyTowerResult = (
  state: ShellState,
  capabilityId: "tower.connect" | "tower.calibrate" | "lighting.set",
  ok: boolean,
  effects: Array<EngineEffect | ShellEffect>,
  facingNext = false,
): void => {
  if (capabilityId === "lighting.set") {
    applyFacingLight(state, ok);
    return;
  }
  // A Reconnect after a tower was lost mid-game: the connect, then the tower check (DEC-301).
  const running = state.reconnect;
  if (running) {
    if (capabilityId === "tower.connect" && running.step === "connecting") {
      if (ok) state.reconnect = { ...running, step: "calibrate" };
      else endReconnect(state, false);
    } else if (capabilityId === "tower.calibrate" && running.step === "calibrating") {
      if (ok && facingNext) askFacing(state);
      else endReconnect(state, ok);
    }
    return;
  }
  const step = state.enter?.step;
  if (capabilityId === "tower.connect" && step === "connecting") {
    state.enter = ok ? { step: "calibrate", failed: false } : { step: "choice", failed: true };
  } else if (capabilityId === "tower.calibrate" && step === "calibrating") {
    if (ok && facingNext) {
      askFacing(state);
      return;
    }
    if (ok) {
      state.towerChoice = "connect";
      finishEnter(state, effects);
      return;
    }
    state.enter = { step: "choice", failed: true };
  } else {
    return;
  }
  // A failed attempt leaves the session unlinked, so a lost link cannot pause play later.
  if (!ok) state.towerLinked = false;
};
