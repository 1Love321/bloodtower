import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openChapterWait, tryChapters } from "../../engine/loops/chapter/chapters.ts";
import { type PlayState, TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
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
import { enterAgain } from "./tableKit.ts";

/** C4 / 04 EV-04, EV-05: the test pack's Ambush and Last Stand, played in a hosted game. */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Game = {
  session: () => CoreSession;
  act: (promptId: string, actionId: string, args?: Record<string, unknown>) => Promise<void>;
  /** A host restart: a new session on the same database, with Continue pressed. */
  restart: () => Promise<void>;
};

/** Waits out the host's 0 ms beats until no chapter or battle beat is left. */
const settle = async (session: CoreSession) => {
  for (let guard = 0; guard < 200; guard += 1) {
    await session.whenIdle();
    const state = session.state();
    const beat = projectShellView(state).table?.battle?.beat;
    if (!beat && !openChapterWait(state.loops.stack, state.play)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("A beat never ended.");
};

/** A hosted game of the test pack, four heroes in one group. */
const hostGame = async (name: string): Promise<Game> => {
  const seed = `${name}${TEST_SEAT_TOGETHER}`;
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-fights-"));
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
  const clock = stepClock();
  let boots = 0;
  let session: CoreSession;
  let deviceId = "";
  const boot = async () => {
    boots += 1;
    session = createCoreSession({
      sessionId: `session-${boots}`,
      seed,
      stories: catalog.stories,
      playContent: catalog.defaultPlay as NonNullable<typeof catalog.defaultPlay>,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(createMockTower({ log })),
      clock,
      log,
      onChange: () => {},
      graceMs: 10,
      allowTestSeed: true,
      waitTimer: movesAtOnce((fire) => {
        const handle = setTimeout(fire, 0);
        return () => clearTimeout(handle);
      }),
    });
    await session.whenIdle();
    const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
    await session.whenIdle();
    if (!joined.ok) throw new Error("join refused");
    deviceId = joined.deviceId;
  };
  const act: Game["act"] = async (promptId, actionId, args = {}) => {
    session.act(deviceId, promptId, actionId, args);
    await settle(session);
  };
  await boot();
  await act("base-board-done", "board-set-up");
  await act("play-without-tower", "play-without-tower");
  await act("continue-pick-story-test", "continue");
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) await act("hero-hold", "take", { heroId });
  await act("continue-claim-heroes", "continue");
  for (const step of (session! as CoreSession).state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

  const restart = async () => {
    const autosave = store.getAutosave();
    if (!autosave) throw new Error("No autosave to continue.");
    await boot();
    session.rememberAutosave({ gameId: autosave.gameId, packId: autosave.packId, day: 1 });
    if (!(await session.resumeSession())) throw new Error("The save was not resumed.");
    await enterAgain(session, act);
    await act("continue-saved-game", "continue");
    for (const heroId of HEROES) {
      if (session.state().holdings[heroId] == null) await act("hero-hold", "take", { heroId });
    }
    for (let guard = 0; guard < 20 && session.state().screen === "piece-check"; guard += 1) {
      const open = session.state().offered.filter((o) => o.open);
      const next =
        open.find((o) => o.actionId === "turn-drums") ?? open.find((o) => o.actionId === "confirm");
      if (!next) break;
      await act(next.promptId, next.actionId);
    }
  };
  return { session: () => session, act, restart };
};

const playOf = (game: Game): PlayState => {
  const play = game.session().state().play;
  if (!play) throw new Error("No play state.");
  return play;
};

const openOffers = (game: Game) =>
  game
    .session()
    .state()
    .offered.filter((o) => o.open);

const press = async (game: Game, match: (promptId: string, actionId: string) => boolean) => {
  const found = openOffers(game).find((o) => match(o.promptId, o.actionId));
  if (!found) {
    throw new Error(`No such offer: ${openOffers(game).map((o) => o.promptId)}`);
  }
  await game.act(found.promptId, found.actionId);
};
const pressEnding = (game: Game, suffix: string) => press(game, (id) => id.endsWith(suffix));

/** Rolls and ends turns until `until` holds. */
const playOn = async (game: Game, until: () => boolean) => {
  for (let guard = 0; guard < 600 && !until(); guard += 1) {
    const pick = ["continue", "record", "done", "leave", "end-turn"]
      .map((id) => openOffers(game).find((o) => o.actionId === id))
      .find((found) => found !== undefined);
    if (pick) await game.act(pick.promptId, pick.actionId);
    else await settle(game.session());
  }
  if (!until()) throw new Error(`Never got there: ${openOffers(game).map((o) => o.promptId)}`);
};

const canEnter = (game: Game, spaceId: string) =>
  openOffers(game).some((o) => o.actionId === "enter" && o.promptId.split("--")[2] === spaceId);

/** The first group stands on `spaceId` from the next turn on, enters it and picks Quest. */
const toQuest = async (game: Game, spaceId: string) => {
  const group = playOf(game).groups[0];
  if (!group) throw new Error("No group.");
  group.spaceId = spaceId;
  await playOn(game, () => canEnter(game, spaceId));
  await press(game, (_, actionId) => actionId === "enter");
  await pressEnding(game, "--pick--quest");
};

const battleOf = (game: Game) => projectShellView(game.session().state()).table?.battle ?? null;
const questOf = (game: Game) =>
  projectShellView(game.session().state()).table?.building?.quest ?? null;

const winBattle = async (game: Game) => {
  await pressEnding(game, "--r0--fight");
  for (const heroId of HEROES) await pressEnding(game, `battle-act--${heroId}--r1--attack`);
  await settle(game.session());
};

const MARKERS = "~test-event:none~test-battle:wounds=1+rolls=w+step=no";

describe("C4/04 EV-04 the pack's Ambush won by Fight", () => {
  it("survives a restart in the battle, and the win finishes the quest with its reward", async () => {
    const game = await hostGame(`c404-ambush${MARKERS}`);
    await toQuest(game, "N-muted-forest");
    expect(questOf(game)?.options.map((o) => [o.optionId, o.fight === true])).toEqual([
      ["fight", true],
      ["pay-the-toll", false],
    ]);
    await pressEnding(game, "--qopt--fight");
    expect(battleOf(game)?.foe.level).toBe(1);

    await game.restart();
    expect(battleOf(game)?.foe).toMatchObject({ level: 1, wounds: 1 });
    expect(ensureQuests(playOf(game)).done).toEqual([]);

    await winBattle(game);
    await playOn(game, () => ensureQuests(playOf(game)).done.includes("ambush"));
    expect(battleOf(game)).toBeNull();
    expect(ensureQuests(playOf(game)).done).toEqual(["ambush"]);
  });
});

describe("C4/14 EV-02 a quest battle inside a village", () => {
  it("takes the board from the village's picture, and gives it back after", async () => {
    const game = await hostGame(`c414-village${MARKERS}`);
    await game.session().applyTestSeed("~test-quest:N-egans-end=ambush");
    await toQuest(game, "N-egans-end");
    expect(projectShellView(game.session().state()).place?.building).toBe("village");

    await pressEnding(game, "--qopt--fight");
    expect(battleOf(game)).not.toBeNull();
    expect(projectShellView(game.session().state()).place).toBeNull();

    await winBattle(game);
    await playOn(game, () => battleOf(game) === null);
    expect(projectShellView(game.session().state()).place?.building).toBe("village");
  });
});

describe("C4/04 EV-05 The Last Stand", () => {
  it("is a level-3 battle in chapter 3", async () => {
    const game = await hostGame("c404-stand~test-event:none");
    // Chapters 1 and 2 are won by marking their quests done; the day's end closes each.
    for (const [quests, next] of [
      [["herald", "ambush"], 2],
      [["barrow", "shrine"], 3],
    ] as const) {
      ensureQuests(playOf(game)).done.push(...quests);
      await playOn(game, () => tryChapters(playOf(game))?.current === next);
    }
    await toQuest(game, "W-the-grass-sea");
    await pressEnding(game, "--qopt--hold-the-gate");
    expect(battleOf(game)?.foe.level).toBe(3);
  });
});

/** The quest's step and its voice, as the board is sent them (#463). */
const questVoice = (game: Game) => {
  const quest = questOf(game);
  return quest
    ? { phase: quest.phase, optionId: quest.optionId, voice: quest.voice ?? null }
    : null;
};

/** The board says the line ended (D7); the host then ends the step's wait. */
const lineEnded = async (game: Game, lineId: string) => {
  game.session().narrationEnded(lineId);
  await game.session().whenIdle();
};

/** Chapters 1 and 2 won by marking their quests done; the day's end closes each. */
const toChapterThree = async (game: Game) => {
  for (const [quests, next] of [
    [["herald", "ambush"], 2],
    [["barrow", "shrine"], 3],
  ] as const) {
    ensureQuests(playOf(game)).done.push(...quests);
    await playOn(game, () => tryChapters(playOf(game))?.current === next);
  }
};

describe("#463 the battle-option quests' voiced lines (C3/14 EV-13, EV-14)", () => {
  it("ambush.fight-won: the won Fight's rewards step speaks its line and moves on only at its end", async () => {
    const game = await hostGame(`c463-ambush${MARKERS}`);
    await toQuest(game, "N-muted-forest");
    // The Ambush's opening has no voice: only its result line is packed.
    expect(questVoice(game)).toEqual({ phase: "choose", optionId: null, voice: null });
    await pressEnding(game, "--qopt--fight");
    await winBattle(game);
    const line = "ambush.fight-won~vo-01";
    expect(questVoice(game)).toEqual({
      phase: "rewards",
      optionId: "fight",
      voice: { lineId: line, waits: true },
    });
    // The host's timer never runs for a step with a line: it is still there.
    await settle(game.session());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(questVoice(game)?.phase).toBe("rewards");
    await lineEnded(game, "another.line~vo-01");
    expect(questVoice(game)?.phase).toBe("rewards");
    await lineEnded(game, line);
    expect(questVoice(game)).toMatchObject({ phase: "end", voice: null });
  });

  it("The Last Stand: its opening speaks while the choice is open, and the won line on rewards", async () => {
    const game = await hostGame(`c463-stand${MARKERS}`);
    await toChapterThree(game);
    await toQuest(game, "W-the-grass-sea");
    expect(questVoice(game)).toEqual({
      phase: "choose",
      optionId: null,
      voice: { lineId: "last-stand.opening~vo-01", waits: false },
    });
    await pressEnding(game, "--qopt--hold-the-gate");
    await winBattle(game);
    expect(questVoice(game)).toEqual({
      phase: "rewards",
      optionId: "hold-the-gate",
      voice: { lineId: "last-stand.fight-won~vo-01", waits: true },
    });
    await lineEnded(game, "last-stand.fight-won~vo-01");
    expect(questVoice(game)?.phase).not.toBe("rewards");
  });

  it("The Lock: its opening speaks while the choice is open, and Walk away's line holds its step", async () => {
    const game = await hostGame(`c463-lock${MARKERS}`);
    await toChapterThree(game);
    await toQuest(game, "S-howling-desert");
    expect(questVoice(game)).toEqual({
      phase: "choose",
      optionId: null,
      voice: { lineId: "lock.opening~vo-01", waits: false },
    });
    await pressEnding(game, "--qopt--walk-away");
    expect(questVoice(game)).toEqual({
      phase: "rewards",
      optionId: "walk-away",
      voice: { lineId: "lock.walked-away~vo-01", waits: true },
    });
    await lineEnded(game, "lock.walked-away~vo-01");
    expect(questOf(game)).toBeNull();
    expect(ensureQuests(playOf(game)).done).not.toContain("lock");
  });
});
