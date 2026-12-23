import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOWER_SPIN_PROMPT } from "../../engine/loops/game/setupFlow.ts";
import { TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { PURSE_REVEAL_MS } from "../../protocols/v2/index.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { movesAtOnce } from "./movesKit.ts";
import { type CoreSession, createCoreSession } from "./session.ts";

// #1185: the purse is drawn on the press; the host then keeps the iPads' way on closed until the TV has
// shown it. #1180: two iPads work one Game settings page, and Help goes to the TV.

const ROLL = "spin-setup-starting-purse";
const ON = "continue-setup-starting-purse";
const BACK = "back-setup-starting-purse";

const dirs: string[] = [];
const closers: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const boot = async (options: { tower?: boolean; lights?: () => Promise<never> } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-purse-reveal-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
  createSessionStore(opened.db).saveRoster({
    sessionId: "session-1",
    packId: "test",
    packVersion: "0.1.0",
    startedWall: "2026-12-22T00:00:00.000Z",
    joinCode: "000000",
    devices: [],
    holdings: [],
  });
  const log = createHostLogger({ dataDir: dir, mirror: false });
  const mock = createMockTower({ log });
  const base = bloodtowerTowerFromMock(mock);
  const asked: string[] = [];
  const changes = { count: 0 };
  const make = () =>
    createCoreSession({
      sessionId: "session-1",
      seed: "purse-reveal",
      stories: [TEST_STORY],
      playContent: PROVING_GROUNDS_PLAY,
      packVersion: "0.1.0",
      store,
      tower: {
        ...base,
        runCapability: (capabilityId, params, towerLog) => {
          asked.push(capabilityId);
          if (capabilityId === "lighting.sequence" && options.lights) return options.lights();
          return base.runCapability(capabilityId, params, towerLog);
        },
      },
      clock: stepClock(),
      log,
      onChange: () => {
        changes.count += 1;
      },
      graceMs: 10,
      waitTimer: movesAtOnce(),
      purseRevealMs: PURSE_REVEAL_MS,
    });
  const session = make();
  await session.whenIdle();
  const seat = async () => {
    const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
    await session.whenIdle();
    if (!joined.ok) throw new Error("join refused");
    return joined.deviceId;
  };
  const pad = await seat();
  const other = await seat();
  const act = async (
    promptId: string,
    actionId: string,
    args: Record<string, unknown> = {},
    device = pad,
  ) => {
    session.act(device, promptId, actionId, args);
    await session.whenIdle();
  };
  await act("base-board-done", "board-set-up");
  if (options.tower) {
    await act("tower-connect", "tower-connect");
    await act("tower-calibrate", "tower-calibrate");
    await act("tower-facing-light", "tower-light-side");
    await act("tower-facing-N", "tower-facing");
    session.syncTowerSnapshot();
    await session.whenIdle();
    await act("volume-1", "volume-play");
    await act("volume-keep", "volume-keep");
  } else await act("play-without-tower", "play-without-tower");
  await act("continue-pick-story-test", "continue");
  const toPurse = async () => {
    await act("continue-game-settings", "continue");
    for (const heroId of ["hero-a", "hero-b", "hero-c", "hero-d"]) {
      await act("hero-hold", "take", { heroId });
    }
    await act("continue-claim-heroes", "continue");
    for (const step of session.state().setupSteps) {
      if (step.id !== "starting-purse") await act(`continue-setup-${step.id}`, "continue");
    }
  };
  return { session, make, pad, other, act, asked, toPurse, changes };
};

const TV = { url: "http://192.0.2.10/join", code: "000000" } as never;
const board = (session: CoreSession) => session.projectBoard(TV);
const wayOn = (session: CoreSession, device: string) =>
  session.projectDevice(device).actions.find((action) => action.promptId === ON);

describe("#1185 the TV has the starting purse to itself", () => {
  it("draws once, closes the way on for every iPad, and opens it when the total has been read", async () => {
    const { session, pad, other, act, toPurse } = await boot();
    await toPurse();
    expect(board(session).chance).toMatchObject({ amount: null, rolling: false, cue: 0 });
    await act(ROLL, "spin");
    const purse = session.state().startingPurse;
    expect(board(session).chance).toMatchObject({ amount: purse, rolling: true, cue: 1 });
    for (const device of [pad, other]) {
      expect(session.projectDevice(device).chance?.rolling).toBe(true);
      expect(wayOn(session, device)?.open).toBe(false);
    }
    // More taps, from both iPads, for the roll, the way on and the way back.
    await act(ROLL, "spin");
    await act(ROLL, "spin", {}, other);
    await act(ON, "continue", {}, other);
    await act(BACK, "back");
    expect(session.state()).toMatchObject({ screen: "setup", startingPurse: purse, purseCue: 1 });
    await vi.advanceTimersByTimeAsync(PURSE_REVEAL_MS - 1);
    expect(wayOn(session, other)?.open).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(wayOn(session, other)?.open).toBe(true);
    expect(board(session).chance).toMatchObject({ amount: purse, rolling: false, cue: 1 });
    await act(ON, "continue", {}, other);
    expect(session.state().screen).toBe("play");
    expect(session.state().startingPurse).toBe(purse);
  });

  it("a restart in mid-roll finds the same purse up, no roll to make and the way on open", async () => {
    const { session, make, act, toPurse } = await boot();
    await toPurse();
    await act(ROLL, "spin");
    const purse = session.state().startingPurse;
    const again = make();
    await again.whenIdle();
    expect(await again.resumeSession()).toBe(true);
    const state = again.state();
    expect(state).toMatchObject({ screen: "setup", startingPurse: purse, purseCue: 0 });
    expect(board(again).chance).toMatchObject({ amount: purse, rolling: false, cue: 0 });
    const offered = state.offered.map((offer) => offer.promptId);
    expect(offered).toContain(ON);
    expect(offered).not.toContain(ROLL);
    again.cancelDisconnects();
    session.cancelDisconnects();
  });

  it("with the Tower, the TV-only roll asks it for nothing; its own roll asks once, for lights", async () => {
    const quiet = await boot({ tower: true });
    await quiet.toPurse();
    const before = quiet.asked.length;
    await quiet.act(ROLL, "spin");
    expect(quiet.asked.slice(before)).toEqual([]);

    const lit = await boot({ tower: true });
    await lit.toPurse();
    const start = lit.asked.length;
    await lit.act(TOWER_SPIN_PROMPT, "spin");
    await lit.act(TOWER_SPIN_PROMPT, "spin");
    expect(lit.asked.slice(start)).toEqual(["lighting.sequence"]);
    expect(lit.session.state().startingPurse).toBe(quiet.session.state().startingPurse);
  });

  it("the TV rolls before the Tower answers, and a Tower that fails costs neither roll nor purse", async () => {
    let fail: (error: Error) => void = () => {};
    const { session, act, asked, toPurse, changes } = await boot({
      tower: true,
      lights: () =>
        new Promise<never>((_resolve, reject) => {
          fail = reject;
        }),
    });
    await toPurse();
    const seen = changes.count;
    const start = asked.length;
    const pressed = act(TOWER_SPIN_PROMPT, "spin");
    await vi.waitFor(() => expect(asked.length).toBe(start + 1));
    expect(changes.count).toBeGreaterThan(seen);
    const purse = session.state().startingPurse;
    expect(board(session).chance).toMatchObject({ amount: purse, rolling: true, cue: 1 });
    fail(new Error("the tower is out of range"));
    await pressed;
    await vi.advanceTimersByTimeAsync(PURSE_REVEAL_MS * 3);
    await session.whenIdle();
    // Failure asks nothing again: no second light, no second roll.
    expect(asked.slice(start).filter((id) => id === "lighting.sequence")).toHaveLength(1);
    expect(session.state().startingPurse).toBe(purse);
    expect(session.state().purseCue).toBe(1);
  });
});

describe("#1180 two iPads and one TV on Game settings", () => {
  it("the TV follows whichever iPad touched a row last, with all its values", async () => {
    const { session, pad, other, act } = await boot();
    expect(board(session)).toMatchObject({ storyTitle: TEST_STORY.card.title });
    await act("focus-setting", "focus", { settingId: "hints" });
    expect(board(session).settingFocus).toBe("hints");
    expect(session.projectDevice(other).settingFocus).toBe("hints");
    await act("set-setting", "set", { settingId: "party-size", optionId: "n-2" }, other);
    const tv = board(session);
    expect(tv.settingFocus).toBe("party-size");
    expect(tv.settings?.find((row) => row.id === "party-size")?.optionId).toBe("n-2");
    expect(session.projectDevice(pad).settings).toEqual(tv.settings);
  });

  it("an unknown row, an unknown value and a late change alter nothing", async () => {
    const { session, act, other } = await boot();
    await act("focus-setting", "focus", { settingId: "nonsense" });
    await act("set-setting", "set", { settingId: "party-size", optionId: "n-9" });
    const values = board(session).settings;
    await act("continue-game-settings", "continue");
    await act("set-setting", "set", { settingId: "party-size", optionId: "n-1" }, other);
    await act("back-claim-heroes", "back");
    expect(session.state().screen).toBe("game-settings");
    expect(board(session).settings).toEqual(values);
  });

  it("Help goes up on the TV, any iPad may close it, and it goes with its step", async () => {
    const { session, pad, other, act } = await boot();
    await act("shared-help", "open", { screen: "story-settings" });
    // Whose iPad asked is no business of the TV.
    expect(board(session).help).toEqual({ screen: "story-settings" });
    expect(session.projectDevice(other).help).toEqual({ screen: "story-settings", by: pad });
    await act("shared-help", "close", {}, other);
    expect(board(session).help).toBeUndefined();
    await act("shared-help", "open", { screen: "story-settings" });
    await act("continue-game-settings", "continue");
    expect(board(session).help).toBeUndefined();
    await act("shared-help", "open", { screen: "<b>no</b>" });
    expect(board(session).help).toBeUndefined();
  });

  it("Help leaves the TV with the iPad that asked for it, and stays when another leaves", async () => {
    const { session, pad, other, act } = await boot();
    await act("shared-help", "open", { screen: "story-settings" });
    session.disconnect(other);
    await vi.advanceTimersByTimeAsync(60_000);
    await session.whenIdle();
    expect(session.projectDevice(pad).help?.by).toBe(pad);
    session.disconnect(pad);
    await vi.advanceTimersByTimeAsync(60_000);
    await session.whenIdle();
    expect(board(session).help).toBeUndefined();
  });
});
