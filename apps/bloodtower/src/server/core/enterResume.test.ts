import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { initialShellState, SHELL_ENGINE_VERSION } from "../../engine/loops/session/state.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import type { ErrorCode } from "../../protocols/v2/index.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower, type MockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { movesAtOnce } from "./movesKit.ts";
import {
  deserializeShellState,
  type SerializedShellState,
  serializeShellState,
} from "./serialize.ts";
import { type CoreSession, createCoreSession } from "./session.ts";

const dirs: string[] = [];
const closers: Array<() => void> = [];

afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const harness = () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-enter-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
  const log = createHostLogger({ dataDir: dir, mirror: false });
  const clock = stepClock();
  let count = 0;
  /** One host process: a fresh session on the same database, with a fresh mock tower. */
  const boot = async (
    onDeviceError?: (deviceId: string, code: ErrorCode, message: string) => void,
    stories: ShellStory[] = [TEST_STORY],
  ): Promise<{ session: CoreSession; tower: MockTower }> => {
    count += 1;
    const tower = createMockTower({ log });
    const session = createCoreSession({
      sessionId: `session-${count}`,
      seed: "seed",
      stories,
      playContent: PROVING_GROUNDS_PLAY,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(tower),
      clock,
      log,
      onChange: () => {},
      onDeviceError,
      graceMs: 10,
      waitTimer: movesAtOnce(),
    });
    await session.whenIdle();
    return { session, tower };
  };
  return { dir, store, boot, sessions: createSessionStore(opened.db) };
};

const press = async (session: CoreSession, promptId: string, actionId: string) => {
  session.act("ipad-0", promptId, actionId, {});
  await session.whenIdle();
};

const joinPad = async (session: CoreSession) => {
  const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
  await session.whenIdle();
  if (!joined.ok) throw new Error("join refused");
  return joined.deviceId;
};

const pressAs = async (
  session: CoreSession,
  deviceId: string,
  promptId: string,
  actionId: string,
  args: Record<string, unknown> = {},
) => {
  session.act(deviceId, promptId, actionId, args);
  await session.whenIdle();
};

describe("the Enter and a host restart", () => {
  it("a restart begins the Enter again, and nothing of tonight's choice is assumed (#1255)", async () => {
    const { boot } = harness();
    const first = await boot();
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "play-without-tower", "play-without-tower");
    expect(first.session.state().screen).toBe("pick-story");

    const second = await boot();
    expect(second.session.state().screen).toBe("table-join");
    await second.session.resumeSession();
    const state = second.session.state();
    expect(state.screen).toBe("table-join");
    expect(state.enter?.step).toBe("join");
    expect(state.towerChoice).toBe("undecided");
    expect(second.tower.sent()).toEqual([]);

    const back = await joinPad(second.session);
    await pressAs(second.session, back, "base-board-done", "board-set-up");
    await pressAs(second.session, back, "play-without-tower", "play-without-tower");
    expect(second.session.state().screen).toBe("pick-story");
    expect(second.session.state().towerChoice).toBe("without");
  });

  it("a restart lets go of the Tower the table chose, and connects nothing without a press (#1255)", async () => {
    const { boot } = harness();
    const first = await boot();
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "tower-connect", "tower-connect");
    await first.session.whenIdle();
    expect(first.tower.sent().map((row) => row.type)).toEqual(["connect"]);
    await pressAs(first.session, pad, "tower-calibrate", "tower-calibrate");
    await pressAs(first.session, pad, "tower-facing-light", "tower-light-side");
    await pressAs(first.session, pad, "tower-facing-N", "tower-facing");
    await first.session.whenIdle();
    expect(first.session.state().enter).toBeNull();
    expect(first.session.state().towerChoice).toBe("connect");

    const second = await boot();
    await second.session.resumeSession();
    const state = second.session.state();
    expect(state.towerChoice).toBe("undecided");
    expect(state.towerLinked).toBe(false);
    expect(state.pause).toBeNull();
    // #1184: the last answer is kept to be offered, but it is not known again until a player says so.
    expect(first.session.state().facing).toEqual({ kingdom: "N", confirmed: true });
    expect(state.facing).toEqual({ kingdom: "N", confirmed: false });
    expect(second.tower.sent()).toEqual([]);

    const back = await joinPad(second.session);
    await pressAs(second.session, back, "base-board-done", "board-set-up");
    expect(second.session.state().screen).toBe("tower-choice");
    expect(second.tower.sent()).toEqual([]);
  });

  it("keeps the focused Pick story door across a restart with an autosave (EV-05)", async () => {
    const other: ShellStory = { ...TEST_STORY, card: { ...TEST_STORY.card, id: "other" } };
    const { boot } = harness();
    const first = await boot(undefined, [TEST_STORY, other]);
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "play-without-tower", "play-without-tower");
    await pressAs(first.session, pad, "focus-story", "focus", { storyId: "other" });
    await first.session.whenIdle();
    expect(first.session.state().focusStoryId).toBe("other");

    const second = await boot(undefined, [TEST_STORY, other]);
    second.session.rememberAutosave({ gameId: "game-x", packId: "test", day: 1 });
    expect(await second.session.resumeSession()).toBe(true);
    expect(second.session.state().screen).toBe("table-join");
    expect(second.session.state().focusStoryId).toBe("other");
    const back = await joinPad(second.session);
    await pressAs(second.session, back, "base-board-done", "board-set-up");
    await pressAs(second.session, back, "play-without-tower", "play-without-tower");
    expect(second.session.state().screen).toBe("pick-story");
    expect(second.session.state().focusStoryId).toBe("other");
  });

  it("keeps the focused Pick story door across a restart with no autosave (EV-05)", async () => {
    const other: ShellStory = { ...TEST_STORY, card: { ...TEST_STORY.card, id: "other" } };
    const { boot } = harness();
    const first = await boot(undefined, [TEST_STORY, other]);
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "play-without-tower", "play-without-tower");
    await pressAs(first.session, pad, "focus-story", "focus", { storyId: "other" });
    await first.session.whenIdle();

    const second = await boot(undefined, [TEST_STORY, other]);
    expect(second.session.state().autosave).toBeNull();
    expect(await second.session.resumeSession()).toBe(true);
    expect(second.session.state().screen).toBe("table-join");
    expect(second.session.state().focusStoryId).toBe("other");
  });

  it("starts the Enter again from the join when the restart came mid-Enter (EV-19)", async () => {
    const { boot } = harness();
    const first = await boot();
    await first.session.resumeSession();
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "tower-connect", "tower-connect");
    expect(first.session.state().enter?.step).not.toBeNull();

    const second = await boot();
    await second.session.resumeSession();
    expect(second.session.state().screen).toBe("table-join");
    expect(second.session.state().enter?.step).toBe("join");
    expect(second.tower.sent()).toEqual([]);
  });

  it("starts a new Enter after Done for tonight", async () => {
    const { boot, store, sessions } = harness();
    const first = await boot();
    sessions.saveRoster({
      sessionId: "session-1",
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-10-30T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const pad = await joinPad(first.session);
    const act = (promptId: string, actionId: string, args: Record<string, unknown> = {}) =>
      pressAs(first.session, pad, promptId, actionId, args);
    await act("base-board-done", "board-set-up");
    await act("play-without-tower", "play-without-tower");
    await act("continue-pick-story-test", "continue");
    await act("continue-game-settings", "continue");
    for (const heroId of ["hero-a", "hero-b", "hero-c", "hero-d"]) {
      await act("hero-hold", "take", { heroId });
    }
    await act("continue-claim-heroes", "continue");
    for (const step of first.session.state().setupSteps) {
      if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
      await act(`continue-setup-${step.id}`, "continue");
    }
    await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    await act("menu-quit", "quit-story");
    await act("session-done-tonight", "done-for-tonight");
    expect(first.session.state().sessionEnded).toBe(false);
    await act("session-done-confirm", "done-for-tonight");
    expect(first.session.state().sessionEnded).toBe(true);
    expect(first.session.state().screen).toBe("session-over");
    // The autosave survives Done for tonight (EV-05).
    expect(store.getAutosave()).not.toBeNull();

    const second = await boot();
    expect(await second.session.resumeSession()).toBe(false);
    expect(second.session.state().screen).toBe("table-join");
  });
});

describe("a failed connect (EV-08)", () => {
  it("sends the error to the pressing iPad, logs it for the board toast, and asks again", async () => {
    const { boot, dir } = harness();
    const shown: Array<{ deviceId: string; code: string }> = [];
    const { session, tower } = await boot((deviceId, code) => shown.push({ deviceId, code }));
    tower.failNextConnect();
    const pad = await joinPad(session);
    await pressAs(session, pad, "base-board-done", "board-set-up");
    await pressAs(session, pad, "tower-connect", "tower-connect");
    await session.whenIdle();
    expect(session.state().screen).toBe("tower-choice");
    expect(session.state().enter).toEqual({ step: "choice", failed: true });
    expect(tower.sent()).toEqual([]);
    expect(shown).toEqual([{ deviceId: pad, code: "tower-command-failed" }]);
    const logs = join(dir, "logs");
    const lines = readdirSync(logs).map((name) => readFileSync(join(logs, name), "utf8"));
    expect(lines.join("\n")).toContain("tower-command-failed");
    // Nothing retried: the second try is a new press.
    await pressAs(session, pad, "tower-connect", "tower-connect");
    expect(tower.sent().map((row) => row.type)).toEqual(["connect"]);
    expect(session.state().enter?.step).toBe("calibrate");
  });

  it("goes back to the choice when calibrate fails too", async () => {
    const { boot } = harness();
    const { session, tower } = await boot();
    const pad = await joinPad(session);
    await pressAs(session, pad, "base-board-done", "board-set-up");
    await pressAs(session, pad, "tower-connect", "tower-connect");
    tower.failNextCalibrate();
    await pressAs(session, pad, "tower-calibrate", "tower-calibrate");
    await session.whenIdle();
    expect(session.state().enter).toEqual({ step: "choice", failed: true });
    expect(tower.sent().map((row) => row.type)).toEqual(["connect"]);
  });
});

describe("the facing question and the Tower (#1184)", () => {
  it("a light that fails shows its code on the iPad, and is sent again only on a press", async () => {
    const { boot } = harness();
    const errors: string[] = [];
    const { session, tower } = await boot((_deviceId, code, message) => {
      errors.push(`${code}: ${message}`);
    });
    const pad = await joinPad(session);
    await pressAs(session, pad, "base-board-done", "board-set-up");
    await pressAs(session, pad, "tower-connect", "tower-connect");
    await pressAs(session, pad, "tower-calibrate", "tower-calibrate");
    tower.failNextLights();
    await pressAs(session, pad, "tower-facing-light", "tower-light-side");
    expect(errors).toEqual(["tower-command-failed: The Tower did not light. Nothing was retried."]);
    expect(session.state().enter).toMatchObject({ step: "facing", failed: true });
    expect(tower.sent().map((row) => row.type)).toEqual(["connect", "calibrate"]);

    await pressAs(session, pad, "tower-facing-light", "tower-light-side");
    // The kingdom stands even when the light will not go out: that is told, not asked again.
    tower.failNextLights();
    await pressAs(session, pad, "tower-facing-W", "tower-facing");
    expect(session.state().facing).toEqual({ kingdom: "W", confirmed: true });
    expect(errors.at(-1)).toBe(
      "tower-command-failed: The Tower's light did not go out. Nothing was retried.",
    );
    expect(tower.sent().map((row) => row.type)).toEqual(["connect", "calibrate", "lights"]);
  });

  it("leaving after a failed light says so on the iPad when the lights will not go out", async () => {
    const { boot } = harness();
    const errors: string[] = [];
    const { session, tower } = await boot((deviceId, code, message) => {
      errors.push(`${deviceId} ${code}: ${message}`);
    });
    const pad = await joinPad(session);
    await pressAs(session, pad, "base-board-done", "board-set-up");
    await pressAs(session, pad, "tower-connect", "tower-connect");
    await pressAs(session, pad, "tower-calibrate", "tower-calibrate");
    tower.failNextLights();
    await pressAs(session, pad, "tower-facing-light", "tower-light-side");
    tower.failNextIdle();
    await pressAs(session, pad, "play-without-tower", "play-without-tower");
    expect(session.state().towerChoice).toBe("without");
    expect(errors).toEqual([
      `${pad} tower-command-failed: The Tower did not light. Nothing was retried.`,
      `${pad} tower-command-failed: The Tower's lights did not go out. Nothing was retried.`,
    ]);
    expect(tower.idleAttempts()).toBe(1);
  });

  it("a changed answer is the one a restart offers", async () => {
    const { boot } = harness();
    const { session, tower } = await boot();
    const pad = await joinPad(session);
    await pressAs(session, pad, "base-board-done", "board-set-up");
    await pressAs(session, pad, "tower-connect", "tower-connect");
    const answer = async (kingdom: string) => {
      await pressAs(session, pad, "tower-calibrate", "tower-calibrate");
      await pressAs(session, pad, "tower-facing-light", "tower-light-side");
      await pressAs(session, pad, `tower-facing-${kingdom}`, "tower-facing");
    };
    await answer("N");
    tower.loseConnection();
    session.syncTowerSnapshot();
    await session.whenIdle();
    const { pauseSerial } = session.state();
    await pressAs(session, pad, `pause-${pauseSerial}-reconnect`, "reconnect");
    await answer("E");
    expect(session.state().facing).toEqual({ kingdom: "E", confirmed: true });

    const second = await boot();
    expect(await second.session.resumeSession()).toBe(true);
    expect(second.session.state().facing).toEqual({ kingdom: "E", confirmed: false });
  });

  it("a checkpoint from before the question loads as never answered", () => {
    const state = initialShellState({ sessionId: "s", seed: "seed", stories: [TEST_STORY] });
    const { facing: _facing, ...old } = serializeShellState(state);
    expect(deserializeShellState(old as SerializedShellState).facing).toEqual({
      kingdom: null,
      confirmed: false,
    });
  });
});

describe("an autosave from before C3-08 (C3-08 EV-13, DEC-895)", () => {
  it("is refused by Continue: logged as an error, no game resumed, a new game stays on offer", async () => {
    const fixture = JSON.parse(
      readFileSync(join(import.meta.dirname, "fixtures", "pre-c2-05-checkpoint.json"), "utf8"),
    ) as {
      afterEventSeq: number;
      day: number;
      engineVersion: string;
      state: {
        autosave: { gameId: string; packId: string };
        seed: string;
        play: { groups: unknown[]; dayNumber: number };
      };
    };
    expect(fixture.engineVersion).not.toBe(SHELL_ENGINE_VERSION);
    const { boot, store, sessions, dir } = harness();
    const gameId = fixture.state.autosave.gameId;
    store.writeCheckpoint({
      gameId,
      day: fixture.day,
      afterEventSeq: 0,
      stateJson: JSON.stringify({ ...fixture.state, version: fixture.engineVersion }),
      atMonoMs: 0,
      atWall: "2026-10-30T00:00:00.000Z",
      seed: fixture.state.seed,
      packVersion: "0.1.0",
      engineVersion: fixture.engineVersion,
    });
    sessions.saveRoster({
      sessionId: "session-0",
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-10-30T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    store.replaceAutosave({ gameId, sessionId: "session-0", packId: "test" });

    const { session, tower } = await boot();
    session.rememberAutosave({ gameId, packId: "test", day: fixture.day });
    expect(await session.resumeSession()).toBe(false);
    expect(session.state().screen).toBe("table-join");

    const pad = await joinPad(session);
    await pressAs(session, pad, "base-board-done", "board-set-up");
    await pressAs(session, pad, "play-without-tower", "play-without-tower");
    expect(session.state().screen).toBe("pick-story");
    await pressAs(session, pad, "continue-saved-game", "continue");
    const state = session.state();
    // Nothing is resumed or invented, and the table is not sent into a play screen.
    expect(state.screen).not.toBe("play");
    expect(state.play).toBeNull();
    expect(state.autosave).toBeNull();
    expect(store.listEvents(gameId).filter((row) => row.kind === "version-changed")).toHaveLength(
      0,
    );
    const logs = join(dir, "logs");
    const lines = readdirSync(logs).map((name) => readFileSync(join(logs, name), "utf8"));
    expect(lines.join("\n")).toContain("save-unreadable");
    expect(tower.sent()).toEqual([]);
  });
});

const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

/** Pick story to Begin, the whole opening, then Quit story from the menu. */
const playAndQuit = async (session: CoreSession, pad: string) => {
  const act = (promptId: string, actionId: string, args: Record<string, unknown> = {}) =>
    pressAs(session, pad, promptId, actionId, args);
  await act("continue-pick-story-test", "continue");
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) await act("hero-hold", "take", { heroId });
  await act("continue-claim-heroes", "continue");
  for (const step of session.state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  await act("menu-quit", "quit-story");
};

const boardLine = (session: CoreSession, id: string) =>
  session
    .projectBoard({ code: "000000", url: "http://127.0.0.1/join", reachable: true })
    .levels.find((level) => level.id === id)?.shows;

describe("the session screen and a host restart (C2/06)", () => {
  it("tonight's games survive a host restart, newest first, each quit (EV-12)", async () => {
    const { boot, store, sessions } = harness();
    const first = await boot();
    sessions.saveRoster({
      sessionId: "session-1",
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-10-30T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "play-without-tower", "play-without-tower");
    await playAndQuit(first.session, pad);
    expect(first.session.state().screen).toBe("session");
    await pressAs(first.session, pad, "session-new-game", "new-game");
    await pressAs(first.session, pad, "session-new-confirm", "new-game");
    expect(first.session.state().screen).toBe("pick-story");
    await playAndQuit(first.session, pad);
    expect(first.session.state().games.map((game) => game.outcome)).toEqual(["quit", "quit"]);
    const autosave = store.getAutosave();
    expect(autosave).not.toBeNull();

    const second = await boot();
    second.session.rememberAutosave({
      gameId: autosave?.gameId ?? "",
      packId: "test",
      day: 1,
    });
    expect(await second.session.resumeSession()).toBe(true);
    // The night begins again with the full setup, with tonight's games kept and the save under Continue (#1255).
    expect(second.session.state().screen).toBe("table-join");
    expect(second.session.state().games.map((game) => game.outcome)).toEqual(["quit", "quit"]);
    expect(second.session.state().games.map((game) => game.gameId)).toEqual(
      first.session.state().games.map((game) => game.gameId),
    );
    const back = await joinPad(second.session);
    await pressAs(second.session, back, "base-board-done", "board-set-up");
    await pressAs(second.session, back, "play-without-tower", "play-without-tower");
    // The table lands on the session screen: Continue for the unfinished game, and tonight's games.
    expect(second.session.state().screen).toBe("session");
    expect(second.session.state().games).toHaveLength(2);
    expect(boardLine(second.session, "session-games")).toBe("Game 2 quit\nGame 1 quit");
    const rows = second.session
      .projectDevice(back)
      .actions.filter((action) => action.actionId === "open-game")
      .map((action) => action.label);
    expect(rows).toEqual(["Game 2 quit", "Game 1 quit"]);
    expect(second.session.projectDevice(back).actions.map((action) => action.actionId)).toContain(
      "continue",
    );
    expect(second.tower.sent()).toEqual([]);
  });

  it("Tower lost does not survive a host restart: the Tower is asked about again, nothing reconnects (#1255)", async () => {
    const { boot, store, sessions } = harness();
    const first = await boot();
    sessions.saveRoster({
      sessionId: "session-1",
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-10-30T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const pad = await joinPad(first.session);
    await pressAs(first.session, pad, "base-board-done", "board-set-up");
    await pressAs(first.session, pad, "tower-connect", "tower-connect");
    await pressAs(first.session, pad, "tower-calibrate", "tower-calibrate");
    await pressAs(first.session, pad, "tower-facing-light", "tower-light-side");
    await pressAs(first.session, pad, "tower-facing-N", "tower-facing");
    first.session.syncTowerSnapshot();
    await first.session.whenIdle();
    await playAndQuit(first.session, pad);
    expect(boardLine(first.session, "session")).toBe("tower: in play");
    first.tower.loseConnection();
    first.session.syncTowerSnapshot();
    await first.session.whenIdle();
    expect(boardLine(first.session, "session")).toBe("Tower lost");
    const autosave = store.getAutosave();

    const second = await boot();
    second.session.rememberAutosave({
      gameId: autosave?.gameId ?? "",
      packId: "test",
      day: 1,
    });
    expect(await second.session.resumeSession()).toBe(true);
    expect(second.session.state().screen).toBe("table-join");
    expect(second.session.state().towerChoice).toBe("undecided");
    expect(second.tower.sent()).toEqual([]);
    const back = await joinPad(second.session);
    await pressAs(second.session, back, "base-board-done", "board-set-up");
    expect(second.session.state().screen).toBe("tower-choice");
    expect(second.tower.sent()).toEqual([]);
  });
});

describe("a Play again the engine refuses", () => {
  it("logs invalid-state for the board toast and shows the code on the pressing iPad", async () => {
    const { boot, dir, sessions } = harness();
    const story: ShellStory = { ...TEST_STORY, card: { ...TEST_STORY.card } };
    const shown: Array<{ deviceId: string; code: string }> = [];
    const { session } = await boot((deviceId, code) => shown.push({ deviceId, code }), [story]);
    sessions.saveRoster({
      sessionId: "session-1",
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-10-30T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const pad = await joinPad(session);
    const act = (promptId: string, actionId: string, args: Record<string, unknown> = {}) =>
      pressAs(session, pad, promptId, actionId, args);
    await act("base-board-done", "board-set-up");
    await act("play-without-tower", "play-without-tower");
    await act("continue-pick-story-test", "continue");
    await act("continue-game-settings", "continue");
    for (const heroId of ["hero-a", "hero-b", "hero-c", "hero-d"]) {
      await act("hero-hold", "take", { heroId });
    }
    await act("continue-claim-heroes", "continue");
    for (const step of session.state().setupSteps) {
      if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
      await act(`continue-setup-${step.id}`, "continue");
    }
    await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    await act("menu-quit", "quit-story");
    // The story stops being playable after the game, so Play again has nothing to start.
    story.card.playable = false;
    await act("session-game-1", "open-game");
    await act("stats-play-again", "play-again");
    await act("session-play-again-confirm", "play-again");
    expect(session.state().screen).toBe("session");
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((row) => row.deviceId === pad && row.code === "invalid-state")).toBe(true);
    const logs = join(dir, "logs");
    const lines = readdirSync(logs).map((name) => readFileSync(join(logs, name), "utf8"));
    expect(lines.join("\n")).toContain("invalid-state");
  });
});
