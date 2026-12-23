import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  type AcceptanceHost,
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actOn, deviceMain, readStatus } from "./support/device.ts";

const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const REACHABLE_JOIN = () => "192.0.2.10";

type Space = { id: string; name: string; building?: string; adjacent: string[] };

const spaces = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../engine/board/spaces.json"), "utf8"),
) as { spaces: Space[] };

const spaceById = new Map(spaces.spaces.map((space) => [space.id, space]));

const offerIds = async (page: Page) =>
  page.locator("main button[data-prompt-id]").evaluateAll((nodes) =>
    nodes
      .map((node) => node.getAttribute("data-prompt-id"))
      .filter((id): id is string => id != null)
      .sort()
      .join("|"),
  );

const marker = async (page: Page) => {
  const now = await readStatus(page);
  return `${now.hero}|${now.space}|${now.inside}|${now.moves}|${now.day}|${await offerIds(page)}`;
};

const settle = async (page: Page, before: string) => {
  await expect.poll(async () => marker(page), { timeout: 15_000 }).not.toBe(before);
};

const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;

/** Done on the three setup steps, which starts the story, then Skip. No walk. */
const finishSetup = async (page: Page) => {
  for (const id of SETUP_IDS) {
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "setup", { timeout: 20_000 });
    await expect(deviceMain(page)).toHaveAttribute("data-setup-step", id);
    if (id === "starting-purse") await act(page, "spin-setup-starting-purse", "spin");
    await act(page, `continue-setup-${id}`, "continue");
  }
  await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
  await act(page, "skip-opening", "skip");
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
  await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
};

const skipTowerToClaim = async (page: Page, joinCode: string) => {
  await installSessionSocketHook(page);
  await page.goto(`/join?code=${joinCode}`);
  await expect(page).toHaveURL(/\/device/);
  await enterWithoutTower(page);
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "pick-story");
  await act(page, `continue-pick-story-${STORY_ID}`, "continue");
  await act(page, "continue-game-settings", "continue");
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "claim-heroes");
};

/** The day's moves show on the TV first; then the first turn starts by itself (#1220). */
const untilFirstTurn = async (page: Page) => {
  await expect.poll(async () => (await readStatus(page)).moves, { timeout: 20_000 }).not.toBeNull();
  await expect(page.locator('button[data-action-id="walk"]').first()).toBeVisible({
    timeout: 20_000,
  });
};

const openTable = async (browser: Browser, testInfo: TestInfo, session: AcceptanceHost) => {
  const viewport = testInfo.project.use.viewport ?? { width: 1280, height: 720 };
  const context = await browser.newContext({
    baseURL: session.baseURL,
    viewport,
    hasTouch: Boolean(testInfo.project.use.hasTouch),
  });
  const board = await context.newPage();
  await board.setViewportSize({ width: 1440, height: 900 });
  const device = await context.newPage();
  await board.goto("/board");
  await skipTowerToClaim(device, session.host.joinCode);
  await holdHeroesFromTest(device, [...HERO_IDS]);
  await act(device, "continue-claim-heroes", "continue");
  await finishSetup(device);
  await untilFirstTurn(device);
  return { context, board, device };
};

const hostFor = (testInfo: TestInfo, seed: string) =>
  startAcceptanceHost(testInfo, { seed, lanHost: REACHABLE_JOIN });

test("CU/05 Back undoes a tap, repeats, and is gone at the turn start (EV-05, EV-09, EV-26)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await hostFor(testInfo, "cu05-back");
  const { context, device } = await openTable(browser, testInfo, session);
  try {
    await device.setViewportSize({ width: 768, height: 1024 });
    const start = await readStatus(device);
    const moves = Number(start.moves);
    expect(moves).toBeGreaterThanOrEqual(2);
    const back = device.locator('button[data-action="back"]');
    // EV-05: nothing to undo at the turn start.
    await expect(back).toBeDisabled();
    const here = spaceById.get(start.space ?? "");
    const first = here?.adjacent[0];
    expect(first).toBeTruthy();
    let before = await marker(device);
    await act(device, `walk--${start.hero}--${first}`, "walk");
    await settle(device, before);
    expect((await readStatus(device)).moves).toBe(String(moves - 1));
    await expect(back).toBeEnabled();
    await device.screenshot({ path: "test-results/cu05/move-map-after-tap.png" });
    // EV-09: End turn sits below the map; scroll it into view and keep that frame too.
    const endTurn = device.locator('button[data-action-id="end-turn"]');
    await endTurn.scrollIntoViewIfNeeded();
    await expect(endTurn).toBeVisible();
    await expect(endTurn).toContainText("End turn");
    await device.screenshot({ path: "test-results/cu05/move-map-end-turn.png" });
    await device.locator('button[data-action-id="walk"]').first().scrollIntoViewIfNeeded();
    await testInfo.attach("move-map-after-tap", {
      body: await device.screenshot(),
      contentType: "image/png",
    });
    before = await marker(device);
    await actOn(device, back);
    await settle(device, before);
    const undone = await readStatus(device);
    expect(undone.space).toBe(start.space);
    expect(undone.moves).toBe(start.moves);
    await expect(back).toBeDisabled();
  } finally {
    await context.close();
    await session.host.close();
  }
});

test("CU/05 Fix my position lives in Game board setup and moves the group for free (EV-07, EV-10)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await hostFor(testInfo, "cu05-fix");
  const { context, device } = await openTable(browser, testInfo, session);
  try {
    await device.setViewportSize({ width: 768, height: 1024 });
    const start = await readStatus(device);
    const target = spaces.spaces.find(
      (space) =>
        space.id !== start.space && !spaceById.get(start.space ?? "")?.adjacent.includes(space.id),
    );
    expect(target).toBeTruthy();
    await device.locator('button[data-action="menu"]').click();
    await device.locator('[data-gear-item="game-board-setup"]').click();
    const panel = device.locator('[data-gear-panel="game-board-setup"]');
    await expect(panel.locator("[data-setup-steps] li").first()).toBeVisible();
    await panel.locator("[data-fix-position-open]").click();
    await expect(panel.locator('[data-copy="fix-position-help"]')).toContainText(
      "It costs no moves and nothing starts.",
    );
    await expect(panel.getByText("Whose group?")).toBeVisible();
    await expect(panel.getByText("Where does it stand?")).toBeVisible();
    await panel.locator("[data-fix-position-space]").selectOption(target?.id ?? "");
    await device.screenshot({ path: "test-results/cu05/fix-position.png" });
    await testInfo.attach("fix-position", {
      body: await device.screenshot(),
      contentType: "image/png",
    });
    await expect(panel.getByText("Set it")).toHaveCount(0);
    await device.getByRole("button", { name: "Done", exact: true }).click();
    await expect.poll(async () => (await readStatus(device)).space).toBe(target?.id);
    expect((await readStatus(device)).moves).toBe(start.moves);
    for (const next of target?.adjacent ?? []) {
      await expect(
        device.locator(`button[data-prompt-id="walk--${start.hero}--${next}"]`),
      ).toHaveCount(1);
    }
  } finally {
    await context.close();
    await session.host.close();
  }
});

test("CU/05 Back still works after a host restart and Continue (EV-21)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const session = await hostFor(testInfo, "cu05-continue");
  const { databasePath } = session;
  const first = await openTable(browser, testInfo, session);
  let start: Awaited<ReturnType<typeof readStatus>>;
  try {
    start = await readStatus(first.device);
    const here = spaceById.get(start.space ?? "");
    const next = here?.adjacent[0];
    expect(next).toBeTruthy();
    const before = await marker(first.device);
    await act(first.device, `walk--${start.hero}--${next}`, "walk");
    await settle(first.device, before);
    expect((await readStatus(first.device)).moves).toBe(String(Number(start.moves) - 1));
  } finally {
    await first.context.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "cu05-continue",
    lanHost: REACHABLE_JOIN,
  });
  const context = await browser.newContext({ baseURL: restarted.baseURL });
  const device = await context.newPage();
  try {
    await installSessionSocketHook(device);
    await device.goto(`/join?code=${restarted.host.joinCode}`);
    await expect(device).toHaveURL(/\/device/);
    await setSoundAndKeep(device);
    await act(device, "continue-saved-game", "continue");
    // Continue seats the saved party on the iPads joined now (CU/16): pick, then play goes on.
    await holdHeroesFromTest(device, [...HERO_IDS]);
    await finishPieceCheck(device);
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
    const back = device.locator('button[data-action="back"]');
    await expect(back).toBeEnabled({ timeout: 20_000 });
    await actOn(device, back);
    await expect
      .poll(async () => (await readStatus(device)).space, { timeout: 15_000 })
      .toBe(start.space);
    expect((await readStatus(device)).moves).toBe(start.moves);
  } finally {
    await context.close();
    await restarted.host.close();
  }
});
