import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { createEventStore } from "../../server/events/store.ts";
import {
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actByAction, actOn, deviceMain, readStatus } from "./support/device.ts";

const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const HERO_NAMES = ["Halden", "Tilda", "Silas", "Fenn"] as const;
const BOARD_VIEW = { width: 1920, height: 1080 };

const projectViewport = (testInfo: TestInfo) => {
  const viewport = testInfo.project.use.viewport;
  if (viewport && typeof viewport === "object" && "width" in viewport && "height" in viewport) {
    return { width: viewport.width, height: viewport.height };
  }
  return { width: 1280, height: 720 };
};

/** One setup step. A bare Continue also matches the next opening prompt. */
const clickCurrentSetup = async (page: Page) => {
  const screen = await deviceMain(page).getAttribute("data-screen");
  if (screen === "setup") {
    // The starting-purse step asks for its Spin before Continue (CU/15).
    const spin = page.locator('button[data-action-id="spin"]');
    if ((await spin.count()) > 0) await actOn(page, spin);
    await actOn(
      page,
      page.locator('button[data-prompt-id^="continue-setup-"][data-action-id="continue"]'),
    );
  }
};

/** The setup steps, one press at a time, until the play screen is on the iPad. */
const throughSetupToPlay = async (page: Page) => {
  for (let guard = 0; guard < 12; guard += 1) {
    await expect
      .poll(async () => deviceMain(page).getAttribute("data-screen"), { timeout: 30_000 })
      .toMatch(/^(setup|play)$/);
    if ((await deviceMain(page).getAttribute("data-screen")) === "play") return;
    await clickCurrentSetup(page);
  }
  throw new Error("Did not reach play.");
};

/** W5 grey-stair moments sit on the play screen before the move band. */
const passOpening = async (device: Page, board: Page) => {
  await expect(board.locator("main")).toHaveAttribute("data-moment", "grey-stair.01");
  await expect(board.locator("main")).toHaveAttribute("data-board-layer", "move");
  await expect(board.locator("[data-band]")).toHaveCount(0);
  await act(device, "skip-opening", "skip");
  await expect(board.locator("main")).not.toHaveAttribute("data-moment", /.+/);
};

const checkpointSeed = (databasePath: string): string => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const autosave = store.getAutosave();
    if (!autosave) throw new Error("No autosave.");
    const checkpoint = store.lastCheckpoint(autosave.gameId);
    if (!checkpoint) throw new Error("No checkpoint.");
    return checkpoint.seed;
  } finally {
    opened.close();
  }
};

const openPair = async (
  browser: Browser,
  testInfo: TestInfo,
  baseURL: string,
  reducedMotion?: "reduce",
) => {
  const boardContext = await browser.newContext({
    baseURL,
    viewport: BOARD_VIEW,
    reducedMotion,
  });
  const deviceContext = await browser.newContext({
    baseURL,
    viewport: projectViewport(testInfo),
    hasTouch: Boolean(testInfo.project.use.hasTouch),
  });
  const board = await boardContext.newPage();
  const device = await deviceContext.newPage();
  return { boardContext, deviceContext, board, device };
};

test("W6 waiting line honours reduced motion", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w6-motion" });
  const { boardContext, deviceContext, board, device } = await openPair(
    browser,
    testInfo,
    session.baseURL,
    "reduce",
  );
  try {
    await board.goto("/board");
    await installSessionSocketHook(device);
    await device.goto(`/join?code=${session.host.joinCode}`);
    await enterWithoutTower(device);
    await act(device, `continue-pick-story-${STORY_ID}`, "continue");
    await act(device, "continue-game-settings", "continue");
    await holdHeroesFromTest(device, [...HERO_IDS]);
    await act(device, "continue-claim-heroes", "continue");
    await throughSetupToPlay(device);
    await passOpening(device, board);
    await expect(board.locator("[data-waiting]")).toBeVisible();
    await expect(board.locator("[data-waiting]")).toHaveText(/is choosing/);
    const pulse = await board.locator("[data-waiting]").evaluate((node) => {
      return getComputedStyle(node).animationName;
    });
    expect(pulse).toBe("none");
  } finally {
    await boardContext.close();
    await deviceContext.close();
    await session.host.close();
  }
});

test("W6 continue keeps the place still, then the move layer after Leave", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w6-continue" });
  const { databasePath } = session;
  const first = await openPair(browser, testInfo, session.baseURL);
  let snapshot: Awaited<ReturnType<typeof readStatus>> | null = null;
  let still = "";
  try {
    await first.board.goto("/board");
    await installSessionSocketHook(first.device);
    await first.device.goto(`/join?code=${session.host.joinCode}`);
    await enterWithoutTower(first.device);
    await act(first.device, `continue-pick-story-${STORY_ID}`, "continue");
    await act(first.device, "continue-game-settings", "continue");
    await holdHeroesFromTest(first.device, [...HERO_IDS]);
    await act(first.device, "continue-claim-heroes", "continue");
    await throughSetupToPlay(first.device);
    await passOpening(first.device, first.board);
    const roll = first.device.locator('button[data-prompt-id*="roll-done"]');
    const enter = first.device.locator('button[data-action-id="enter"]');
    await expect
      .poll(
        async () => {
          if ((await roll.count()) > 0) return "roll";
          if ((await enter.count()) > 0) return "enter";
          return "";
        },
        { timeout: 20_000 },
      )
      .not.toBe("");
    if ((await roll.count()) > 0) {
      await actOn(first.device, roll);
      await expect(enter).toBeVisible({ timeout: 20_000 });
    }
    const beforeEnter = await readStatus(first.device);
    await actByAction(first.device, "enter");
    // The first building's hint holds the iPad's screen for its 4 s (CU/09): wait past it.
    await expect
      .poll(async () => (await readStatus(first.device)).inside, { timeout: 20_000 })
      .toBe("true");
    snapshot = await readStatus(first.device);
    expect(snapshot.moves).toBe(beforeEnter.moves);
    still = (await first.board.locator("[data-still]").getAttribute("data-still")) ?? "";
    expect(still).toBe(`place.${snapshot.building}`);
    expect(checkpointSeed(databasePath)).toBe("w6-continue");
    expect(session.tower.sent().filter((item) => item.type === "connect")).toHaveLength(0);
  } finally {
    await first.boardContext.close();
    await first.deviceContext.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "w6-continue",
  });
  const second = await openPair(browser, testInfo, restarted.baseURL);
  let outside: Awaited<ReturnType<typeof readStatus>> | null = null;
  try {
    await second.board.goto("/board");
    await installSessionSocketHook(second.device);
    await second.device.goto(`/join?code=${restarted.host.joinCode}`);
    await setSoundAndKeep(second.device);
    await act(second.device, "continue-saved-game", "continue");
    await holdHeroesFromTest(second.device, [...HERO_IDS]);
    await finishPieceCheck(second.device);
    await expect(deviceMain(second.device)).toHaveAttribute("data-screen", "play");
    await expect(second.board.locator("main")).toHaveAttribute("data-board-layer", "place");
    await expect(second.board.locator("[data-still]")).toHaveAttribute("data-still", still);
    const restored = await readStatus(second.device);
    expect(restored.inside).toBe("true");
    expect(restored.moves).toBe(snapshot?.moves);
    expect(restored.day).toBe(snapshot?.day);
    expect(restored.building).toBe(snapshot?.building);
    for (const name of HERO_NAMES) {
      await expect(second.device.locator("[data-roster]")).toContainText(name);
    }
    expect(checkpointSeed(databasePath)).toBe("w6-continue");
    expect(restarted.tower.sent().filter((item) => item.type === "connect")).toHaveLength(0);
    await expect(deviceMain(second.device)).not.toHaveAttribute("data-screen", "pause");
    await actByAction(second.device, "leave");
    await expect
      .poll(async () => (await readStatus(second.device)).inside, { timeout: 20_000 })
      .toBe("false");
    await expect(second.board.locator("main")).toHaveAttribute("data-board-layer", "move");
    await expect(second.board.locator("[data-chapter]")).toHaveText("The Ruined Keep");
    outside = await readStatus(second.device);
  } finally {
    await second.boardContext.close();
    await second.deviceContext.close();
    await restarted.host.close();
  }

  const again = await startAcceptanceHost(testInfo, { databasePath, seed: "w6-continue" });
  const third = await openPair(browser, testInfo, again.baseURL);
  try {
    await third.board.goto("/board");
    await installSessionSocketHook(third.device);
    await third.device.goto(`/join?code=${again.host.joinCode}`);
    await setSoundAndKeep(third.device);
    await act(third.device, "continue-saved-game", "continue");
    await holdHeroesFromTest(third.device, [...HERO_IDS]);
    await finishPieceCheck(third.device);
    await expect(deviceMain(third.device)).toHaveAttribute("data-screen", "play");
    await expect(third.board.locator("main")).toHaveAttribute("data-board-layer", "move");
    await expect(third.board.locator("[data-still]")).toHaveCount(0);
    await expect(third.board.locator("[data-band]")).toBeVisible();
    const restored = await readStatus(third.device);
    expect(restored.inside).toBe("false");
    expect(restored.space).toBe(outside?.space);
    await expect(third.device.locator("[data-roster]")).toContainText(outside?.spaceName ?? "");
  } finally {
    await third.boardContext.close();
    await third.deviceContext.close();
    await again.host.close();
  }
});
