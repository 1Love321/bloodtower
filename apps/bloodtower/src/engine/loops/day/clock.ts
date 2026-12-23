import { moodCutsFrom } from "@dark-tower/pack-core";
import type { KingdomId } from "../chapter/board.ts";
import type { PlayState } from "../chapter/playState.ts";
import { BASE_TUNING, type DayTuning, dayTuningFrom, fallenLimit } from "./rules.ts";

export type HeroSheet = {
  helpingVirtues: number;
  corruptions: number;
  /** The named corruptions held, by ID (MEC-080). Absent for a hero set up with a count only. */
  named?: string[];
  /** Hit points now and the most the hero can hold. Absent: not known, shown as unavailable. */
  hp?: { hp: number; max: number };
  /** Gold the hero carries. Absent: not known. */
  gold?: number;
  /** Item ids held (CU/13). Absent or empty: nothing held. Each id is one item. */
  items?: string[];
  /** Virtue ids held (CU/14). Absent or empty: none. */
  virtues?: string[];
  /** The Advantages the hero brings to an attack, each with what it adds (DEC-324, DEC-466). */
  advantages?: { id: string; value: number }[];
};

export type MoveShift = {
  raw: number;
  virtue: number;
  corruption: number;
  total: number;
};

export type SkullDrop = {
  kingdom: KingdomId;
  spaceId: string;
};

export type DayLogEvent =
  | { kind: "drop"; spaceId: string; kingdom: KingdomId }
  | { kind: "held" }
  | { kind: "skip-drop" };

export type DayLoss =
  | { lost: false }
  /** `tower`: every present hero fell inside the Tower (DEC-956). */
  | { lost: true; reason: "skulls" | "buildings" | "corruption" | "tower" };

export type DayClock = {
  tuning: DayTuning;
  supply: number;
  heroes: Record<string, HeroSheet>;
  skulls: Record<string, number>;
  held: number;
  questsWon: number;
  /** Counted nights so far: a won-quest night does not count, any other night adds 1 (DEC-912). */
  nightsCounted: number;
  effects: string[];
  shifts: Record<string, MoveShift>;
  nodes: string[];
  events: { kind: string }[];
  log: DayLogEvent[];
  turns: string[];
  nightDrops: SkullDrop[];
  pendingKingdoms: KingdomId[];
  expectKingdom: KingdomId | null;
  outcome: DayLoss | null;
  resume: DayResume | null;
  /** TEST ONLY: kingdoms the next drops land in, first first (seed hook). Absent or empty: drawn. */
  seedKingdoms?: KingdomId[];
  /** TEST ONLY: the narration line id the effects wait ends on (seed hook). Absent: no audio. */
  effectsLine?: string | null;
  /** TEST ONLY: the narration line id a building result's wait ends on (seed hook). Absent: no audio. */
  buildingLine?: string | null;
  /** TEST ONLY: the narration line id each battle result beat ends on (seed hook). Absent: no audio. */
  battleLine?: string | null;
};

export type DayResume = {
  dayNumber: number;
  rngSeq: number;
  dayRolls: Record<string, number>;
  shifts: Record<string, MoveShift>;
  questsWon: number;
  local: unknown;
};

const clocks = new WeakMap<PlayState, DayClock>();

const blankClock = (tuning: DayTuning): DayClock => ({
  tuning,
  supply: tuning.supply,
  heroes: {},
  skulls: {},
  held: 0,
  questsWon: 0,
  nightsCounted: 0,
  effects: [],
  shifts: {},
  nodes: [],
  events: [],
  log: [],
  turns: [],
  nightDrops: [],
  pendingKingdoms: [],
  expectKingdom: null,
  outcome: null,
  resume: null,
  seedKingdoms: [],
  effectsLine: null,
  buildingLine: null,
});

/** The seeded kingdom for the next drop, if the test seed named one. Used once. */
export const takeSeedKingdom = (clock: DayClock): KingdomId | null =>
  clock.seedKingdoms?.shift() ?? null;

/** The play's day clock. A new game's starts on its pack's own numbers (#1219); a save keeps its own. */
export const ensureClock = (play: PlayState): DayClock => {
  const existing = clocks.get(play);
  if (existing) return existing;
  const created = blankClock(dayTuningFrom(play.content.tuning));
  clocks.set(play, created);
  return created;
};

export const configureDayClock = (
  play: PlayState,
  options: { tuning?: unknown; supply?: number },
): DayClock => {
  const tuning = dayTuningFrom(options.tuning);
  const clock = blankClock(tuning);
  if (options.supply !== undefined) {
    if (!Number.isInteger(options.supply) || options.supply < 0) {
      throw new Error("The skull supply is a whole number.");
    }
    clock.supply = options.supply;
  }
  clocks.set(play, clock);
  return clock;
};

export const setHeroSheet = (play: PlayState, heroId: string, sheet: HeroSheet): void => {
  if (
    !Number.isInteger(sheet.helpingVirtues) ||
    !Number.isInteger(sheet.corruptions) ||
    sheet.helpingVirtues < 0 ||
    sheet.corruptions < 0
  ) {
    throw new Error("Virtues and corruptions are whole numbers, zero or more.");
  }
  ensureClock(play).heroes[heroId] = {
    helpingVirtues: sheet.helpingVirtues,
    corruptions: sheet.corruptions,
    ...(sheet.named ? { named: [...sheet.named] } : {}),
    ...(sheet.hp ? { hp: { ...sheet.hp } } : {}),
    ...(sheet.gold !== undefined ? { gold: sheet.gold } : {}),
    ...(sheet.items ? { items: [...sheet.items] } : {}),
    ...(sheet.virtues ? { virtues: [...sheet.virtues] } : {}),
    ...(sheet.advantages ? { advantages: sheet.advantages.map((a) => ({ ...a })) } : {}),
  };
};

export const heroSheet = (clock: DayClock, heroId: string): HeroSheet =>
  clock.heroes[heroId] ?? { helpingVirtues: 0, corruptions: 0 };

/** True once a third corruption has lost the game: every open loop stops (DEC-676). */
export const isCorruptionLoss = (play: PlayState): boolean => {
  const outcome = ensureClock(play).outcome;
  return outcome?.lost === true && outcome.reason === "corruption";
};

/**
 * True once the game is lost for any reason (DEC-676, DEC-905): a third corruption, the last skull
 * out of the supply, or the fourth fallen building. Every open loop stops; no skull follows.
 */
export const isGameLost = (play: PlayState): boolean => ensureClock(play).outcome?.lost === true;

export const markQuestWon = (play: PlayState): void => {
  ensureClock(play).questsWon += 1;
};

export const noteNode = (play: PlayState, node: string): void => {
  ensureClock(play).nodes.push(node);
};

export const heroCount = (play: PlayState): number =>
  play.groups.reduce((sum, group) => sum + group.heroIds.length, 0);

export const isFallen = (play: PlayState, spaceId: string): boolean =>
  (clocks.get(play)?.skulls[spaceId] ?? 0) >= 4;

/** Standing buildings a move can still treat as a place. */
export const placeTargets = (play: PlayState): string[] =>
  play.content.board.spaces
    .filter((space) => Boolean(space.building) && !isFallen(play, space.id))
    .map((space) => space.id);

export const setBuildingSkulls = (play: PlayState, spaceId: string, count: number): void => {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error("Skulls on a building are a whole number.");
  }
  ensureClock(play).skulls[spaceId] = count;
};

const spendSupply = (clock: DayClock): boolean => {
  if (clock.supply <= 0) return false;
  clock.supply -= 1;
  return true;
};

/**
 * The loss check after a skull leaves the supply or lands (DEC-905, DEC-915): supply 0, then the
 * fourth fallen building, in `checkChapter`'s order. A loss already set is never overwritten, so a
 * third corruption keeps its reason. A game still going is left as it was.
 */
const settleLoss = (clock: DayClock): void => {
  if (clock.outcome?.lost === true) return;
  const verdict = checkChapter(clock);
  if (verdict.lost) clock.outcome = verdict;
};

/** One skull on a building. The 4th skull is what makes `isFallen` true. */
export const recordBuildingDrop = (
  play: PlayState,
  spaceId: string,
  kingdom: KingdomId,
): boolean => {
  const clock = ensureClock(play);
  if (clock.outcome?.lost === true) return false;
  if (isFallen(play, spaceId)) return false;
  if (!spendSupply(clock)) return false;
  clock.skulls[spaceId] = (clock.skulls[spaceId] ?? 0) + 1;
  const drop = { kingdom, spaceId };
  clock.nightDrops.push(drop);
  clock.log.push({ kind: "drop", spaceId, kingdom });
  clock.events.push({ kind: "skull-drop" });
  noteNode(play, ".19");
  if (clock.expectKingdom) {
    clock.pendingKingdoms.shift();
    clock.expectKingdom = clock.pendingKingdoms[0] ?? null;
  }
  settleLoss(clock);
  return true;
};

export const recordHeldSkull = (play: PlayState): boolean => {
  const clock = ensureClock(play);
  if (clock.outcome?.lost === true) return false;
  if (clock.expectKingdom) return false;
  if (!spendSupply(clock)) return false;
  clock.held += 1;
  clock.log.push({ kind: "held" });
  clock.events.push({ kind: "held-skull" });
  settleLoss(clock);
  return true;
};

export const recordSkippedDrop = (play: PlayState): void => {
  const clock = ensureClock(play);
  if (!clock.effects.includes("+1 day")) clock.effects.push("+1 day");
  clock.log.push({ kind: "skip-drop" });
  clock.events.push({ kind: "skip-drop" });
};

export const checkChapter = (clock: DayClock): DayLoss => {
  if (clock.supply <= 0) return { lost: true, reason: "skulls" };
  if (
    Object.values(clock.skulls).filter((count) => count >= 4).length >= fallenLimit(clock.tuning)
  ) {
    return { lost: true, reason: "buildings" };
  }
  return { lost: false };
};

export const clockSnapshot = (
  play: PlayState,
): { supply: number; skulls: Record<string, number> } => {
  const clock = ensureClock(play);
  return { supply: clock.supply, skulls: { ...clock.skulls } };
};

export const clockLog = (play: PlayState): DayLogEvent[] => [...ensureClock(play).log];

const applyLogged = (clock: DayClock, event: DayLogEvent): void => {
  if (event.kind === "skip-drop") return;
  if (clock.supply <= 0) {
    throw new Error("The event log drops a skull after the supply is empty.");
  }
  clock.supply -= 1;
  if (event.kind === "held") {
    clock.held += 1;
    return;
  }
  clock.skulls[event.spaceId] = (clock.skulls[event.spaceId] ?? 0) + 1;
};

/** Rebuild supply and skulls from the day event log. The tuning supply is the start, not the result. */
export const rebuildClock = (
  tuning: DayTuning,
  log: readonly DayLogEvent[],
): { supply: number; skulls: Record<string, number> } => {
  const clock = blankClock(tuning);
  for (const event of log) applyLogged(clock, event);
  return { supply: clock.supply, skulls: { ...clock.skulls } };
};

export const dayTrace = (play: PlayState): { nodes: string[]; events: { kind: string }[] } => {
  const clock = ensureClock(play);
  return {
    nodes: [...clock.nodes],
    events: clock.events.map((event) => ({ kind: event.kind })),
  };
};

export const captureDayResume = (play: PlayState, local: unknown): DayResume => {
  const clock = ensureClock(play);
  return {
    dayNumber: play.dayNumber,
    rngSeq: play.rngSeq,
    dayRolls: { ...play.dayRolls },
    shifts: structuredClone(clock.shifts),
    questsWon: clock.questsWon,
    local: structuredClone(local),
  };
};

/** The live day clock, or null when this play has none yet. Does not create or clone. */
export const peekClock = (play: PlayState): DayClock | null => clocks.get(play) ?? null;

/** Copy of the day clock for a checkpoint, or null when this play has none yet (C3 EV-19). */
export const captureClock = (play: PlayState): DayClock | null => {
  const clock = peekClock(play);
  return clock ? structuredClone(clock) : null;
};

/** Puts a checkpoint's day clock back on the play state Continue rebuilt (C3 EV-19). */
export const restoreClock = (play: PlayState, saved: DayClock): void => {
  if (
    typeof saved !== "object" ||
    saved === null ||
    !Number.isInteger(saved.supply) ||
    saved.supply < 0 ||
    typeof saved.skulls !== "object" ||
    saved.skulls === null ||
    !Array.isArray(saved.log)
  ) {
    throw new Error("The checkpoint's day clock is not readable.");
  }
  const restored = structuredClone(saved);
  // A checkpoint saved before the counter: the calendar day is the nearest count it can have.
  if (!Number.isInteger(restored.nightsCounted) || restored.nightsCounted < 0) {
    restored.nightsCounted = Math.max(0, play.dayNumber - 1);
  }
  // A save from before #1220 rolled its moves: its next day starts from the fixed number (DEC-998).
  if (!Number.isInteger(restored.tuning.moveBase)) {
    restored.tuning = { ...restored.tuning, moveBase: BASE_TUNING.moveBase };
  }
  // Old saves have no mood cuts; mood is derived from the restored reserve (DEC-971).
  if (!restored.tuning.moodCuts) {
    restored.tuning = { ...restored.tuning, moodCuts: moodCutsFrom() };
  }
  clocks.set(play, restored);
};

export const armDayResume = (play: PlayState, resume: DayResume): void => {
  ensureClock(play).resume = structuredClone(resume);
};
