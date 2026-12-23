import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureChapters } from "../../engine/loops/chapter/chapters.ts";
import { ensureClock, isFallen } from "../../engine/loops/day/clock.ts";
import type { DayLocal } from "../../engine/loops/day/loop.ts";
import { checkTheBoard } from "../../engine/loops/session/boardCheck.ts";
import type { ShellEvent } from "../../engine/loops/session/events.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import type { AutosaveRow, StoredCheckpoint, StoredHostEvent } from "../events/store.ts";
import type { CoreSession } from "./session.ts";
import { shellEngineVersion, stepLoggedEvent } from "./shellContinue.ts";
import {
  boardOf,
  continued,
  goOn,
  loadSave,
  type PieceChecks,
  placesOf,
  playOf,
  type Seat,
  startDayOne,
  type Table,
  table,
} from "./tableKit.ts";

// #1222 on a live host: with the Tower nobody reports where a skull landed (DEC-1003), and games
// saved by the engine that recorded it still load and replay.

type Known = { supply: number; held: number; skulls: Record<string, number>; groups: string[] };
const old = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../engine/__fixtures__/recorded-landing-saves.json"),
    "utf8",
  ),
) as {
  nights: {
    autosave: AutosaveRow;
    checkpoint: StoredCheckpoint;
    day2: StoredCheckpoint;
    events: StoredHostEvent[];
    atPrompt: number;
    halfPlaced: number;
    after: Known;
    at: { prompt: Known; half: Known };
  };
  seal: {
    autosave: AutosaveRow;
    table: StoredCheckpoint;
    checkpoint: StoredCheckpoint;
    events: StoredHostEvent[];
    after: Omit<Known, "groups"> & { toPlace: number };
  };
};

const DAYSIDE = "N-dayside";
const FELL_LATE = "E-duwani";
const clockOf = (session: CoreSession) => ensureClock(playOf(session.state()));
const offers = (session: CoreSession) => session.state().offered.filter((row) => row.open);
const phaseOf = (session: CoreSession) =>
  (session.state().loops.stack.find((frame) => frame.loopId === "day")?.local as DayLocal)?.phase;
const press = async (session: CoreSession, seat: Seat, start: string) => {
  const row = offers(session).find((found) => found.promptId.startsWith(start));
  if (!row) throw new Error(`No ${start}: ${offers(session).map((found) => found.promptId)}`);
  await seat.act(row.promptId, row.actionId);
};
/** Ends turns and waits until the night's step is up. It never answers a skull question. */
const toNight = async (t: Table, session: CoreSession, seat: Seat, phase: string) => {
  for (let guard = 0; guard < 80; guard += 1) {
    if (phaseOf(session) === phase) return;
    if (await t.endWait(session)) continue;
    const row = ["choose", "leave", "end-turn"]
      .map((id) => offers(session).find((found) => found.actionId === id))
      .find((found) => found !== undefined);
    if (!row) throw new Error(`Stuck in ${phaseOf(session)}.`);
    await seat.act(row.promptId, row.actionId);
  }
  throw new Error(`The night never reached ${phase}.`);
};
const boardCheck = (session: CoreSession) => {
  const check = checkTheBoard(session.state(), (id) => id);
  if (!check) throw new Error("No board check.");
  return check;
};
const countAt = (session: CoreSession, id: string) =>
  boardCheck(session).buildings.find((row) => row.id === id);

describe("a night's skulls, on a live host (#1222)", () => {
  it("with the Tower: the TV says to place them, nothing asks where, and the reserve drops once", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session, true);
    const reserve = clockOf(session).supply;
    await t.toDrop(session, seat);
    expect(boardOf(session).table?.skullCue).toEqual({
      state: "ready",
      text: "The Tower is ready for a skull. Drop it to end the day.",
    });
    expect(clockOf(session).supply).toBe(reserve);

    await t.dropSkull(session);
    expect(clockOf(session).supply).toBe(reserve - 1);
    expect(boardOf(session).table?.skull?.note).toMatch(/^Put each skull that came out on a/);
    expect(offers(session).some((row) => /skull-record|inside/.test(row.promptId))).toBe(false);
    expect(countAt(session, DAYSIDE)).toMatchObject({ skulls: "unavailable", fallen: false });
    expect(boardCheck(session)).toMatchObject({ reserve: reserve - 1, inside: "unavailable" });

    // A restart while the table places them: same step, same reserve.
    const again = await t.boot();
    const next = await goOn(again, {}, true);
    expect(phaseOf(again)).toBe("skull-put");
    expect(clockOf(again).supply).toBe(reserve - 1);
    await t.endWait(again);
    expect(playOf(again.state()).dayNumber).toBe(2);
    expect(clockOf(again).supply).toBe(reserve - 1);
    expect(again.state().tally.skulls).toBe(1);
  });

  it("a reported building is closed for good, once, and is still fallen after a restart", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session, true);
    await t.dropTonight(session, seat);
    const reserve = clockOf(session).supply;
    const fell = `skull-fell--1--${DAYSIDE}`;
    await seat.act(fell, "record");
    // A second iPad's press on the same building, sent before the first one showed.
    await seat.act(fell, "record");
    expect(clockOf(session).skulls).toEqual({ [DAYSIDE]: 4 });
    expect(clockOf(session).supply).toBe(reserve);
    expect(boardOf(session).table?.skull?.fell).toEqual(["The Bazaar in Arisilon (N)"]);

    const again = await t.boot();
    const next = await goOn(again, {}, true);
    expect(countAt(again, DAYSIDE)).toMatchObject({ skulls: 4, fallen: true });
    await t.endWait(again);
    // The next night's drop forgets no fallen building, and does not offer it again.
    await t.dropTonight(again, next);
    expect(isFallen(playOf(again.state()), DAYSIDE)).toBe(true);
    expect(offers(again).some((row) => row.promptId.endsWith(DAYSIDE))).toBe(false);
  });

  it("the Tower goes mid-game: the app names a standing building with no counts, and a fall can be told", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session, true);
    await t.dropTonight(session, seat);
    await seat.act(`skull-fell--1--${DAYSIDE}`, "record");
    await t.endWait(session);
    await t.endWait(session);
    t.towers[0]?.loseConnection();
    session.syncTowerSnapshot();
    await session.whenIdle();
    const goOnWithout = offers(session).find((row) => row.actionId === "go-on-without");
    if (!goOnWithout) throw new Error("The table cannot go on without the Tower.");
    await seat.act(goOnWithout.promptId, goOnWithout.actionId);
    const board = playOf(session.state()).content.board;
    for (let night = 2; night <= 5; night += 1) {
      const before = clockOf(session).supply;
      await toNight(t, session, seat, "skull-sim");
      const drops = clockOf(session).nightDrops;
      expect(drops.length).toBeGreaterThan(0);
      expect(clockOf(session).supply).toBe(before - drops.length);
      for (const drop of drops) {
        expect(drop.spaceId).not.toBe(DAYSIDE);
        expect(board.spaceById.get(drop.spaceId)?.building).toBeTruthy();
      }
      expect(clockOf(session).skulls).toEqual({ [DAYSIDE]: 4 });
      expect(offers(session).some((row) => row.promptId.startsWith("skull-fell--"))).toBe(true);
      await press(session, seat, `skull-sim-day-${night}`);
    }
  });

  it("without the Tower the app keeps its own counts and asks for no report", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session);
    await toNight(t, session, seat, "skull-sim");
    const [drop] = clockOf(session).nightDrops;
    expect(countAt(session, drop?.spaceId ?? "")).toMatchObject({ skulls: 1 });
    expect(countAt(session, DAYSIDE === drop?.spaceId ? "E-duwani" : DAYSIDE)?.skulls).toBe(0);
    expect(offers(session).some((row) => row.promptId.startsWith("skull-fell--"))).toBe(false);
  });

  it("a changed pack keeps the save's step, and a second game that night starts with its own counts", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session, true);
    await t.dropTonight(session, seat);
    const reserve = clockOf(session).supply;
    const changed: ShellStory[] = [
      {
        ...TEST_STORY,
        play: {
          quests: { chapters: [], scenes: [] },
          chapters: null,
          tuning: { gold: { won_quest: 10 }, skulls: { supply: 9 } },
        },
      },
    ];
    const again = await t.boot(changed);
    const next = await goOn(again, {}, true);
    expect(phaseOf(again)).toBe("skull-put");
    expect(clockOf(again).supply).toBe(reserve);
    await next.act("menu-quit", "quit-story");
    await next.act("session-game-1", "open-game");
    await next.act("stats-play-again", "play-again");
    await next.act("session-play-again-confirm", "play-again");
    for (let guard = 0; guard < 30 && again.state().screen !== "play"; guard += 1) {
      const row = offers(again).find(
        (found) =>
          ["continue", "spin"].includes(found.actionId) && !found.promptId.startsWith("menu-"),
      );
      if (!row) throw new Error(`Nothing to press on ${again.state().screen}.`);
      await next.act(row.promptId, row.actionId);
    }
    await next.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    expect(clockOf(again)).toMatchObject({ supply: 9, skulls: {} });
    expect(countAt(again, DAYSIDE)?.skulls).toBe(0);
  });
});

describe("games saved while the table recorded each landing (#1222)", () => {
  const { nights, seal } = old;

  it("replays three old nights: two skulls on one building, one inside, one more", () => {
    const t = table();
    loadSave(t, nights.autosave, nights.checkpoint, nights.events);
    const state = continued(t.store, nights.checkpoint);
    const clock = ensureClock(playOf(state));
    expect(playOf(state).dayNumber).toBe(4);
    expect(placesOf(state)).toEqual(nights.after.groups);
    expect(clock).toMatchObject({ supply: nights.after.supply, held: 1 });
    expect(clock.skulls).toEqual(nights.after.skulls);
    expect(clock.landingsUnknown).toBeUndefined();
  });

  it("shows the counts an old save has once: a skull dropped back in can land anywhere (#1223)", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, nights.autosave, nights.checkpoint, nights.events);
    const session = await t.boot();
    const shown: PieceChecks = {};
    const seat = await goOn(session, shown, true);
    expect(shown.skulls?.buildings).toContainEqual(
      expect.objectContaining({ spaceId: DAYSIDE, skulls: 3 }),
    );
    expect(shown.skulls?.skullCounts).toBeUndefined();
    expect(shown["trapped-skulls"]?.trappedSkulls).toBe(1);
    expect(countAt(session, DAYSIDE)?.skulls).toBe("unavailable");
    await t.dropTonight(session, seat);
    expect(countAt(session, DAYSIDE)?.skulls).toBe("unavailable");
    expect(boardCheck(session).inside).toBe("unavailable");
  });

  it("a save stopped before the drop goes on under the new rule", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, nights.autosave, nights.day2, nights.events, nights.atPrompt);
    const session = await t.boot();
    const seat = await goOn(session, {}, true);
    expect(phaseOf(session)).toBe("skull-prompt");
    expect(boardOf(session).table?.skull?.note).toBe("Drop 2 skulls into the Tower.");
    await t.dropTonight(session, seat);
    expect(clockOf(session).supply).toBe(nights.at.prompt.supply - 2);
    await t.endWait(session);
    expect(playOf(session.state()).dayNumber).toBe(3);
  });

  it("a save stopped between two records owes the second skull once, across another restart", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, nights.autosave, nights.day2, nights.events, nights.halfPlaced);
    const replayed = playOf(continued(t.store, nights.day2));
    expect(ensureClock(replayed)).toMatchObject(
      (({ supply, held, skulls }) => ({ supply, held, skulls }))(nights.at.half),
    );
    await goOn(await t.boot(), {}, true);
    // The log now has rows from both engines, and its checkpoint is still the old one.
    const session = await t.boot();
    const seat = await goOn(session, {}, true);
    expect(phaseOf(session)).toBe("skull-put");
    expect(offers(session).some((row) => row.promptId.startsWith("skull-record--"))).toBe(false);
    await t.endWait(session);
    expect(clockOf(session).supply).toBe(nights.at.half.supply - 1);
    expect(playOf(session.state()).dayNumber).toBe(3);
    const last = await t.boot();
    await goOn(last, {}, true);
    expect(clockOf(last).supply).toBe(nights.at.half.supply - 1);
  });

  it("a fall told while finishing an old night replays with the old records before it", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, nights.autosave, nights.day2, nights.events, nights.halfPlaced);
    const first = await t.boot();
    const seat = await goOn(first, {}, true);
    await press(first, seat, `skull-fell--2--${FELL_LATE}`);
    expect(countAt(first, FELL_LATE)).toMatchObject({ skulls: 4, fallen: true });
    // No boot in between: the log alone, old rows then new ones, on the old checkpoint.
    const replayed = playOf(continued(t.store, nights.day2));
    expect(isFallen(replayed, FELL_LATE)).toBe(true);
    expect(ensureClock(replayed).supply).toBe(clockOf(first).supply);
  });

  it("a row from #1222 right after an old record lands on its step, not on the old question", () => {
    const t = table();
    loadSave(t, nights.autosave, nights.day2, nights.events, nights.halfPlaced);
    const half = continued(t.store, nights.day2);
    const day = half.loops.stack.find((frame) => frame.loopId === "day")?.local as DayLocal;
    expect(day.phase).toBe("skull-place");
    const done: ShellEvent = {
      kind: "press",
      v: 1,
      promptId: "skull-put-day-2",
      actionId: "continue",
      deviceId: "device-a",
    };
    const next = stepLoggedEvent(half, done, "0.0.0-skulls-counted").state;
    expect(playOf(next).dayNumber).toBe(3);
    expect(ensureClock(playOf(next)).supply).toBe(nights.at.half.supply - 1);
  });

  it("a row from now right after an old record finds the night's time running", () => {
    const t = table();
    loadSave(t, nights.autosave, nights.day2, nights.events, nights.halfPlaced);
    const half = continued(t.store, nights.day2);
    const ended: ShellEvent = {
      kind: "wait-end",
      v: 1,
      waitId: "skull-put-day-2-0",
      cause: "timeout",
    };
    const next = stepLoggedEvent(half, ended, shellEngineVersion()).state;
    expect(playOf(next).dayNumber).toBe(3);
    expect(ensureClock(playOf(next)).supply).toBe(nights.at.half.supply - 1);
  });

  it("a save made in the opening starts day 1 under the new rule", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, nights.autosave, nights.checkpoint, nights.events, nights.checkpoint.afterEventSeq);
    const session = await t.boot();
    const seat = await goOn(session, {}, true);
    await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    const reserve = clockOf(session).supply;
    await t.dropTonight(session, seat);
    expect(phaseOf(session)).toBe("skull-put");
    expect(clockOf(session).supply).toBe(reserve - 1);
  });

  it("a building saved with 4 or more skulls is fallen, and stays so when the counts go", async () => {
    const t = table({ allowTestSeed: true });
    const state = JSON.parse(nights.day2.stateJson) as { dayClock: { skulls: object } };
    state.dayClock.skulls = { [DAYSIDE]: 4, "E-duwani": 5, "W-anza": 2 };
    const checkpoint = { ...nights.day2, stateJson: JSON.stringify(state) };
    loadSave(t, nights.autosave, checkpoint, nights.events, nights.atPrompt);
    const session = await t.boot();
    const seat = await goOn(session, {}, true);
    expect(countAt(session, "W-anza")).toMatchObject({ skulls: 2, fallen: false });
    await t.dropTonight(session, seat);
    expect(countAt(session, DAYSIDE)?.fallen).toBe(true);
    expect(countAt(session, "E-duwani")?.fallen).toBe(true);
    expect(countAt(session, "W-anza")).toMatchObject({ skulls: "unavailable", fallen: false });
  });

  /** What the reserve was before the old break added its freed skulls back. */
  const before = seal.after.supply - seal.after.toPlace;
  it.each([
    ["Set the table", seal.table, seal.table.afterEventSeq],
    ["one of four freed skulls recorded", seal.checkpoint, Number.POSITIVE_INFINITY],
  ])(
    "a seal save stopped in %s keeps the freed skulls out of the reserve",
    async (_, checkpoint, lastSeq) => {
      const t = table({ allowTestSeed: true });
      loadSave(t, seal.autosave, checkpoint, seal.events, lastSeq);
      const session = await t.boot();
      const seat = await goOn(session, {}, true);
      const play = playOf(session.state());
      if (ensureChapters(play).stage === "table") await press(session, seat, "table-done--2");
      expect(ensureChapters(playOf(session.state()))).toMatchObject({
        stage: "place",
        placing: true,
        skullsToPlace: 0,
      });
      expect(clockOf(session).supply).toBe(before);
      await press(session, seat, "seal-skulls--2");
      expect(clockOf(session).supply).toBe(before);
      // Chapter 2's first day has started.
      expect(phaseOf(session)).toBeDefined();
    },
  );
});
