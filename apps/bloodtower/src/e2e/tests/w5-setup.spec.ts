import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { OPENING_HOLD_MS } from "../../protocols/opening.ts";
import {
  enterWithoutTower,
  finishTonight,
  gateControls,
  holdHeroesFromTest,
  installSessionSocketHook,
  releaseTogether,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, deviceMain } from "./support/device.ts";

const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const OPENING_IDS = ["grey-stair.01", "grey-stair.02", "grey-stair.03", "grey-stair.04"] as const;

const LABELS: Record<(typeof SETUP_IDS)[number], string> = {
  "seals-and-skulls": "Place the seals on the tower and load the skulls into the chute.",
  "place-heroes": "Stand each hero on their start building.",
  "starting-purse": "Starting purse",
};

const PACK_ROOT = join(import.meta.dirname, "../../../../../packs/fixture/story");
const STAND_IN = /hero\.webp|dialog-frame|place\.(village|bazaar|citadel|sanctuary)/;

/** The setup press that starts the story. */
const LAST_DONE = "continue-setup-starting-purse";

const boardMain = (page: Page) => page.locator("main.bt-board");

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

const claimAndEnterSetup = async (page: Page) => {
  await holdHeroesFromTest(page, [...HERO_IDS]);
  await act(page, "continue-claim-heroes", "continue");
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "setup");
  await expect(deviceMain(page)).toHaveAttribute("data-setup-step", "seals-and-skulls");
};

const openBoard = async (browser: import("@playwright/test").Browser, baseURL: string) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
  const board = await context.newPage();
  await board.goto("/board");
  return { context, board };
};

const audiosPaused = async (page: Page) =>
  page
    .locator("audio")
    .evaluateAll((nodes) => nodes.every((node) => (node as HTMLAudioElement).paused));

const imageSrcs = async (page: Page) =>
  page.locator("img").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("src") ?? ""));

/** Sidecar plus the still it names. Absent until the Illusionist lands the files. */
const panningReady = (momentId: string): boolean => {
  const sidecar = join(PACK_ROOT, "camera", `${momentId}.json`);
  if (!existsSync(sidecar)) return false;
  const track = JSON.parse(readFileSync(sidecar, "utf8")) as { still?: string };
  if (!track.still || !/\.(png|jpe?g|webp)$/i.test(track.still)) return false;
  return existsSync(join(PACK_ROOT, "assets", track.still));
};

const motionReady = () =>
  existsSync(join(PACK_ROOT, "assets", "grey-stair-04.png")) &&
  existsSync(join(PACK_ROOT, "assets", "grey-stair-04-glow.png"));

const assertNoStandIn = async (page: Page) => {
  for (const src of await imageSrcs(page)) expect(src).not.toMatch(STAND_IN);
};

const assertUnavailableStill = async (board: Page) => {
  const still = board.locator('[data-still-state="unavailable"]');
  await expect(still).toBeVisible({ timeout: 15_000 });
  await expect(still.locator("[data-board-caption]")).not.toHaveText("");
  await assertNoStandIn(board);
};

test("W5 claim Continue lands on seals, and Back returns", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-first-step" });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);
    await expect(device.getByRole("button", { name: "Done" })).toBeVisible();
    await expect(deviceMain(device)).toContainText(LABELS["seals-and-skulls"]);
    await expect(device.locator("main img")).toHaveCount(0);

    await act(device, "back-setup-seals-and-skulls", "back");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "claim-heroes");
    await act(device, "continue-claim-heroes", "continue");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "setup");
    await expect(deviceMain(device)).toHaveAttribute("data-setup-step", "seals-and-skulls");
  } finally {
    await context.close();
    await session.host.close();
  }
});

test("W5 setup steps stay in order on the iPad and the Story board", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-steps" });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  const { context: boardContext, board } = await openBoard(browser, session.baseURL);
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);

    for (const [index, id] of SETUP_IDS.entries()) {
      await expect(deviceMain(device)).toHaveAttribute("data-setup-step", id);
      await expect(deviceMain(device)).toContainText(LABELS[id]);
      await expect(device.locator("[data-setup-step]")).toHaveCount(1);
      await expect(device.locator("main img")).toHaveCount(0);
      // Only the last step's press starts the story, and it says so (#1186).
      if (id !== "starting-purse")
        await expect(device.getByRole("button", { name: "Begin the story" })).toHaveCount(0);

      await expect(boardMain(board)).toHaveAttribute("data-board-mode", "startup");
      await expect(boardMain(board)).toHaveAttribute("data-screen", "setup");
      await expect(boardMain(board)).toHaveAttribute("data-setup-step", id);
      await expect(board.locator("[data-setup-step]")).toHaveCount(1);
      await expect(board.locator("[data-setup-progress]")).toHaveText(`Step ${index + 1} of 3`);
      await expect(board.locator('[data-startup-panel="setup"]')).toContainText(LABELS[id]);
      await expect(board.locator("main button")).toHaveCount(0);
      await expect(board.locator("[data-hero-place]")).toHaveCount(0);
      await expect(board.locator("[data-roster], [data-kingdom]")).toHaveCount(0);
      await assertNoStandIn(board);

      if (index < SETUP_IDS.length - 1) {
        if (id === "starting-purse") await act(device, "spin-setup-starting-purse", "spin");
        await act(device, `continue-setup-${id}`, "continue");
      }
    }

    await act(device, "back-setup-starting-purse", "back");
    await expect(deviceMain(device)).toHaveAttribute("data-setup-step", "place-heroes");
    await expect(board.locator("[data-setup-progress]")).toHaveText("Step 2 of 3");
    expect(session.tower.sent()).toEqual([]);
  } finally {
    await boardContext.close();
    await context.close();
    await session.host.close();
  }
});

test("W5 the last setup press names the story it starts, and starts it", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-begin", fakeWait: true });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  const { context: boardContext, board } = await openBoard(browser, session.baseURL);
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);
    await act(device, "continue-setup-seals-and-skulls", "continue");
    await act(device, "continue-setup-place-heroes", "continue");
    await act(device, "spin-setup-starting-purse", "spin");
    await device.getByRole("button", { name: "Begin the story" }).click();
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "play");
    await expect(boardMain(board)).toHaveAttribute("data-moment", "grey-stair.01");
    await expect(device.getByRole("heading", { level: 1 })).toHaveText("The story begins");
    await expect(device.locator("[data-opening]")).toHaveText("Look up. The story is on the TV.");
    await expect(device.getByRole("button", { name: "Skip story" })).toBeEnabled();
    expect(session.tower.sent()).toEqual([]);
  } finally {
    await boardContext.close();
    await context.close();
    await session.host.close();
  }
});

test("W5 two iPads pressing the last Done together open one grey-stair.01", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-two-begin" });
  const contextA = await browser.newContext({ baseURL: session.baseURL });
  const contextB = await browser.newContext({ baseURL: session.baseURL });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const gateA = await gateControls(pageA);
  const gateB = await gateControls(pageB);
  const { context: boardContext, board } = await openBoard(browser, session.baseURL);
  try {
    await skipTowerToClaim(pageA, session.host.joinCode);
    await installSessionSocketHook(pageB);
    await pageB.goto(`/join?code=${session.host.joinCode}`);
    await expect(deviceMain(pageB)).toHaveAttribute("data-screen", "claim-heroes");
    await holdHeroesFromTest(pageA, [...HERO_IDS]);
    await act(pageA, "continue-claim-heroes", "continue");
    await act(pageA, "continue-setup-seals-and-skulls", "continue");
    await act(pageA, "continue-setup-place-heroes", "continue");
    await act(pageA, "spin-setup-starting-purse", "spin");
    await expect(pageA.locator(`button[data-prompt-id="${LAST_DONE}"]`)).toBeEnabled();
    await expect(pageB.locator(`button[data-prompt-id="${LAST_DONE}"]`)).toBeEnabled();

    gateA.hold();
    gateB.hold();
    // Both presses wait at the gate until released together, so no ack comes yet: plain clicks.
    await pageA.locator(`button[data-prompt-id="${LAST_DONE}"]`).click();
    await pageB.locator(`button[data-prompt-id="${LAST_DONE}"]`).click();
    await gateA.held(1);
    await gateB.held(1);
    expect(releaseTogether(gateA, gateB)).toBe(2);

    await expect
      .poll(() => session.host.loadRun().presses.filter((press) => press.promptId === LAST_DONE))
      .toHaveLength(2);
    const presses = session.host.loadRun().presses.filter((press) => press.promptId === LAST_DONE);
    expect(presses.filter((press) => press.winner)).toHaveLength(1);

    await expect(boardMain(board)).toHaveAttribute("data-moment", "grey-stair.01");
    for (const page of [pageA, pageB]) {
      await expect(page.locator(`button[data-prompt-id="${LAST_DONE}"]:enabled`)).toHaveCount(0);
      await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
      await expect(page.locator('button[data-action-id="enter"]')).toHaveCount(0);
      await expect(page.locator("main img")).toHaveCount(0);
    }
    expect(session.tower.sent()).toEqual([]);
  } finally {
    await boardContext.close();
    await contextA.close();
    await contextB.close();
    await session.host.close();
  }
});

test("W5 the opening plays its four moments by itself before any walk", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-opening", fakeWait: true });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  const { context: boardContext, board } = await openBoard(browser, session.baseURL);
  const keeperUrls: string[] = [];
  board.on("response", (response) => {
    if (response.url().includes("/avatars/keeper/") && response.ok())
      keeperUrls.push(response.url());
  });
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);
    for (const id of SETUP_IDS) {
      if (id === "starting-purse") await act(device, "spin-setup-starting-purse", "spin");
      await act(device, `continue-setup-${id}`, "continue");
    }

    for (const id of OPENING_IDS) {
      await expect(boardMain(board)).toHaveAttribute("data-moment", id);
      await expect(board.locator('[data-moment="grey-stair.door-choice"]')).toHaveCount(0);
      await expect(device.locator('button[data-action-id="walk"]')).toHaveCount(0);
      await expect(device.locator('button[data-action-id="enter"]')).toHaveCount(0);
      await expect(device.locator("main img")).toHaveCount(0);
      await expect(device.locator('button[data-prompt-id="skip-opening"]')).toBeEnabled();
      expect(await audiosPaused(device)).toBe(true);

      if (id === "grey-stair.01" || id === "grey-stair.02") {
        if (panningReady(id)) {
          const image = board.locator(`[data-camera-still] img[data-camera-track="${id}"]`);
          await expect(image).toBeVisible({ timeout: 15_000 });
          await assertNoStandIn(board);
          const first = await image.evaluate((node) => (node as HTMLElement).style.transform);
          await expect
            .poll(() => image.evaluate((node) => (node as HTMLElement).style.transform), {
              timeout: 5_000,
            })
            .not.toBe(first);
          await board.emulateMedia({ reducedMotion: "reduce" });
          await expect(image).toHaveAttribute("data-camera-reduced", "true");
          const held = await image.evaluate((node) => (node as HTMLElement).style.transform);
          // Reduced motion holds the camera: the transform stays put across a run of frames.
          await board.evaluate(
            () =>
              new Promise<void>((resolve) => {
                let frames = 0;
                const tick = () => (++frames >= 30 ? resolve() : requestAnimationFrame(tick));
                requestAnimationFrame(tick);
              }),
          );
          expect(await image.evaluate((node) => (node as HTMLElement).style.transform)).toBe(held);
          await board.emulateMedia({ reducedMotion: "no-preference" });
        } else {
          await assertUnavailableStill(board);
          await expect(board.locator("[data-camera-still]")).toHaveCount(0);
        }
      }

      if (id === "grey-stair.03") {
        await expect(board.locator("[data-keeper-plate]")).toHaveCount(1);
        await expect(board.locator("[data-board-caption]").first()).not.toHaveText("");
        await expect.poll(() => keeperUrls.length).toBeGreaterThan(0);
        expect(keeperUrls.every((url) => url.includes("/avatars/keeper/"))).toBe(true);
      }

      if (id === "grey-stair.04") {
        if (motionReady()) {
          const glow = board.locator("[data-motion-still] [data-motion-glow]");
          await expect(glow).toBeVisible({ timeout: 15_000 });
          await expect
            .poll(() => glow.evaluate((node) => getComputedStyle(node).animationName))
            .toBe("bt-motion-flicker");
          const paint = await glow.evaluate((node) => getComputedStyle(node).backgroundImage);
          expect(paint).toContain("grey-stair-04-glow");
          expect(paint).not.toMatch(/window-mask|\/landing\//);
          await board.emulateMedia({ reducedMotion: "reduce" });
          await expect
            .poll(() => glow.evaluate((node) => getComputedStyle(node).animationName))
            .toBe("none");
          await board.emulateMedia({ reducedMotion: "no-preference" });
        } else {
          await assertUnavailableStill(board);
          await expect(board.locator("[data-motion-still], [data-motion-glow]")).toHaveCount(0);
        }
      }

      session.waitClock?.advance(OPENING_HOLD_MS[id]);
    }

    await expect(boardMain(board)).not.toHaveAttribute("data-moment", /.+/);
    await expect(device.locator('button[data-action-id="walk"]')).toHaveCount(0);
    await expect(board.locator("[data-roster], [data-kingdom], [data-hero-place]")).toHaveCount(0);
    // The chapter's own card runs on the same clock, and the day opens after it.
    await expect
      .poll(async () => {
        session.waitClock?.advance(5_000);
        return device.locator("[data-alone='true']").count();
      })
      .toBe(4);
    await expect(device.locator("[data-kingdom='Arisilon (N)']")).toContainText(
      "Radiant Mountains",
    );
    await expect(device.locator("[data-kingdom='Brynthia (E)']")).toContainText("Inner Kinghills");
    await expect(device.locator("[data-kingdom='Durnin (S)']")).toContainText("Howling Desert");
    await expect(device.locator("[data-kingdom='Zenon (W)']")).toContainText("Hissing Groves");
    await expect(board.locator("[data-band] [data-moves]")).toHaveText(/unavailable/);
    await expect(board.locator("[data-chapter]")).toHaveText("The Ruined Keep");
    expect(session.tower.sent()).toEqual([]);
  } finally {
    await boardContext.close();
    await context.close();
    await session.host.close();
  }
});

test("W5 a restart during setup does not skip an undone setup step", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-restart-setup" });
  const { databasePath } = session;
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);
    await act(device, "continue-setup-seals-and-skulls", "continue");
    await expect(deviceMain(device)).toHaveAttribute("data-setup-step", "place-heroes");
    expect(session.tower.sent()).toEqual([]);
  } finally {
    await context.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "w5-restart-setup",
  });
  const context2 = await browser.newContext({ baseURL: restarted.baseURL });
  const page = await context2.newPage();
  const { context: boardContext, board } = await openBoard(browser, restarted.baseURL);
  try {
    await installSessionSocketHook(page);
    await page.goto(`/join?code=${restarted.host.joinCode}`);
    // The restart keeps the pre-play session (W4) and tonight's tower choice, so there is no
    // Enter: the kept Done on seals-and-skulls resumes on the next undone step, place-heroes.
    // Not on the story, not on a walk.
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "setup");
    await expect(deviceMain(page)).toHaveAttribute("data-setup-step", "place-heroes");
    await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
    await expect(boardMain(board)).toHaveAttribute("data-screen", "setup");
    await expect(boardMain(board)).not.toHaveAttribute("data-moment", /.+/);
    await act(page, "continue-setup-place-heroes", "continue");
    await expect(deviceMain(page)).toHaveAttribute("data-setup-step", "starting-purse");
    await act(page, "spin-setup-starting-purse", "spin");
    await act(page, "continue-setup-starting-purse", "continue");
    await expect(boardMain(board)).toHaveAttribute("data-moment", "grey-stair.01");
    expect(restarted.tower.sent().filter((item) => item.type === "connect")).toHaveLength(0);
  } finally {
    await boardContext.close();
    await context2.close();
    await restarted.host.close();
  }
});

test("W5 a restart on grey-stair.02 reloads that moment and offers no walk", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, {
    seed: "w5-restart-opening",
    fakeWait: true,
  });
  const { databasePath } = session;
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  const { context: boardContext, board } = await openBoard(browser, session.baseURL);
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);
    for (const id of SETUP_IDS) {
      if (id === "starting-purse") await act(device, "spin-setup-starting-purse", "spin");
      await act(device, `continue-setup-${id}`, "continue");
    }
    await expect(boardMain(board)).toHaveAttribute("data-moment", "grey-stair.01");
    session.waitClock?.advance(OPENING_HOLD_MS["grey-stair.01"]);
    await expect(boardMain(board)).toHaveAttribute("data-moment", "grey-stair.02");
    await expect(device.locator('button[data-action-id="walk"]')).toHaveCount(0);
  } finally {
    await boardContext.close();
    await context.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "w5-restart-opening",
    fakeWait: true,
  });
  const context2 = await browser.newContext({ baseURL: restarted.baseURL });
  const page = await context2.newPage();
  const reopened = await openBoard(browser, restarted.baseURL);
  try {
    await installSessionSocketHook(page);
    await page.goto(`/join?code=${restarted.host.joinCode}`);
    await setSoundAndKeep(page);
    await act(page, "continue-saved-game", "continue");
    await holdHeroesFromTest(page, [...HERO_IDS]);
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "play");
    await expect(reopened.board.locator("main")).toHaveAttribute("data-moment", "grey-stair.02");
    await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
    await expect(page.locator('button[data-action-id="enter"]')).toHaveCount(0);
    await expect(page.locator('button[data-prompt-id="skip-opening"]')).toBeEnabled();
    await expect(page.locator("main img")).toHaveCount(0);
    expect(restarted.tower.sent()).toEqual([]);
  } finally {
    await reopened.context.close();
    await context2.close();
    await restarted.host.close();
  }
});

test("W5 quit on grey-stair.01 ends the session without a tower command", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "w5-quit-opening", fakeWait: true });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  const { context: boardContext, board } = await openBoard(browser, session.baseURL);
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await claimAndEnterSetup(device);
    for (const id of SETUP_IDS) {
      if (id === "starting-purse") await act(device, "spin-setup-starting-purse", "spin");
      await act(device, `continue-setup-${id}`, "continue");
    }
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "play");
    await expect(boardMain(board)).toHaveAttribute("data-moment", "grey-stair.01");
    await expect(device.locator('button[data-action-id="walk"]')).toHaveCount(0);

    await device.locator('[data-action="menu"]').click();
    await act(device, "menu-quit", "quit-story");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "session");
    await finishTonight(device);
    await expect(boardMain(board)).toHaveAttribute("data-screen", "session-over");
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);
  } finally {
    await boardContext.close();
    await context.close();
    await session.host.close();
  }
});
