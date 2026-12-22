import type { SetupScreen } from "../../../protocols/v2/common.ts";

/** Flow screens the shell uses beyond protocol setup ids. */
export type ShellScreen =
  | SetupScreen
  | "table-join"
  | "base-board"
  | "tower-choice"
  | "tower-wake"
  | "session"
  | "session-over"
  | "piece-check"
  | "play"
  | "pause"
  | "not-playable";

/** The session Enter's screens (MEC-039). They run once, before the first Pick story. */
export const ENTER_SCREENS: readonly ShellScreen[] = [
  "table-join",
  "base-board",
  "tower-choice",
  "tower-wake",
];

export const isSetupScreen = (screen: ShellScreen): screen is SetupScreen =>
  screen === "pick-story" ||
  screen === "game-settings" ||
  screen === "claim-heroes" ||
  screen === "setup";

/** Choosing the game: no game has started, so a lost tower pauses with nothing to quit (#1195). */
export const CHOOSING_SCREENS = [
  "pick-story",
  "not-playable",
  "game-settings",
  "claim-heroes",
] as const;

export const isChoosing = (screen: string | undefined): boolean =>
  CHOOSING_SCREENS.some((row) => row === screen);
