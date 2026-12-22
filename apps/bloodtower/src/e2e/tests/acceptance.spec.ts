import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { readRun } from "../../server/scripts/timingReport.ts";
import { DEVICE_TOKEN_KEY } from "../../web/lib/session.ts";
import {
  captureFrames,
  enterWithTower,
  finishPieceCheck,
  finishTonight,
  gateControls,
  holdHeroesFromTest,
  installSessionSocketHook,
  releaseTogether,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actOn, deviceMain, pressOpen, untilButtonOrGoal } from "./support/device.ts";

const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;

const readDayNumber = async (page: Page): Promise<number | null> => {
  const text = await deviceMain(page).locator("p").first().textContent();
  const match = text?.match(/Day (\d+)/);
  return match ? Number(match[1]) : null;
};

/** Autoplay presses until the device shows the given day number (inclusive). */
const playUntilDay = async (page: Page, targetDay: number) => {
  await holdHeroesFromTest(page, [...HERO_IDS]);
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const day = await readDayNumber(page);
    if (day !== null && day >= targetDay) return;
    const screen = await deviceMain(page).getAttribute("data-screen");
    if (screen === "pause") {
      await holdHeroesFromTest(page, [...HERO_IDS]);
    }
    const pressed = await pressOpen(page, {
      prefer: ["continue", "record", "end-turn", "leave", "enter"],
    });
    // Nothing to press yet: wait for a button (the day check above is the goal).
    if (!pressed) await untilButtonOrGoal(page, async () => false);
  }
  throw new Error(`Timed out before reaching day ${targetDay}`);
};

const waitForPlayScreen = async (page: Page) => {
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "play", { timeout: 60_000 });
};

const walkFullSetup = async (page: Page, joinCode: string, board?: Page) => {
  await installSessionSocketHook(page);
  await page.goto(`/join?code=${joinCode}`);
  await expect(page).toHaveURL(/\/device/, { timeout: 30_000 });
  await enterWithTower(page);
  await act(page, `continue-pick-story-${STORY_ID}`, "continue");
  await act(page, "continue-game-settings", "continue");
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "claim-heroes", {
    timeout: 15_000,
  });
  await holdHeroesFromTest(page, [...HERO_IDS]);
  if (board) {
    const main = board.locator("main.bt-board");
    await expect(main).toHaveAttribute("data-screen", "claim-heroes", { timeout: 10_000 });
    await expect(main).toHaveAttribute("data-board-mode", "startup");
    await expect(main.locator('[data-illusionist-asset="dialog-frame"]')).toHaveCount(1);
    await expect(main.locator("[data-claim-count]")).toHaveText("4 of 4 picked");
    for (const [id, label] of [
      ["hero-a", "Halden"],
      ["hero-b", "Tilda"],
      ["hero-c", "Silas"],
      ["hero-d", "Fenn"],
    ] as const) {
      const row = main.locator(`[data-hero="${id}"]`);
      await expect(row).toHaveAttribute("data-held", "true");
      await expect(row.getByText(label, { exact: true })).toBeVisible();
      await expect(row.getByText("Picked", { exact: true })).toBeVisible();
    }
    await expect(main.getByText("Unclaimed", { exact: true })).toHaveCount(0);
    await expect(main.getByText(/— held|— waiting/)).toHaveCount(0);
    await expect(main.locator("[data-status-strip]")).toHaveCount(0);
    await expect(main.locator("[data-next-prompt]")).toBeVisible();
  }
  await expect(
    page.locator(
      'button[data-prompt-id="continue-claim-heroes"][data-action-id="continue"]:not([disabled])',
    ),
  ).toBeEnabled({ timeout: 15_000 });
  await act(page, "continue-claim-heroes", "continue");

  // Wait until each step is the one on screen. Reading the attribute and clicking
  // immediately can still see the previous step after Done, then miss that button.
  const setupIds = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
  for (const id of setupIds) {
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "setup", { timeout: 20_000 });
    await expect(deviceMain(page)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(page, "spin-setup-starting-purse", "spin");
    await act(page, `continue-setup-${id}`, "continue");
  }
  await holdHeroesFromTest(page, [...HERO_IDS]);
  await waitForPlayScreen(page);
};

test("core: board is display-only and a device walks setup to play", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const session = await startAcceptanceHost(testInfo);
  const { baseURL, host } = session;
  const context = await browser.newContext({ baseURL });
  const board = await context.newPage();
  const device = await context.newPage();
  try {
    await board.goto("/board");
    await expect(board.locator("main.bt-board")).toBeVisible();
    await expect(board.getByText(new RegExp(host.joinCode))).toBeVisible();
    await expect(board.locator("main :is(button, input, textarea, select)")).toHaveCount(0);

    await walkFullSetup(device, host.joinCode, board);
  } finally {
    await context.close();
    await session.host.close();
  }
});

test("quit from pause lands on session; continue resumes after host restart", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const session = await startAcceptanceHost(testInfo, { seed: "e2e-seed" });
  const { baseURL, host, tower, databasePath } = session;
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  try {
    await walkFullSetup(page, host.joinCode);
    await playUntilDay(page, 3);

    tower.loseConnection();
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "pause", { timeout: 30_000 });

    // Quit asks first; Leave is the press (DEC-301).
    await page.locator('button[data-pause-ask="quit-story"]').click();
    const quit = deviceMain(page).locator('button[data-action-id="quit-story"]');
    await expect(quit).toHaveText("Leave");
    await expect(page.getByRole("button", { name: "Quit game" })).toHaveCount(0);
    const quitPrompt = await quit.getAttribute("data-prompt-id");
    expect(quitPrompt).toMatch(/^pause-\d+-quit$/);
    const connectsBefore = tower.sent().filter((item) => item.type === "connect").length;
    await act(page, quitPrompt ?? "", "quit-story");
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "session", {
      timeout: 30_000,
    });
    await expect(deviceMain(page).locator('button[data-action-id="new-game"]')).toBeVisible();
    await expect(
      deviceMain(page).locator('button[data-action-id="done-for-tonight"]'),
    ).toBeVisible();
    await expect(page.getByText(/seed/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Quit game" })).toHaveCount(0);

    const board = await context.newPage();
    await board.goto("/board");
    const boardMain = board.locator("main.bt-board");
    // A TV that opens after the night has ended begins the next one, so this one is here first.
    await expect(boardMain).toHaveAttribute("data-screen", "session");
    await finishTonight(page);
    await expect(boardMain).toHaveAttribute("data-screen", "session-over");
    await expect(boardMain).toHaveAttribute("data-board-mode", "startup");
    await expect(boardMain.locator(".bt-dialog-frame")).toHaveCount(0);
    expect(tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);
    expect(tower.sent().filter((item) => item.type === "connect")).toHaveLength(connectsBefore);
  } finally {
    await context.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, { databasePath, seed: "e2e-seed" });
  const context2 = await browser.newContext({ baseURL: restarted.baseURL });
  const page2 = await context2.newPage();
  try {
    await installSessionSocketHook(page2);
    await page2.goto(`/join?code=${restarted.host.joinCode}`);
    // Done for tonight ended the evening, so the restart runs a new Enter. A restart after an
    // unfinished evening keeps the choice and skips it (c2-session-enter, EV-13).
    await enterWithTower(page2);
    await expect(deviceMain(page2)).toHaveAttribute("data-screen", "pick-story", {
      timeout: 30_000,
    });
    await expect(
      page2.locator('button[data-prompt-id="continue-saved-game"][data-action-id="continue"]'),
    ).toBeVisible({
      timeout: 20_000,
    });
    await act(page2, "continue-saved-game", "continue");
    await holdHeroesFromTest(page2, [...HERO_IDS]);
    await finishPieceCheck(page2);
    await expect(deviceMain(page2)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
    await expect(deviceMain(page2).getByText(/Day 3/i)).toBeVisible({ timeout: 20_000 });
    await expect(page2.getByText(/seed/i)).toHaveCount(0);
    let walked = false;
    const walkDeadline = Date.now() + 120_000;
    while (Date.now() < walkDeadline && !walked) {
      const walkBtn = deviceMain(page2)
        .locator('button[data-action-id="walk"]:not([disabled])')
        .first();
      if ((await walkBtn.count()) > 0) {
        await actOn(page2, walkBtn);
        walked = true;
        break;
      }
      if (
        !(await pressOpen(page2, { prefer: ["continue", "record", "end-turn", "leave", "enter"] }))
      ) {
        // Nothing to press yet: wait for a button.
        await expect
          .poll(
            async () =>
              (await deviceMain(page2)
                .locator("button[data-prompt-id][data-action-id]:not([disabled])")
                .count()) > 0,
            { timeout: 30_000 },
          )
          .toBe(true);
      }
    }
    expect(walked).toBe(true);
    await expect(deviceMain(page2)).toHaveAttribute("data-screen", "play");
    await expect(deviceMain(page2).getByText(/Day 3/i)).toBeVisible();
    expect(restarted.tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);
  } finally {
    await context2.close();
    await restarted.host.close();
  }
});

const boardViewFrames = (frames: readonly string[]) =>
  frames
    .map((frame) => JSON.parse(frame) as { type: string })
    .filter((message) => message.type === "boardView");

test("core: one winner per press, private wire, disconnect pause, run from events", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo);
  const { baseURL, host, tower, databasePath } = session;
  const contextBoard = await browser.newContext({ baseURL });
  const contextA = await browser.newContext({ baseURL });
  const contextB = await browser.newContext({ baseURL });
  const contexts: BrowserContext[] = [contextBoard, contextA, contextB];
  const board = await contextBoard.newPage();
  const boardFrames = captureFrames(board);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const gateA = await gateControls(pageA);
  const gateB = await gateControls(pageB);
  const joinPage = `${baseURL}/join?code=${host.joinCode}`;

  try {
    await board.goto("/board");
    await installSessionSocketHook(pageA);
    await installSessionSocketHook(pageB);
    await pageA.goto(joinPage);
    await pageB.goto(joinPage);

    await test.step("one tower-connect press wins when both devices press together", async () => {
      await act(pageA, "base-board-done", "board-set-up");
      await expect(deviceMain(pageB)).toHaveAttribute("data-screen", "tower-choice", {
        timeout: 20_000,
      });
      gateA.hold();
      gateB.hold();
      // Both presses are held at the gate until released together, so no ack comes yet: a plain
      // click, not `act`.
      const connectButton = (page: Page) =>
        deviceMain(page).locator(
          'button[data-prompt-id="tower-connect"][data-action-id="tower-connect"]',
        );
      await connectButton(pageA).click();
      await connectButton(pageB).click();
      await gateA.held(1);
      await gateB.held(1);
      expect(releaseTogether(gateA, gateB)).toBe(2);
      await expect
        .poll(() => host.loadRun().presses.filter((press) => press.promptId === "tower-connect"))
        .toHaveLength(2);
      const connects = host.loadRun().presses.filter((press) => press.promptId === "tower-connect");
      expect(connects.filter((press) => press.winner)).toHaveLength(1);
      expect(tower.sent().filter((item) => item.type === "connect")).toHaveLength(1);
    });

    await act(pageA, "tower-calibrate", "tower-calibrate");
    await act(pageA, "tower-facing-light", "tower-light-side");
    await act(pageA, "tower-facing-N", "tower-facing");
    await setSoundAndKeep(pageA);
    await act(pageA, `continue-pick-story-${STORY_ID}`, "continue");
    await act(pageA, "continue-game-settings", "continue");
    await expect(deviceMain(pageA)).toHaveAttribute("data-screen", "claim-heroes", {
      timeout: 15_000,
    });
    await pageB.goto(joinPage);
    await expect(deviceMain(pageB)).toHaveAttribute("data-screen", "claim-heroes", {
      timeout: 30_000,
    });

    await test.step("claim-heroes has no private line on the screen or the wire", async () => {
      await holdHeroesFromTest(pageA, ["hero-a", "hero-b"]);
      await holdHeroesFromTest(pageB, ["hero-c", "hero-d"]);
      await expect(pageA.getByText(/hears this/)).toHaveCount(0);
      await expect(pageB.getByText(/hears this/)).toHaveCount(0);
      await expect(pageA.locator("[data-private-line]")).toHaveCount(0);
      await expect(board.getByText(/hears this/)).toHaveCount(0);
      for (const frame of [...gateA.received, ...gateB.received, ...boardFrames]) {
        expect(frame).not.toContain("hears this");
        expect(frame).not.toContain(".private.");
      }
      expect(boardViewFrames(boardFrames).length).toBeGreaterThan(0);
    });

    await holdHeroesFromTest(pageA, [...HERO_IDS]);
    await holdHeroesFromTest(pageB, [...HERO_IDS]);
    await act(pageA, "continue-claim-heroes", "continue");
    // Name each setup step. A generic Continue retargets after that button
    // detaches and can press Skip before this loop looks for it.
    const setupIds = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
    let sawPrivateLine = false;
    for (const id of setupIds) {
      await expect(deviceMain(pageA)).toHaveAttribute("data-screen", "setup", { timeout: 20_000 });
      await expect(deviceMain(pageA)).toHaveAttribute("data-setup-step", id);
      await expect(pageA.getByText("Only Halden hears this.")).toBeVisible();
      await expect(pageA.getByText("Only Fenn hears this.")).toHaveCount(0);
      sawPrivateLine = true;
      if (id === "starting-purse") await act(pageA, "spin-setup-starting-purse", "spin");
      await act(pageA, `continue-setup-${id}`, "continue");
    }
    expect(sawPrivateLine).toBe(true);
    await waitForPlayScreen(pageA);

    await test.step("dropping the only holder for heroes pauses until rejoin", async () => {
      const tokenB = await pageB.evaluate((key) => sessionStorage.getItem(key), DEVICE_TOKEN_KEY);
      expect(tokenB).toBeTruthy();
      await contextB.close();
      contexts.pop();
      await expect(deviceMain(pageA)).toHaveAttribute("data-screen", "pause", { timeout: 15_000 });
      await expect(
        deviceMain(pageA).locator('button[data-action-id="continue"]:not([disabled])'),
      ).toHaveCount(0);
      await expect(
        deviceMain(pageA).locator('button[data-action-id="walk"]:not([disabled])'),
      ).toHaveCount(0);

      const contextRejoin = await browser.newContext({ baseURL });
      contexts.push(contextRejoin);
      const pageC = await contextRejoin.newPage();
      await installSessionSocketHook(pageC);
      await pageC.goto("/join");
      await pageC.getByLabel("Rejoin token").fill(tokenB ?? "");
      await pageC.getByRole("button", { name: "Rejoin" }).click();
      await expect(pageC).toHaveURL(/\/device/);
      await holdHeroesFromTest(pageC, ["hero-c", "hero-d"]);
      await expect(deviceMain(pageA)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
    });

    await test.step("timingReport rebuilds the same presses as the host", async () => {
      const live = host.loadRun();
      const rebuilt = readRun(databasePath);
      expect(rebuilt.presses.length).toBeGreaterThan(0);
      expect(rebuilt.presses).toEqual(live.presses);
      let previous = -1;
      for (const press of rebuilt.presses) {
        expect(press.atMonoMs).toBeGreaterThanOrEqual(previous);
        expect(press.atWall).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
        previous = press.atMonoMs;
      }
    });
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    await host.close();
  }
});
