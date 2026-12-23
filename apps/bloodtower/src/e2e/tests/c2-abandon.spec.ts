import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";
import {
  enterWithoutTowerKeepSound,
  holdHeroesFromTest,
  installSessionSocketHook,
  setSoundAndKeep,
  startAcceptanceHost,
  waitForBoardAnimationsSettled,
} from "./support/acceptance.ts";
import { act, deviceMain } from "./support/device.ts";
import { copyToE2eArtifacts } from "./support/e2e-artifacts.ts";

// #1255: Abandon game ends a game for good from the Menu, after one confirm, and it stays gone.
const BOARD = { width: 1920, height: 1080 } as const;
const IPAD = { width: 768, height: 1024 } as const;
const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;

const boardMain = (page: Page) => page.locator("main.bt-board");

const openBoard = async (browser: Browser, baseURL: string) => {
  const context = await browser.newContext({ baseURL, viewport: BOARD });
  const page = await context.newPage();
  await page.goto("/board");
  return { context, page };
};

const openPad = async (browser: Browser, baseURL: string, joinCode: string) => {
  const context = await browser.newContext({ baseURL, viewport: IPAD, hasTouch: true });
  const page = await context.newPage();
  await installSessionSocketHook(page);
  await page.goto(`/join?code=${joinCode}`);
  await expect(page).toHaveURL(/\/device/);
  return { context, page };
};

const shot = async (page: Page, name: string, testInfo: TestInfo) => {
  if ((await boardMain(page).count()) > 0) await waitForBoardAnimationsSettled(page);
  const dest = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path: dest, fullPage: false });
  copyToE2eArtifacts(testInfo, dest, `${name}.png`);
};

const playToDay = async (pad: Page) => {
  await act(pad, `continue-pick-story-${STORY_ID}`, "continue");
  await act(pad, "continue-game-settings", "continue");
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "claim-heroes");
  await holdHeroesFromTest(pad, [...HERO_IDS]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
};

test("Abandon game: asks first, ends the game, and Continue is gone also after a restart", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const seed = "c2-abandon";
  const session = await startAcceptanceHost(testInfo, { seed });
  const { databasePath } = session;
  const contexts: BrowserContext[] = [];
  try {
    const board = await openBoard(browser, session.baseURL);
    contexts.push(board.context);
    const pad = await openPad(browser, session.baseURL, session.host.joinCode);
    contexts.push(pad.context);
    await enterWithoutTowerKeepSound(pad.page);
    await setSoundAndKeep(pad.page);
    await playToDay(pad.page);

    const dismissWake = pad.page.locator('[data-action="dismiss-wake-notice"]');
    if ((await dismissWake.count()) > 0) await dismissWake.click();
    await pad.page.locator('[data-action="menu"]').click();
    await pad.page.locator('button[data-gear-item="abandon-game"]').click();
    // One confirm: Back keeps the game going.
    await expect(pad.page.getByText("Are you sure?")).toBeVisible();
    await shot(pad.page, "abandon-confirm-ipad", testInfo);
    await pad.page.getByRole("dialog").getByRole("button", { name: "Back" }).click();
    await expect(deviceMain(pad.page)).toHaveAttribute("data-screen", "play");
    await expect(pad.page.locator("[data-abandon-confirm]")).toHaveCount(0);

    await pad.page.locator('button[data-gear-item="abandon-game"]').click();
    await pad.page.locator("[data-abandon-confirm]").click();
    await expect(deviceMain(pad.page)).toHaveAttribute("data-screen", "session", {
      timeout: 20_000,
    });
    await expect(pad.page.locator('button[data-prompt-id="continue-saved-game"]')).toHaveCount(0);
    await expect(boardMain(board.page)).toHaveAttribute("data-screen", "session");
    await shot(pad.page, "abandoned-ipad", testInfo);
    await shot(board.page, "abandoned-tv", testInfo);
  } finally {
    for (const context of contexts.splice(0)) await context.close().catch(() => undefined);
    await session.host.close();
  }

  // After a restart the night begins with the Board and the Tower; nothing to Continue.
  const restarted = await startAcceptanceHost(testInfo, { databasePath, seed });
  try {
    const board = await openBoard(browser, restarted.baseURL);
    contexts.push(board.context);
    const pad = await openPad(browser, restarted.baseURL, restarted.host.joinCode);
    contexts.push(pad.context);
    await enterWithoutTowerKeepSound(pad.page);
    await expect(pad.page.locator('button[data-prompt-id="continue-saved-game"]')).toHaveCount(0);
    await expect(boardMain(board.page).getByText("Continue", { exact: true })).toHaveCount(0);
    expect(restarted.tower.sent()).toEqual([]);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await restarted.host.close();
  }
});
