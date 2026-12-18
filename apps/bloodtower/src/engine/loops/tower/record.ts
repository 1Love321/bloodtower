import type { BossKept } from "../battle/loop.ts";
import { type ChapterStore, ensureChapters, tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { closeDetours } from "../chapter/route.ts";
import { dealTower, type TowerLayout, type TowerRoomKind, towerTuningFrom } from "./deal.ts";

/**
 * The Tower as the game keeps it for every group and every visit (DEC-360, DEC-566): the deal, what
 * was found and cleared, and a guard a retreat left standing. Saved with the chapters.
 */
export type TowerRecord = TowerLayout & {
  /** Rooms opened, as `<level>-<room>`. */
  found: string[];
  /** Rooms with nothing left in them. */
  cleared: string[];
  /** Shrines already rested at. */
  rested: string[];
  /**
   * A foe left standing by a retreat, with its count (DEC-651), by room. The Warden also keeps the
   * count his phase lines are read from, the phases fired and his deck as it lay (DEC-567).
   */
  standing: Record<string, { level: number; wounds: number; boss?: Required<BossKept> }>;
  /** Battles started in the Tower, so each deals its own. */
  battles: number;
  /** A beaten stair guard whose stairs nobody has climbed yet (UI-067: Climb and Retreat). */
  climbPending?: boolean;
};

export type TowerRoom = { level: number; room: number; key: string; kind: TowerRoomKind };

export const towerRecordOf = (play: PlayState): TowerRecord | null =>
  tryChapters(play)?.tower ?? null;

/** The Tower as kept, dealt from the game's seed on the first visit only (Q-C5-11). */
export const openTower = (play: PlayState, seed: string): TowerRecord => {
  const store: ChapterStore = ensureChapters(play);
  // DEC-968: the first group in closes every unfinished detour for the whole party, once.
  if (!store.tower) closeDetours(play);
  store.tower ??= {
    ...dealTower(`${seed}:tower`, towerTuningFrom(play.content.tuning)),
    found: [],
    cleared: [],
    rested: [],
    standing: {},
    battles: 0,
  };
  return store.tower;
};

export const roomsOf = (record: TowerRecord): TowerRoom[] =>
  record.levels.flatMap((rooms, level) =>
    rooms.map((kind, room) => ({ level, room, key: `${level}-${room}`, kind })),
  );

/** The next room to open: the first with something left in it, level by level (DEC-566). */
export const nextRoom = (record: TowerRecord): TowerRoom | null =>
  roomsOf(record).find((row) => !record.cleared.includes(row.key)) ?? null;

/** A found shrine nobody has rested at yet. */
export const unusedShrine = (record: TowerRecord): TowerRoom | null =>
  roomsOf(record).find(
    (row) =>
      row.kind === "shrine" && record.found.includes(row.key) && !record.rested.includes(row.key),
  ) ?? null;
