import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureClock } from "../../engine/loops/day/clock.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { movesAtOnce } from "./movesKit.ts";
import { type CoreSession, createCoreSession } from "./session.ts";
import { lastNightEnded } from "./shellContinue.ts";

// #1195, the clean stop: a night someone ended on purpose is over, and the next start asks
// everything again. A night that crashed carries on.

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

/** One database, and one host process on it for each `boot`. */
const table = () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-night-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
  const sessions = createSessionStore(opened.db);
  const log = createHostLogger({ dataDir: dir, mirror: false });
  let count = 0;
  const boot = async (stories: ShellStory[] = [TEST_STORY]) => {
    count += 1;
    const sessionId = `session-${count}`;
    sessions.saveRoster({
      sessionId,
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-12-21T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const session = createCoreSession({
      sessionId,
      seed: `seed-${count}`,
      stories,
      playContent: PROVING_GROUNDS_PLAY,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(createMockTower({ log })),
      clock: stepClock(),
      log,
      onChange: () => {},
      graceMs: 10,
      waitTimer: movesAtOnce(),
    });
    await session.whenIdle();
    // As the host does on every start.
    const saved = store.getAutosave();
    if (saved) session.rememberAutosave({ gameId: saved.gameId, packId: saved.packId, day: 1 });
    const resumed = await session.resumeSession();
    await session.whenIdle();
    return { session, resumed };
  };
  return { boot, store };
};

const sit = async (session: CoreSession) => {
  const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
  await session.whenIdle();
  if (!joined.ok) throw new Error("join refused");
  const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
    session.act(joined.deviceId, promptId, actionId, args);
    await session.whenIdle();
  };
  const pressOpen = async (match: (promptId: string) => boolean) => {
    const offer = session.state().offered.find((row) => row.open && match(row.promptId));
    if (!offer) throw new Error("no such offer");
    await act(offer.promptId, offer.actionId);
  };
  return { act, pressOpen };
};
type Seat = Awaited<ReturnType<typeof sit>>;

const enter = async ({ act }: Seat) => {
  await act("base-board-done", "board-set-up");
  await act("play-without-tower", "play-without-tower");
};

const toDayOne = async (session: CoreSession, { act }: Seat) => {
  await act("continue-pick-story-test", "continue");
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) await act("hero-hold", "take", { heroId });
  await act("continue-claim-heroes", "continue");
  for (const step of session.state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
};

const places = (session: CoreSession) =>
  session.state().play?.groups.map((group) => [group.heroIds.join("+"), group.spaceId]);

/** Night one: a game under way, one hero out of the citadel. */
const nightOne = async (session: CoreSession) => {
  const seat = await sit(session);
  await enter(seat);
  await toDayOne(session, seat);
  await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  const walk = session.state().offered.find((row) => row.open && row.actionId === "walk");
  if (!walk) throw new Error("no walk offered");
  await seat.act(walk.promptId, "walk");
  return seat;
};

describe("the end of a night (#1195)", () => {
  it("after a clean stop the next start begins at the join with nothing chosen", async () => {
    const { boot } = table();
    const first = await boot();
    await nightOne(first.session);
    await first.session.endNight();

    const second = await boot();
    expect(second.resumed).toBe(false);
    const state = second.session.state();
    expect(state.screen).toBe("table-join");
    expect(state.towerChoice).toBe("undecided");
    expect(state.settingValues).toEqual({});
    expect(Object.values(state.holdings).every((pad) => pad === null)).toBe(true);
    // The unfinished game is still there to go on with.
    expect(state.autosave).not.toBeNull();
  });

  it("a press that lands while the night is ending does not start it again", async () => {
    const { boot } = table();
    const first = await boot();
    const seat = await nightOne(first.session);
    const ending = first.session.endNight();
    const walk = first.session.state().offered.find((row) => row.open && row.actionId === "walk");
    if (!walk) throw new Error("no walk offered");
    await seat.act(walk.promptId, "walk");
    await ending;
    expect((await boot()).resumed).toBe(false);
  });

  it("a crash begins the night again with the full setup, and the game waits under Continue (#1255)", async () => {
    const { boot } = table();
    const first = await boot();
    await nightOne(first.session);

    const second = await boot();
    expect(second.resumed).toBe(true);
    const state = second.session.state();
    // Nothing of last time's Tower choice, or of the game, is assumed.
    expect(state.screen).toBe("table-join");
    expect(state.towerChoice).toBe("undecided");
    expect(state.play).toBeNull();
    expect(state.autosave).not.toBeNull();
    // Neither the TV nor an iPad shows the earlier game before Continue is pressed.
    const tv = projectShellView(state);
    expect(tv.table).toBeFalsy();
    expect(state.offered.some((row) => row.actionId === "continue")).toBe(false);

    const seat = await sit(second.session);
    await enter(seat);
    expect(second.session.state().screen).toBe("pick-story");
    expect(
      second.session.state().offered.some((row) => row.open && row.actionId === "continue"),
    ).toBe(true);
  });

  it("the next night's Continue brings the game back as it was left", async () => {
    const { boot } = table();
    const first = await boot();
    await nightOne(first.session);
    const left = places(first.session);
    const day = first.session.state().play?.dayNumber;
    await first.session.endNight();

    const second = await boot();
    const seat = await sit(second.session);
    await enter(seat);
    await seat.act("continue-saved-game", "continue");
    expect(places(second.session)).toEqual(left);
    expect(second.session.state().play?.dayNumber).toBe(day);
  });

  it("a new game on the next night is its own game, with its own log", async () => {
    const { boot, store } = table();
    const first = await boot();
    await nightOne(first.session);
    const old = first.session.state().autosave?.gameId;
    await first.session.endNight();
    const oldRows = store.listEvents(old ?? "").length;

    const second = await boot();
    const seat = await sit(second.session);
    await enter(seat);
    await toDayOne(second.session, seat);
    expect(second.session.state().autosave?.gameId).not.toBe(old);
    expect(store.listEvents(old ?? "")).toHaveLength(oldRows);
  });

  it("a stop during the opening is a stop, and a crash during it goes on from the same moment", async () => {
    for (const clean of [true, false]) {
      const { boot } = table();
      const first = await boot();
      const seat = await sit(first.session);
      await enter(seat);
      await toDayOne(first.session, seat);
      expect(first.session.state().openingIndex).toBe(0);
      if (clean) await first.session.endNight();
      const second = await boot();
      expect(second.resumed).toBe(!clean);
      if (clean) continue;
      const again = await sit(second.session);
      await enter(again);
      await again.act("continue-saved-game", "continue");
      expect(second.session.state().openingIndex).toBe(0);
      expect(second.session.state().play).toBeNull();
      // This iPad is new to the game, so the table picks its party again, then the story runs on.
      const paused = projectShellView(second.session.state());
      expect(paused.screen).toBe("pause");
      expect(paused.heroes.map((hero) => hero.id)).toEqual(HEROES);
      expect(paused.levels.at(-1)?.shows).toBe("0 of 4 picked");
      for (const heroId of HEROES) await again.act("hero-hold", "take", { heroId });
      expect(second.session.state().screen).toBe("play");
      await again.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
      const day = second.session.state();
      expect(day.play?.dayNumber).toBe(1);
      expect(day.play?.groups.flatMap((group) => group.heroIds)).toEqual(HEROES);
      expect(day.offered.some((row) => row.open && row.actionId === "walk")).toBe(true);
    }
  });
});

describe("a pack that changes while its opening plays (#1219)", () => {
  const withSupply = (supply: number): ShellStory[] => [
    {
      ...TEST_STORY,
      play: {
        quests: { chapters: [], scenes: [] },
        chapters: null,
        tuning: { gold: { won_quest: 10 }, skulls: { supply } },
      },
    },
  ];

  it("the continued game keeps its own supply, and the next new game takes the pack's", async () => {
    const { boot } = table();
    const first = await boot(withSupply(24));
    const seat = await sit(first.session);
    await enter(seat);
    await toDayOne(first.session, seat);
    expect(first.session.state().openingIndex).toBe(0);

    const second = await boot(withSupply(22));
    const again = await sit(second.session);
    await enter(again);
    await again.act("continue-saved-game", "continue");
    for (const heroId of HEROES) await again.act("hero-hold", "take", { heroId });
    await again.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    const { play } = second.session.state();
    if (!play) throw new Error("no play");
    expect(ensureClock(play).supply).toBe(24);
    expect(ensureClock(play).tuning.supply).toBe(24);
    expect(play.content.tuning).toMatchObject({ skulls: { supply: 24 } });
    await second.session.endNight();

    const third = await boot(withSupply(22));
    const fresh = await sit(third.session);
    await enter(fresh);
    await toDayOne(third.session, fresh);
    await fresh.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    const next = third.session.state().play;
    if (!next) throw new Error("no play");
    expect(ensureClock(next).supply).toBe(22);
  });
});

describe("Done for tonight (#1189)", () => {
  const finish = async ({ act, pressOpen }: Seat) => {
    await pressOpen((id) => id === "menu-quit");
    await act("session-done-tonight", "done-for-tonight");
    await act("session-done-confirm", "done-for-tonight");
  };

  it("says the game is saved, and the next night continues it from there", async () => {
    const { boot } = table();
    const first = await boot();
    const seat = await nightOne(first.session);
    const left = places(first.session);
    await finish(seat);
    expect(first.session.projectDevice("device-x")).toMatchObject({
      screen: "session-over",
      nightSave: { status: "saved", day: 1 },
    });

    const second = await boot();
    expect(second.session.state().screen).toBe("table-join");
    const next = await sit(second.session);
    await enter(next);
    await next.act("continue-saved-game", "continue");
    expect(places(second.session)).toEqual(left);
  });

  it("does not call a new game saved when its first save failed and the store came back", async () => {
    const { boot, store } = table();
    const { session } = await boot();
    const seat = await sit(session);
    await enter(seat);
    const write = store.writeCheckpoint;
    store.writeCheckpoint = (input) => {
      if (input.day > 0) throw new Error("disk full");
      return write(input);
    };
    await toDayOne(session, seat);
    expect(session.state().screen).toBe("play");
    store.writeCheckpoint = write;
    await finish(seat);
    const view = session.projectDevice("device-x");
    expect(view.screen).toBe("session-over");
    expect(view.nightSave?.status).toBe("failed");
  });

  it("says so when the last save did not work, and the night still ends", async () => {
    const { boot, store } = table();
    const { session } = await boot();
    const seat = await nightOne(session);
    await seat.pressOpen((id) => id === "menu-quit");
    await seat.act("session-done-tonight", "done-for-tonight");
    const write = store.writeCheckpoint;
    store.writeCheckpoint = () => {
      throw new Error("disk full");
    };
    await seat.act("session-done-confirm", "done-for-tonight");
    store.writeCheckpoint = write;
    const view = session.projectDevice("device-x");
    expect(view.screen).toBe("session-over");
    expect(view.nightSave?.status).toBe("failed");

    // The end is written when the night turns over, so the next one still starts at the join.
    expect(lastNightEnded(store)).toBe(false);
    await session.endNight();
    expect(lastNightEnded(store)).toBe(true);
    const second = await boot();
    expect(second.session.state().screen).toBe("table-join");
  });
});

describe("a tower lost before play (#1195)", () => {
  it("leaves the saved game's log alone", async () => {
    const { boot, store } = table();
    const first = await boot();
    const seat = await sit(first.session);
    await seat.act("base-board-done", "board-set-up");
    await seat.act("tower-connect", "tower-connect");
    await seat.act("tower-calibrate", "tower-calibrate");
    await seat.act("tower-facing-light", "tower-light-side");
    await seat.act("tower-facing-N", "tower-facing");
    await toDayOne(first.session, seat);
    const gameId = first.session.currentGameId();
    if (!gameId) throw new Error("no game");
    const rows = store.listEvents(gameId).length;

    // The host dies; the next one asks about the Board and the Tower from the start, with the save
    // waiting under Continue (#1255).
    const second = await boot();
    const next = await sit(second.session);
    expect(second.session.state().pause).toBeNull();
    expect(second.session.state().screen).toBe("base-board");
    await enter(next);
    expect(second.session.state().screen).toBe("pick-story");
    expect(store.listEvents(gameId)).toHaveLength(rows);
  });
});
