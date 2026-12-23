import type { GearPanelId } from "../../../protocols/v2/views.ts";
import type { HintId } from "../../hints/copy.ts";
import type { LoopRuntimeState, PromptSlot } from "../../loop/runtime.ts";
import { emptyLoopRuntime } from "../../loop/runtime.ts";
import type { LoopRegistry } from "../../loop/types.ts";
import type { ViewState } from "../../views/state.ts";
import type { PlayContent, PlayState } from "../chapter/playState.ts";
import type { FacingStep, SideLight, TowerFacing } from "./facing.ts";
import type { ShellStory } from "./pack.ts";
import {
  DRUM_HOME,
  type DrumPositions,
  type PieceCheckState,
  type PieceCheckStepId,
} from "./pieceCheck.ts";
import { PROVING_GROUNDS_PLAY } from "./playContent.ts";
import { createShellRegistry } from "./registry.ts";
import type { ShellScreen } from "./screens.ts";
import type { SkullCountState } from "./skullCount.ts";
import type { TowerSnapshot } from "./tower.ts";
import { TOWER_DISCONNECTED } from "./tower.ts";

export const SHELL_ENGINE_VERSION = "0.0.0-skull-drops";

/** Engines that rolled the day's moves (before #1220). A day in their log is replayed with its roll. */
export const ROLLED_MOVES_VERSIONS: readonly string[] = ["0.0.0-c3-08"];

/** Engines from before #1221: Enter asked no skull count, and any skulled building could draw. */
export const UNASKED_SKULLS_VERSIONS: readonly string[] = [
  ...ROLLED_MOVES_VERSIONS,
  "0.0.0-day-moves",
];

/** Engines from before #1222: the table recorded where each skull landed. */
export const RECORDED_LANDINGS_VERSIONS: readonly string[] = [
  ...UNASKED_SKULLS_VERSIONS,
  "0.0.0-enter-count",
];

/** Engines from before #1188: every group had End turn, and the table pressed for the night's drop. */
export const PRESSED_DROPS_VERSIONS: readonly string[] = [
  ...RECORDED_LANDINGS_VERSIONS,
  // From #1222: no count was entered at the end of a night, so Continue shows it as unavailable.
  "0.0.0-skulls-placed",
  "0.0.0-skulls-counted",
];

/**
 * Checkpoints written by these engines still load. C3-08 stores corruptions by ID, and a save with
 * only counts is refused, not migrated (DEC-895): every earlier version is gone from this list.
 */
export const SUPPORTED_CHECKPOINT_VERSIONS: readonly string[] = [
  SHELL_ENGINE_VERSION,
  ...PRESSED_DROPS_VERSIONS,
];

export type PauseCause = "disconnect" | "tower-lost";

/** The screen a tower-lost pause came from: Reconnect and Go on without return to it (DEC-711). */
export type PauseReturn =
  | "play"
  | "setup"
  | "piece-check"
  | "pick-story"
  | "not-playable"
  | "game-settings"
  | "claim-heroes";

/**
 * A Reconnect running after a tower was lost mid-game (DEC-301): the connect, then the tower check
 * (MEC-018, as C1 built it) and the facing question (MEC-017). `origin` is where a failure returns to: the pause, or the play it came from.
 */
export type ReconnectState = {
  step: "connecting" | "calibrate" | "calibrating" | FacingStep;
  origin: "pause" | "menu";
  /** The Tower did not light for the facing question. */
  failed?: boolean;
  /** The last light the facing question asked the Tower for. */
  light?: SideLight;
};

/** Where the session Enter is (MEC-039). `null` on the state once the Enter has finished. */
export type EnterStep =
  | "join"
  | "board"
  | "choice"
  | "connecting"
  | "calibrate"
  | "calibrating"
  | FacingStep;

export type EnterState = {
  step: EnterStep;
  /** The last connect, calibrate or light failed; the step it went back to says so. */
  failed: boolean;
  /** The last light the facing question asked the Tower for. */
  light?: SideLight;
};

/** Tonight's tower choice. It lasts the session (DEC-152). */
export type TowerChoice = "undecided" | "connect" | "without";

// One iPad's volume step on Pick story (connect track only, DEC-903): `levels` until Keep, then
// `done`. An iPad with no entry is at the start of `levels`. `played` is the volume whose
// sound has played (the tower's answer on the connect track); `pending` waits for that answer.
export type DeviceSound = {
  phase: "levels" | "done";
  played: number | null;
  pending: number | null;
};

export type AutosaveSnapshot = {
  gameId: string;
  packId: string;
  /** Internal seed; never shown in the UI (DEC-217). */
  seed: string;
  day: number;
};

/**
 * What this game's presses have added up to (SCR-019 slice). A null count is not known:
 * a game saved before C2/07 has no counts, and no skull is known until the first is recorded.
 */
export type GameTally = {
  moves: number | null;
  buildings: number | null;
  /** Days on which a skull drop was recorded. A day that drops two skulls counts once. */
  skulls: number | null;
  /** The last day a drop was recorded on, so a second skull that day is not counted again. */
  skullDay: number | null;
};

export const emptyTally = (): GameTally => ({
  moves: 0,
  buildings: 0,
  skulls: null,
  skullDay: null,
});

/** One game tonight, for the session screen's list and its stats (SCR-021, SCR-019). */
export type TonightGame = {
  gameId: string;
  outcome: "quit" | "won" | "lost";
  /** The story, settings and held heroes Play again starts from (DEC-708). */
  storyId: string;
  settingValues: Record<string, string>;
  /** hero id → the iPad that held them when the game ended. */
  holdings: Record<string, string>;
  /** The day the game ended on, or null before the first day began. */
  day: number | null;
  moves: number | null;
  buildings: number | null;
  skulls: number | null;
  /** The optional 1 to 5 fun rating, one per iPad (Q-C3-21); never blocks anything. */
  ratings: Record<string, number>;
};

/** What the session screen is asking "Are you sure?" about (DEC-709, DEC-713). */
export type SessionConfirm = "new-game" | "done" | "play-again";

/** Where the tower block leads when the session screen ran it again (DEC-711). */
export type EnterThen = "new-game" | "continue" | "play-again";

/** The iPad half of the view a hint holds: the screen before the hint began. */
export type HintHold = {
  table: NonNullable<ViewState["table"]> | null;
  actions: ViewState["actions"];
};

export type ShellState = {
  version: typeof SHELL_ENGINE_VERSION;
  sessionId: string;
  seed: string;
  eventSeq: number;
  loops: LoopRuntimeState;
  registry: LoopRegistry;
  stories: ShellStory[];
  focusStoryId: string;
  boundStoryId: string;
  chosenStoryId: string | null;
  settingValues: Record<string, string>;
  setSerial: number;
  /** The Game settings row the TV has in focus (#1180), or null for the first. Not kept. */
  settingFocus: string | null;
  /**
   * Help on the TV (#1180): the sheet, the iPad that asked, and the screen it was asked on. It goes
   * when that screen does, when its iPad leaves, or when any iPad closes it. Not kept.
   */
  sharedHelp: { screen: string; by: string; on: ShellScreen } | null;
  /** The skull count an iPad opened to stop for tonight (#1223). Never saved. */
  skullCount: SkullCountState | null;
  devices: Set<string>;
  /** hero id → device id holding them, or null when unclaimed. */
  holdings: Record<string, string | null>;
  tower: TowerSnapshot;
  /** Which way the Tower stands on the Board, as a player said (MEC-017). */
  facing: TowerFacing;
  /**
   * The Story board is open on the TV. The night waits for it as it waits for the first iPad
   * (#1195). True unless the host says otherwise; it is only read while the join waits.
   */
  tvOpen: boolean;
  /** `null` once the Enter has finished. A checkpoint from before C2/05 has none. */
  enter: EnterState | null;
  /** Set when the session screen ran the tower block again; the Enter's end goes there. */
  enterThen: EnterThen | null;
  towerChoice: TowerChoice;
  /** Per iPad, by device id. Browser audio is lost on a reload, so a restart clears it. */
  sound: Record<string, DeviceSound>;
  /** The volume an iPad kept on Pick story, or null until one does. The start-of-day cue uses it. */
  keptVolume: number | null;
  /**
   * True after this session pressed connect. A drop pauses only then (DEC-155 slice).
   * A session that never connected stays in play, including after Continue.
   */
  towerLinked: boolean;
  /**
   * True once this game went on without the tower (DEC-301, Go on without). A Continue of the
   * game keeps it: the tower is not asked for again and the skull drop stays simulated.
   */
  towerWithout: boolean;
  /** A Reconnect in progress, or null. It is not kept across a restart. */
  reconnect: ReconnectState | null;
  screen: ShellScreen;
  setupAt: number;
  setupSteps: { id: string; label: string }[];
  /**
   * The starting purse the spin set (CU/15, DEC-114), or null before the spin. It is set once: a
   * later press changes nothing. A checkpoint keeps it, so Continue never offers the spin again.
   */
  startingPurse: number | null;
  /**
   * The heroes the story started with, in roster order, set by the last setup step's Done. Until the
   * opening ends and seats them, a pause for a missing player offers these and no others (Bob,
   * 2026-12-21). Null before the story starts, and on a save from before it was kept.
   */
  party: string[] | null;
  /**
   * Counts the purse rolls (#1185). Ephemeral: a restart clears it, so nothing rolls or sounds after
   * Continue. The TV rolls the die, with its sound, only when it sees this go up.
   */
  purseCue: number;
  /**
   * Opening moment index. `-1` before the story starts, `OPENING_MOMENTS.length` once
   * Continue has left the last moment. A checkpoint keeps this so Continue can resume it.
   */
  openingIndex: number;
  /**
   * The pack's tuning as the story started (#1219). The play is built from it when the opening ends,
   * so a game continued from inside its opening keeps its numbers when the pack has changed since.
   * A pack with no tuning leaves only the supply here. Null before a story starts.
   */
  startTuning: unknown;
  stage: "lobby" | "playing" | "paused" | "ended";
  pause: { cause: PauseCause; returnTo?: PauseReturn } | null;
  pauseSerial: number;
  autosave: AutosaveSnapshot | null;
  activeGameId: string | null;
  /** True after the player chose Continue and the saved game was loaded. */
  resumedFromAutosave: boolean;
  /** Set for one step when Continue wants the saved game loaded; the host reads and clears it. */
  continueRequested: boolean;
  sessionEnded: boolean;
  /** Tonight's games, oldest first (SCR-021). A host restart keeps them with the checkpoint. */
  games: TonightGame[];
  /** The session screen's "Are you sure?", or null. */
  confirm: SessionConfirm | null;
  /** The game (its place in `games`, from 1) whose stats the session screen shows, or null. */
  statsGame: number | null;
  /** The active game began from Play again: its claims come prefilled and Pick story is skipped. */
  playAgain: boolean;
  /** The active game's counts. A restart keeps them with the checkpoint. */
  tally: GameTally;
  /** Every action offered in the latest advance; the runtime keeps only one prompt slot. */
  offered: PromptSlot[];
  playContent: PlayContent | null;
  play: PlayState | null;
  /** Hint ids already shown this game (CU/09). A checkpoint keeps them, so none repeats. */
  hintsShown: string[];
  /** The hint on the Story board now, or null. It ends after `AUTO_ADVANCE_MS`; not kept across a restart. */
  hint: HintId | null;
  /** Hints earned while another was showing; they follow one at a time. */
  hintQueue: string[];
  /**
   * What the iPads keep showing while a hint is on the board (the table and the offers the step
   * before it left, with every button greyed). Null when no hint shows. Not kept across a restart.
   */
  hintHold: HintHold | null;
  /** Tower volume 0, 1, or 2. Kept across a panel close and a restart. */
  towerVolume: 0 | 1 | 2;
  /**
   * Saved drum positions (DEC-716, C2-11), updated by every rotate the engine sends, including
   * Turn the drums during Continue's piece check. Absent in older saves -> home (0, 0, 0).
   */
  drums: DrumPositions;
  /** Active Continue piece check (C2-11), or null outside the check. */
  pieceCheck: PieceCheckState | null;
  /** Piece-check steps skipped and still unconfirmed (MEC-018, C2-11), shown in the board top band. */
  unconfirmedPieces: PieceCheckStepId[];
  /** C2 never splits the party. The label stays "Split party". */
  partySplit: boolean;
  /** Ephemeral. A restart clears these even if a checkpoint captured them. */
  gearPanel: GearPanelId | null;
  gearOwner: string | null;
  gearPaused: boolean;
  gearPicked: string | null;
  gearCard: string | null;
  gearPreviewVolume: 0 | 1 | 2 | null;
  gearFirstHero: string | null;
  gearSecondHero: string | null;
  gearPieceChecks: number;
  gearOpens: number;
};

export const initialHoldings = (story: ShellStory): Record<string, string | null> =>
  Object.fromEntries(story.heroes.map((hero) => [hero.id, null]));

export const initialShellState = (input: {
  sessionId: string;
  seed: string;
  stories?: ShellStory[];
}): ShellState => {
  const stories = input.stories ?? [];
  const boundStory = stories.find((story) => story.card.playable) ?? stories[0];
  const bound = boundStory?.card.id ?? "test";
  return {
    version: SHELL_ENGINE_VERSION,
    sessionId: input.sessionId,
    seed: input.seed,
    eventSeq: 0,
    loops: emptyLoopRuntime(),
    registry: createShellRegistry(),
    stories,
    focusStoryId: bound,
    boundStoryId: bound,
    chosenStoryId: null,
    settingValues: {},
    setSerial: 0,
    settingFocus: null,
    sharedHelp: null,
    skullCount: null,
    devices: new Set(),
    holdings: boundStory ? initialHoldings(boundStory) : {},
    tower: TOWER_DISCONNECTED,
    facing: { kingdom: null, confirmed: false },
    tvOpen: true,
    enter: { step: "join", failed: false },
    enterThen: null,
    towerChoice: "undecided",
    sound: {},
    keptVolume: null,
    towerLinked: false,
    towerWithout: false,
    reconnect: null,
    screen: "table-join",
    setupAt: 0,
    setupSteps: [],
    startingPurse: null,
    party: null,
    purseCue: 0,
    openingIndex: -1,
    startTuning: null,
    stage: "lobby",
    pause: null,
    pauseSerial: 0,
    autosave: null,
    activeGameId: null,
    resumedFromAutosave: false,
    continueRequested: false,
    sessionEnded: false,
    games: [],
    confirm: null,
    statsGame: null,
    playAgain: false,
    tally: emptyTally(),
    offered: [],
    playContent: PROVING_GROUNDS_PLAY,
    play: null,
    hintsShown: [],
    hint: null,
    hintQueue: [],
    hintHold: null,
    towerVolume: 1,
    drums: { ...DRUM_HOME },
    pieceCheck: null,
    unconfirmedPieces: [],
    partySplit: false,
    gearPanel: null,
    gearOwner: null,
    gearPaused: false,
    gearPicked: null,
    gearCard: null,
    gearPreviewVolume: null,
    gearFirstHero: null,
    gearSecondHero: null,
    gearPieceChecks: 0,
    gearOpens: 0,
  };
};
