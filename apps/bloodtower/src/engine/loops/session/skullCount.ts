import type { SkullCountView } from "../../../protocols/v2/views.ts";
import { buildingTitle } from "../../views/chapter.ts";
import type { PlayState } from "../chapter/playState.ts";
import {
  type DayClock,
  ENTER_COUNTS,
  isGameLost,
  knownSkulls,
  peekClock,
  recordCounts,
  trappedFrom,
} from "../day/clock.ts";
import { isOnOutcome } from "../game/loop.ts";
import type { SkullCountEvent } from "./events.ts";
import type { ShellState } from "./state.ts";

/**
 * Stop for tonight (#1223, DEC-1003): before the Board can be put away the table enters the skulls
 * on each building. The counts so far are the moment's, shared by the TV and every iPad, and are
 * not saved; the last press is one logged event that carries them all.
 */
export type SkullCountState = { counts: Record<string, number> };

const standing = (play: PlayState) =>
  play.content.board.spaces.filter((space) => Boolean(space.building));

/** True when stopping now would lose where the skulls are: they landed and nobody reported them. */
export const stopNeedsCounts = (state: ShellState): boolean => {
  const play = state.play;
  const live =
    (state.screen === "play" && state.stage === "playing") ||
    (state.screen === "pause" && state.stage === "paused");
  if (!play || !live || state.pieceCheck) return false;
  // A game that was won or lost never goes on, so there is nothing to set back up.
  if (isOnOutcome(state.loops.stack)) return false;
  return peekClock(play)?.landingsUnknown === true && !isGameLost(play);
};

type Tally = {
  /** Buildings with no answer yet. */
  blank: number;
  /** Skulls worked out to be inside the Tower, or null while a building has no answer. */
  inside: number | null;
  /** Why these counts cannot be right. Null: nothing says they are wrong. */
  problem: string | null;
};

const skulls = (count: number): string => `${count} ${count === 1 ? "skull" : "skulls"}`;

const tally = (play: PlayState, clock: DayClock, counts: Record<string, number>): Tally => {
  const open = standing(play).filter((space) => (clock.skulls[space.id] ?? 0) < 4);
  const blank = open.filter((space) => counts[space.id] === undefined).length;
  const inside = trappedFrom(clock, counts);
  // Buildings still blank can only add skulls, so too many is wrong before the last one is in.
  if (inside < 0) {
    const out = clock.tuning.supply - clock.supply;
    return {
      blank,
      inside: null,
      problem: `That is ${skulls(out - inside)} on the Board, and only ${out} ${out === 1 ? "has" : "have"} left the reserve. Count again.`,
    };
  }
  return { blank, inside: blank === 0 ? inside : null, problem: null };
};

/** Counts the event may carry: standing buildings only, 0 to 3 each. */
const readable = (play: PlayState, clock: DayClock, counts: Record<string, number>): boolean => {
  const open = new Set(
    standing(play)
      .filter((space) => (clock.skulls[space.id] ?? 0) < 4)
      .map((space) => space.id),
  );
  return Object.entries(counts).every(
    ([spaceId, count]) => open.has(spaceId) && (ENTER_COUNTS as readonly number[]).includes(count),
  );
};

const opened = (play: PlayState, clock: DayClock): SkullCountState => ({
  // A building answered for since the last drop keeps its answer; every other one starts blank.
  counts: Object.fromEntries(
    standing(play).flatMap((space) => {
      const known = knownSkulls(clock, space.id);
      return known === null || known >= 4 ? [] : [[space.id, known] as const];
    }),
  ),
});

/** One tap of the count. Returns the same state when the tap changes nothing. */
export const applySkullCount = (state: ShellState, event: SkullCountEvent): ShellState => {
  const play = state.play;
  const clock = play ? peekClock(play) : null;
  if (!play || !clock) return state;
  if (event.action === "done") {
    // The log carries the counts, so a replay needs nothing that was on screen.
    const counts = event.counts ?? state.skullCount?.counts;
    if (!counts || !clock.landingsUnknown || !readable(play, clock, counts)) return state;
    const { blank, inside } = tally(play, clock, counts);
    if (blank > 0 || inside === null) return state;
    recordCounts(play, counts);
    return { ...state, skullCount: null };
  }
  if (event.action === "open") {
    return state.skullCount || !stopNeedsCounts(state)
      ? state
      : { ...state, skullCount: opened(play, clock), sharedHelp: null };
  }
  if (!state.skullCount) return state;
  if (event.action === "close") return { ...state, skullCount: null, sharedHelp: null };
  const before = state.skullCount.counts;
  if (event.action === "rest") {
    const rest = standing(play).flatMap((space) =>
      (clock.skulls[space.id] ?? 0) >= 4 ? [] : [[space.id, before[space.id] ?? 0] as const],
    );
    return { ...state, skullCount: { counts: Object.fromEntries(rest) } };
  }
  if (event.spaceId === undefined || event.count === undefined) return state;
  const counts = { ...before, [event.spaceId]: event.count };
  return readable(play, clock, counts) ? { ...state, skullCount: { counts } } : state;
};

/** The count as the TV and the iPads show it. A building with no answer is null, never 0. */
export const buildSkullCountView = (state: ShellState): SkullCountView | null => {
  const play = state.play;
  const clock = play ? peekClock(play) : null;
  if (!play || !clock || !state.skullCount) return null;
  const { counts } = state.skullCount;
  const { board } = play.content;
  return {
    kingdoms: board.kingdoms.map((kingdom) => ({
      id: kingdom.id,
      label: kingdom.label,
      buildings: board.spaces
        .filter((space) => space.kingdom === kingdom.id && space.building)
        .map((space) => {
          const fallen = (clock.skulls[space.id] ?? 0) >= 4;
          return {
            spaceId: space.id,
            name: space.building ? buildingTitle(space.building) : space.name,
            skulls: fallen ? null : (counts[space.id] ?? null),
            fallen,
          };
        }),
    })),
    ...tally(play, clock, counts),
  };
};
