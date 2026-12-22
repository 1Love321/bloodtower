import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { neighborsOf } from "../../engine/loops/chapter/board.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import {
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { grantWakeLock, quitToSession } from "./support/battle.ts";
import { capturePair } from "./support/capturePair.ts";
import { act, actByAction, actOn, deviceMain, pressBetween, readStatus } from "./support/device.ts";
import { walkTo } from "./support/walk.ts";

/**
 * #1192: The Ruined Keep from a fresh game to the first dungeon and back, by normal play only. The
 * seed carries no `~test-` marker: nobody is placed, no event is switched off and no roll is set.
 * One hero walks by the move map to the Herald and the Ambush, fights, opens chapter 2, goes down
 * into the Barrow, is quit and continued there, and comes back up with everything kept. No Tower.
 */

const SEED = "route-1192-a";
const HERO = "hero-a";
const FOREST = "N-muted-forest";
const VILLAGE = "N-egans-end";
const BARROW = "E-utars-barrows";
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const WAIT_MS = 20_000;
/** Of 12: fit enough to pick a fight. */
const FIT_HP = 10;

type Clock = { advance: (ms: number) => void } | null;
type Host = Awaited<ReturnType<typeof startAcceptanceHost>>;

const nextStep = (from: string, to: string): string => {
  const first = new Map<string, string>([[from, from]]);
  const queue = [from];
  for (const here of queue) {
    for (const { id } of neighborsOf(PROVING_GROUNDS_PLAY.board, here)) {
      if (first.has(id)) continue;
      first.set(id, here === from ? id : (first.get(here) as string));
      queue.push(id);
    }
  }
  const step = first.get(to);
  if (!step) throw new Error(`No road from ${from} to ${to}.`);
  return step;
};

const enabled = (pad: Page, prompt: string) =>
  deviceMain(pad).locator(`button[data-prompt-id*="${prompt}"]:not([disabled])`).first();
const shown = async (pad: Page, prompt: string) => (await enabled(pad, prompt).count()) > 0;
const lead = (board: Page, questId: string) => board.locator(`[data-lead="${questId}"]`);

/**
 * Presses what the table would press now, a fight's Attack included; false when it can only wait.
 * On the road a foe is not what this hero came for, so they retreat wherever the game offers it.
 */
const pressOne = async (pad: Page, onRoad: boolean): Promise<boolean> => {
  const stand = onRoad ? ["--retreat", "--fight"] : ["--fight"];
  for (const prompt of [...stand, "--attack", "event-choice", "--qhero--", "--next"]) {
    if (!(await shown(pad, prompt))) continue;
    const around = prompt === "event-choice" && (await shown(pad, "go-around"));
    await actOn(pad, enabled(pad, around ? "go-around" : prompt));
    return true;
  }
  if (await pad.locator('main.bt-device button[data-action-id="leave"]:enabled').count()) {
    await actByAction(pad, "leave");
    return true;
  }
  return pressBetween(pad);
};

/** Plays on until `ready`: a press when one is offered, else the wait clock, as a beat runs out. */
const playOn = (pad: Page, clock: Clock, ready: () => Promise<boolean>, onRoad = false) =>
  expect
    .poll(
      async () => {
        if (await ready()) return true;
        if (await pad.getByRole("button", { name: "Play again" }).count())
          throw new Error("The game ended before the route did.");
        if (!(await pressOne(pad, onRoad))) clock?.advance(2_000);
        return false;
      },
      { timeout: 120_000, intervals: [50] },
    )
    .toBe(true);

/** Walks, day after day, until the party can enter `target` with a move to spend there. */
const travelTo = (pad: Page, clock: Clock, target: string) =>
  playOn(
    pad,
    clock,
    async () => {
      const walks = pad.locator('main.bt-device button[data-action-id="walk"]:enabled');
      const { space, moves } = await readStatus(pad);
      if (space === target)
        return (
          Number(moves) >= 1 &&
          (await pad.locator('main.bt-device button[data-action-id="enter"]:enabled').count()) > 0
        );
      if (!space || (await walks.count()) === 0) return false;
      await walkTo(pad, nextStep(space, target));
      return false;
    },
    true,
  );

const openQuest = async (pad: Page) => {
  await actByAction(pad, "enter");
  await actOn(pad, enabled(pad, "pick--quest"));
};

const heroHp = async (board: Page): Promise<number> => {
  const hp = /HP\s*(\d+)\/\d+/.exec(await board.locator("main").innerText())?.[1];
  if (!hp) throw new Error("The TV shows no hit points.");
  return Number(hp);
};

/** What a table does before it goes looking for trouble: rests in the village tavern until fit. */
const restUp = async (pad: Page, board: Page, clock: Clock) => {
  for (let visit = 0; (await heroHp(board)) < FIT_HP; visit += 1) {
    expect(visit).toBeLessThan(8);
    await travelTo(pad, clock, VILLAGE);
    await actByAction(pad, "enter");
    await actOn(pad, enabled(pad, "--pick--rest"));
    const moves = deviceMain(pad).locator('button[data-prompt-id*="--moves--"]:enabled');
    await expect(moves.first()).toBeVisible({ timeout: WAIT_MS });
    await actOn(pad, moves.last());
    await expect(board.getByText("You rest and recover.").first()).toBeVisible();
    await playOn(
      pad,
      clock,
      async () => (await board.locator("[data-travel-plate]").count()) > 0,
      true,
    );
  }
};

const openTable = async (browser: import("@playwright/test").Browser, session: Host) => {
  const context = await browser.newContext({
    baseURL: session.baseURL,
    viewport: { width: 768, height: 1024 },
    hasTouch: true,
  });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize({ width: 1920, height: 1080 });
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  return { context, pad, board };
};

const startStory = async (pad: Page, clock: Clock) => {
  await enterWithoutTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  const solo = pad.locator('button[data-setting="party-size"][data-option="n-1"]');
  await solo.click();
  await expect(solo).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, [HERO]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: WAIT_MS });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await passChapterCard(pad, clock);
  await actByAction(pad, "continue");
};

const pair = (testInfo: TestInfo, pairId: string, board: Page, pad: Page) =>
  capturePair(testInfo, { board, pads: [pad], pairId });

test.describe("The Ruined Keep, from the Herald to the Barrow", { tag: "@ipad-only" }, () => {
  test("#1192: a fresh game reaches the Tomb by normal play, survives Continue and returns", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const first = await startAcceptanceHost(testInfo, { seed: SEED, fakeWait: true });
    const { context, pad, board } = await openTable(browser, first);
    let rooms = 0;
    let gold = "";
    try {
      const clock = first.waitClock;
      await startStory(pad, clock);

      // Purpose: the TV names both quests, where they are and how far, wherever the story starts.
      const away = / · (here|\d+ spaces? away)$/;
      await expect(lead(board, "ambush")).toContainText("Muted Forest", { timeout: WAIT_MS });
      await expect(lead(board, "ambush")).toContainText(away);
      await expect(lead(board, "herald")).toContainText("Egan’s End");
      await expect(lead(board, "herald")).toContainText(away);
      await pair(testInfo, "route-1-road", board, pad);

      // The Herald: the village says somebody waits, and the job is taken.
      await travelTo(pad, clock, VILLAGE);
      await expect(board.locator('[data-travel-sign="here"]')).toBeVisible();
      await openQuest(pad);
      await expect(board.locator('[data-quest-scene="herald"]')).toBeVisible();
      await actOn(pad, enabled(pad, "--qopt--take-the-job"));
      await playOn(
        pad,
        clock,
        async () =>
          (await lead(board, "herald").count()) === 0 &&
          (await lead(board, "ambush").count()) === 1,
      );

      // The Ambush, by the sword, until it is won. The attack is on the TV before the iPad asks.
      for (let fought = 1; (await lead(board, "ambush").count()) > 0; fought += 1) {
        expect(fought).toBeLessThan(6);
        await restUp(pad, board, clock);
        await travelTo(pad, clock, FOREST);
        await openQuest(pad);
        await actOn(pad, enabled(pad, "--qopt--fight"));
        await actOn(pad, enabled(pad, "battle-choose"));
        await expect(enabled(pad, "--attack")).toBeVisible({ timeout: WAIT_MS });
        await expect(board.locator("[data-battle-attack] [data-attack-name]")).toBeVisible();
        await expect(board.locator("[data-attack-consequence]")).toContainText("If you lose, ");
        if (fought === 1) await pair(testInfo, "route-2-attack", board, pad);
        await playOn(
          pad,
          clock,
          async () =>
            (await board.locator("[data-battle-scene], [data-quest-scene]").count()) === 0 &&
            (await board.locator("[data-travel-plate], [data-chapter-beat]").count()) > 0,
        );
      }

      // Chapter 2 opens with the day, and the Barrow is on the Board.
      await playOn(pad, clock, async () => (await lead(board, "barrow").count()) > 0);
      await restUp(pad, board, clock);
      await travelTo(pad, clock, BARROW);
      await expect(pad.locator('main.bt-device button[data-action-id="enter"]')).toContainText(
        "The Barrow",
      );
      await pair(testInfo, "route-3-barrow", board, pad);
      await openQuest(pad);

      // Down: the way in is told once, before a door is picked.
      await expect(board.locator('[data-tomb="barrow"]')).toBeVisible({ timeout: WAIT_MS });
      await expect(board.locator('[data-tomb-line="descent"]')).toBeVisible();
      await pair(testInfo, "route-4-descent", board, pad);
      await actOn(pad, enabled(pad, "--guard--"));
      await playOn(
        pad,
        clock,
        async () =>
          (await board.locator('[data-tomb-state="corridors"]').count()) > 0 ||
          (await board.locator("[data-tomb]").count()) === 0,
      );
      // A fall puts the party back on the road; either way the rooms found stay found.
      if ((await board.locator("[data-tomb]").count()) === 0) {
        await travelTo(pad, clock, BARROW);
        await openQuest(pad);
      }
      await expect(board.locator('[data-tomb-state="corridors"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      rooms = await board.locator("[data-room]").count();
      expect(rooms).toBeGreaterThan(1);
      gold = (await board.locator("[data-purse]").first().getAttribute("data-purse")) ?? "";
      await quitToSession(pad);
    } finally {
      await context.close();
      await first.host.close();
    }

    const second = await startAcceptanceHost(testInfo, {
      seed: SEED,
      databasePath: first.databasePath,
      fakeWait: true,
    });
    const back = await openTable(browser, second);
    try {
      const { pad, board } = back;
      await act(pad, "continue-saved-game", "continue");
      await holdHeroesFromTest(pad, [HERO]);
      await finishPieceCheck(pad);
      await expect(board.locator('[data-tomb-state="corridors"]')).toBeVisible({
        timeout: 30_000,
      });
      await expect(board.locator("[data-room]")).toHaveCount(rooms);
      await pair(testInfo, "route-5-continued", board, pad);

      // Back up: the same space, the same purse, and the Barrow still waiting there.
      await actOn(pad, enabled(pad, "--leave"));
      await expect(board.locator("[data-tomb]")).toHaveCount(0, { timeout: WAIT_MS });
      await playOn(
        pad,
        second.waitClock,
        async () => (await board.locator("[data-travel-plate]").count()) > 0,
      );
      await expect(board.locator("[data-travel]")).toHaveAttribute("data-travel", BARROW);
      await expect(lead(board, "barrow")).toHaveAttribute("data-lead-spaces", "0");
      await expect(board.locator("[data-purse]").first()).toHaveAttribute("data-purse", gold);
      await pair(testInfo, "route-6-return", board, pad);
    } finally {
      await back.context.close();
      await second.host.close();
    }
  });
});
