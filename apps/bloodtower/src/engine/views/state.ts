import type { ViewScreen } from "../../protocols/v2/common.ts";
import type {
  BattleScene,
  GearView,
  HintView,
  LastChoiceScene,
  PieceCheckView,
  SharedHelp,
  SkullCountView,
  SkullCueView,
  TombScene,
  TowerScene,
} from "../../protocols/v2/views.ts";
import type { CompassSlot } from "../loops/chapter/board.ts";
import type { HeroCardData } from "../loops/session/pack.ts";
import type { ChapterBeatView, FallenPick } from "./chapter.ts";
import type { OutcomeView } from "./outcome.ts";

export type PrivateLine = {
  id: string;
  text: string;
};

/** A hero at the table. `deviceId` is null until an iPad claims them. */
export type SeatedHero = {
  id: string;
  name: string;
  deviceId: string | null;
  lines: PrivateLine[];
  /** Board only, at Pick (CU/08). Never copied to a device view. */
  card?: HeroCardData;
};

export type LoopLevel = {
  id: string;
  label: string;
  /** Public text this level shows. The same string is safe on the board. */
  shows: string;
};

/**
 * An action the engine offers. `deviceId` null means every joined device.
 * The wire view drops `deviceId`: the client sees prompt, action, label, and open or a reason.
 */
export type ViewAction = {
  promptId: string;
  actionId: string;
  label: string;
  deviceId: string | null;
} & ({ open: true; slot?: CompassSlot } | { open: false; reason: string; slot?: CompassSlot });

export type PlaceStill = {
  building: "village" | "bazaar" | "citadel" | "sanctuary";
  stillId: string;
  caption: string;
};

export type TableHero = {
  heroId: string;
  heroName: string;
  hp: { hp: number; max: number } | null;
  out: boolean;
  corruptions: number;
};

export type TableGroup = {
  heroId: string;
  heroName: string;
  kingdom: "N" | "E" | "S" | "W";
  kingdomLabel: string;
  spaceId: string;
  spaceName: string;
  building: string | null;
  inside: boolean;
  alone: boolean;
  fallen?: boolean;
  heroes?: TableHero[];
};

/** Story-board status band. Health and purse stay unavailable until a pack supplies them. */
export type DayPhaseView = "regroup" | "roll" | "turn" | "skull" | "skull-sim" | "effects";

export type DayRollView = {
  groupId: string;
  name: string;
  rolled: number;
  virtue: number;
  terrain: number;
  corruption: number;
  /** The per-split-group shift (PT-06). Omitted when the party is not split. */
  split?: number;
  /** A broken seal's boon on this day (DEC-303). Omitted without one. */
  boon?: number;
  total: number;
};

/** The groups card on a day whose start applied a queued change (PT-18, Q4.1). */
export type GroupsCardView = {
  day: number;
  /** How long the board shows it, from `AUTO_ADVANCE_MS` (Q4.4). */
  holdMs: number;
  groups: { groupId: string; heroNames: string[] }[];
};

export type DaySkullView = {
  /** What the table does now, with the Tower; null without it, where `lines` say it. */
  note: string | null;
  /** Buildings that fell tonight. */
  fell: string[];
  /** One "A skull falls on <building>." per skull of the night, in drop order (PT-07). */
  lines?: string[];
};

export type HeroCorruptionView = {
  heroId: string;
  heroName: string;
  /** The group lead whose panel shows this hero (UI-030). */
  panelHeroId: string;
  count: number;
};

/**
 * The turn-start virtue panel (CU/14, UI-037). Lines are the group's virtues that apply now. A
 * virtue that asks a choice has `choice`, with one option per button; `heroIds` is the acting
 * group, so only an iPad holding one of them is offered the buttons. `picked` mirrors the answers.
 */
export type VirtueChoiceView = {
  virtueId: string;
  prompt: string;
  options: { promptId: string; label: string; enabled: boolean }[];
};

export type VirtuePanelView = {
  title: string;
  heroIds: string[];
  lines: { id: string; text: string }[];
  choice: VirtueChoiceView | null;
  picked: { virtueId: string; name: string; label: string }[];
};

/** The event scene on the table (C3/12, UI-041). The board words it; the engine sends structure. */
export type EventSceneView = {
  groupId: string;
  heroIds: string[];
  type: "quiet" | "windfall" | "hazard" | "foes" | "disaster" | "people";
  hazard: "plague" | "lost" | "storm" | "trick" | null;
  offer: "rumour" | "trick" | null;
  stage: "choose" | "result";
  options: {
    promptId: string;
    optionId: "hit-points" | "lose-turn" | "go-around" | "pay-off" | "fight";
    enabled: boolean;
  }[];
  result:
    | { kind: "quiet" }
    | { kind: "windfall"; gold: number }
    | { kind: "saved"; counterHeroId: string; counterName: string }
    | { kind: "rumour" }
    | { kind: "hit-points"; amount: number }
    | { kind: "lose-turn" }
    | { kind: "went-around"; amount: number }
    | { kind: "paid"; gold: number }
    | null;
  line: string | null;
  heroes: {
    heroId: string;
    name: string;
    hp: { hp: number; max: number } | null;
    gold: number | null;
  }[];
  purse: number | null;
};

/**
 * The building menu (C3/13, UI-043). `prompt` is the iPad's line for the step; `result` is the
 * board's line for a finished pick (SCR-014). Each option is one button, offered by `promptId`;
 * `detail` is its cost line, and a disabled option says why. A step with no Next (`auto`) ends by
 * itself after `holdMs` or when its narration ends.
 */
export type BuildingOptionView = {
  promptId: string;
  label: string;
  detail: string | null;
  enabled: boolean;
  reason: string | null;
};

export type BuildingResultView = {
  pick: string;
  line: string;
  /** The hero the pick helped and the corruption that went, named for the table. */
  detail: string | null;
  badge: string | null;
  auto: boolean;
};

/** The quest scene on the building panel (C3/14, UI-042); the board words it from the Copy table. */
export type QuestSceneView = {
  questId: string;
  phase: "choose" | "hero" | "rewards" | "end";
  track: { done: number; total: number };
  optionId: string | null;
  options: {
    promptId: string;
    optionId: string;
    /** The option starts a battle; its label is Fight (C4/14). */
    fight?: boolean;
    needsItem: string | null;
    held: boolean;
    cost: {
      kind: "gold" | "hp" | "corruption" | "toll";
      amount: number;
      hitPoints: number;
      purse: number | null;
    } | null;
    gains: ({ kind: "gold"; amount: number } | { kind: "item"; item: string })[];
  }[];
  pending: "corruption" | "item" | null;
  reveal: string | null;
  rewards: {
    gold: number;
    questGold: number;
    items: string[];
    tollShort: boolean;
  } | null;
  /** The step's packed voice (#463); `waits` when the rewards step ends on its audio end. */
  voice?: { lineId: string; waits: boolean };
};

export type BuildingPanelView = {
  title: string;
  step:
    | "menu"
    | "who"
    | "corruption"
    | "rest-moves"
    | "give-back"
    | "quest"
    | "quest-hero"
    | "quest-battle"
    | "tomb"
    | "result";
  heroIds: string[];
  prompt: string | null;
  options: BuildingOptionView[];
  result: BuildingResultView | null;
  holdMs: number;
  /** Skulls on this building now, for the board (EV-04). */
  /** Null: the app does not know the count. */
  skulls: number | null;
  /** Moves the group has left (EV-08). Null when not known. */
  movesLeft: number | null;
  /** The quest scene, only while the group is inside a quest (C3/14). */
  quest?: QuestSceneView | null;
};

export type StandingFoeView = {
  foeId: string;
  name: string;
  level: number;
  spaceId: string;
  spaceName: string;
};

export type TableBand = {
  chapter: string;
  /** Full chapter title (e.g. "Chapter 1: The Roads"), or null when no chapter plan is active (#1054). */
  chapterTitle?: string | null;
  day: number;
  /** Nights the supply still covers (DEC-686). Null when not known. */
  daysLeft?: number | null;
  /** The coming night's drop only (Q-C3-19). */
  threat?: number | null;
  /** Public Tower mood from the skull reserve (DEC-971). Null when the reserve is unknown. */
  mood?: "watching" | "hungry" | "furious" | null;
  phase?: DayPhaseView | null;
  /** Broken and total seals in the active chapter plan, or null when seals are not in play (#1054). */
  seals?: { broken: number; total: number } | null;
  /** Completed and total quests in the current chapter, or null when no quests are configured (#1054). */
  quests?: { completed: number; total: number } | null;
  rolls?: DayRollView[];
  effects?: string[];
  skull?: DaySkullView | null;
  corruptions?: HeroCorruptionView[];
  groupsCard?: GroupsCardView | null;
  /** The turn-start virtue panel, only while it shows (CU/14). */
  virtue?: VirtuePanelView | null;
  /** The event scene after a group's turn, only while it shows (C3/12). */
  event?: EventSceneView | null;
  /** The battle: foe panel, heroes, picks and results, only while one runs (C4). */
  battle?: BattleScene | null;
  /** The Tomb, only while a group is in one (C4/12). */
  tomb?: TombScene | null;
  /** The Tower, only while a group is in it (C5/07). */
  tower?: TowerScene | null;
  /** The Tower's last choice while it asks (C5/09). */
  lastChoice?: LastChoiceScene | null;
  /** What the top bar knows during a fight or in the Tower (#673). */
  party?: {
    heroes: {
      heroId: string;
      name: string;
      present: boolean;
      hp: { hp: number; max: number } | null;
    }[];
    purse: number | null;
  } | null;
  /** Foes a retreat or fall left standing on the board, with their level (C4/03 EV-11). */
  standingFoes?: StandingFoeView[];
  /** The building menu while a group is inside a building (C3/13). */
  building?: BuildingPanelView | null;
  /** The chapter's card, stamp, close, Reveal or Set the table, only while it shows (C3/15). */
  chapterBeat?: ChapterBeatView | null;
  /** The board's line while a broken seal's freed skulls wait to be placed (C4/13). */
  skullsNote?: string | null;
  /** What the TV says about the Tower while a turn runs (#1188). */
  skullCue?: SkullCueView | null;
  /** The buildings the table said fell while the freed skulls were placed. */
  skullsFell?: string[];
  /** The iPad's "A building fell" list, kingdom then building, while it can be told (DEC-1003). */
  fallenPick?: FallenPick | null;
  /** The outcome scene and one-line summary at the end of a game, only while it shows (C3/16). */
  outcome?: OutcomeView | null;
  /** Count of piece-check steps skipped and still unconfirmed (MEC-018, C2-11). */
  unconfirmedPieces?: number;
  /** Party health total when every seated hero's HP is known; null (or legacy "unavailable") when unknown, never 0 (#1054). */
  health: { hp: number; max: number } | "unavailable" | null;
  /** Shared party purse (DEC-911, DEC-944) when every seated hero's gold is known; null (or legacy "unavailable") when unknown, never 0 (#1054). */
  purse: number | "unavailable" | null;
  actingGroup: string | null;
  actingHeroId: string | null;
  movesLeft: number | null;
  moveRoll: number | null;
  modifier: "none";
  waitingFor: string | null;
  groups: TableGroup[];
};

/**
 * What `project` reads. Session and game loops fill this in later steps.
 * It is not the reducer state: step 5 does not change `step`.
 */
export type ViewSetting = {
  id: string;
  label: string;
  optionId: string;
  /** A setting each iPad holds its own value of (the fun rating): device id → option id. */
  byDevice?: Record<string, string>;
  options: { id: string; label: string }[];
};

/**
 * The game of chance on the Story board (CU/15, UI-045): the starting-purse step. `amount` is null
 * before the spin and "unavailable" when a purse is set but not a usable number (never zero).
 * `line` is the copy the board paints once there is a result. `cue` counts the spins that ask the
 * board to play the coin sound (no tower, Q7.4); the board plays it when the count goes up.
 */
export type ChanceView = {
  title: string;
  amount: number | "unavailable" | null;
  line: string | null;
  cue: number;
};

export type ViewState = {
  screen: ViewScreen;
  levels: LoopLevel[];
  heroes: SeatedHero[];
  actions: ViewAction[];
  narration: { lineId: string; text: string } | null;
  /** Game settings only. The iPad paints one button per option. */
  settings?: ViewSetting[];
  /** Game settings only (#1180): the row the TV has in focus, and the story the rows belong to. */
  settingFocus?: string;
  storyTitle?: string;
  /** The help on the TV, and the iPad that asked for it (#1180). */
  help?: SharedHelp | null;
  /** Present during play. Omitted on setup fixtures. */
  table?: TableBand | null;
  /** Story board only. Null when nobody is inside a place. */
  place?: PlaceStill | null;
  /** The first-time hint on the board now (CU/09). Story board only. */
  hint?: HintView | null;
  /**
   * While a hint shows, the iPads keep the screen before it (CU/09): this table and these
   * actions replace `table` and `actions` for a device. The Story board ignores it.
   */
  deviceHold?: { table: TableBand | null; actions: ViewAction[] } | null;
  /** Gear panel snapshot. Omitted on fixtures that predate the toolbar. */
  gear?: GearView;
  /** The starting-purse step, on the TV and the iPads (#1185); null elsewhere. */
  chance?: ChanceView | null;
  /** Continue's piece check step (C2-11). Present on board and devices only during piece-check. */
  pieceCheck?: PieceCheckView | null;
  /** Stop for tonight's skull count (#1223), while it is open. */
  skullCount?: SkullCountView | null;
  /** Stopping now would lose where the skulls are, so the iPad counts first. */
  countToStop?: boolean;
};

export type Audience = { kind: "board" } | { kind: "device"; deviceId: string };
