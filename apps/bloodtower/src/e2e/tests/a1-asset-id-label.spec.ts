import { expect, type Page, test } from "@playwright/test";
import { OPENING_HOLD_MS } from "../../protocols/opening.ts";
import {
  enterWithoutTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actByAction, actOn, untilScreen } from "./support/device.ts";
import { copyToE2eArtifacts } from "./support/e2e-artifacts.ts";

/**
 * A1-07 (D46): with the web UI built with SHOW_ASSET_IDS=1 the board labels the Keeper line id and
 * the place still id. The flag is fixed at build time (static export), so this spec needs a flagged
 * build: `SHOW_ASSET_IDS=1 pnpm build` in the web part first. Without it the spec is skipped.
 */
const FLAGGED_BUILD = process.env.SHOW_ASSET_IDS === "1";
const BOARD_VIEW = { width: 1920, height: 1080 };
/** The board's outer padding at 1920x1080: clamp(1rem, 2.2vw, 2.25rem) and clamp(0.8rem, 1.6vh, 1.6rem). */
const SAFE_X = 36;
const SAFE_Y = 17.28;

const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const OPENING_IDS = ["grey-stair.01", "grey-stair.02", "grey-stair.03", "grey-stair.04"] as const;

type Box = { x: number; y: number; width: number; height: number };
const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const assertLabel = async (board: Page, text: string, others: string[]) => {
  const label = board.locator("[data-asset-id-label]");
  await expect(label).toHaveCount(1);
  await expect(label).toHaveText(text);
  const box = await label.boundingBox();
  if (!box) throw new Error("label has no box");
  expect(box.x).toBeGreaterThanOrEqual(SAFE_X - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(BOARD_VIEW.height - SAFE_Y + 1);
  expect(box.x + box.width).toBeLessThan(BOARD_VIEW.width / 2);
  expect(box.y).toBeGreaterThan(BOARD_VIEW.height / 2);
  const size = Number.parseFloat(await label.evaluate((n) => getComputedStyle(n).fontSize));
  expect(size).toBeGreaterThanOrEqual(14);
  expect(size).toBeLessThanOrEqual(16);
  expect(await label.evaluate((n) => getComputedStyle(n).position)).toBe("fixed");
  for (const selector of others) {
    const nodes = board.locator(selector);
    for (let i = 0; i < (await nodes.count()); i++) {
      const other = await nodes.nth(i).boundingBox();
      if (other)
        expect(intersects(box, other), `${selector} #${i} ${JSON.stringify({ box, other })}`).toBe(
          false,
        );
    }
  }
};

test(
  "A1-07 the board labels the Keeper line and the place still, and the iPad never does",
  { tag: "@desktop-only" },
  async ({ browser }, testInfo) => {
    test.skip(!FLAGGED_BUILD, "needs a web build made with SHOW_ASSET_IDS=1");
    test.setTimeout(240_000);
    const session = await startAcceptanceHost(testInfo, {
      seed: "a1-asset-id",
      fakeWait: true,
    });
    const boardContext = await browser.newContext({
      baseURL: session.baseURL,
      viewport: BOARD_VIEW,
    });
    const deviceContext = await browser.newContext({
      baseURL: session.baseURL,
      viewport: { width: 820, height: 1180 },
      hasTouch: true,
    });
    try {
      const board = await boardContext.newPage();
      const device = await deviceContext.newPage();
      await board.goto("/board");
      await installSessionSocketHook(device);
      await device.goto(`/join?code=${session.host.joinCode}`);
      await enterWithoutTower(device);
      await act(device, "continue-pick-story-test", "continue");
      await act(device, "continue-game-settings", "continue");
      await holdHeroesFromTest(device, [...HERO_IDS]);
      await act(device, "continue-claim-heroes", "continue");

      const main = device.locator("main.bt-device");
      // Setup steps and Begin, one acked press at a time, until the play screen.
      for (let guard = 0; guard < 12; guard += 1) {
        await expect
          .poll(() => main.getAttribute("data-screen"), { timeout: 30_000 })
          .toMatch(/^(setup|begin|play)$/);
        const screen = await main.getAttribute("data-screen");
        if (screen === "play") break;
        if (screen === "setup") {
          // The starting-purse step asks for its Spin before Continue (CU/15).
          const spin = device.locator('button[data-action-id="spin"]');
          if ((await spin.count()) > 0) await actOn(device, spin);
          await actOn(
            device,
            device.locator('button[data-prompt-id^="continue-setup-"][data-action-id="continue"]'),
          );
        } else {
        }
      }
      await untilScreen(device, "play");

      for (const id of OPENING_IDS) {
        await expect(board.locator("main")).toHaveAttribute("data-moment", id);
        if (id === "grey-stair.03") {
          await expect(board.locator('[data-talking-avatar="keeper"]')).toBeVisible();
          await assertLabel(board, "ts-keeper-001", [
            "[data-board-caption]",
            "[data-caption-toggle]",
          ]);
          await expect(device.locator("[data-asset-id-label]")).toHaveCount(0);
          const shot = testInfo.outputPath("a1-07-board-asset-id-1920x1080.png");
          await board.screenshot({ path: shot });
          copyToE2eArtifacts(testInfo, shot, "a1-07-board-asset-id-1920x1080.png");
        } else {
          await expect(board.locator("[data-asset-id-label]")).toHaveCount(0);
        }
        session.waitClock?.advance(OPENING_HOLD_MS[id]);
      }

      const roll = device.locator('button[data-prompt-id*="roll-done"]');
      const enter = device.locator('button[data-action-id="enter"]');
      await expect
        .poll(async () => ((await roll.count()) > 0 || (await enter.count()) > 0 ? "ready" : ""), {
          timeout: 20_000,
        })
        .toBe("ready");
      if ((await roll.count()) > 0) {
        await actOn(device, roll);
        await expect(enter).toBeVisible({ timeout: 20_000 });
      }
      await actByAction(device, "enter");
      await expect(board.locator("main")).toHaveAttribute("data-board-layer", "place");
      const stillId = await board.locator("[data-still]").getAttribute("data-still");
      expect(stillId).toMatch(/^place\./u);
      await assertLabel(board, stillId ?? "", ["[data-board-caption]", "[data-place] figcaption"]);
      await expect(device.locator("[data-asset-id-label]")).toHaveCount(0);
    } finally {
      await boardContext.close();
      await deviceContext.close();
      await session.host.close();
    }
  },
);
