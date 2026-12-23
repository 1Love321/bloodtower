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

/**
 * What the table answered at a building's Enter (DEC-1003): the day it was asked, the skulls there,
 * less any taken off since, and the groups that went in. It counts on that day only (DEC-1012).
 */
export type BuildingVisit = { day: number; skulls: number; groupIds: string[] };

/** The answers the Enter press offers (DEC-1003). A 4th skull destroys the building (DEC-093). */
export const ENTER_COUNTS = [0, 1, 2, 3] as const;

export type DayLogEvent =
  | { kind: "drop"; spaceId: string; kingdom: KingdomId }
  /** Only in a log from before #1222: the table said the skull stayed inside the Tower. */
  | { kind: "held" }
  /** A skull went into the real Tower. The Board has it; the app does not know where (DEC-1003). */
  | { kind: "tower-drop" }
  /** One of those was no skull, or went back in the reserve (DEC-1006). */
  | { kind: "tower-undo" }
  /** The table said a building took its 4th skull. */
  | { kind: "fallen"; spaceId: string }
  /** The table counted the Board before it was put away; the rest are inside the Tower (#1223). */
  | { kind: "counted"; skulls: Record<string, number>; held: number }
  | { kind: "skip-drop" };

export type DayLoss =
  | { lost: false }
  /** `tower`: every present hero fell inside the Tower (DEC-956). */
  | { lost: true; reason: "skulls" | "buildings" | "corruption" | "tower" };

/**
 * Tonight's skulls with the Tower (DEC-1004 to DEC-1006): what the night asks for, what is in, and
 * what the table still has to answer. `day/night.ts` reads and changes it.
 */
export type NightSkulls = {
  /** Skulls the night asks for, set when the day closes. Null while its groups still play. */
  due: number | null;
  /** Of tonight's, the ones already in. Each left the reserve as it was counted. */
  taken: number;
  /** One of them went in once the last turn was over, or ended it: the table still has to place it. */
  toPlace: boolean;
  /** Skulls too many, and not yet answered for. They have not left the reserve. */
  extra: number;
  /** Counts undone after their night had closed. The next night asks for them again. */
  owed: number;
  /** Skulls a battle took from the reserve that the Tower has not sensed: they are not tonight's. */
  battle: number;
  /** The counts "Not a skull" can undo, and the day they were made. */
  last: { day: number; count: number } | null;
  /** Goes up with every change, so of two presses at once only the first one counts. */
  serial: number;
};

export type DayClock = {
  tuning: DayTuning;
  supply: number;
  heroes: Record<string, HeroSheet>;
  /** Skulls on each building the app has a count for; 4 or more is fallen. Read by `knownSkulls`. */
  skulls: Record<string, number>;
  /**
   * Set once skulls landed that nobody reported (DEC-1003): from then on a building with no row in
   * `skulls` is unknown, not empty, and so is `held`. Absent: the app placed or was told every one.
   */
  landingsUnknown?: boolean;
  /** The last answer given at each building's Enter. No row: nobody was asked, so it is not known. */
  visits: Record<string, BuildingVisit>;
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
  night: NightSkulls;
  /** Buildings the table reported fallen since the day began. Absent in a save from before #1222. */
  nightFallen?: string[];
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

export const blankNight = (): NightSkulls => ({
  due: null,
  taken: 0,
  toPlace: false,
  extra: 0,
  owed: 0,
  battle: 0,
  last: null,
  serial: 0,
});

const blankClock = (tuning: DayTuning): DayClock => ({
  tuning,
  supply: tuning.supply,
  heroes: {},
  skulls: {},
  visits: {},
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
  night: blankNight(),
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
  const clock = ensureClock(play);
  clock.questsWon += 1;
  // The night asks for no skull now (DEC-699), so one that went in early is one too many (DEC-1006).
  const { night } = clock;
  if (!clock.tuning.questSkips || night.due !== null || night.taken === 0) return;
  night.extra += night.taken;
  while (night.taken > 0) {
    night.taken -= 1;
    unspendTowerSkull(clock);
  }
  night.last = null;
  night.serial += 1;
};

export const noteNode = (play: PlayState, node: string): void => {
  ensureClock(play).nodes.push(node);
};

export const heroCount = (play: PlayState): number =>
  play.groups.reduce((sum, group) => sum + group.heroIds.length, 0);

export const isFallen = (play: PlayState, spaceId: string): boolean =>
  (clocks.get(play)?.skulls[spaceId] ?? 0) >= 4;

/** The skulls on a building, or null when the app does not know (DEC-1003). Never a guess at 0. */
export const knownSkulls = (clock: DayClock, spaceId: string): number | null =>
  clock.skulls[spaceId] ?? (clock.landingsUnknown ? null : 0);

/** Skulls landed that nobody reported: every count goes, and only the fallen buildings stay. */
export const forgetLandings = (clock: DayClock): void => {
  clock.landingsUnknown = true;
  clock.skulls = Object.fromEntries(Object.entries(clock.skulls).filter(([, count]) => count >= 4));
};

/**
 * Skulls inside the Tower, worked out (DEC-1003): the ones the game started with, less the reserve,
 * the skulls on standing buildings and 4 for each fallen one. Below 0 the counts cannot be right.
 */
export const trappedFrom = (clock: DayClock, counts: Record<string, number>): number =>
  clock.tuning.supply -
  clock.supply -
  Object.values(counts).reduce((sum, count) => sum + count, 0) -
  4 * Object.values(clock.skulls).filter((count) => count >= 4).length;

/** The table counted every standing building (#1223), so the app knows them all until a skull drops. */
export const recordCounts = (play: PlayState, counts: Record<string, number>): void => {
  const clock = ensureClock(play);
  const held = trappedFrom(clock, counts);
  if (held < 0) throw new Error("More skulls were counted than have left the reserve.");
  forgetLandings(clock);
  clock.skulls = { ...clock.skulls, ...counts };
  clock.held = held;
  delete clock.landingsUnknown;
  clock.log.push({ kind: "counted", skulls: { ...clock.skulls }, held });
};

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

/** The answer given at this building today, or null: nobody entered it today, so it is not known. */
const visitToday = (play: PlayState, clock: DayClock, spaceId: string): BuildingVisit | null => {
  const visit = clock.visits[spaceId];
  return visit?.day === play.dayNumber ? visit : null;
};

/**
 * A group entered a building and said how many skulls stand on it (DEC-1003). The Board is right, so
 * the answer replaces the count kept from the drops. The reserve is its own number and stays.
 */
export const recordVisit = (
  play: PlayState,
  groupId: string,
  spaceId: string,
  skulls: number,
): void => {
  if (!(ENTER_COUNTS as readonly number[]).includes(skulls)) {
    throw new Error("A building that can be entered has 0 to 3 skulls.");
  }
  const clock = ensureClock(play);
  const before = visitToday(play, clock, spaceId)?.groupIds ?? [];
  clock.visits[spaceId] = {
    day: play.dayNumber,
    skulls,
    groupIds: before.includes(groupId) ? before : [...before, groupId],
  };
  setBuildingSkulls(play, spaceId, skulls);
};

/** The skulls at a building this group entered today, or null when it did not (DEC-1012). */
export const visitedSkulls = (play: PlayState, groupId: string, spaceId: string): number | null => {
  const visit = visitToday(play, ensureClock(play), spaceId);
  return visit?.groupIds.includes(groupId) ? visit.skulls : null;
};

/** What a building's menu goes by: the count known now, else the answer given at Enter today. */
export const menuSkulls = (play: PlayState, spaceId: string): number | null => {
  const clock = ensureClock(play);
  return knownSkulls(clock, spaceId) ?? visitToday(play, clock, spaceId)?.skulls ?? null;
};

/** True when a skull has left the reserve, so one can be on the Board to take off. */
export const skullsAreOut = (play: PlayState): boolean => {
  const clock = ensureClock(play);
  return clock.supply < clock.tuning.supply;
};

/**
 * One skull off a building and back in the reserve: Cleanse (DEC-377) and Infused (DEC-406). The
 * table's word can be wrong, so the reserve never grows past what the game started with.
 */
export const returnSkull = (play: PlayState, spaceId: string): void => {
  const clock = ensureClock(play);
  const known = knownSkulls(clock, spaceId);
  if (known !== null) clock.skulls[spaceId] = Math.max(0, known - 1);
  const visit = visitToday(play, clock, spaceId);
  if (visit) visit.skulls = Math.max(0, visit.skulls - 1);
  if (skullsAreOut(play)) clock.supply += 1;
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
  const known = knownSkulls(clock, spaceId);
  if (known !== null) clock.skulls[spaceId] = known + 1;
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

/**
 * Skulls that went into the real Tower: each leaves the reserve once, and where it landed is the
 * Board's to keep (DEC-1003). It stops at the skull that loses the game. Returns how many left.
 */
export const spendTowerSkulls = (play: PlayState, count: number): number => {
  const clock = ensureClock(play);
  let spent = 0;
  while (spent < count && clock.outcome?.lost !== true && spendSupply(clock)) {
    spent += 1;
    clock.log.push({ kind: "tower-drop" });
    clock.events.push({ kind: "skull-drop" });
    noteNode(play, ".19");
    settleLoss(clock);
  }
  if (spent > 0) forgetLandings(clock);
  return spent;
};

/** A counted skull is back in the reserve. The counts it wiped stay unknown: they are not guessed. */
export const unspendTowerSkull = (clock: DayClock): void => {
  clock.supply += 1;
  clock.log.push({ kind: "tower-undo" });
  clock.events.push({ kind: "skull-undo" });
};

/**
 * The table says a building took its 4th skull (DEC-1003). The skull already left the reserve. False
 * for a building already fallen, so a second report never counts it twice (DEC-915).
 */
export const reportFallen = (play: PlayState, spaceId: string): boolean => {
  const clock = ensureClock(play);
  if (clock.outcome?.lost === true || isFallen(play, spaceId)) return false;
  if (!play.content.board.spaceById.get(spaceId)?.building) return false;
  clock.skulls[spaceId] = 4;
  clock.nightFallen = [...(clock.nightFallen ?? []), spaceId];
  clock.log.push({ kind: "fallen", spaceId });
  clock.events.push({ kind: "building-fell" });
  settleLoss(clock);
  return true;
};

/** Before #1222 only: the table said the skull stayed inside. */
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
  if (event.kind === "tower-undo") {
    clock.supply += 1;
    return;
  }
  if (event.kind === "fallen") {
    clock.skulls[event.spaceId] = 4;
    return;
  }
  if (event.kind === "counted") {
    clock.skulls = { ...event.skulls };
    clock.held = event.held;
    delete clock.landingsUnknown;
    return;
  }
  if (clock.supply <= 0) {
    throw new Error("The event log drops a skull after the supply is empty.");
  }
  clock.supply -= 1;
  if (event.kind === "held") {
    clock.held += 1;
    return;
  }
  if (event.kind === "tower-drop") {
    forgetLandings(clock);
    return;
  }
  const known = knownSkulls(clock, event.spaceId);
  if (known !== null) clock.skulls[event.spaceId] = known + 1;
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
  // A save from before #1188: nothing was counted before the night, and its night step says the rest.
  restored.night = { ...blankNight(), ...restored.night };
  // A save from before #1220 rolled its moves: its next day starts from the fixed number (DEC-998).
  if (!Number.isInteger(restored.tuning.moveBase)) {
    restored.tuning = { ...restored.tuning, moveBase: BASE_TUNING.moveBase };
  }
  // A save from before #1221 was never asked. A group already inside has the count its menu used.
  if (typeof restored.visits !== "object" || restored.visits === null) {
    restored.visits = {};
    for (const group of play.groups) {
      const building = play.content.board.spaceById.get(group.spaceId)?.building;
      const skulls = restored.skulls[group.spaceId] ?? 0;
      if (!group.insideBuilding || !building || skulls >= 4) continue;
      const others = restored.visits[group.spaceId]?.groupIds ?? [];
      restored.visits[group.spaceId] = {
        day: play.dayNumber,
        skulls,
        groupIds: [...others, group.id],
      };
    }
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
