import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { encounterLoop } from "../../engine/loops/encounter/loop.ts";
import { openOutcomeWait } from "../../engine/loops/game/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { TOMB_TUNING } from "../../engine/loops/tomb/fixtures.ts";
import { buildTomb } from "../../engine/loops/tomb/layout.ts";
import { tombLoop } from "../../engine/loops/tomb/loop.ts";
import { OUTCOME_COPY } from "../../engine/views/outcome.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { projectGameRecords } from "../events/gameStats.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { compileEditedFixture, FIXTURE_PACKS_DIR, unvoiceStoryLines } from "../pack/fixture.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower, type MockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { movesAtOnce } from "./movesKit.ts";
import { type CoreSession, createCoreSession } from "./session.ts";
import { enterAgain } from "./tableKit.ts";

/*
 * C3/16 (SCR-018, UI-046, DEC-144, DEC-627, DEC-663, DEC-664, CUE-003, PT-02): the outcome scene
 * and its one-line summary on a real host with the Ruined Keep pack, running on a manual wait clock.
 */

/** The story's outcome narrator lines (chapter wins, finale wins and losses). */
const OUTCOME_LINES = [
  "chapter-win.01~vo-01",
  "chapter-win.03~vo-01",
  "finale-win.shattered~vo-01",
  "finale-win.oath~vo-01",
  "finale-loss.skulls~vo-01",
  "finale-loss.corruption~vo-01",
  "finale-loss.fallen-buildings~vo-01",
];
/** A pack whose skulls loss line keeps its clip (#684); the other outcome lines have none. */
const SKULLS_LINE = "finale-loss.skulls~vo-01";
const unvoiced = await compileEditedFixture(({ test }) => unvoiceStoryLines(test, OUTCOME_LINES));
const clip = await compileEditedFixture(({ test }) =>
  unvoiceStoryLines(
    test,
    OUTCOME_LINES.filter((id) => id !== SKULLS_LINE),
  ),
);
const c4Dir = unvoiced.packsDir;
const clipDir = clip.packsDir;
/** The fixture story as it compiles: every narrator line has its clip. */
const draftDir = FIXTURE_PACKS_DIR;
const catalogs = {
  next: loadStoryCatalog(c4Dir),
  clip: loadStoryCatalog(clipDir),
  draft: loadStoryCatalog(draftDir),
};
afterAll(() => {
  unvoiced.remove();
  clip.remove();
});

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const manualClock = () => {
  let now = 0;
  const timers = new Set<{ at: number; fire: () => void }>();
  return {
    set: (fire: () => void, ms: number) => {
      const timer = { at: now + ms, fire };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    advance: (ms: number) => {
      now += ms;
      for (const timer of [...timers].filter((row) => row.at <= now)) {
        timers.delete(timer);
        timer.fire();
      }
    },
  };
};

type Game = {
  session: CoreSession;
  pad: string;
  store: ReturnType<typeof createEventStore>;
  tower: MockTower;
  clock: ReturnType<typeof manualClock>;
  act: (promptId: string, actionId: string, args?: Record<string, unknown>) => Promise<void>;
  tick: (ms: number) => Promise<void>;
  /** Restarts the host on the same database without pressing Continue (EV-14). */
  reboot: () => Promise<Game>;
  /** Restarts the host and presses Continue + seats hero-a (EV-13, EV-15). */
  restart: () => Promise<Game>;
};

const realGame = async (
  seed: string,
  options: {
    clip?: boolean;
    draft?: boolean;
    tower?: boolean;
    hints?: "on" | "off";
  } = {},
): Promise<Game> => {
  const catalog = options.clip ? catalogs.clip : options.draft ? catalogs.draft : catalogs.next;
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-outcome-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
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
  const stepped = stepClock();
  let boots = 0;
  const boot = async (): Promise<Game> => {
    boots += 1;
    const clock = manualClock();
    const tower = createMockTower({ log });
    const session = createCoreSession({
      sessionId: `session-${boots}`,
      seed,
      allowTestSeed: true,
      stories: catalog.stories,
      playContent: catalog.defaultPlay ?? PROVING_GROUNDS_PLAY,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(tower),
      clock: stepped,
      log,
      onChange: () => {},
      graceMs: 10,
      waitTimer: movesAtOnce(clock.set),
    });
    tower.onSnapshotChange(() => session.syncTowerSnapshot());
    tower.onSkulls((skulls) => session.skullsSensed(skulls));
    await session.whenIdle();
    const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
    await session.whenIdle();
    if (!joined.ok) throw new Error("join refused");
    const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
      session.act(joined.deviceId, promptId, actionId, args);
      await session.whenIdle();
    };
    const tick = async (ms: number) => {
      clock.advance(ms);
      await session.whenIdle();
    };
    return { session, pad: joined.deviceId, store, tower, clock, act, tick, reboot, restart };
  };
  const reboot = async (): Promise<Game> => {
    const autosave = store.getAutosave();
    const again = await boot();
    if (autosave) {
      again.session.rememberAutosave({
        gameId: autosave.gameId,
        packId: autosave.packId,
        day: 1,
      });
    }
    if (!(await again.session.resumeSession())) throw new Error("The session was not resumed.");
    return again;
  };
  const restart = async (): Promise<Game> => {
    const again = await reboot();
    // The night begins again after a restart (#1255): the Board and the Tower, then Continue.
    await enterAgain(again.session, again.act, options.tower === true);
    await again.act("continue-saved-game", "continue");
    for (const group of again.session.state().play?.groups ?? []) {
      for (const heroId of group.heroIds) {
        if (again.session.state().holdings[heroId] == null) {
          await again.act("hero-hold", "take", { heroId });
        }
      }
    }
    return again;
  };
  const game = await boot();
  await game.act("base-board-done", "board-set-up");
  if (options.tower) {
    await game.act("tower-connect", "tower-connect");
    await game.act("tower-calibrate", "tower-calibrate");
    await game.act("tower-facing-light", "tower-light-side");
    await game.act("tower-facing-N", "tower-facing");
    await game.act("volume-1", "volume-play");
    await game.act("volume-keep", "volume-keep");
  } else {
    await game.act("play-without-tower", "play-without-tower");
  }
  await game.act("continue-pick-story-test", "continue");
  await game.act("set-setting", "set", { settingId: "party-size", optionId: "n-1" });
  if ((options.hints ?? "off") === "off") {
    await game.act("set-setting", "set", { settingId: "hints", optionId: "off" });
  }
  await game.act("continue-game-settings", "continue");
  await game.act("hero-hold", "take", { heroId: "hero-a" });
  await game.act("continue-claim-heroes", "continue");
  for (const step of game.session.state().setupSteps) {
    if (step.id === "starting-purse") await game.act(`spin-setup-${step.id}`, "spin");
    await game.act(`continue-setup-${step.id}`, "continue");
  }
  await game.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
  // Pass chapter 1's opening card.
  await game.tick(4_000);
  return game;
};

const outcomeOf = (game: Game) => game.session.projectDevice(game.pad).table?.outcome ?? null;

/** Continue now opens the piece check (C2-11, #628); step through it like the other Continue tests. */
const passPieceCheck = async (game: Game) => {
  for (let guard = 0; guard < 20 && game.session.state().screen === "piece-check"; guard += 1) {
    const open = game.session.projectDevice(game.pad).actions.filter((a) => a.open);
    const next =
      open.find((a) => a.actionId === "turn-drums") ?? open.find((a) => a.actionId === "confirm");
    if (!next) break;
    await game.act(next.promptId, next.actionId);
  }
};
const boardOutcomeOf = (game: Game) =>
  game.session.projectBoard({ code: "000000", url: "http://x", reachable: true }).table?.outcome ??
  null;
const pressable = (game: Game) =>
  game.session
    .projectDevice(game.pad)
    .actions.filter(
      (a) => a.open && !a.promptId.startsWith("menu-") && a.actionId !== "quit-story",
    );

const dropSkull = async (game: Game) => {
  game.tower.dropSkull();
  await game.session.whenIdle();
};

const playUntilOutcome = async (game: Game) => {
  for (let guard = 0; guard < 200 && !outcomeOf(game); guard += 1) {
    // Both stay up while a counted skull is fresh (#1188), and neither moves the day on.
    const open = pressable(game).filter((a) => !/^skull-(undo|fell)--/.test(a.promptId));
    const pick = ["continue", "record", "done", "leave", "end-turn"]
      .map((id) => open.find((a) => a.actionId === id))
      .find((found) => found !== undefined);
    if (pick) {
      await game.act(pick.promptId, pick.actionId);
      continue;
    }
    await game.tick(4_000);
  }
  expect(outcomeOf(game)).not.toBeNull();
};

const SEED = "c316~test-event:none";

describe("C3/16 outcome scene (win or loss)", () => {
  it("EV-01, EV-06, EV-07, EV-10, EV-11: skulls loss plays loss-skulls + CUE-003, then summary, then Game stats", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`, { tower: true });
    await playUntilOutcome(game);
    const scene = outcomeOf(game);
    expect(scene).toMatchObject({
      stage: "scene",
      outcome: "lost",
      reason: "skulls",
      sceneId: "loss-skulls",
      caption: OUTCOME_COPY.lossSkulls,
      cue: "CUE-003",
      tick: OUTCOME_COPY.tickAuto,
    });
    expect(boardOutcomeOf(game)).toEqual(scene);
    // No Next button on iPad.
    expect(pressable(game)).toEqual([]);
    expect(game.session.projectDevice(game.pad).gear?.helpScreen).toBe("outcome-scene");
    // EV-07: CUE-003 defeat light sequence fired once on the tower.
    const defeats = game.tower
      .sent()
      .filter((entry) => entry.type === "sequence" && entry.sequence === "defeat");
    expect(defeats).toEqual([{ type: "sequence", sequence: "defeat", soundIndex: 96 }]);

    // EV-11: 4 s hold without audio; not before.
    await game.tick(3_800);
    expect(outcomeOf(game)?.stage).toBe("scene");
    await game.tick(200);
    expect(outcomeOf(game)).toMatchObject({
      stage: "summary",
      sceneId: "loss-skulls",
      // The table placed that skull or left it inside: the app does not know, so it does not say.
      summary: "1 days. 0 quests done.",
      cue: null,
    });
    expect(pressable(game)).toEqual([]);

    // Summary holds 4 s, then moves to Game stats for this game (not session list).
    await game.tick(3_800);
    expect(outcomeOf(game)?.stage).toBe("summary");
    await game.tick(200);
    expect(game.session.state().screen).toBe("session");
    expect(game.session.state().statsGame).toBe(1);
    expect(game.session.state().autosave).toBeNull();
    expect(game.store.getAutosave()).toBeNull();
    expect(projectGameRecords(game.store)).toHaveLength(1);
    expect(projectGameRecords(game.store)[0]).toMatchObject({
      outcome: "lost",
      how: "skulls",
      sceneId: "loss-skulls",
    });
  });

  it("DEC-1003, DEC-915: with the Tower the fourth building the table reports ends the game", async () => {
    const east = PROVING_GROUNDS_PLAY.board.spaces.filter((s) => s.kingdom === "E" && s.building);
    const fallen = east.slice(0, 3).map((s) => `${s.id}=4`);
    const game = await realGame(`${SEED}~test-skulls:${fallen.join(",")}`, { tower: true });
    const press = async (start: string) => {
      const row = pressable(game).find((a) => a.promptId.startsWith(start));
      if (!row) throw new Error(`Nothing starts with ${start}.`);
      await game.act(row.promptId, row.actionId);
    };
    await dropSkull(game);
    expect(outcomeOf(game)).toBeNull();
    // A building that has fallen is not on the list, so the press is a fourth one.
    expect(pressable(game).some((a) => a.promptId.endsWith(east[0]?.id ?? ""))).toBe(false);
    await press("skull-fell--1--");
    expect(outcomeOf(game)).toMatchObject({
      outcome: "lost",
      reason: "buildings",
      sceneId: "loss-buildings",
    });
    expect(pressable(game)).toEqual([]);
  });

  it("#1188: a skull too many that is stuck can empty the reserve, and no press undoes a loss", async () => {
    const game = await realGame(`${SEED}~test-supply:2~test-kingdom:E`, { tower: true });
    const skullPresses = () =>
      game.session
        .state()
        .offered.filter((row) => row.open && row.promptId.startsWith("skull-"))
        .map((row) => row.promptId);
    game.tower.dropSkull(2);
    await game.session.whenIdle();
    expect(outcomeOf(game)).toBeNull();
    const stuck = skullPresses().find((id) => id.startsWith("skull-stuck--"));
    expect(skullPresses().some((id) => id.startsWith("skull-undo--"))).toBe(true);
    await game.act(stuck ?? "", "record");
    expect(outcomeOf(game)).toMatchObject({ outcome: "lost", reason: "skulls" });
    expect(skullPresses()).toEqual([]);
  });

  it("#1188: the last skull in the reserve ends the game as it goes in, even inside a building", async () => {
    for (const inside of [false, true]) {
      const game = await realGame(`${SEED}~test-supply:1~test-at:N-dayside`, { tower: true });
      if (inside) {
        const enter = pressable(game).find((a) => a.actionId === "enter");
        await game.act(enter?.promptId ?? "", "enter");
        expect(game.session.state().loops.stack.at(-1)?.loopId).toBe("encounter");
      }
      await dropSkull(game);
      expect(outcomeOf(game)).toMatchObject({ outcome: "lost", reason: "skulls" });
      expect(pressable(game)).toEqual([]);
      // The game is over: a skull that falls in now changes nothing and is not logged.
      const gameId = game.session.currentGameId() ?? "";
      const rows = game.store.listEvents(gameId).length;
      await dropSkull(game);
      expect(game.store.listEvents(gameId)).toHaveLength(rows);
    }
  });

  it("EV-02: third corruption in a scene reaches loss-corruption at once, before day end", async () => {
    const game = await realGame(
      `${SEED}~test-at:N-dayside~test-quest:N-dayside=curse~test-named:hero-a=feral+lost`,
    );
    await game.act("enter--hero-a--N-dayside--0", "enter");
    const questOpt = pressable(game).find((a) => a.promptId.endsWith("--pick--quest"));
    if (!questOpt) throw new Error("Expected quest option.");
    await game.act(questOpt.promptId, questOpt.actionId);
    const curseOpt = pressable(game).find((a) => a.promptId.endsWith("--qopt--take-the-curse"));
    if (!curseOpt) throw new Error("Expected curse option.");
    await game.act(curseOpt.promptId, curseOpt.actionId);
    const heroOpt = pressable(game).find((a) => a.promptId.endsWith("--qhero--hero-a"));
    if (!heroOpt) throw new Error("Expected hero option.");
    await game.act(heroOpt.promptId, heroOpt.actionId);

    // At once: no skull drop or day end first, and place still is cleared so outcome scene renders.
    expect(outcomeOf(game)).toMatchObject({
      stage: "scene",
      outcome: "lost",
      reason: "corruption",
      sceneId: "loss-corruption",
      caption: OUTCOME_COPY.lossCorruption,
      cue: "CUE-003",
    });
    expect(
      game.session.projectBoard({ code: "000000", url: "http://x", reachable: true }).place,
    ).toBeNull();
  });

  it("C4/06 EV-19(c): a third corruption from the Pit unwinds the game once", async () => {
    const barrow = "E-utars-barrows";
    const markers = `~test-at:${barrow}~test-quest:${barrow}=barrow~test-named:hero-a=feral+lost~test-hp:hero-a=3/10`;
    // A seed whose own Barrow has the Pit straight off the entrance.
    const found = Array.from(
      { length: 5_000 },
      (_, at) => `c406-pit-${at}~test-event:none${markers}`,
    )
      .map((seed) => {
        const { rooms } = buildTomb({ seed: `${seed}:tomb:barrow`, tuning: TOMB_TUNING });
        const pit = Object.entries(rooms[0]?.doors ?? {}).find(
          ([, door]) => door !== "exit" && rooms[door]?.trap === "pit",
        );
        return pit ? { seed, direction: pit[0] } : null;
      })
      .find((row) => row !== null);
    if (!found) throw new Error("No seed has the Pit off the Barrow's entrance.");
    const game = await realGame(found.seed, { tower: true });
    await game.act(`enter--hero-a--${barrow}`, "enter");
    const press = async (suffix: string) => {
      const offer = pressable(game).find((a) => a.promptId.endsWith(suffix));
      if (!offer) {
        throw new Error(`No ${suffix} in ${pressable(game).map((a) => a.promptId)}`);
      }
      await game.act(offer.promptId, offer.actionId);
    };
    await press("--pick--quest");
    const results = vi.spyOn(tombLoop, "resultUp");
    const questResults = vi.spyOn(encounterLoop, "resultUp");
    await press(`--bold--${found.direction}`);
    await press("--victim--hero-a");

    const defeats = () =>
      game.tower.sent().filter((entry) => entry.type === "sequence" && entry.sequence === "defeat");
    const unwoundOnce = () => {
      expect(defeats()).toHaveLength(1);
      // Each loop under the game closed once; the Tomb handed up neither a win nor a failure.
      expect(results.mock.results.map((r) => r.value?.outcome)).toEqual(["left"]);
      expect(questResults).toHaveBeenCalledTimes(1);
      expect(pressable(game)).toEqual([]);
      const play = game.session.state().play;
      if (!play) return;
      expect(ensureQuests(play).done).toEqual([]);
    };
    expect(outcomeOf(game)).toMatchObject({
      stage: "scene",
      outcome: "lost",
      reason: "corruption",
      sceneId: "loss-corruption",
    });
    expect(game.session.state().loops.stack.map((frame) => frame.loopId)).toEqual([
      "session",
      "game",
    ]);
    unwoundOnce();
    // The outcome scene and its summary play out: one lost game, and nothing runs again.
    await game.tick(4_000);
    await game.tick(4_000);
    await game.tick(4_000);
    expect(game.session.state().screen).toBe("session");
    expect(defeats()).toHaveLength(1);
    expect(results).toHaveBeenCalledTimes(1);
    expect(questResults).toHaveBeenCalledTimes(1);
    expect(projectGameRecords(game.store)).toHaveLength(1);
    expect(projectGameRecords(game.store)[0]).toMatchObject({
      outcome: "lost",
      how: "corruption",
    });
    results.mockRestore();
    questResults.mockRestore();
  });

  it("PT-02: fourth fallen building plays loss-buildings with exact Copy table line", async () => {
    const east = PROVING_GROUNDS_PLAY.board.spaces.filter((s) => s.kingdom === "E" && s.building);
    const skulls = east
      .slice(0, 4)
      .map((s, i) => `${s.id}=${i < 3 ? 4 : 3}`)
      .join(",");
    const game = await realGame(`${SEED}~test-skulls:${skulls}~test-kingdom:E`);
    await playUntilOutcome(game);
    expect(outcomeOf(game)).toMatchObject({
      stage: "scene",
      outcome: "lost",
      reason: "buildings",
      sceneId: "loss-buildings",
      caption: OUTCOME_COPY.lossBuildings,
      cue: "CUE-003",
    });
  });

  it("C5/04 EV-02 & EV-07: the won finale plays its flag's line, then win scene, then summary, with no CUE-003", async () => {
    // Replaces the C3 chapter 1 win (EV-05 & EV-07), which the retired switch played.
    const game = await realGame(SEED, { tower: true });
    await game.session.applyTestSeed("~test-finale~test-flag:seal-broken");
    await playUntilOutcome(game);
    expect(outcomeOf(game)).toMatchObject({
      stage: "closing",
      outcome: "won",
      sceneId: "win",
      closingId: "win-break",
      lead: OUTCOME_COPY.decided,
      caption: OUTCOME_COPY.winFinaleShattered,
      cue: null,
    });
    expect(
      game.tower.sent().filter((entry) => entry.type === "sequence" && entry.sequence === "defeat"),
    ).toEqual([]);

    await game.tick(4_000);
    expect(outcomeOf(game)).toMatchObject({
      stage: "scene",
      sceneId: "win",
      caption: OUTCOME_COPY.winScene,
      cue: null,
    });

    await game.tick(4_000);
    expect(outcomeOf(game)).toMatchObject({ stage: "summary", sceneId: "win", cue: null });

    await game.tick(4_000);
    expect(game.session.state().screen).toBe("session");
    expect(game.session.state().statsGame).toBe(1);
    expect(
      game.tower.sent().filter((entry) => entry.type === "sequence" && entry.sequence === "defeat"),
    ).toEqual([]);
  });

  it("EV-03: finale win with seal-broken vs oath-sworn plays two distinct closing lines", async () => {
    const runFinale = async (flag: string) => {
      const game = await realGame(SEED);
      await game.session.applyTestSeed(`~test-finale~test-flag:${flag}`);
      await playUntilOutcome(game);
      expect(outcomeOf(game)?.stage).toBe("closing");
      return outcomeOf(game);
    };
    const shattered = await runFinale("seal-broken");
    const holds = await runFinale("oath-sworn");
    expect(shattered?.caption).toBe(OUTCOME_COPY.winFinaleShattered);
    expect(holds?.caption).toBe(OUTCOME_COPY.winFinaleHolds);
    expect(shattered?.caption).not.toBe(holds?.caption);
  });

  it("EV-06 & EV-12: narrated outcome waits for audio-end past 4.5 s, then summary holds 4 s to Game stats", async () => {
    const game = await realGame(
      `${SEED}~test-supply:1~test-kingdom:E~test-outcome-line:outcome.loss-1`,
    );
    await playUntilOutcome(game);
    expect(outcomeOf(game)?.lineId).toBe("outcome.loss-1");
    expect(openOutcomeWait(game.session.state().loops.stack)?.lineId).toBe("outcome.loss-1");
    await game.tick(4_500);
    expect(outcomeOf(game)?.stage).toBe("scene");

    game.session.narrationEnded("outcome.loss-1");
    await game.session.whenIdle();
    expect(outcomeOf(game)?.stage).toBe("summary");

    await game.tick(3_800);
    expect(outcomeOf(game)?.stage).toBe("summary");
    await game.tick(200);
    expect(game.session.state().screen).toBe("session");
    expect(game.session.state().statsGame).toBe(1);
  });

  it("#684: a real loss names the pack's line for its way, and with no clip the 4 s timer runs", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`);
    await playUntilOutcome(game);
    expect(outcomeOf(game)).toMatchObject({ stage: "scene", lineId: SKULLS_LINE, clip: false });
    expect(openOutcomeWait(game.session.state().loops.stack)?.lineId).toBeNull();
    await game.tick(3_800);
    expect(outcomeOf(game)?.stage).toBe("scene");
    await game.tick(200);
    expect(outcomeOf(game)).toMatchObject({ stage: "summary", lineId: null, clip: false });
  });

  it("#684: with the line's clip packed, a real loss waits for its audio end", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`, { clip: true });
    await playUntilOutcome(game);
    expect(outcomeOf(game)).toMatchObject({ stage: "scene", lineId: SKULLS_LINE, clip: true });
    expect(boardOutcomeOf(game)).toEqual(outcomeOf(game));
    await game.tick(4_500);
    expect(outcomeOf(game)?.stage).toBe("scene");
    game.session.narrationEnded(SKULLS_LINE);
    await game.session.whenIdle();
    expect(outcomeOf(game)?.stage).toBe("summary");
  });

  it("#684: a draft clip declared in pack.yaml counts as packed", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`, { draft: true });
    await playUntilOutcome(game);
    expect(outcomeOf(game)).toMatchObject({ stage: "scene", lineId: SKULLS_LINE, clip: true });
    await game.tick(4_500);
    expect(outcomeOf(game)?.stage).toBe("scene");
    game.session.narrationEnded(SKULLS_LINE);
    await game.session.whenIdle();
    expect(outcomeOf(game)?.stage).toBe("summary");
  });

  it.each([
    ["seal-broken", "finale-win.shattered~vo-01"],
    ["oath-sworn", "finale-win.oath~vo-01"],
  ])("#684: the %s finale win names its closing line from the pack", async (flag, lineId) => {
    const game = await realGame(SEED);
    await game.session.applyTestSeed(`~test-finale~test-flag:${flag}`);
    await playUntilOutcome(game);
    expect(outcomeOf(game)).toMatchObject({ stage: "closing", lineId, clip: false });
    await game.tick(4_000);
    expect(outcomeOf(game)).toMatchObject({ stage: "scene", lineId: null });
  });

  it("#684: a loss to fallen buildings names that line", async () => {
    const east = PROVING_GROUNDS_PLAY.board.spaces.filter((s) => s.kingdom === "E" && s.building);
    const skulls = east
      .slice(0, 4)
      .map((s, i) => `${s.id}=${i < 3 ? 4 : 3}`)
      .join(",");
    const game = await realGame(`${SEED}~test-skulls:${skulls}~test-kingdom:E`);
    await playUntilOutcome(game);
    expect(outcomeOf(game)?.lineId).toBe("finale-loss.fallen-buildings~vo-01");
  });

  it("#1255: a game already lost cannot be abandoned: Abandon game is not offered and a press changes nothing", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`);
    await playUntilOutcome(game);
    expect(outcomeOf(game)?.stage).toBe("scene");
    expect(game.session.state().offered.some((row) => row.promptId === "menu-abandon")).toBe(false);
    const gameId = game.session.state().activeGameId ?? "";
    const rows = game.store.listEvents(gameId).length;
    await game.act("menu-abandon", "abandon-game");
    expect(game.store.listEvents(gameId)).toHaveLength(rows);
    expect(outcomeOf(game)?.stage).toBe("scene");
    await game.tick(4_000);
    await game.tick(4_000);
    // The loss is the record, and the save is cleared by the loss as ever; nothing was written as a quit.
    expect(game.session.state().games.map((row) => row.outcome)).toEqual(["lost"]);
    expect(game.store.getAutosave()).toBeNull();
  });

  it("EV-13 (1) & EV-14 & EV-15: restart on outcome lands on session with game listed lost; Continue resumes once with gear closed", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`, { tower: true });
    await playUntilOutcome(game);
    expect(outcomeOf(game)?.stage).toBe("scene");
    const gameId = game.session.state().activeGameId ?? "";
    // EV-15: open Volume panel before restart.
    await game.act("gear", "open", { item: "volume" });
    expect(game.session.state().gearPanel).toBe("volume");
    expect(game.session.state().gearPaused).toBe(true);

    // EV-14: restart on the outcome scene lands on the session screen, listed lost (not in progress).
    const rebooted = await game.reboot();
    expect(rebooted.session.state().screen).toBe("base-board");
    await enterAgain(rebooted.session, rebooted.act, true);
    expect(rebooted.session.state().screen).toBe("session");
    expect(rebooted.session.state().statsGame).toBeNull();
    expect(rebooted.session.state().games.map((g) => g.outcome)).toEqual(["lost"]);
    expect(rebooted.session.state().gearPanel).toBeNull();
    expect(rebooted.session.state().gearPaused).toBe(false);

    // EV-13 (1) & EV-15: Continue resumes the same outcome step, unpaused, with gear closed, and applies result once.
    await rebooted.act("continue-saved-game", "continue");
    await rebooted.act("hero-hold", "take", { heroId: "hero-a" });
    await passPieceCheck(rebooted);
    expect(outcomeOf(rebooted)?.stage).toBe("scene");
    expect(rebooted.session.state().gearPanel).toBeNull();
    expect(rebooted.session.state().gearPaused).toBe(false);
    // CUE-003 does NOT fire again on Continue.
    expect(
      rebooted.tower
        .sent()
        .filter((entry) => entry.type === "sequence" && entry.sequence === "defeat"),
    ).toEqual([]);

    await rebooted.tick(4_000);
    expect(outcomeOf(rebooted)?.stage).toBe("summary");
    await rebooted.tick(4_000);
    expect(rebooted.session.state().screen).toBe("session");
    expect(rebooted.session.state().statsGame).toBe(1);
    const finished = rebooted.store.listEvents(gameId).filter((row) => row.kind === "game-record");
    expect(finished).toHaveLength(1);
    expect(projectGameRecords(rebooted.store)).toHaveLength(1);
    expect(rebooted.session.state().games).toHaveLength(1);
  });

  it("EV-13 (2): quit on summary and Continue from session resumes summary and applies result once", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`);
    await playUntilOutcome(game);
    await game.tick(4_000);
    expect(outcomeOf(game)?.stage).toBe("summary");
    const gameId = game.session.state().activeGameId ?? "";

    await game.act("menu-quit", "quit-story");
    expect(game.session.state().screen).toBe("session");
    expect(game.session.state().statsGame).toBeNull();
    expect(game.session.state().autosave?.gameId).toBe(gameId);

    await game.act("continue-saved-game", "continue");
    for (const group of game.session.state().play?.groups ?? []) {
      for (const heroId of group.heroIds) {
        if (game.session.state().holdings[heroId] == null) {
          await game.act("hero-hold", "take", { heroId });
        }
      }
    }
    await passPieceCheck(game);
    expect(outcomeOf(game)?.stage).toBe("summary");
    await game.tick(4_000);
    expect(game.session.state().screen).toBe("session");
    expect(game.session.state().statsGame).toBe(1);
    expect(projectGameRecords(game.store)).toHaveLength(1);
    expect(projectGameRecords(game.store)[0]).toMatchObject({ outcome: "lost", how: "skulls" });
    const finishedRows = game.store
      .listEvents(gameId)
      .filter((row) => row.kind === "game-record" && JSON.parse(row.payload).outcome !== "quit");
    expect(finishedRows).toHaveLength(1);
  });

  it("Hints On: Day 1 losses (skulls, 4th fallen building, 3rd corruption) show outcome scene without hint.first-day-end hiding it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const endActiveHint = async (game: Game) => {
        await vi.advanceTimersByTimeAsync(4_000);
        await game.session.whenIdle();
      };
      const boardOf = (game: Game) =>
        game.session.projectBoard({ code: "000000", url: "http://x", reachable: true });

      // (1) Day 1 skulls loss with default Hints: On.
      const skullsGame = await realGame(`${SEED}~test-supply:1~test-kingdom:E`, {
        tower: true,
        hints: "on",
      });
      await dropSkull(skullsGame);

      expect(skullsGame.session.state().hint).toBeNull();
      expect(skullsGame.session.state().hintHold).toBeNull();
      expect(boardOf(skullsGame).hint).toBeUndefined();
      expect(skullsGame.session.projectDevice(skullsGame.pad).held).toBeUndefined();
      expect(outcomeOf(skullsGame)).toMatchObject({
        stage: "scene",
        outcome: "lost",
        reason: "skulls",
        sceneId: "loss-skulls",
        caption: OUTCOME_COPY.lossSkulls,
      });
      expect(boardOutcomeOf(skullsGame)).toEqual(outcomeOf(skullsGame));
      await skullsGame.tick(3_800);
      expect(outcomeOf(skullsGame)?.stage).toBe("scene");
      await skullsGame.tick(200);
      expect(outcomeOf(skullsGame)?.stage).toBe("summary");
      await skullsGame.tick(4_000);
      expect(skullsGame.session.state().screen).toBe("session");
      expect(skullsGame.session.state().statsGame).toBe(1);

      // (2) Day 1 fourth fallen building loss with default Hints: On.
      const east = PROVING_GROUNDS_PLAY.board.spaces.filter((s) => s.kingdom === "E" && s.building);
      const skulls = east
        .slice(0, 4)
        .map((s, i) => `${s.id}=${i < 3 ? 4 : 3}`)
        .join(",");
      const buildingsGame = await realGame(`${SEED}~test-skulls:${skulls}~test-kingdom:E`, {
        hints: "on",
      });
      await buildingsGame.act("end-turn--hero-a", "end-turn");
      expect(buildingsGame.session.state().hint).toBe("hint.first-skull-drop");
      await endActiveHint(buildingsGame);
      const simDone = pressable(buildingsGame).find((a) => a.actionId === "continue");
      if (!simDone) throw new Error("Expected skull-sim continue action.");
      await buildingsGame.act(simDone.promptId, simDone.actionId);

      expect(buildingsGame.session.state().hint).toBeNull();
      expect(buildingsGame.session.state().hintHold).toBeNull();
      expect(boardOf(buildingsGame).hint).toBeUndefined();
      expect(buildingsGame.session.projectDevice(buildingsGame.pad).held).toBeUndefined();
      expect(outcomeOf(buildingsGame)).toMatchObject({
        stage: "scene",
        outcome: "lost",
        reason: "buildings",
        sceneId: "loss-buildings",
        caption: OUTCOME_COPY.lossBuildings,
      });
      await buildingsGame.tick(3_800);
      expect(outcomeOf(buildingsGame)?.stage).toBe("scene");
      await buildingsGame.tick(200);
      expect(outcomeOf(buildingsGame)?.stage).toBe("summary");

      // (3) Day 1 third corruption in a quest scene with default Hints: On.
      const corruptionGame = await realGame(
        `${SEED}~test-at:N-dayside~test-quest:N-dayside=curse~test-named:hero-a=feral+lost`,
        { hints: "on" },
      );
      await corruptionGame.act("enter--hero-a--N-dayside--0", "enter");
      expect(corruptionGame.session.state().hint).toBe("hint.first-building");
      await endActiveHint(corruptionGame);
      const questOpt = pressable(corruptionGame).find((a) => a.promptId.endsWith("--pick--quest"));
      if (!questOpt) throw new Error("Expected quest option.");
      await corruptionGame.act(questOpt.promptId, questOpt.actionId);
      const curseOpt = pressable(corruptionGame).find((a) =>
        a.promptId.endsWith("--qopt--take-the-curse"),
      );
      if (!curseOpt) throw new Error("Expected curse option.");
      await corruptionGame.act(curseOpt.promptId, curseOpt.actionId);
      const heroOpt = pressable(corruptionGame).find((a) => a.promptId.endsWith("--qhero--hero-a"));
      if (!heroOpt) throw new Error("Expected hero option.");
      await corruptionGame.act(heroOpt.promptId, heroOpt.actionId);

      expect(corruptionGame.session.state().hint).toBeNull();
      expect(corruptionGame.session.state().hintHold).toBeNull();
      expect(boardOf(corruptionGame).hint).toBeUndefined();
      expect(boardOf(corruptionGame).place).toBeNull();
      expect(corruptionGame.session.projectDevice(corruptionGame.pad).held).toBeUndefined();
      expect(outcomeOf(corruptionGame)).toMatchObject({
        stage: "scene",
        outcome: "lost",
        reason: "corruption",
        sceneId: "loss-corruption",
        caption: OUTCOME_COPY.lossCorruption,
      });
      await corruptionGame.tick(3_800);
      expect(outcomeOf(corruptionGame)?.stage).toBe("scene");
      await corruptionGame.tick(200);
      expect(outcomeOf(corruptionGame)?.stage).toBe("summary");
    } finally {
      vi.useRealTimers();
    }
  });

  it("pause on the outcome scene hides table.outcome and reports tower-lost/paused help instead of outcome-scene", async () => {
    const game = await realGame(`${SEED}~test-supply:1~test-kingdom:E`, { tower: true });
    await playUntilOutcome(game);
    expect(outcomeOf(game)?.stage).toBe("scene");
    expect(game.session.projectDevice(game.pad).gear?.helpScreen).toBe("outcome-scene");

    // Tower-lost pause on outcome: table.outcome is null and helpScreen is tower-lost.
    game.tower.loseConnection();
    game.session.syncTowerSnapshot();
    await game.session.whenIdle();
    expect(game.session.state().screen).toBe("pause");
    expect(game.session.state().pause?.cause).toBe("tower-lost");
    expect(outcomeOf(game)).toBeNull();
    expect(boardOutcomeOf(game)).toBeNull();
    expect(game.session.projectDevice(game.pad).gear?.helpScreen).toBe("tower-lost");

    // Outcome timer does not tick down while paused.
    await game.tick(4_000);
    expect(game.session.state().screen).toBe("pause");

    // Resuming (Go on without) restores outcome scene and outcome-scene help.
    const goWithout = game.session
      .projectDevice(game.pad)
      .actions.find((a) => a.open && a.actionId === "go-on-without");
    if (!goWithout) throw new Error("Expected go-on-without action.");
    await game.act(goWithout.promptId, goWithout.actionId);
    expect(game.session.state().screen).toBe("play");
    expect(outcomeOf(game)?.stage).toBe("scene");
    expect(game.session.projectDevice(game.pad).gear?.helpScreen).toBe("outcome-scene");

    // Disconnect pause on outcome: table.outcome is null and helpScreen is paused.
    game.session.disconnect(game.pad);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await game.session.whenIdle();
    expect(game.session.state().screen).toBe("pause");
    expect(game.session.state().pause?.cause).toBe("disconnect");
    expect(outcomeOf(game)).toBeNull();
    expect(boardOutcomeOf(game)).toBeNull();
    expect(game.session.projectDevice(game.pad).gear?.helpScreen).toBe("paused");
  });
});
