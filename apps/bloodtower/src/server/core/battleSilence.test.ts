import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openChapterWait } from "../../engine/loops/chapter/chapters.ts";
import { type PlayState, TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { movesAtOnce } from "./movesKit.ts";
import { type CoreSession, createCoreSession } from "./session.ts";

/** C4 / 02 EV-16(c) on the host: a pause and an open gear panel hold the silent seat's clock. */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A hosted game of the test pack standing at the first action step of the Ambush. */
const inBattle = async () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-silence-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  createSessionStore(opened.db).saveRoster({
    sessionId: "session-1",
    packId: "test",
    packVersion: "0.1.0",
    startedWall: "2026-10-30T00:00:00.000Z",
    joinCode: "000000",
    devices: [],
    holdings: [],
  });
  const log = createHostLogger({ dataDir: dir, mirror: false });
  // The wait timer and the host clock share one time, as setTimeout and performance.now do.
  const clock = stepClock();
  const timers = new Set<{ at: number; fire: () => void }>();
  const session: CoreSession = createCoreSession({
    sessionId: "session-1",
    seed: `silence~test-event:none~test-battle:wounds=1+rolls=w+step=no${TEST_SEAT_TOGETHER}`,
    stories: catalog.stories,
    playContent: catalog.defaultPlay as NonNullable<typeof catalog.defaultPlay>,
    packVersion: "0.1.0",
    store: createEventStore(opened.db),
    tower: bloodtowerTowerFromMock(createMockTower({ log })),
    clock,
    log,
    onChange: () => {},
    graceMs: 1,
    allowTestSeed: true,
    waitTimer: movesAtOnce((fire, ms) => {
      const timer = { at: clock.monoMs() + ms, fire };
      timers.add(timer);
      return () => timers.delete(timer);
    }),
  });
  const advance = async (ms: number) => {
    clock.advance(ms);
    for (const timer of [...timers].filter((row) => row.at <= clock.monoMs())) {
      timers.delete(timer);
      timer.fire();
    }
    await session.whenIdle();
  };
  const view = () => projectShellView(session.state());
  /** Moves the clock past the day's and the battle's beats. */
  const settle = async () => {
    await session.whenIdle();
    for (let guard = 0; guard < 50; guard += 1) {
      if (
        !view().table?.battle?.beat &&
        !openChapterWait(session.state().loops.stack, session.state().play)
      ) {
        return;
      }
      await advance(4_000);
    }
    throw new Error("A beat never ended.");
  };
  await session.whenIdle();
  const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
  if (!joined.ok) throw new Error("join refused");
  const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
    session.act(joined.deviceId, promptId, actionId, args);
    await settle();
  };
  const offers = () => session.state().offered.filter((o) => o.open);
  const press = async (match: (promptId: string, actionId: string) => boolean) => {
    const found = offers().find((o) => match(o.promptId, o.actionId));
    if (!found) throw new Error(`No such offer: ${offers().map((o) => o.promptId)}`);
    await act(found.promptId, found.actionId);
  };
  await act("base-board-done", "board-set-up");
  await act("play-without-tower", "play-without-tower");
  await act("continue-pick-story-test", "continue");
  await act("set-setting", "set", { settingId: "hints", optionId: "off" });
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) await act("hero-hold", "take", { heroId });
  await act("continue-claim-heroes", "continue");
  for (const step of session.state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

  const group = (session.state().play as PlayState).groups[0];
  if (!group) throw new Error("No group.");
  group.spaceId = "N-muted-forest";
  const canEnter = () =>
    offers().some((o) => o.actionId === "enter" && o.promptId.endsWith("--N-muted-forest"));
  for (let guard = 0; guard < 600 && !canEnter(); guard += 1) {
    const next = ["continue", "record", "done", "leave", "end-turn"]
      .map((id) => offers().find((o) => o.actionId === id))
      .find((found) => found !== undefined);
    if (next) await act(next.promptId, next.actionId);
    else await advance(4_000);
  }
  await press((_, actionId) => actionId === "enter");
  await press((id) => id.endsWith("--pick--quest"));
  await press((id) => id.endsWith("--qopt--fight"));
  await press((id) => id.endsWith("--r0--fight"));

  const pickFor = () => view().table?.battle?.pickFor.map((row) => row.heroId) ?? [];
  return { session, device: joined, act, advance, settle, pickFor };
};

describe("C4/02 EV-16(c) the host holds the silent seat's clock", () => {
  it("an open gear panel holds the count, and it goes on from where it stood", async () => {
    const game = await inBattle();
    await game.advance(25_000);
    await game.act("gear", "open", { item: "current-party" });
    expect(game.session.state().gearPaused).toBe(true);
    await game.advance(60_000);
    expect(game.pickFor()).toEqual([]);
    await game.act("gear", "done");
    expect(game.session.state().gearPaused).toBe(false);
    await game.advance(4_999);
    expect(game.pickFor()).toEqual([]);
    await game.advance(1);
    expect(game.pickFor().sort()).toEqual(HEROES);
  });

  it("a paused game holds the count too, across two pauses", async () => {
    const game = await inBattle();
    const token = game.session.roster().devices[0]?.token;
    if (!token) throw new Error("No device token.");
    const pauseFor = async (ms: number) => {
      game.session.disconnect(game.device.deviceId);
      await expect.poll(() => game.session.state().pause !== null).toBe(true);
      await game.advance(ms);
      expect(game.pickFor()).toEqual([]);
      expect(game.session.rejoin(token).ok).toBe(true);
      await game.session.whenIdle();
      for (const heroId of HEROES) {
        if (game.session.state().holdings[heroId] == null) {
          await game.act("hero-hold", "take", { heroId });
        }
      }
      expect(game.session.state().pause).toBe(null);
    };
    await game.advance(10_000);
    await pauseFor(60_000);
    await game.advance(15_000);
    await pauseFor(60_000);
    await game.advance(4_999);
    expect(game.pickFor()).toEqual([]);
    await game.advance(1);
    expect(game.pickFor().sort()).toEqual(HEROES);
  });
});
