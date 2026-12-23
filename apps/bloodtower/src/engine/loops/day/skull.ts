import type { KingdomId } from "../chapter/board.ts";
import { nextPlayRng, type PlayState, playState } from "../chapter/playState.ts";
import { recordOffer } from "../session/shellRef.ts";
import {
  captureClock,
  ensureClock,
  forgetLandings,
  isFallen,
  knownSkulls,
  recordBuildingDrop,
  recordHeldSkull,
  reportFallen,
  skullsAreOut,
} from "./clock.ts";

let replayingRecordedLandings = false;

/**
 * Runs `step` under the rule from before #1222, for events an older engine logged: the table
 * recorded where each skull landed, a broken seal freed a number of them, and a battle's skull was
 * drawn onto a building with the Tower too.
 */
export const withRecordedLandings = <T>(step: () => T): T => {
  const before = replayingRecordedLandings;
  replayingRecordedLandings = true;
  try {
    return step();
  } finally {
    replayingRecordedLandings = before;
  }
};

/** True only inside a replayed step from before #1222. */
export const recordsLandings = (): boolean => replayingRecordedLandings;

let replayingPressedDrops = false;

/**
 * Runs `step` under the rule from before #1188, for events an older engine logged: every group had
 * End turn, and with the Tower the table pressed once for the drop and once when it was placed.
 */
export const withPressedDrops = <T>(step: () => T): T => {
  const before = replayingPressedDrops;
  replayingPressedDrops = true;
  try {
    return step();
  } finally {
    replayingPressedDrops = before;
  }
};

/** True only inside a replayed step from before #1188. */
export const pressesDrops = (): boolean => replayingPressedDrops || replayingRecordedLandings;

type OfferCtx = { offerPrompt: (promptId: string, actionId: string) => void };

/** The press that says which building took its 4th skull (DEC-1003). It uses the action `record`. */
export const fellPromptId = (day: number, spaceId: string): string =>
  `skull-fell--${day}--${spaceId}`;

export const parseFellPrompt = (promptId: string): { day: number; spaceId: string } | null => {
  const [kind, day, spaceId, ...rest] = promptId.split("--");
  if (kind !== "skull-fell" || !spaceId || rest.length > 0 || !/^\d+$/.test(day ?? "")) return null;
  return { day: Number(day), spaceId };
};

/** Every standing building can be the one that fell, whatever night its 4th skull landed. */
export const offerFallen = (day: number, ctx: OfferCtx): void => {
  const play = playState();
  for (const space of play.content.board.spaces) {
    if (!space.building || isFallen(play, space.id)) continue;
    const promptId = fellPromptId(day, space.id);
    ctx.offerPrompt(promptId, "record");
    recordOffer(promptId, "record");
  }
};

/** Takes a fallen building's press. False when it names another day or a building already fallen. */
export const applyFellPress = (promptId: string): boolean => {
  const play = playState();
  const press = parseFellPrompt(promptId);
  return press !== null && press.day === play.dayNumber && reportFallen(play, press.spaceId);
};

/** True when a skull can be inside the Tower, so a broken seal can let one out. */
export const skullsMayBeInside = (play: PlayState): boolean => {
  const clock = ensureClock(play);
  return clock.landingsUnknown ? skullsAreOut(play) : clock.held > 0;
};

/** A save from before #1222 stopped while skulls were being recorded: from here nobody records them. */
export const stopRecording = (play: PlayState): void => forgetLandings(ensureClock(play));

/** Target id in skull-record prompts when the skull stayed inside the tower (DEC-064). */
export const SKULL_STAYED_INSIDE_TARGET = "inside";

export const skullRecordPromptId = (day: number, target: string): string =>
  `skull-record--${day}--${target}`;

export const parseSkullRecordPrompt = (
  promptId: string,
): { day: number; target: string } | null => {
  const parts = promptId.split("--");
  if (parts.length < 3 || parts[0] !== "skull-record") return null;
  const day = Number(parts[1]);
  if (!Number.isFinite(day) || day < 1) return null;
  return { day: Math.trunc(day), target: parts.slice(2).join("--") };
};

const offerBuilding = (day: number, spaceId: string, ctx: OfferCtx): void => {
  const promptId = skullRecordPromptId(day, spaceId);
  ctx.offerPrompt(promptId, "record");
  recordOffer(promptId, "record");
};

export const offerSkullPlacement = (
  day: number,
  ctx: OfferCtx,
  /** A skull freed from a seal is placed by hand: it cannot have stayed inside (C4/13 EV-12). */
  options: { stayedInside: boolean } = { stayedInside: true },
): void => {
  const play = playState();
  // When the drop's kingdom is known, only that kingdom's standing buildings are offered (DEC-092);
  // a press on another is refused by `applySkullRecord` anyway.
  const expected = ensureClock(play).expectKingdom;
  for (const space of play.content.board.spaces) {
    if (!space.building || isFallen(play, space.id)) continue;
    if (expected && space.kingdom !== expected) continue;
    offerBuilding(day, space.id, ctx);
  }
  if (!options.stayedInside) return;
  const insideId = skullRecordPromptId(day, SKULL_STAYED_INSIDE_TARGET);
  ctx.offerPrompt(insideId, "record");
  recordOffer(insideId, "record");
};

export type SimulatedDrop =
  | { landed: true; spaceId: string }
  | { landed: false; reason: "no-building" | "supply" | "lost" };

/**
 * Without the tower the app draws where the skull lands (DEC-305, PT-07): the kingdom by the die
 * (`drawKingdom`, one draw from the play stream), then the standing building in it with the
 * fewest skulls, read now, so each skull of a night sees the one before. When the app has no count
 * for one of them, any standing building there can take it (DEC-1003). Ties go to a seeded pick
 * from the play stream (`eventRng(seed, seq)`), so a replay of the log lands the same. When the
 * kingdom has nothing standing the kingdom is drawn once more; if that one is empty too, no skull
 * drops ("no-building") and the caller logs the error. No other building takes it.
 */
export const simulateSkullDrop = (seed: string, drawKingdom: () => KingdomId): SimulatedDrop => {
  const play = playState();
  const clock = ensureClock(play);
  // DEC-676, DEC-905: once the game is lost no later skull is drawn, so no draw is spent on it.
  if (clock.outcome?.lost === true) return { landed: false, reason: "lost" };
  if (clock.supply <= 0) return { landed: false, reason: "supply" };
  const standingIn = (kingdom: KingdomId) =>
    play.content.board.spaces.filter(
      (space) => space.building && space.kingdom === kingdom && !isFallen(play, space.id),
    );
  let pool = standingIn(drawKingdom());
  if (pool.length === 0) pool = standingIn(drawKingdom());
  if (pool.length === 0) return { landed: false, reason: "no-building" };
  const counts = pool.map((space) => knownSkulls(clock, space.id));
  const known = counts.filter((count) => count !== null);
  const fewest = known.length === pool.length ? Math.min(...known) : null;
  const tied = fewest === null ? pool : pool.filter((_, at) => counts[at] === fewest);
  const space =
    tied.length === 1 ? (tied[0] as (typeof tied)[number]) : nextPlayRng(seed, play).pick(tied);
  if (!recordBuildingDrop(play, space.id, space.kingdom))
    return { landed: false, reason: "supply" };
  play.lastSkull = {
    kingdom: space.kingdom,
    spaceId: space.id,
    building: space.building ?? null,
  };
  return { landed: true, spaceId: space.id };
};

export const applySkullRecord = (day: number, target: string): boolean => {
  const play = playState();
  if (play.dayNumber !== day) return false;
  const clock = ensureClock(play);
  // A skull recorded after the loss is refused: nothing changes (DEC-905).
  if (clock.outcome?.lost === true) return false;

  if (target === SKULL_STAYED_INSIDE_TARGET) {
    if (!recordHeldSkull(play)) return false;
    play.lastSkull = {
      kingdom: "N",
      spaceId: SKULL_STAYED_INSIDE_TARGET,
      building: "inside",
    };
    return true;
  }

  const space = play.content.board.spaceById.get(target);
  if (!space) return false;
  if (clock.expectKingdom && space.kingdom !== clock.expectKingdom) return false;
  if (space.building) {
    if (!recordBuildingDrop(play, space.id, space.kingdom)) return false;
  }
  play.lastSkull = {
    kingdom: space.kingdom,
    spaceId: space.id,
    building: space.building ?? null,
  };
  return true;
};

export type SkullRecord = {
  kingdom: KingdomId;
  spaceId: string;
  building: string | null;
};

/**
 * Skulls recorded inside the Tower and still there (DEC-717, C2-11). 0 once landings are not
 * reported (DEC-1003): the piece check then has no number to ask for.
 * Read-only: uses `captureClock` so it never creates or mutates the day clock.
 */
export const trappedSkullCount = (play: PlayState): number => {
  const clock = captureClock(play);
  if (!clock || clock.landingsUnknown) return 0;
  return Math.max(0, clock.held);
};

/** False once skulls landed that nobody reported: a building the save does not list is unknown. */
export const skullCountsKnown = (play: PlayState): boolean => !captureClock(play)?.landingsUnknown;

/** True when the app cannot say how many skulls are inside the Tower, and there can be some. */
export const trappedUnknown = (play: PlayState): boolean => {
  const clock = captureClock(play);
  return clock?.landingsUnknown === true && clock.supply < clock.tuning.supply;
};

/**
 * Buildings the save has skulls for (DEC-710, C2-11); see `skullCountsKnown`. Read-only: never mutates the day clock.
 */
export const savedBuildingSkulls = (
  play: PlayState,
): { spaceId: string; name: string; kingdom: KingdomId; skulls: number; fallen: boolean }[] => {
  const clock = captureClock(play);
  if (!clock) return [];
  const rows: {
    spaceId: string;
    name: string;
    kingdom: KingdomId;
    skulls: number;
    fallen: boolean;
  }[] = [];
  for (const space of play.content.board.spaces) {
    if (!space.building) continue;
    const count = clock.skulls[space.id] ?? 0;
    if (count > 0) {
      rows.push({
        spaceId: space.id,
        name: space.name,
        kingdom: space.kingdom,
        skulls: count,
        fallen: count >= 4,
      });
    }
  }
  return rows;
};
