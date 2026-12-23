import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { closeAll, startGame, WAIT_MS } from "./support/battle.ts";

const PICTURE = readFileSync(
  join(import.meta.dirname, "../../../../../packs/fixture/story/assets/place-village.jpg"),
);
const STORY_FILE = "/packs/test/media/story-arrival.jpg";

/**
 * Puts a first arrival with the story's own picture on the board's next view frame. The game itself
 * is left alone: no move is made and nothing is sent back.
 */
const stageFirstArrival = async (board: Page) => {
  await board.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      const frame = typeof message === "string" ? JSON.parse(message) : null;
      const group = frame?.payload?.table?.groups?.[0];
      if (!group || !frame.payload.stage) return socket.send(message);
      const { stage } = frame.payload;
      Object.assign(stage, { beat: "space.arrive", layer: "story", backdrop: STORY_FILE });
      Object.assign(stage.context, { space: group.spaceId, first_visit: true });
      socket.send(JSON.stringify(frame));
    });
  });
};

test(
  "a first arrival shows the story's picture, and the place's own when that is lost (#1260)",
  {
    tag: "@desktop-only",
  },
  async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const game = await startGame(browser, testInfo, { seed: "v4-road~test-event:none" });
    const { board } = game;
    const story = board.locator(`.bt-travel img[src$="${STORY_FILE}"]`);
    const plate = board.locator("[data-travel-plate]");
    try {
      await expect(plate).toBeVisible({ timeout: WAIT_MS });
      const place = await board.locator(".bt-travel img").last().getAttribute("src");
      await stageFirstArrival(board);

      await board.route(`**${STORY_FILE}`, (route) =>
        route.fulfill({ body: PICTURE, contentType: "image/jpeg" }),
      );
      await board.reload();
      await expect(story).toBeVisible({ timeout: WAIT_MS });
      await expect(plate).toBeVisible();
      await expect(board.locator(".bt-travel img")).toHaveCount(1);
      await expect(board.locator('[data-error-code="travel-painting"]')).toHaveCount(0);

      await board.unroute(`**${STORY_FILE}`);
      await board.route(`**${STORY_FILE}`, (route) => route.fulfill({ status: 404 }));
      await board.reload();
      const own = board.locator(`.bt-travel img[src="${place}"]`);
      await expect(own).toBeVisible({ timeout: WAIT_MS });
      await expect
        .poll(() => own.evaluate((img) => (img as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      await expect(story).toHaveCount(0);
      await expect(plate).toBeVisible();
      await expect(board.locator('[data-error-code="travel-painting"]')).toHaveCount(1);
    } finally {
      await closeAll(game);
    }
  },
);
