import type { NightSave } from "../../protocols/v2/views.ts";
import type { EventStore } from "../events/store.ts";

/**
 * Follows every write to the game log, so the end of the night can say what was kept (#1189). A
 * write that fails leaves its game behind until a later checkpoint of the game holds the whole table
 * again. Those stand on day 1 or later, the opening's too. Day 0 is the evening's own marker (the
 * lobby, the session screen, the end): it holds no game, so it mends nothing.
 * The failure still goes to the caller, which logs it.
 */
export const watchSaves = (
  store: EventStore,
): { store: EventStore; behind: (gameId: string) => boolean } => {
  const behind = new Set<string>();
  const write = <T>(gameId: string, run: () => T): T => {
    try {
      return run();
    } catch (error) {
      behind.add(gameId);
      throw error;
    }
  };
  return {
    behind: (gameId) => behind.has(gameId),
    store: {
      ...store,
      append: (input) => write(input.gameId, () => store.append(input)),
      replaceAutosave: (row) => write(row.gameId, () => store.replaceAutosave(row)),
      writeCheckpoint: (input) => {
        const row = write(input.gameId, () => store.writeCheckpoint(input));
        if (input.day > 0) behind.delete(input.gameId);
        return row;
      },
    },
  };
};

/** The day a checkpoint stands on, or null before the first one. */
const dayOf = (stateJson: string): number | null => {
  const saved = JSON.parse(stateJson) as { play?: { dayNumber?: unknown } | null };
  const day = saved.play?.dayNumber;
  return typeof day === "number" && day > 0 ? day : null;
};

/**
 * What the night leaves for the next one, read back from the store and not from what the table
 * believes: the save Continue would open, or none. `expected` is the unfinished game on the table.
 * `leftOn` is the day tonight's table left a game on: its last checkpoint can be from before that,
 * with the presses since in the log.
 */
export const readNightSave = (
  store: EventStore,
  behind: (gameId: string) => boolean,
  expected: string | null,
  titleOf: (packId: string) => string | null,
  leftOn: (gameId: string) => number | null = () => null,
): NightSave => {
  const row = store.getAutosave();
  if (!row) return { status: expected ? "failed" : "none" };
  const checkpoint = store.lastCheckpoint(row.gameId);
  const story = titleOf(row.packId);
  const day = leftOn(row.gameId) ?? (checkpoint ? dayOf(checkpoint.stateJson) : null);
  const kept =
    checkpoint !== null && checkpoint.day > 0 && (expected === null || row.gameId === expected);
  return {
    status: kept && !behind(row.gameId) ? "saved" : "failed",
    ...(story ? { story } : {}),
    ...(day ? { day } : {}),
  };
};
