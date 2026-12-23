import type { PromptSlot } from "../../loop/runtime.ts";
import { bindPlayState } from "../chapter/playState.ts";
import { isOnOutcome } from "../game/loop.ts";
import { facingOffers } from "./facing.ts";
import { isChoosing } from "./screens.ts";
import type { ShellState } from "./state.ts";

/** The shell state the loop bodies read during `advanceLoops`. Set only for the duration of a step. */
let active: ShellState | null = null;

export const bindShellState = (state: ShellState): void => {
  active = state;
  state.offered = [];
  bindPlayState(state.play);
};

export const recordOffer = (promptId: string, actionId: string): void => {
  if (!active) return;
  active.offered.push({ promptId, actionId, open: true });
};

export const matchOffer = (
  state: ShellState,
  promptId: string,
  actionId: string,
): PromptSlot | null => {
  const hit = state.offered.find(
    (offer) => offer.promptId === promptId && offer.actionId === actionId && offer.open,
  );
  return hit ?? null;
};

export const clearShellState = (): void => {
  active = null;
};

export const shellState = (): ShellState => {
  if (!active) throw new Error("Shell state is not bound for loop execution.");
  return active;
};

/** The bound shell state, or null outside a shell step (unit tests, view projection). */
export const tryShellState = (): ShellState | null => active;

/**
 * The role a story gives a hero, searching the bound story first, then the others. Undefined when no
 * story lists the hero or its card names no role. The one lookup the picks and the day loop share.
 */
export const storyHeroRole = (shell: ShellState, heroId: string): string | undefined => {
  const bound = shell.stories.find((story) => story.card.id === shell.boundStoryId);
  const ordered = bound ? [bound, ...shell.stories.filter((s) => s !== bound)] : shell.stories;
  for (const story of ordered) {
    const role = story.heroes.find((hero) => hero.id === heroId)?.card?.role;
    if (role) return role;
  }
  return undefined;
};

let pendingCheckpoint: { gameId: string; day: number } | null = null;

export const requestCheckpoint = (gameId: string, day: number): void => {
  pendingCheckpoint = { gameId, day };
};

export const takePendingCheckpoint = (): { gameId: string; day: number } | null => {
  const row = pendingCheckpoint;
  pendingCheckpoint = null;
  return row;
};

type PendingOutcomeShown = { gameId: string; sceneId: string; outcome: "won" | "lost" };

let pendingOutcomeShown: PendingOutcomeShown | null = null;

/** The outcome scene came on screen (C5/09 EV-12). The step turns this into one effect. */
export const requestOutcomeShown = (shown: PendingOutcomeShown): void => {
  pendingOutcomeShown = shown;
};

export const takePendingOutcomeShown = (): PendingOutcomeShown | null => {
  const row = pendingOutcomeShown;
  pendingOutcomeShown = null;
  return row;
};

type PendingTowerCommand = {
  capabilityId: string;
  params: Record<string, unknown>;
};

let pendingTowerCommands: PendingTowerCommand[] = [];

export const requestTowerCommand = (
  capabilityId: string,
  params: Record<string, unknown>,
): void => {
  pendingTowerCommands.push({ capabilityId, params });
};

export const takePendingTowerCommands = (): PendingTowerCommand[] => {
  const row = pendingTowerCommands;
  pendingTowerCommands = [];
  return row;
};

/** Pause prompts must show even when a play loop is the stack top (chapter / day / group turn). */
export const ensurePauseOffers = (state: ShellState): void => {
  if (state.stage !== "paused" || !state.pause) return;
  const serial = state.pauseSerial;
  const offer = (promptId: string, actionId: string) => {
    if (!state.offered.some((o) => o.promptId === promptId && o.actionId === actionId)) {
      state.offered.push({ promptId, actionId, open: true });
    }
  };
  // Reconnect, Go on without, Quit: the order the iPad shows them (DEC-301).
  if (state.pause.cause === "tower-lost") {
    offer(`pause-${serial}-reconnect`, "reconnect");
    offer(`pause-${serial}-go-without`, "go-on-without");
  }
  if (!isChoosing(state.pause.returnTo)) offer(`pause-${serial}-quit`, "quit-story");
};

/** A Reconnect's presses: Calibrate (MEC-018), then the facing question (MEC-017). */
export const ensureReconnectOffers = (state: ShellState): void => {
  const running = state.reconnect;
  if (!running) return;
  const offer = (promptId: string, actionId: string) => {
    if (!state.offered.some((o) => o.promptId === promptId && o.actionId === actionId)) {
      state.offered.push({ promptId, actionId, open: true });
    }
  };
  if (running.step === "calibrate") offer("tower-calibrate", "tower-calibrate");
  for (const row of facingOffers(state)) offer(row.promptId, row.actionId);
  // Only the Menu's Reconnect can be cancelled; the pause's has no body button (EV-13).
  const busy = running.step === "calibrating" || running.step === "lighting";
  if (running.origin === "menu" && !busy) {
    offer("reconnect-cancel", "reconnect-cancel");
  }
};

/** Quit story lives in the iPad menu. Reconnect is the Tower item there (DEC-301, DEC-229). */
export const ensurePlayMenuOffers = (state: ShellState): void => {
  if (state.screen !== "play" || state.pause || state.stage !== "playing") return;
  if (!state.offered.some((offer) => offer.promptId === "menu-quit")) {
    state.offered.push({ promptId: "menu-quit", actionId: "quit-story", open: true });
  }
  // Abandon game sits beside it, offered only while a game is on (#1255), never on its outcome.
  if (
    !isOnOutcome(state.loops.stack) &&
    !state.offered.some((offer) => offer.promptId === "menu-abandon")
  ) {
    state.offered.push({ promptId: "menu-abandon", actionId: "abandon-game", open: true });
  }
};
