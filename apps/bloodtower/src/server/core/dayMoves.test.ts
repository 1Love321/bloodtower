import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureClock, setHeroSheet } from "../../engine/loops/day/clock.ts";
import { DAY_START_CUE_SOUND_INDEX } from "../../engine/loops/day/cues.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import {
  type AutosaveRow,
  createEventStore,
  type EventStore,
  type StoredCheckpoint,
  type StoredHostEvent,
} from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower, type MockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { type CoreSession, createCoreSession } from "./session.ts";
import { parseShellCheckpoint } from "./shellCheckpoint.ts";
import { continueShellFromCheckpoint, shellEngineVersion } from "./shellContinue.ts";

// #1220: a day's moves are 3 a group, set and shown with no press. The fixture is real saves from the
// engine before it, which rolled them: a day it started keeps its roll, and the next one does not.

type OldSaves = {
  seed: string;
  dayRolls: Record<string, number>;
  opening: {
    autosave: AutosaveRow;
    checkpoint: StoredCheckpoint;
    events: StoredHostEvent[];
    rollPromptSeq: number;
    groups: string[];
    rngSeq: number;
  };
  rollPrompt: string;
  midDay: { checkpoint: StoredCheckpoint; events: StoredHostEvent[]; groups: string[] };
};
const old = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../engine/__fixtures__/rolled-day-saves.json"),
    "utf8",
  ),
) as OldSaves;

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

type Timer = { waitId: string; ms: number; fire: () => void };

/** One database, one host process for each `boot`, and a wait clock the test moves by hand. */
const table = () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-moves-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
  const sessions = createSessionStore(opened.db);
  const log = createHostLogger({ dataDir: dir, mirror: false });
  const timers = new Set<Timer>();
  const towers: MockTower[] = [];
  let count = 0;
  const boot = async (stories: ShellStory[] = [TEST_STORY]) => {
    count += 1;
    timers.clear();
    const sessionId = `host-${count}`;
    sessions.saveRoster({
      sessionId,
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-12-22T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const tower = createMockTower({ log });
    towers.push(tower);
    const session = createCoreSession({
      sessionId,
      seed: `seed-${count}`,
      stories,
      playContent: PROVING_GROUNDS_PLAY,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(tower),
      clock: stepClock(),
      log,
      onChange: () => {},
      graceMs: 10,
      waitTimer: (fire, ms, waitId) => {
        const timer = { waitId, ms, fire };
        timers.add(timer);
        return () => timers.delete(timer);
      },
    });
    await session.whenIdle();
    const saved = store.getAutosave();
    if (saved) session.rememberAutosave({ gameId: saved.gameId, packId: saved.packId, day: 1 });
    await session.resumeSession();
    await session.whenIdle();
    return session;
  };
  /** Ends the wait the host is timing now, and says which it was. */
  const endWait = async (session: CoreSession): Promise<string | undefined> => {
    const wait = openDayWait(session.state().loops.stack);
    const timer = [...timers].find((row) => row.waitId === wait?.id);
    if (!timer) return undefined;
    timers.delete(timer);
    timer.fire();
    await session.whenIdle();
    return timer.waitId;
  };
  return { boot, store, endWait, timers, towers, sessions };
};
type Table = ReturnType<typeof table>;

const sit = async (session: CoreSession) => {
  const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
  await session.whenIdle();
  if (!joined.ok) throw new Error("join refused");
  const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
    session.act(joined.deviceId, promptId, actionId, args);
    await session.whenIdle();
  };
  return { act, pad: joined.deviceId };
};
type Seat = Awaited<ReturnType<typeof sit>>;

const faceTower = async ({ act }: Seat) => {
  await act("tower-calibrate", "tower-calibrate");
  await act("tower-facing-light", "tower-light-side");
  await act("tower-facing-N", "tower-facing");
};

const enter = async (seat: Seat, tower: boolean) => {
  const { act } = seat;
  await act("base-board-done", "board-set-up");
  if (!tower) return act("play-without-tower", "play-without-tower");
  await act("tower-connect", "tower-connect");
  await faceTower(seat);
};

const toOpening = async (session: CoreSession, { act }: Seat) => {
  await act("continue-pick-story-test", "continue");
  await act("set-setting", "set", { settingId: "hints", optionId: "off" });
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) await act("hero-hold", "take", { heroId });
  await act("continue-claim-heroes", "continue");
  for (const step of session.state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
};

const startDayOne = async (session: CoreSession, tower = false): Promise<Seat> => {
  const seat = await sit(session);
  await enter(seat, tower);
  await toOpening(session, seat);
  await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  return seat;
};

/** A new iPad reconnects the Tower if the game had one, continues the saved game and takes every hero. */
const goOn = async (session: CoreSession): Promise<Seat> => {
  const seat = await sit(session);
  if (session.state().pause?.cause === "tower-lost") {
    await seat.act(`pause-${session.state().pauseSerial}-reconnect`, "reconnect");
    await faceTower(seat);
  }
  await seat.act("continue-saved-game", "continue");
  for (const heroId of HEROES) await seat.act("hero-hold", "take", { heroId });
  for (let guard = 0; guard < 12 && session.state().screen === "piece-check"; guard += 1) {
    const open = session.state().offered.filter((row) => row.open);
    const done =
      open.find((row) => row.actionId === "turn-drums") ??
      open.find((row) => row.actionId === "confirm");
    if (!done) break;
    await seat.act(done.promptId, done.actionId);
  }
  return seat;
};

const playOf = (state: ShellState) => {
  if (!state.play) throw new Error("No play state.");
  return state.play;
};
const boardOf = (session: CoreSession) =>
  session.projectBoard({ code: "000000", url: "http://x", reachable: true });
const movesOf = (session: CoreSession) => playOf(session.state()).dayRolls;
const placesOf = (state: ShellState) =>
  playOf(state).groups.map((group) => `${group.id}:${group.spaceId}`);
const three = Object.fromEntries(HEROES.map((id) => [id, 3]));

/** Plays by the first sensible press until the next day has its moves. */
const toNextDay = async (session: CoreSession, t: Table) => {
  const from = playOf(session.state()).dayNumber;
  for (let guard = 0; guard < 200; guard += 1) {
    if (playOf(session.state()).dayNumber > from) return;
    if (await t.endWait(session)) continue;
    const open = session.state().offered.filter((row) => row.open);
    const pick = ["choose", "record", "done", "leave", "end-turn", "continue"]
      .map((actionId) => open.find((row) => row.actionId === actionId))
      .find((row) => row !== undefined);
    if (!pick) throw new Error(`Nothing to press: ${open.map((row) => row.promptId).join(", ")}`);
    const groupId = pick.actionId === "choose" ? pick.promptId.split("--")[1] : undefined;
    const lead = playOf(session.state()).groups.find((row) => row.id === groupId)?.heroIds[0];
    const pad = Object.values(session.state().holdings).find((row) => row !== null);
    session.act(
      (lead && session.state().holdings[lead]) || (pad ?? ""),
      pick.promptId,
      pick.actionId,
      {},
    );
    await session.whenIdle();
  }
  throw new Error("The next day never came.");
};

const cues = (towers: MockTower[]) =>
  towers
    .flatMap((tower) => tower.sent())
    .filter((row) => row.type === "sound" && row.soundIndex === DAY_START_CUE_SOUND_INDEX);

describe("the day's moves on a live host (#1220)", () => {
  it("shows them for 4 s with nothing to press, then the first turn starts", async () => {
    const t = table();
    const session = await t.boot();
    const { pad } = await startDayOne(session);
    expect(movesOf(session)).toEqual(three);
    expect([...t.timers].map(({ waitId, ms }) => ({ waitId, ms }))).toEqual([
      { waitId: "moves-day-1", ms: 4000 },
    ]);
    const device = session.projectDevice(pad);
    const gameActions = device.actions.filter((row) => !row.promptId.startsWith("menu-"));
    expect(gameActions).toEqual([]);
    expect(boardOf(session).table?.phase).toBe("roll");
    // Neither surface says "roll" to the players: only the wire's own field names do.
    const shown = [JSON.stringify(device.table?.waitingFor), device.actions.map((a) => a.label)];
    expect(shown.join(" ")).not.toMatch(/\broll/i);

    expect(await t.endWait(session)).toBe("moves-day-1");
    const board = boardOf(session).table;
    expect(board?.phase).toBe("turn");
    expect(board?.movesLeft).toBe(3);
    expect(session.projectDevice(pad).table?.movesLeft).toBe(3);
  });

  it("takes a big group with more than 12 moves, and the TV and iPad agree", async () => {
    const t = table();
    const session = await t.boot();
    const { pad } = await startDayOne(session);
    await t.endWait(session);
    const play = playOf(session.state());
    for (const id of HEROES) setHeroSheet(play, id, { helpingVirtues: 11, corruptions: 0 });
    await toNextDay(session, t);
    await t.endWait(session);
    expect(boardOf(session).table?.movesLeft).toBe(14);
    expect(session.projectDevice(pad).table?.movesLeft).toBe(14);
  });

  it.each([
    { when: "while the moves are on the TV", waitOver: false },
    { when: "during the day's first turn", waitOver: true },
  ])(
    "plays the start-of-day Tower cue once, and not again after a restart $when",
    async ({ waitOver }) => {
      const t = table();
      const first = await t.boot();
      await startDayOne(first, true);
      expect(cues(t.towers)).toHaveLength(1);
      if (waitOver) expect(await t.endWait(first)).toBe("moves-day-1");
      const second = await t.boot();
      await goOn(second);
      // The restarted game is really in play with a connected Tower, so a repeated cue would be heard.
      expect(second.state().screen).toBe("play");
      expect(second.state().tower.connection).toBe("connected");
      expect(movesOf(second)).toEqual(three);
      expect(cues(t.towers.slice(1))).toEqual([]);
      if (!waitOver) expect(await t.endWait(second)).toBe("moves-day-1");
      expect(cues(t.towers.slice(1))).toEqual([]);
      await toNextDay(second, t);
      expect(cues(t.towers.slice(1))).toHaveLength(1);
    },
  );

  it("a restart while the moves are on the TV shows them again and then goes on", async () => {
    const t = table();
    await startDayOne(await t.boot());
    const second = await t.boot();
    await goOn(second);
    expect(movesOf(second)).toEqual(three);
    expect(await t.endWait(second)).toBe("moves-day-1");
    expect(second.state().offered.some((row) => row.open && row.actionId === "walk")).toBe(true);
  });
});

describe("a pack's own moves (#1220)", () => {
  const withMoves = (moves?: { base: number; floor: number }): ShellStory[] => [
    {
      ...TEST_STORY,
      play: {
        quests: { chapters: [], scenes: [] },
        chapters: null,
        tuning: { gold: { won_quest: 10 }, day: moves ? { moves } : {} },
      },
    },
  ];
  const all = (moves: number) => Object.fromEntries(HEROES.map((id) => [id, moves]));

  it("a game saved in its opening keeps its pack's number, and the next game that night has the new one", async () => {
    const t = table();
    const first = await t.boot(withMoves({ base: 4, floor: 2 }));
    const seat = await sit(first);
    await enter(seat, false);
    await toOpening(first, seat);
    expect(first.state().openingIndex).toBe(0);

    const second = await t.boot(withMoves({ base: 5, floor: 2 }));
    const again = await goOn(second);
    await again.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    expect(movesOf(second)).toEqual(all(4));
    await t.endWait(second);
    // The same night, a second game: it starts on the pack as it is now.
    await again.act("menu-quit", "quit-story");
    await again.act("session-game-1", "open-game");
    await again.act("stats-play-again", "play-again");
    await again.act("session-play-again-confirm", "play-again");
    const open = (actionId: string) =>
      second
        .state()
        .offered.find(
          (row) => row.open && row.actionId === actionId && !row.promptId.startsWith("menu-"),
        );
    for (let guard = 0; guard < 30 && !open(OPENING_SKIP_ACTION); guard += 1) {
      const next = open("spin") ?? open("continue");
      if (!next) throw new Error(`Stuck before the second game: ${second.state().screen}`);
      await again.act(next.promptId, next.actionId);
    }
    await again.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    expect(movesOf(second)).toEqual(all(5));
  });

  it("a game under way keeps its number when the pack changes, on the next day too", async () => {
    const t = table();
    const first = await t.boot(withMoves({ base: 4, floor: 2 }));
    await startDayOne(first);
    await t.endWait(first);
    const walk = first.state().offered.find((row) => row.open && row.actionId === "walk");
    const pad = Object.values(first.state().holdings)[0] ?? "";
    first.act(pad, walk?.promptId ?? "", "walk", {});
    await first.whenIdle();

    const second = await t.boot(withMoves({ base: 5, floor: 2 }));
    await goOn(second);
    await toNextDay(second, t);
    expect(movesOf(second)).toEqual(all(4));
  });
});

describe("a save from before the fixed moves (#1220)", () => {
  /** Puts an old game in a new database: its checkpoint, its log up to `lastSeq`, its autosave row. */
  const load = (
    { store, sessions }: Pick<Table, "store" | "sessions">,
    checkpoint: StoredCheckpoint,
    events: StoredHostEvent[],
    lastSeq = Number.POSITIVE_INFINITY,
  ) => {
    sessions.saveRoster({
      sessionId: old.opening.autosave.sessionId,
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-12-21T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    for (const row of events.filter((event) => event.seq <= lastSeq)) {
      store.append({ ...row, payload: JSON.parse(row.payload) as Record<string, unknown> });
    }
    store.writeCheckpoint(checkpoint);
    store.setAutosave(old.opening.autosave);
  };
  const continued = (store: EventStore, checkpoint: StoredCheckpoint) =>
    continueShellFromCheckpoint(store, {
      gameId: checkpoint.gameId,
      packVersion: checkpoint.packVersion,
      engineVersion: shellEngineVersion(),
      meta: checkpoint,
      atMonoMs: 0,
      atWall: "2026-12-22T00:00:00.000Z",
    }).state;

  it("the old engine rolled these: 5 moves for two groups and 2 for the others", () => {
    expect(old.opening.checkpoint.engineVersion).toBe("0.0.0-c3-08");
    expect(Object.values(old.dayRolls).sort()).toEqual([2, 2, 5, 5]);
  });

  it("replays a day that starts in the log with its own roll, so the walks it paid for still fit", () => {
    const t = table();
    const { store } = t;
    const { checkpoint, events } = old.opening;
    load(t, checkpoint, events);
    const state = continued(store, checkpoint);
    // Hero C's group walked 4 spaces, which 3 moves would not reach.
    expect(placesOf(state)).toEqual(old.opening.groups);
    expect(playOf(state).dayRolls).toEqual(old.dayRolls);
    expect(playOf(state).rngSeq).toBe(old.opening.rngSeq);
  });

  it("stopped at the roll's button in the log: the day keeps its moves and asks for no press", async () => {
    const t = table();
    const { checkpoint, events, rollPromptSeq } = old.opening;
    load(t, checkpoint, events, rollPromptSeq);
    const session = await t.boot();
    await goOn(session);
    expect(movesOf(session)).toEqual(old.dayRolls);
    expect(session.state().offered.some((row) => row.promptId.endsWith("-roll-done"))).toBe(false);
    expect(await t.endWait(session)).toBe("moves-day-1");
    expect(session.state().offered.some((row) => row.open && row.actionId === "walk")).toBe(true);
  });

  it("saved at the roll's button: the same, from the save itself", () => {
    const state = parseShellCheckpoint(JSON.parse(old.rollPrompt));
    expect(playOf(state).dayRolls).toEqual(old.dayRolls);
    expect(state.offered.some((row) => row.promptId.endsWith("-roll-done"))).toBe(false);
    expect(state.loops.prompt).toBeNull();
    expect(openDayWait(state.loops.stack)).toEqual({
      id: "moves-day-1",
      maxMs: 4000,
      lineId: null,
    });
  });

  it("stopped in the opening: day 1 starts on the new rule, with 3", async () => {
    const t = table();
    const { checkpoint, events } = old.opening;
    load(t, checkpoint, events, checkpoint.afterEventSeq);
    const session = await t.boot();
    const seat = await goOn(session);
    await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    expect(movesOf(session)).toEqual(three);
  });

  it("stopped mid-day: today keeps its roll, and tomorrow has 3", async () => {
    const t = table();
    load(t, old.midDay.checkpoint, old.midDay.events);
    const session = await t.boot();
    await goOn(session);
    expect(placesOf(session.state())).toEqual(old.midDay.groups);
    expect(movesOf(session)).toEqual(old.dayRolls);
    // 5 moves, one of them walked.
    expect(boardOf(session).table?.movesLeft).toBe(4);
    await toNextDay(session, t);
    expect(playOf(session.state()).dayNumber).toBe(2);
    expect(ensureClock(playOf(session.state())).shifts["hero-c"]).toMatchObject({
      raw: 3,
      total: 3,
    });
    expect(movesOf(session)).toEqual(three);
    // One log now holds rows from both engines: the old day replays rolled, the new one does not.
    const versions = t.store
      .listEvents(old.midDay.checkpoint.gameId, 0)
      .map((r) => r.engineVersion);
    expect(new Set(versions)).toEqual(new Set(["0.0.0-c3-08", shellEngineVersion()]));
    const replayed = continued(t.store, old.midDay.checkpoint);
    expect(playOf(replayed).dayNumber).toBe(2);
    expect(playOf(replayed).dayRolls).toEqual(three);
    expect(placesOf(replayed)).toEqual(placesOf(session.state()));
  });
});
