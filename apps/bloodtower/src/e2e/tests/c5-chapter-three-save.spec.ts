import { type Browser, expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { projectGameRecords } from "../../server/events/gameStats.ts";
import { createEventStore } from "../../server/events/store.ts";
import {
  type AcceptanceHost,
  enterWithoutTower,
  enterWithoutTowerKeepSound,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  setSoundAndKeep,
  startAcceptanceHost,
  type WaitClock,
} from "./support/acceptance.ts";
import { act, betweenTurnButtons, deviceMain, holdsFor, pressBetween } from "./support/device.ts";

/**
 * C5/04 EV-05 (DEC-675): a game saved at chapter 3 won under the C4 end resumes into the finale,
 * not the C4 end. This build cannot reach that save by play, so the fixture is made from a real
 * save: chapter 3 stamped won, then rewritten to what the C4 build held there (the full plan with
 * its end switch, and no Tower unlocked or won).
 */

const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SEED = "c504-ev05~test-event:none";
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;

type Chapters = {
  current: number;
  stage?: string;
  towerUnlocked?: boolean;
  towerWon?: boolean;
  plan: { chapters: unknown[] } & Record<string, unknown>;
};

const openPages = async (browser: Browser, session: AcceptanceHost) => {
  const padContext = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const boardContext = await browser.newContext({
    baseURL: session.baseURL,
    viewport: BOARD_SIZE,
  });
  const pad = await padContext.newPage();
  const board = await boardContext.newPage();
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  const close = async () => {
    await padContext.close();
    await boardContext.close();
    await session.host.close();
  };
  return { pad, board, close };
};

const startGame = async (pad: Page) => {
  await enterWithoutTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  const size = pad.locator('button[data-setting="party-size"][data-option="n-1"]');
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, ["hero-a"]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
};

/** The chapter beat in the last save written, or undefined before a save holds chapters. */
const savedStage = (databasePath: string): string | undefined => {
  const opened = openDatabase(databasePath);
  try {
    const checkpoint = createEventStore(opened.db).latestCheckpoint();
    if (!checkpoint) return undefined;
    return (JSON.parse(checkpoint.stateJson) as { chapters?: Chapters | null }).chapters?.stage;
  } finally {
    opened.close();
  }
};

/** Applies `markers`, then plays between turns until the running chapter is stamped won. */
const playUntilStamp = async (
  session: AcceptanceHost,
  pad: Page,
  clock: WaitClock,
  markers: string,
) => {
  await session.host.applyTestSeed(markers);
  // The host's own save says the stamp is up, even before the iPad has drawn it.
  const stamped = () => savedStage(session.databasePath) === "stamp";
  for (let guard = 0; guard < 150 && !stamped(); guard += 1) {
    if (await pressBetween(pad)) continue;
    await expect
      .poll(
        async () => {
          const offered = (await betweenTurnButtons(pad).count()) > 0;
          if (offered || stamped()) return true;
          // No await between the look and the advance, so a stamp is never skipped.
          clock.advance(4_000);
          return false;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
  }
  await expect(deviceMain(pad)).toHaveAttribute("data-chapter-stage", "stamp", {
    timeout: 20_000,
  });
};

/** The newest save of the running game, with the chapters it holds. */
const readSave = (databasePath: string) => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const gameId = store.getAutosave()?.gameId;
    const checkpoint = gameId ? store.lastCheckpoint(gameId) : null;
    if (!checkpoint) throw new Error("The host saved no checkpoint.");
    const state = JSON.parse(checkpoint.stateJson) as { chapters?: Chapters | null };
    if (!state.chapters) throw new Error("The checkpoint holds no chapters.");
    return { checkpoint, state, chapters: state.chapters };
  } finally {
    opened.close();
  }
};

/** Rewrites the stamped chapter 3 save as the C4 build wrote it, as the newest checkpoint. */
const writeC4Save = (databasePath: string, plan: Chapters["plan"]) => {
  const { checkpoint, state, chapters } = readSave(databasePath);
  expect(chapters).toMatchObject({ current: 3, stage: "stamp" });
  chapters.plan = { ...plan, c3EndAfterChapter1: false, c4EndAfterChapter3: true };
  chapters.towerUnlocked = false;
  chapters.towerWon = false;
  const opened = openDatabase(databasePath);
  try {
    createEventStore(opened.db).writeCheckpoint({
      ...checkpoint,
      stateJson: JSON.stringify(state),
    });
  } finally {
    opened.close();
  }
};

const gameRecords = (databasePath: string) => {
  const opened = openDatabase(databasePath);
  try {
    return projectGameRecords(createEventStore(opened.db));
  } finally {
    opened.close();
  }
};

test.describe("C5/04 a chapter 3 save from under the C4 end", { tag: "@ipad-only" }, () => {
  test("EV-05: Continue goes into the finale, not the outcome", async ({ browser }, testInfo) => {
    test.setTimeout(360_000);
    const first = await startAcceptanceHost(testInfo, { seed: SEED, fakeWait: true });
    const { databasePath } = first;
    const clock = first.waitClock;
    if (!clock) throw new Error("The host has no fake wait clock.");
    const table = await openPages(browser, first);
    // The whole plan, read before the test finale narrows it to chapter 3.
    let fullPlan: Chapters["plan"];
    try {
      const { pad } = table;
      await startGame(pad);
      for (const quests of ["herald+ambush", "barrow+shrine"]) {
        await passChapterCard(pad, clock);
        await playUntilStamp(first, pad, clock, `~test-quests-done:${quests}`);
        clock.advance(4_000);
        await expect(deviceMain(pad)).toHaveAttribute("data-chapter-stage", "close", {
          timeout: 20_000,
        });
        clock.advance(4_000);
      }
      await passChapterCard(pad, clock);
      fullPlan = readSave(databasePath).chapters.plan;
      expect(fullPlan.chapters).toHaveLength(3);
      // `~test-finale` is only the way to a stamped chapter 3; the rewrite takes its win back.
      await playUntilStamp(first, pad, clock, "~test-quests-done:lock+last-stand~test-finale");
    } finally {
      await table.close();
    }

    writeC4Save(databasePath, fullPlan);

    const second = await startAcceptanceHost(testInfo, {
      databasePath,
      seed: SEED,
      fakeWait: true,
    });
    const again = await openPages(browser, second);
    try {
      const { pad, board } = again;
      await enterWithoutTowerKeepSound(pad);
      await setSoundAndKeep(pad);
      await act(pad, "continue-saved-game", "continue");
      await holdHeroesFromTest(pad, ["hero-a"]);
      await finishPieceCheck(pad);

      // The finale's days: chapter 3 in play, no won beat, no outcome.
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
      await expect(deviceMain(pad)).not.toHaveAttribute("data-chapter-stage", /.+/, {
        timeout: 20_000,
      });
      await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
      // The C4 build's stamp and close would each have ended on this clock, into the outcome.
      second.waitClock?.advance(4_000);
      second.waitClock?.advance(4_000);
      await holdsFor(500, async () => {
        await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play");
        await expect(pad.locator("[data-outcome-stage]")).toHaveCount(0);
      });
      expect(readSave(databasePath).chapters).toMatchObject({
        current: 3,
        stage: "days",
        towerWon: false,
      });
      expect(gameRecords(databasePath)).toEqual([]);
    } finally {
      await again.close();
    }
  });
});
