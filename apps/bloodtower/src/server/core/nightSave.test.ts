import { describe, expect, it } from "vitest";
import type { EventStore } from "../events/store.ts";
import { readNightSave, watchSaves } from "./nightSave.ts";

// #1189: the closing view says what the store holds, and never calls a failed save saved.

const stub = () => {
  const broken = { append: false, checkpoint: false };
  let saved: { gameId: string; stateJson: string } | null = null;
  let row: { gameId: string; packId: string } | null = null;
  const store = {
    append: () => {
      if (broken.append) throw new Error("disk full");
    },
    writeCheckpoint: (input: { gameId: string; stateJson: string }) => {
      if (broken.checkpoint) throw new Error("disk full");
      saved = input;
    },
    replaceAutosave: (input: { gameId: string; packId: string }) => {
      row = input;
    },
    getAutosave: () => row,
    lastCheckpoint: (gameId: string) => (saved?.gameId === gameId ? saved : null),
  } as unknown as EventStore;
  return { store, broken };
};

const day = (dayNumber: number) => JSON.stringify({ play: { dayNumber } });
const title = () => "The Ruined Keep";

const table = () => {
  const { store, broken } = stub();
  const saves = watchSaves(store);
  const begin = () => {
    saves.store.replaceAutosave({ gameId: "game-1", sessionId: "s", packId: "ruined-keep" });
  };
  const save = (dayNumber: number) =>
    saves.store.writeCheckpoint({ gameId: "game-1", stateJson: day(dayNumber) } as never);
  const read = (expected: string | null) =>
    readNightSave(saves.store, saves.behind, expected, title);
  return { saves, broken, begin, save, read };
};

describe("what the night leaves (#1189)", () => {
  it("names the story and the day of a game that was saved", () => {
    const { begin, save, read } = table();
    begin();
    save(3);
    expect(read("game-1")).toEqual({ status: "saved", story: "The Ruined Keep", day: 3 });
  });

  it("says a save failed, and keeps saying it until a later one works", () => {
    const { broken, begin, save, read } = table();
    begin();
    save(3);
    broken.checkpoint = true;
    expect(() => save(4)).toThrow("disk full");
    expect(read("game-1")).toEqual({ status: "failed", story: "The Ruined Keep", day: 3 });
    broken.checkpoint = false;
    save(4);
    expect(read("game-1").status).toBe("saved");
  });

  it("counts a press the log did not take", () => {
    const { saves, broken, begin, save, read } = table();
    begin();
    save(3);
    broken.append = true;
    expect(() => saves.store.append({ gameId: "game-1" } as never)).toThrow("disk full");
    expect(read("game-1").status).toBe("failed");
  });

  it("a game with nothing in the store failed; no game at all is not a failure", () => {
    const { begin, read } = table();
    expect(read("game-1").status).toBe("failed");
    expect(read(null)).toEqual({ status: "none" });
    begin();
    expect(read("game-1").status).toBe("failed");
  });
});
