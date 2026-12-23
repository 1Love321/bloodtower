import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { projectGameRecords } from "../../server/events/gameStats.ts";
import { createEventStore } from "../../server/events/store.ts";
import {
  enterWithoutTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import {
  act,
  actByAction,
  actOn,
  betweenTurnButtons,
  deviceMain,
  pressBetween,
  readStatus,
  untilScreen,
} from "./support/device.ts";
import { walkTo } from "./support/walk.ts";

/**
 * F1/04 EV-09 (DEC-641, DEC-951, DEC-948, DEC-949): a real Ruined Keep game, one hero, won through
 * normal play. The seed carries no `~test-` marker except `~test-event:none` (no night events).
 * Hero A starts at the Arisilon citadel (N-radiant-mountains); Muted Forest is next to it and
 * Egan's End is a few steps on. The spec walks by the move map, whatever the day's moves are, and
 * presses what a table presses between turns.
 */

const SEED = "f104-e2e-1~test-event:none";
const HERO = "hero-a";
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const START = "N-radiant-mountains";
const FOREST = "N-muted-forest";
const VILLAGE = "N-egans-end";
// Options by option id (DEC-949), so pack copy edits don't break this spec.
const TOLL = "--qopt--pay-the-toll";
const PAY = "--qopt--ask-pay-first";
const LEAVE = "--qleave";

type Space = { id: string; adjacent: string[] };
const spaces = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../engine/board/spaces.json"), "utf8"),
) as { spaces: Space[] };

/** The shortest path of space ids from `from` to `to`, `from` left out. */
const pathTo = (from: string, to: string): string[] => {
  const byId = new Map(spaces.spaces.map((space) => [space.id, space]));
  const before = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const here = queue.shift() as string;
    if (here === to) break;
    for (const next of byId.get(here)?.adjacent ?? []) {
      if (before.has(next)) continue;
      before.set(next, here);
      queue.push(next);
    }
  }
  const path: string[] = [];
  for (let at = to; at !== from; at = before.get(at) as string) path.unshift(at);
  return path;
};

type WaitTicker = { advance: (ms: number) => void };

/** Ends the quest's rewards step and its end hook (the wait clock), until the building menu is back. */
const endQuestSteps = async (pad: Page, waitClock: { advance: (ms: number) => void } | null) => {
  const menu = deviceMain(pad).locator('[data-building="menu"]');
  for (const expected of ["result", "result"]) {
    await expect(deviceMain(pad).locator(`[data-building="${expected}"]`)).toBeVisible();
    // The step ends on the host's wait clock; its next view follows the advance.
    const { seq } = await readStatus(pad);
    waitClock?.advance(5_000);
    await untilScreen(pad, "play", { afterSeq: seq ?? 0 });
  }
  await expect(menu).toBeVisible();
};

/**
 * Advances the host's wait clock until `ready` holds. Each poll advances it, so a step the clock
 * ends and a view the clock brings are both waited for, with no fixed sleep.
 */
const advanceUntil = (waitClock: WaitTicker | null, ready: () => Promise<boolean>) =>
  expect
    .poll(
      async () => {
        // Look first, then move the clock: an advance past a step would skip it.
        if (await ready()) return true;
        waitClock?.advance(5_000);
        return false;
      },
      { timeout: 20_000 },
    )
    .toBe(true);

const options = (pad: Page) => deviceMain(pad).locator("[data-building-option]");
const labelsOf = async (pad: Page) => {
  await expect(options(pad).first()).toBeVisible({ timeout: 20_000 });
  return (await options(pad).allInnerTexts()).map((text) => text.split("\n")[0]?.trim() ?? "");
};
const idsOf = async (pad: Page) => {
  await expect(options(pad).first()).toBeVisible({ timeout: 20_000 });
  const ids = await options(pad).evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-prompt-id") ?? ""),
  );
  return ids.map((id) => id.match(/--(qopt--.+|qleave)$/)?.[0] ?? id);
};
const optionById = (pad: Page, suffix: string) =>
  deviceMain(pad).locator(`[data-building-option][data-prompt-id$="${suffix}"]`);
const optionByLabel = (pad: Page, label: string) =>
  options(pad).filter({ hasText: new RegExp(`^${label}`) });

const startGame = async (pad: Page, board: Page, waitClock: WaitTicker | null) => {
  await enterWithoutTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  const size = pad.locator(
    `button[data-setting="party-size"][data-option="n-1"][data-action="set"]`,
  );
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, [HERO]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await passChapterCard(pad, waitClock);
  await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
  // The day's moves have had their time on the TV: a group is acting (#1220).
  await expect(board.locator("[data-waiting]")).toHaveText(/is choosing/, { timeout: 20_000 });
};

/** Walks by the move map, day after day, until Enter shows at `target`. */
const walkToEnter = async (pad: Page, target: string, waitClock: WaitTicker | null) => {
  const enter = pad.locator('button[data-action-id="enter"]');
  const walks = pad.locator('button[data-action-id="walk"]:enabled');
  for (let guard = 0; guard < 120; guard += 1) {
    // Quest costs 1 move: a landing with none left waits for the next turn at the same space.
    const { space: at, moves } = await readStatus(pad);
    if (at === target && (await enter.count()) > 0 && Number(moves) >= 1) return;
    if (at && at !== target) {
      const step = pathTo(at, target)[0];
      const walk = pad.locator(`button[data-prompt-id$="--${step}"][data-action-id="walk"]`);
      if ((await walk.count()) > 0) {
        await walkTo(pad, step as string);
        continue;
      }
    }
    if (!(await pressBetween(pad))) {
      await advanceUntil(
        waitClock,
        async () => (await betweenTurnButtons(pad).count()) > 0 || (await walks.count()) > 0,
      );
    }
  }
  throw new Error(`Never reached Enter at ${target}.`);
};

const gameRecords = (databasePath: string) => {
  const opened = openDatabase(databasePath);
  try {
    return projectGameRecords(createEventStore(opened.db));
  } finally {
    opened.close();
  }
};

test.describe("F1/04 chapter 1 won through Enter on the wild marker", { tag: "@ipad-only" }, () => {
  test("EV-09: Muted Forest and Egan's End, both quests, the day ends, chapter 2 opens", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    // C3/14: a finished quest shows its rewards and end-hook steps before the menu; each ends on the
    // host's wait clock, which the test advances (`endQuestSteps`).
    const { host, baseURL, databasePath, waitClock } = await startAcceptanceHost(testInfo, {
      seed: SEED,
      fakeWait: true,
    });
    const context = await browser.newContext({ baseURL, ...PORTRAIT });
    const pad = await context.newPage();
    const board = await context.newPage();
    await board.setViewportSize(BOARD_SIZE);
    await board.goto("/board");
    await installSessionSocketHook(pad);
    try {
      expect(SEED.replace("~test-event:none", "")).not.toMatch(/~test-/);
      expect(pathTo(START, FOREST)).toHaveLength(1);
      await pad.goto(`/join?code=${host.joinCode}`);
      await startGame(pad, board, waitClock);

      // Muted Forest: the wild marker holds the Ambush.
      await walkToEnter(pad, FOREST, waitClock);
      // The label is "Enter"; the button carries a leading icon glyph in its text.
      await expect(pad.locator('button[data-action-id="enter"]').first()).toHaveText(
        /Enter\s*The Ambush$/,
      );
      await actByAction(pad, "enter");
      await expect(deviceMain(pad).locator("section[data-building]")).toBeVisible({
        timeout: 20_000,
      });
      await expect(deviceMain(pad).locator("[data-building-title]")).toHaveText("Muted Forest");
      // The rows are Quest, then Leave; Leave is the panel's own button, not a building option.
      expect(await labelsOf(pad)).toEqual(["Quest"]);
      await expect(pad.locator('button[data-action-id="leave"]')).toBeEnabled();
      const quest = optionByLabel(pad, "Quest");
      await expect(quest).toBeEnabled();
      await expect(quest).toContainText("1 move");
      await actOn(pad, quest);
      await expect(deviceMain(pad).locator('[data-building="quest"]')).toBeVisible();
      // Fight is on from C4/04, first among the pack's options.
      expect(await idsOf(pad)).toEqual(["--qopt--fight", TOLL, LEAVE]);
      await actOn(pad, optionById(pad, TOLL));
      await endQuestSteps(pad, waitClock);
      await expect(optionByLabel(pad, "Quest")).toHaveCount(0);
      await actByAction(pad, "leave");
      await expect(deviceMain(pad).locator("section[data-building]")).toHaveCount(0, {
        timeout: 20_000,
      });

      // Egan's End: the Herald.
      await walkToEnter(pad, VILLAGE, waitClock);
      await actByAction(pad, "enter");
      await expect(deviceMain(pad).locator("section[data-building]")).toBeVisible({
        timeout: 20_000,
      });
      expect((await labelsOf(pad))[0]).toBe("Quest");
      await actOn(pad, optionByLabel(pad, "Quest"));
      await actOn(pad, optionById(pad, PAY));
      await endQuestSteps(pad, waitClock);
      await actByAction(pad, "leave");

      // Play on to the day's end: chapter 1 is won and stamped, and the game goes on (C5/04).
      const stage = () => deviceMain(pad).getAttribute("data-chapter-stage", { timeout: 5_000 });
      const stamped = async () => (await stage()) === "stamp";
      for (let guard = 0; guard < 200; guard += 1) {
        if (await stamped()) break;
        if (!(await pressBetween(pad))) {
          await advanceUntil(
            waitClock,
            async () => (await stamped()) || (await betweenTurnButtons(pad).count()) > 0,
          );
        }
      }
      await expect(deviceMain(pad)).toHaveAttribute("data-chapter-stage", "stamp");
      waitClock?.advance(4_000);
      await expect(deviceMain(pad)).toHaveAttribute("data-chapter-stage", "close", {
        timeout: 20_000,
      });
      waitClock?.advance(4_000);
      // Chapter 2's card, on the iPad and the board: no outcome, no session screen, no record.
      await expect(board.locator('[data-chapter-beat="card"][data-chapter="2"]')).toBeVisible({
        timeout: 20_000,
      });
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play");
      expect(gameRecords(databasePath)).toEqual([]);
    } finally {
      await context.close();
      await host.close();
    }
  });
});
