// TEST ONLY: one table over several host processes, with a wait clock the test moves by hand.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import type { PieceCheckView } from "../../protocols/v2/views.ts";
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
import { continueShellFromCheckpoint, shellEngineVersion } from "./shellContinue.ts";

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

export type Timer = { waitId: string; ms: number; fire: () => void };

/**
 * One database, one host process for each `boot`, and a wait clock the test moves by hand. `host`
 * is what a test adds to every host it boots.
 */
export const table = (host: Partial<Parameters<typeof createCoreSession>[0]> = {}) => {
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
      ...host,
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
export type Table = ReturnType<typeof table>;

export const sit = async (session: CoreSession) => {
  const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
  await session.whenIdle();
  if (!joined.ok) throw new Error("join refused");
  const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
    session.act(joined.deviceId, promptId, actionId, args);
    await session.whenIdle();
  };
  return { act, pad: joined.deviceId };
};
export type Seat = Awaited<ReturnType<typeof sit>>;

export const faceTower = async ({ act }: Seat) => {
  await act("tower-calibrate", "tower-calibrate");
  await act("tower-facing-light", "tower-light-side");
  await act("tower-facing-N", "tower-facing");
};

export const enter = async (seat: Seat, tower: boolean) => {
  const { act } = seat;
  await act("base-board-done", "board-set-up");
  if (!tower) return act("play-without-tower", "play-without-tower");
  await act("tower-connect", "tower-connect");
  await faceTower(seat);
};

export const toOpening = async (session: CoreSession, { act }: Seat) => {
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

export const startDayOne = async (session: CoreSession, tower = false): Promise<Seat> => {
  const seat = await sit(session);
  await enter(seat, tower);
  await toOpening(session, seat);
  await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  return seat;
};

export type PieceChecks = Partial<Record<PieceCheckView["stepId"], PieceCheckView>>;

/**
 * A new iPad reconnects the Tower if the game had one, continues the saved game and takes every
 * hero. `seen` collects the piece check's steps as the TV showed them.
 */
export const goOn = async (session: CoreSession, seen: PieceChecks = {}): Promise<Seat> => {
  const seat = await sit(session);
  if (session.state().pause?.cause === "tower-lost") {
    await seat.act(`pause-${session.state().pauseSerial}-reconnect`, "reconnect");
    await faceTower(seat);
  }
  await seat.act("continue-saved-game", "continue");
  // From the session screen a Tower the table chose is connected and calibrated first (DEC-711).
  if (session.state().screen === "tower-choice") {
    await seat.act("tower-connect", "tower-connect");
    await faceTower(seat);
  }
  for (const heroId of HEROES) await seat.act("hero-hold", "take", { heroId });
  for (let guard = 0; guard < 12 && session.state().screen === "piece-check"; guard += 1) {
    const shown = boardOf(session).pieceCheck;
    if (shown) seen[shown.stepId] = shown;
    const open = session.state().offered.filter((row) => row.open);
    const done =
      open.find((row) => row.actionId === "turn-drums") ??
      open.find((row) => row.actionId === "confirm");
    if (!done) break;
    await seat.act(done.promptId, done.actionId);
  }
  return seat;
};

export const playOf = (state: ShellState) => {
  if (!state.play) throw new Error("No play state.");
  return state.play;
};
export const boardOf = (session: CoreSession) =>
  session.projectBoard({ code: "000000", url: "http://x", reachable: true });
export const movesOf = (session: CoreSession) => playOf(session.state()).dayRolls;
export const placesOf = (state: ShellState) =>
  playOf(state).groups.map((group) => `${group.id}:${group.spaceId}`);

/** Puts an old game in a new database: its checkpoint, its log up to `lastSeq`, its autosave row. */
export const loadSave = (
  { store, sessions }: Pick<Table, "store" | "sessions">,
  autosave: AutosaveRow,
  checkpoint: StoredCheckpoint,
  events: StoredHostEvent[],
  lastSeq = Number.POSITIVE_INFINITY,
) => {
  sessions.saveRoster({
    sessionId: autosave.sessionId,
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
  store.setAutosave(autosave);
};

/** The state Continue rebuilds from the last checkpoint and the log after it. */
export const continued = (store: EventStore, checkpoint: StoredCheckpoint) =>
  continueShellFromCheckpoint(store, {
    gameId: checkpoint.gameId,
    packVersion: checkpoint.packVersion,
    engineVersion: shellEngineVersion(),
    meta: checkpoint,
    atMonoMs: 0,
    atWall: "2026-12-22T00:00:00.000Z",
  }).state;
