import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import {
  answerTowerAfterRestart,
  captureFrames,
  enterWithoutTower,
  enterWithoutTowerKeepSound,
  enterWithTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  setSoundAndKeep,
  startAcceptanceHost,
  waitForBoardAnimationsSettled,
} from "./support/acceptance.ts";
import {
  act,
  actByAction,
  deviceMain,
  enterBuildingWith,
  holdsFor,
  playUntil,
  pressBetween,
} from "./support/device.ts";

/**
 * C3 feature 11, the day on the board. Every eval this spec can drive with the real host is
 * live. The rest are `fixme`, each with Bob's 2026-11-07 ruling named; none is weakened.
 */

const STORY_ID = "test";
const FOUR = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const TWO = ["hero-a", "hero-b"] as const;
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
/** For tests that press through days: a battle would need choices the play loop does not make. */
const NO_EVENTS = "~test-event:none";
const HELP_LINE = "A new day begins. Move your heroes, then choose where to go.";
/**
 * `<Group>: <total> moves` then optional `(+N virtue)` `(−N corruption)` terms, and the lowest
 * total when it held the number up (#1220). A split party has no term.
 */
const MOVES_LINE =
  /^.+: \d+ moves( \(\+\d+ virtue\))?( \(−\d+ corruption\))?( \(never below 2\))?$/;

type WireRoll = {
  name: string;
  rolled: number;
  virtue: number;
  terrain: number;
  corruption: number;
  split?: number;
  total: number;
};
type WireTable = {
  skullCue?: { state: string; text: string } | null;
  day: number;
  groups?: { heroId: string; spaceId: string }[];
  groupsCard?: { day: number; holdMs: number; groups: { heroNames: string[] }[] } | null;
  daysLeft?: number | null;
  phase?: string | null;
  rolls?: WireRoll[];
  skull?: {
    lines?: string[];
  } | null;
};
type HookWindow = {
  __btLastBoardView?: { table?: WireTable | null };
  /** performance.now() when the board's groups card appeared and left (CU/04 EV-07). */
  __btCardShownAt?: number | null;
  __btCardGoneAt?: number | null;
  __btSent?: number;
  __btSessionSocket?: WebSocket;
  /** The Story board's own socket, to report a narration line ended. */
  __btBoardSocket?: WebSocket;
  __btLastDeviceView?: {
    actions: { promptId: string; actionId: string; open: boolean }[];
    gear?: { panel?: string | null };
  };
};

const boardMain = (page: Page) => page.locator("main.bt-board");

/** The board's last `boardView` payload, read the way the board got it (no test-only route). */
const installBoardHook = async (page: Page) => {
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    class BoardTrackingWebSocket extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).includes("/ws")) return;
        (window as unknown as HookWindow).__btBoardSocket = this;
        this.addEventListener("message", (event) => {
          let message: { type?: string; payload?: unknown } | null = null;
          try {
            message = JSON.parse(String(event.data));
          } catch (error) {
            console.error("board hook: frame is not JSON", error);
            return;
          }
          if (message?.type === "boardView") {
            (window as unknown as HookWindow).__btLastBoardView = message.payload as {
              table?: WireTable;
            };
          }
        });
      }
    }
    window.WebSocket = BoardTrackingWebSocket;
    // The groups card's own show and leave times, read on the page (CU/04 EV-07).
    const win = window as unknown as HookWindow;
    win.__btCardShownAt = null;
    win.__btCardGoneAt = null;
    let shown = false;
    new MutationObserver(() => {
      const now = document.querySelector("[data-groups-card]") !== null;
      if (now && !shown) {
        win.__btCardShownAt = performance.now();
        win.__btCardGoneAt = null;
      }
      if (!now && shown) win.__btCardGoneAt = performance.now();
      shown = now;
    }).observe(document, { childList: true, subtree: true });
  });
};

/**
 * A granted screen wake lock, as on a real iPad. Headless Chromium has none, so the keep-awake
 * notice would sit over the Menu's last rows (z-index 21 over 18) and hide Stop for tonight.
 */
const grantWakeLock = async (page: Page) => {
  await page.addInitScript(() => {
    const wakeLock = {
      request: async () => {
        let released = false;
        const listeners: Array<() => void> = [];
        return {
          get released() {
            return released;
          },
          release: async () => {
            released = true;
            for (const listener of listeners) listener();
          },
          addEventListener: (event: string, listener: () => void) => {
            if (event === "release") listeners.push(listener);
          },
        };
      },
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, get: () => wakeLock });
  });
};

/** Counts every frame the iPad sends, so help can be shown to send nothing (EV-13). */
const installSendCounter = async (page: Page) => {
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data) {
      const win = window as unknown as HookWindow;
      win.__btSent = (win.__btSent ?? 0) + 1;
      return send.call(this, data);
    };
  });
};

const sentCount = (page: Page) =>
  page.evaluate(() => (window as unknown as HookWindow).__btSent ?? 0);
const wireTable = (page: Page) =>
  page.evaluate(() => (window as unknown as HookWindow).__btLastBoardView?.table ?? null);

const expectToolbar = async (page: Page) => {
  const footer = page.locator("footer.bt-bar--bottom");
  await expect(footer).toBeVisible();
  await expect(footer).toBeInViewport();
  const buttons = footer.locator("button");
  await expect(buttons.first()).toHaveText("?");
  await expect(buttons.last()).toHaveAttribute("data-action", "menu");
  // No body element covers the toolbar's two ends (EV-11).
  for (const end of [buttons.first(), buttons.last()]) {
    const box = await end.boundingBox();
    expect(box).not.toBeNull();
    if (!box) continue;
    const onTop = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("footer.bt-bar--bottom") != null,
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(onTop).toBe(true);
  }
};

/** "?" then Close: the right sheet, only its own open and close sent, pause and screen unchanged (EV-13). */
const checkHelp = async (pad: Page, board: Page, stateSelector: string) => {
  const paused = await deviceMain(pad).getAttribute("data-paused");
  const sentBefore = await sentCount(pad);
  await pad.locator('footer.bt-bar--bottom [data-action="help"]').click();
  const sheet = pad.locator("[data-help]");
  await expect(sheet).toHaveAttribute("data-help-screen", "day-on-the-board");
  await expect(sheet.locator("p")).toHaveText(HELP_LINE);
  await expect(deviceMain(pad)).toHaveAttribute("data-paused", paused ?? "false");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  expect(await sentCount(pad)).toBe(sentBefore + 2);
  await expect(deviceMain(pad)).toHaveAttribute("data-paused", paused ?? "false");
  await expect(board.locator(stateSelector).first()).toBeVisible();
};

// `playUntil` (support/device.ts) presses through the day until `reached` holds. There is no
// Regroup prompt (CU/04), and the toolbar and gear are never used here, so a press never splits
// the party.

/** True once the board is on `phase` (of `day`). Passing that day fails the test at once. */
const atPhase = (board: Page, phase: string, day?: number) => async () => {
  const table = await wireTable(board);
  if (day !== undefined && table && table.day > day) {
    throw new Error(`Passed day ${day} (now day ${table.day}) without seeing ${phase}`);
  }
  return table?.phase === phase && (day === undefined || table.day === day);
};

/** Join, skip the tower, pick the test story, hold the heroes, run setup and the opening. */
const startGame = async (
  browser: Browser,
  testInfo: TestInfo,
  heroes: readonly string[],
  databasePath?: string,
  /** CU/04: every hero in one group on one space (the test-only seat hook). */
  seatTogether = false,
  /** CU/04: a second iPad joins and holds the last hero; the first holds the rest. */
  secondPad = false,
  /** Connect track with the mock tower: the gear Volume item is enabled only then (DEC-903). */
  withTower = false,
  /** C3/20: seed markers added to the game seed, and the fake clock for the effects wait. */
  extra: { markers?: string; fakeWait?: boolean; holdMoves?: boolean } = {},
) => {
  // A LAN join address keeps the loopback warning off the board's band in the EV-06 shots.
  const session = await startAcceptanceHost(testInfo, {
    seed: `c3-day-1${extra.markers ?? ""}`,
    databasePath,
    lanHost: () => "192.0.2.10",
    seatTogether,
    fakeWait: extra.fakeWait,
    holdMoves: extra.holdMoves,
  });
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  const padFrames = captureFrames(pad);
  const boardFrames = captureFrames(board);
  await board.setViewportSize(BOARD_SIZE);
  await installBoardHook(board);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await installSendCounter(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  let pad2: Page | null = null;
  let pad2Frames: string[] = [];
  let context2: BrowserContext | null = null;
  if (secondPad) {
    await enterWithoutTowerKeepSound(pad);
    context2 = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
    pad2 = await context2.newPage();
    pad2Frames = captureFrames(pad2);
    await installSessionSocketHook(pad2);
    await grantWakeLock(pad2);
    await pad2.goto(`/join?code=${session.host.joinCode}`);
    await expect(pad2).toHaveURL(/\/device/);
    await setSoundAndKeep(pad);
  } else if (withTower) {
    await enterWithTower(pad);
  } else {
    await enterWithoutTower(pad);
  }
  await act(pad, `continue-pick-story-${STORY_ID}`, "continue");
  const size = pad.locator(
    `button[data-setting="party-size"][data-option="n-${heroes.length}"][data-action="set"]`,
  );
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  if (pad2) {
    await holdHeroesFromTest(pad, heroes.slice(0, -1));
    await holdHeroesFromTest(pad2, heroes.slice(-1));
  } else {
    await holdHeroesFromTest(pad, [...heroes]);
  }
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await passChapterCard(pad, session.waitClock);
  return { session, context, pad, board, padFrames, boardFrames, pad2, pad2Frames, context2 };
};

/** The board panel's lines, checked against the engine's own moves as they went out on the wire. */
const expectMovesMatchEngine = async (board: Page, day: number) => {
  const roll = board.locator("#roll");
  await expect(roll).toBeVisible({ timeout: 20_000 });
  await expect(roll.locator("[data-roll-day]")).toHaveText(`Day ${day}`);
  const table = await wireTable(board);
  const rolls = table?.rolls ?? [];
  expect(rolls.length).toBeGreaterThanOrEqual(1);
  const lines = await roll.locator("li[data-roll]").allTextContents();
  expect(lines).toHaveLength(rolls.length);
  rolls.forEach((row, index) => {
    // 3 a group, with no term for a split party (DEC-998, DEC-1000).
    expect(row.rolled).toBe(3);
    expect(row.split ?? 0).toBe(0);
    const sum = row.rolled + row.virtue + row.corruption;
    expect(row.total).toBe(Math.max(sum, 2));
    const terms = [
      row.virtue ? `(+${row.virtue} virtue)` : null,
      row.corruption ? `(−${Math.abs(row.corruption)} corruption)` : null,
      sum < 2 ? "(never below 2)" : null,
    ].filter(Boolean);
    expect(lines[index]).toBe([`${row.name}: ${row.total} moves`, ...terms].join(" "));
    expect(lines[index]).toMatch(MOVES_LINE);
  });
  // Nobody is asked to roll, on either surface (#1220).
  await expect(board.locator("body")).not.toContainText(/\broll/i);
};

const shot = async (page: Page, testInfo: TestInfo, name: string) => {
  const path = testInfo.outputPath(`${name}.png`);
  await waitForBoardAnimationsSettled(page);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: "image/png" });
};

test.describe("C3/11 the day on the board", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-06, EV-07, EV-08, EV-10, EV-11, EV-12, EV-13: four heroes over two days", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      FOUR,
      undefined,
      false,
      false,
      false,
      { holdMoves: true },
    );
    try {
      // Day 1's moves (EV-01): "Day 1", one line per group, every term the engine's.
      await expectMovesMatchEngine(board, 1);
      await expectToolbar(pad);
      await checkHelp(pad, board, "#roll");
      await shot(board, testInfo, "ev06-board-roll");
      await shot(pad, testInfo, "ev06-ipad-roll");
      // The iPad has nothing to press for them.
      await expect(deviceMain(pad).locator('button[data-action-id="continue"]')).toHaveCount(0);

      // Mid-turn, night 1 with 4 heroes: the bar shows the 1 coming skull only (EV-07).
      session.endMoves();
      await expect(pad.locator('button[data-action-id="walk"]').first()).toBeVisible();
      const band = board.locator("#band");
      await expect(band.locator("[data-days-left]")).toBeVisible({ timeout: 20_000 });
      await expect(band.locator("[data-day]")).toHaveText("Day 1");
      // 4 heroes, 22 skulls, 1,2,1,2 pattern: 15 nights (Q-C3-04, DEC-1008). Never "skulls".
      await expect(band.locator("[data-days-left]")).toHaveText("15 days left");
      await expect(band).not.toContainText("skulls");
      await expect(board.locator("[data-threat]")).toHaveAttribute("data-threat", "1");
      await expect(board.locator("[data-threat-count]")).toHaveText("1 coming");
      await expect(board.locator("[data-skull]")).toHaveCount(1);
      await expectToolbar(pad);
      await checkHelp(pad, board, "#band");
      await shot(board, testInfo, "ev06-board-mid-turn");
      await shot(pad, testInfo, "ev06-ipad-mid-turn");

      // No hero holds a corruption: no hero panel shows one (EV-08, the count half).
      const groups = (await wireTable(board))?.rolls?.length ?? 0;
      expect(groups).toBeGreaterThan(0);
      await expect(board.locator("[data-hero-panel]")).toHaveCount(groups);
      await expect(board.locator("[data-hero-corruptions]")).toHaveCount(0);
      await expect(boardMain(board).locator("button")).toHaveCount(0);

      // Night 1 without the tower: the board names the building the engine drew (EV-10).
      await playUntil(pad, board, atPhase(board, "skull-sim", 1), "the night 1 skull");
      const night1 = await wireTable(board);
      expect(night1?.skull?.lines?.length).toBeGreaterThan(0);
      const panel = board.locator("#skull");
      await expect(panel).toBeVisible();
      await expect(panel).toContainText("Night falls");
      // The no-tower lines sit in the skull panel (CU/03), not in a second waiting box.
      await expect(panel.locator("[data-skull-line]").first()).toContainText(/skull/i);
      await expectToolbar(pad);
      await checkHelp(pad, board, "#skull");

      // Day 2's moves and mid-turn: night 2 brings 2 skulls, and the bar shows only those (EV-07).
      // There is no Regroup prompt on the way (CU/04 EV-01).
      await playUntil(pad, board, atPhase(board, "roll", 2), "day 2's moves");
      await expectMovesMatchEngine(board, 2);
      session.endMoves();
      await expect(band.locator("[data-day]")).toHaveText("Day 2", { timeout: 20_000 });
      await expect(board.locator("[data-threat]")).toHaveAttribute("data-threat", "2");
      await expect(board.locator("[data-threat-count]")).toHaveText("2 coming");
      await expect(board.locator("[data-skull]")).toHaveCount(2);

      // The happy path used only body presses: the Menu never opened (EV-12). The only help
      // opens were EV-13's own checks above.
      await expect(boardMain(board)).toHaveAttribute("data-gear-opens", "0");
      await expect(boardMain(board)).toHaveAttribute("data-paused", "false");
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  /** Two heroes to day 2's turn: 29 days left on day 1, 28 after day 1's drop (EV-02; D6 EV-05). */
  const toDayTwo = async (pad: Page, board: Page) => {
    const band = board.locator("#band");
    await expect(band.locator("[data-days-left]")).toHaveText("29 days left", {
      timeout: 20_000,
    });
    await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn");
    await expect(band.locator("[data-day]")).toHaveText("Day 2");
    await expect(band.locator("[data-days-left]")).toHaveText("28 days left");
    await expect(band).not.toContainText("skulls");
  };

  test("EV-02: two heroes, the band reads days left after day 1's drop", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const { session, context, pad, board } = await startGame(browser, testInfo, TWO);
    try {
      await toDayTwo(pad, board);
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("EV-19: two heroes, Continue after a quit on day 3 shows the same clock", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad, board } = await startGame(browser, testInfo, TWO);
    try {
      const band = board.locator("#band");
      await toDayTwo(pad, board);

      // Quit on day 3, then Continue from the session screen (EV-19).
      await playUntil(pad, board, atPhase(board, "turn", 3), "day 3's turn");
      await expect(band.locator("[data-day]")).toHaveText("Day 3");
      const leftBefore = await band.locator("[data-days-left]").textContent();
      // D6: after day 2's drop, 20 skulls, counting from the third counted night (DEC-947).
      expect(leftBefore).toBe("27 days left");
      // The night's skull panel before the quit, seeded, for the skull half after Continue.
      await playUntil(pad, board, atPhase(board, "skull-sim", 3), "day 3's skull");
      const before = (await wireTable(board))?.skull;
      expect(before?.lines?.length).toBeGreaterThan(0);
      const leftAtSkull = await band.locator("[data-days-left]").textContent();

      await pad.locator('[data-action="menu"]').click();
      await pad.locator('button[data-gear-item="save-and-quit"]').click();
      await pad.locator("[data-menu]").getByRole("button", { name: "Stop for tonight" }).click();
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", {
        timeout: 30_000,
      });
      await act(pad, "continue-saved-game", "continue");
      // Continue seats the saved party on the iPads joined now (CU/16): pick, then play goes on.
      await holdHeroesFromTest(pad, [...TWO]);
      await finishPieceCheck(pad);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
      // Continue lands on day 3: at the step it left, or at the day's start from the last save.
      await expect.poll(async () => (await wireTable(board))?.day, { timeout: 20_000 }).toBe(3);
      await expect(band.locator("[data-day]")).toHaveText("Day 3");
      const resumedAt = (await wireTable(board))?.phase;
      testInfo.annotations.push({ type: "EV-19 resumed at", description: String(resumedAt) });
      if (resumedAt === "skull-sim") {
        await expect(band.locator("[data-days-left]")).toHaveText(leftAtSkull ?? "");
      } else {
        await playUntil(pad, board, atPhase(board, "turn", 3), "day 3's turn after Continue");
        await expect(band.locator("[data-days-left]")).toHaveText(leftBefore ?? "");
      }
      // The same seeded night: the same skulls on the same buildings.
      await playUntil(pad, board, atPhase(board, "skull-sim", 3), "day 3's skull after Continue");
      await expect(band.locator("[data-days-left]")).toHaveText(leftAtSkull ?? "");
      expect((await wireTable(board))?.skull?.lines).toEqual(before?.lines);
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("EV-20: a Volume panel open at a host restart comes back closed and unpaused", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      FOUR,
      undefined,
      false,
      false,
      true,
    );
    const { databasePath } = session;
    const readMenu = async (page: Page) =>
      page.locator("[data-menu] [data-gear-item]").evaluateAll((items) =>
        items.map((item) => ({
          id: item.getAttribute("data-gear-item"),
          enabled: !(item as HTMLButtonElement).disabled,
          reason: item.querySelector("[data-reason]")?.textContent ?? null,
        })),
      );
    let menuBefore: Awaited<ReturnType<typeof readMenu>> = [];
    try {
      await expect(pad.locator('button[data-action-id="walk"]').first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
      await pad.locator('[data-action="menu"]').click();
      menuBefore = await readMenu(pad);
      expect(menuBefore.length).toBeGreaterThan(0);
      await pad.locator('button[data-gear-item="volume"]').click();
      await expect(board.locator('[data-panel="volume"]')).toBeVisible({ timeout: 20_000 });
      await expect(boardMain(board)).toHaveAttribute("data-paused", "true");
    } finally {
      await context.close();
      await session.host.close();
    }

    const restarted = await startAcceptanceHost(testInfo, { databasePath, seed: "c3-day-1" });
    const context2 = await browser.newContext({ baseURL: restarted.baseURL, ...PORTRAIT });
    try {
      const pad2 = await context2.newPage();
      const board2 = await context2.newPage();
      await board2.setViewportSize(BOARD_SIZE);
      await board2.goto("/board");
      await installSessionSocketHook(pad2);
      await pad2.goto(`/join?code=${restarted.host.joinCode}`);
      // The restarted table has no tower: it asks at once, and the table goes on without it.
      await answerTowerAfterRestart(pad2, "go-on-without");
      await setSoundAndKeep(pad2);
      await act(pad2, "continue-saved-game", "continue");
      await holdHeroesFromTest(pad2, [...FOUR]);
      await finishPieceCheck(pad2);
      await expect(deviceMain(pad2)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
      await expect(pad2.locator("[data-menu]")).toHaveCount(0);
      await expect(pad2.locator("[data-panel]")).toHaveCount(0);
      await expect(board2.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(pad2)).toHaveAttribute("data-paused", "false");
      await expect(boardMain(board2)).toHaveAttribute("data-paused", "false");
      await expectToolbar(pad2);
      await pad2.locator('[data-action="menu"]').click();
      // A restart never reconnects the tower by itself, so Volume and Tower now read "no tower".
      // Every other row reads as it did before the restart.
      const towerRow = (row: { id: string | null }) => row.id === "volume" || row.id === "tower";
      const menuAfter = await readMenu(pad2);
      expect(menuAfter.filter((row) => !towerRow(row))).toEqual(
        menuBefore.filter((row) => !towerRow(row)),
      );
      expect(menuAfter.filter(towerRow)).toEqual([
        { id: "volume", enabled: false, reason: "Only with the tower." },
        { id: "tower", enabled: true, reason: null },
      ]);
    } finally {
      await context2.close();
      await restarted.host.close();
    }
  });

  // C3/20: C3/11's blocked evals, live, the contract unchanged. The effects wait runs on the host's
  // fake clock; the seed hook sets the day (`~test-*` markers, and the host's test-only live seed).

  /** Two heroes to day 2's effects panel, with `markers` set live once day 2's turn shows. */
  const toEffectsPanel = async (
    session: Awaited<ReturnType<typeof startGame>>["session"],
    pad: Page,
    board: Page,
    markers: string,
  ) => {
    await toDayTwo(pad, board);
    await session.host.applyTestSeed(markers);
    await playUntil(pad, board, atPhase(board, "effects", 2), "day 2's effects panel");
    await expect(board.locator("#effects")).toBeVisible();
  };

  const effectLines = async (board: Page) => {
    return board.locator("#effects [data-effect]").allTextContents();
  };
  const reportNarrationEnded = (board: Page, lineId: string) =>
    board.evaluate((id) => {
      const socket = (window as unknown as HookWindow).__btBoardSocket;
      if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No board socket.");
      socket.send(JSON.stringify({ v: 2, type: "narration-ended", payload: { lineId: id } }));
    }, lineId);

  test("EV-03: a won quest shows +1 day and no drop line; days left do not move", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      TWO,
      undefined,
      false,
      false,
      false,
      { fakeWait: true },
    );
    try {
      await toEffectsPanel(session, pad, board, "~test-effect:quest-won");
      expect(await effectLines(board)).toEqual(["+1 day"]);
      // D6 (DEC-947): 21 skulls count 28 nights from the next counted night, and tonight is added.
      await expect(board.locator("#band [data-days-left]")).toHaveText("29 days left");
      session.waitClock?.advance(4_000);
      await expect(board.locator("#band [data-day]")).toHaveText("Day 3", { timeout: 20_000 });
      // The won night dropped nothing and did not move N: the added night is spent (28 left).
      await expect(board.locator("#band [data-days-left]")).toHaveText("28 days left");
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("EV-04, EV-14, EV-06 (effects shots), EV-11 and EV-13 (effects stop): one line per effect, no Next, 4 s with no audio", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      TWO,
      undefined,
      false,
      false,
      false,
      { fakeWait: true },
    );
    try {
      await toEffectsPanel(session, pad, board, "~test-effect:cleanse");
      const lines = await effectLines(board);
      const night = (await wireTable(board))?.skull;
      expect(night).toBeDefined();
      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe("+1 day");
      expect(lines[1]).toMatch(/^A skull lands on /);
      // No totals row, no recap, no button on the board or a Next on the iPad.
      await expect(board.locator("#effects")).not.toContainText(/total|recap|summary/i);
      await expect(board.locator("#effects button")).toHaveCount(0);
      await expect(deviceMain(pad).locator('button[data-action-id="continue"]')).toHaveCount(0);
      // The toolbar and help stand on the effects stop (EV-11, EV-13); help changes nothing.
      await expectToolbar(pad);
      await checkHelp(pad, board, "#effects");
      await shot(board, testInfo, "ev06-board-effects");
      await shot(pad, testInfo, "ev06-ipad-effects");
      // No audio: still here at 3.9 s, gone at 4.1 s (EV-14), and the day goes on.
      session.waitClock?.advance(3_900);
      await holdsFor(200, () => expect(board.locator("#effects")).toBeVisible());
      session.waitClock?.advance(200);
      await expect(board.locator("#band [data-day]")).toHaveText("Day 3", { timeout: 20_000 });
      await expect(board.locator("#effects")).toHaveCount(0);
      // The happy path never needed the gear (EV-12).
      await expect(boardMain(board)).toHaveAttribute("data-gear-opens", "0");
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("EV-14, EV-17: a narrated effects panel waits for its audio end, never a timer", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      TWO,
      undefined,
      false,
      false,
      false,
      { fakeWait: true, markers: "~test-effects-line:effects.line-1" },
    );
    try {
      await toEffectsPanel(session, pad, board, "~test-effect:cleanse");
      await expect(deviceMain(pad).locator('button[data-action-id="continue"]')).toHaveCount(0);
      // 4.5 s with no audio end: the iPad and the board are still on the step.
      session.waitClock?.advance(4_500);
      await holdsFor(300, () => expect(board.locator("#effects")).toBeVisible());
      expect((await wireTable(board))?.phase).toBe("effects");
      // Another line's end does nothing.
      await reportNarrationEnded(board, "another.line");
      await holdsFor(300, () => expect(board.locator("#effects")).toBeVisible());
      // Its own line's end moves on.
      await reportNarrationEnded(board, "effects.line-1");
      await expect(board.locator("#band [data-day]")).toHaveText("Day 3", { timeout: 20_000 });
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("EV-18: a restart or a quit during the effects panel resumes it once, with each effect applied once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const databasePath = testInfo.outputPath("ev18.sqlite");
    const first = await startGame(browser, testInfo, TWO, databasePath, false, false, false, {
      fakeWait: true,
      markers: NO_EVENTS,
    });
    let host = first.session;
    let context = first.context;
    let pad = first.pad;
    let board = first.board;
    try {
      await toEffectsPanel(host, pad, board, "~test-effect:cleanse");
      const before = await effectLines(board);
      expect(before).toHaveLength(2);
      let daysBefore = (await board.locator("#band [data-days-left]").textContent()) ?? "";

      // Run 1: the host restarts before the panel advances, then Continue.
      await context.close();
      await host.host.close();
      for (const run of ["restart", "quit"] as const) {
        if (run === "restart") {
          host = await startAcceptanceHost(testInfo, {
            databasePath,
            seed: "c3-day-1",
            fakeWait: true,
          });
          context = await browser.newContext({ baseURL: host.baseURL, ...PORTRAIT });
          pad = await context.newPage();
          board = await context.newPage();
          await board.setViewportSize(BOARD_SIZE);
          await installBoardHook(board);
          await board.goto("/board");
          await installSessionSocketHook(pad);
          await grantWakeLock(pad);
          await pad.goto(`/join?code=${host.host.joinCode}`);
          await enterWithoutTowerKeepSound(pad);
          await setSoundAndKeep(pad);
          await act(pad, "continue-saved-game", "continue");
          await holdHeroesFromTest(pad, [...TWO]);
          await finishPieceCheck(pad);
          await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", {
            timeout: 30_000,
          });
        } else {
          // Run 2: quit from the Menu on the same step, then Continue from the session screen.
          await pad.locator('[data-action="menu"]').click();
          await pad.locator('button[data-gear-item="save-and-quit"]').click();
          await pad
            .locator("[data-menu]")
            .getByRole("button", { name: "Stop for tonight" })
            .click();
          await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", {
            timeout: 30_000,
          });
          await act(pad, "continue-saved-game", "continue");
          await holdHeroesFromTest(pad, [...TWO]);
          await finishPieceCheck(pad);
          await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", {
            timeout: 30_000,
          });
        }
        // The same step shows again, with the same lines: none lost, none doubled.
        await expect
          .poll(async () => (await wireTable(board))?.phase, { timeout: 30_000 })
          .toBe("effects");
        expect(await effectLines(board)).toEqual(before);
        await expect(board.locator("#band [data-days-left]")).toHaveText(daysBefore);
        host.waitClock?.advance(4_000);
        await expect(board.locator("#band [data-day]")).toHaveText(
          run === "restart" ? "Day 3" : "Day 4",
          { timeout: 20_000 },
        );
        // Applied once: the count read at the panel stays after the day goes on.
        await expect(board.locator("#band [data-days-left]")).toHaveText(daysBefore);
        if (run === "restart") {
          // Back onto the effects panel for the quit run: play on to a second panel on day 3.
          await playUntil(pad, board, atPhase(board, "turn", 3), "day 3's turn");
          await host.host.applyTestSeed("~test-effect:cleanse");
          await playUntil(pad, board, atPhase(board, "effects", 3), "day 3's effects panel");
          before.splice(0, before.length, ...(await effectLines(board)));
          daysBefore = (await board.locator("#band [data-days-left]").textContent()) ?? "";
          expect(before).toHaveLength(2);
        }
      }
    } finally {
      await context.close();
      await host.host.close();
    }
  });

  test("EV-01 (seeded groups): a helping virtue and a corruption show in the day's moves", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const { session, context, board } = await startGame(
      browser,
      testInfo,
      TWO,
      undefined,
      false,
      false,
      false,
      { markers: "~test-virtues:hero-a=1~test-corruption:hero-b=1", holdMoves: true },
    );
    try {
      await expectMovesMatchEngine(board, 1);
      const rolls = (await wireTable(board))?.rolls ?? [];
      const a = rolls.find((row) => row.virtue > 0);
      const b = rolls.find((row) => row.corruption < 0);
      expect(a?.virtue).toBe(1);
      expect(b?.corruption).toBe(-1);
      const lines = await board.locator("#roll li[data-roll]").allTextContents();
      expect(lines.filter((line) => line.includes("(+1 virtue)"))).toHaveLength(1);
      expect(lines.filter((line) => line.includes("(−1 corruption)"))).toHaveLength(1);
      // A group with no modifier shows the total alone: none here, both heroes carry one.
      expect(lines).toHaveLength(2);
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("DEC-1003: with the Tower a night asks nothing about the skulls; a fallen building is reported once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const inE = PROVING_GROUNDS_PLAY.board.spaces.filter(
      (space) => space.building && space.kingdom === "E",
    );
    const target = inE[0];
    if (!target?.building) throw new Error("The test board needs a building in E.");
    const kind = `${target.building.charAt(0).toUpperCase()}${target.building.slice(1)}`;
    // Four heroes: night 1 drops one skull, night 2 drops two.
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      FOUR,
      undefined,
      false,
      false,
      true,
      { fakeWait: true, markers: "~test-kingdom:E+E" },
    );
    const cue = board.locator("[data-skull-cue]");
    const press = (name: string) =>
      pad.locator("[data-skull-presses]").getByRole("button", { name });
    const PUT =
      "Put each skull that came out on a building in that kingdom. If one stays inside, leave it.";
    /** Ends turns until the Tower waits for tonight's last skull. */
    const toLastTurn = async () => {
      await expect(async () => {
        if ((await wireTable(board))?.skullCue?.state === "ready") return;
        session.waitClock?.advance(4_000);
        await pressBetween(pad, { actions: ["end-turn"], timeout: 5_000 });
        expect((await wireTable(board))?.skullCue?.state).toBe("ready");
      }).toPass({ timeout: 60_000, intervals: [200] });
      await expect(cue).toBeVisible();
    };
    const note = board.locator("#skull [data-skull-note]");
    try {
      // Night 1: the last turn has no End turn. The skull ends it, and nobody presses for the rest.
      await toLastTurn();
      await expect(cue).toHaveText("The Tower is ready for a skull. Drop it to end the day.");
      await expect(pad.locator("[data-skull-cue]")).toBeVisible();
      await expect(pad.locator('button[data-action-id="end-turn"]')).toHaveCount(0);
      await expect(
        pad.locator('[data-move-map] button[data-action-id="walk"]').first(),
      ).toBeVisible();
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("ready-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("ready-ipad.png"), fullPage: true });
      session.tower.dropSkull();
      await expect(note).toHaveText(PUT);
      await expect(pad.locator('button[data-action-id="continue"]')).toHaveCount(0);
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("put-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("put-ipad.png") });
      // It was no skull: the Tower waits again, and the table says when one is in.
      await press("Not a skull").click();
      await expect(note).toHaveText("Drop 1 skull into the Tower.");
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("drop-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("drop-ipad.png") });
      await press("Already dropped").click();
      await expect(note).toHaveText(PUT);
      session.waitClock?.advance(8_000);

      // #1223: nobody reported that skull, so stopping for the night asks where it is.
      await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn");
      // An open Menu panel gives way to the count, on the TV and the iPad.
      await pad.locator('[data-action="menu"]').click();
      await pad.locator('button[data-gear-item="check-the-board"]').click();
      await expect.poll(() => gearPanelOnPad(pad)).toBe("check-the-board");
      await pad.locator('[data-action="menu"]').click();
      await pad.locator('button[data-gear-item="save-and-quit"]').click();
      await pad.locator("[data-menu]").getByRole("button", { name: "Stop for tonight" }).click();
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "skull-count");
      await expect(pad.locator("[data-skull-count]")).toBeVisible();
      await expect(board.locator('[data-startup-panel="skull-count"]')).toBeVisible();
      expect(await gearPanelOnPad(pad)).toBeNull();
      const row = pad.locator(`[data-count-building="${target.id}"]`);
      const onTv = board.locator(`[data-count-building="${target.id}"]`);
      await expect(onTv).toHaveAttribute("data-count-skulls", "blank");
      await expect(pad.locator("[data-count-done]")).toBeDisabled();
      await pad.screenshot({ path: testInfo.outputPath("count-blank-ipad.png") });
      // Only one skull has left the reserve, so three on one building cannot be right.
      await row.locator('[data-count-answer="3"]').click();
      await expect(pad.locator("[data-count-problem]")).toBeVisible();
      await expect(onTv).toHaveAttribute("data-count-skulls", "3");
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("count-problem-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("count-problem-ipad.png") });
      await row.locator('[data-count-answer="1"]').click();
      await expect(pad.locator("[data-count-problem]")).toHaveCount(0);
      await pad.locator("[data-count-rest]").click();
      await expect(board.locator("[data-count-line]")).toHaveText(
        "No skulls are inside the Tower.",
      );
      await expect(boardMain(board).locator("button")).toHaveCount(0);
      await board.screenshot({ path: testInfo.outputPath("count-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("count-ipad.png") });
      await pad.locator("[data-count-done]").click();
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 30_000 });

      // Continue sets the Board with that skull, and has none to put back in the Tower.
      await act(pad, "continue-saved-game", "continue");
      await expect(boardMain(board)).toHaveAttribute("data-piece-check-step", "hero-minis", {
        timeout: 20_000,
      });
      await act(pad, "piece-check-hero-minis", "confirm");
      await expect(boardMain(board)).toHaveAttribute("data-piece-check-step", "skulls", {
        timeout: 20_000,
      });
      await expect(boardMain(board)).toContainText(`${kind} in Brynthia (E): 1`);
      await board.screenshot({ path: testInfo.outputPath("continue-skulls-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("continue-skulls-ipad.png") });
      await finishPieceCheck(pad);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });

      // Day 2 has two. The first comes early: it counts and ends nothing.
      await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn again");
      session.tower.dropSkull();
      await expect(cue).toHaveAttribute("data-skull-cue", "has");
      await expect(pad.locator('button[data-action-id="end-turn"]')).toBeVisible();
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("early-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("early-ipad.png"), fullPage: true });
      // Inside a building the line stands over its painting, and the iPad has no skull press.
      await enterBuildingWith(pad, 0);
      await expect(boardMain(board)).toHaveAttribute("data-board-layer", "place");
      await expect(cue).toBeVisible();
      await expect(pad.locator("[data-skull-presses]")).toHaveCount(0);
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("early-inside-board.png") });
      await actByAction(pad, "leave");
      await toLastTurn();
      await expect(cue).toHaveText(
        "The Tower is ready for one more skull. Drop it to end the day.",
      );
      // Two went in together: the night has its second, and the third is one too many.
      session.tower.dropSkull(2);
      await expect(note).toHaveText(PUT);
      await expect(cue).toHaveAttribute("data-skull-cue", "extra");
      await expect(press("It’s stuck")).toBeVisible();
      await waitForBoardAnimationsSettled(board);
      await board.screenshot({ path: testInfo.outputPath("extra-board.png") });
      await pad.screenshot({ path: testInfo.outputPath("extra-ipad.png") });
      await press("It’s back in the reserve").click();
      await expect(cue).toHaveCount(0);

      // The report: a kingdom, a building, then the press that says it. Back sends nothing.
      await pad.locator("[data-fallen-open]").click();
      await pad.locator('button[data-fallen-kingdom="E"]').click();
      await pad.screenshot({ path: testInfo.outputPath("fallen-ipad.png") });
      await expect(pad.locator("[data-fallen-confirm]")).toBeDisabled();
      await pad.locator(`button[data-fallen-building="${kind}"]`).click();
      await expect(pad.locator("[data-fallen-confirm]")).toHaveText(`${kind} fell`);
      await pad.locator("[data-fallen-confirm]").click();
      await expect(board.locator(`[data-fell^="The ${kind} in "]`)).toBeVisible({
        timeout: 20_000,
      });
      await board.screenshot({ path: testInfo.outputPath("fell-board.png") });

      // It is closed, so it cannot be reported twice. The step ends by itself.
      await pad.locator("[data-fallen-open]").click();
      await pad.locator('button[data-fallen-kingdom="E"]').click();
      await expect(pad.locator(`button[data-fallen-building="${kind}"]`)).toBeDisabled();
      await pad.locator("[data-fallen-back]").click();
      await pad.locator("[data-fallen-back]").click();
      session.waitClock?.advance(8_000);
      await expect
        .poll(async () => (await wireTable(board))?.phase, { timeout: 20_000 })
        .not.toBe("skull");
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test("EV-05, EV-11, EV-12, EV-13 (day start, groups card): no Regroup prompt, the queued split applies and the card shows", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    // Two heroes seated on one space by the seed hook, with a split queued from the host's action.
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      TWO,
      undefined,
      true,
    );
    try {
      await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn");
      expect((await wireTable(board))?.groups).toHaveLength(1);
      await sendAct(pad, "gear", "pick", { item: "split", pick: "split", heroId: "hero-b" });
      await playUntil(pad, board, atPhase(board, "roll", 3), "day 3's moves");

      // The queued split applied at day start and the card shows, with nothing pressable.
      const card = board.locator("[data-groups-card]");
      await expect(card).toBeVisible({ timeout: 5_000 });
      await expect(card.locator("[data-group]")).toHaveText(["Group 1: Halden", "Group 2: Tilda"]);
      await expect(card.locator("button, a, [role='button'], [tabindex]")).toHaveCount(0);
      await expect(boardMain(board).locator("button")).toHaveCount(0);
      await expectNoRegroupOnPad(pad, "the day-start stop");
      expect((await wireTable(board))?.groups).toHaveLength(2);
      // The toolbar and help stand on this stop, and help changes nothing.
      await expectToolbar(pad);
      await checkHelp(pad, board, "[data-groups-card], #roll");
      // The happy path to here never opened the Menu.
      await expect(boardMain(board)).toHaveAttribute("data-gear-opens", "0");
    } finally {
      await context.close();
      await session.host.close();
    }
  });

  test.fixme("EV-08 (names): the engine keeps corruption counts only; the names come with C3-08", async () => {});
});

const MOCKUP = join(
  import.meta.dirname,
  "../../../plans/briefs/CU/04-queued-split-rejoin/mockup.html",
);
const REGROUP_TEXT = "Stay together, or split up?";

/** One act on the iPad's own socket: the host's own action path (CU/04 EV-29, Q7.2). */
const sendAct = (pad: Page, promptId: string, actionId: string, args: Record<string, unknown>) =>
  pad.evaluate(
    ({ promptId, actionId, args }) => {
      const socket = (window as unknown as HookWindow).__btSessionSocket;
      if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No open socket.");
      socket.send(JSON.stringify({ v: 2, type: "act", payload: { promptId, actionId, args } }));
    },
    { promptId, actionId, args },
  );

const openSplitPanel = async (pad: Page) => {
  await pad.locator('[data-action="menu"]').click();
  const row = pad.locator('[data-menu] button[data-gear-item="split-party"]');
  await expect(row).toBeEnabled();
  await row.click();
  await expect(deviceMain(pad).locator('[data-gear-panel="split"]')).toBeVisible({
    timeout: 20_000,
  });
};

const closeSplitPanel = async (pad: Page) => {
  await deviceMain(pad).locator("button[data-gear-back]").click();
  await expect(deviceMain(pad).locator('[data-gear-panel="split"]')).toHaveCount(0);
};

/** The section of the approved Gamewright draft, shot at its own size for side-by-side review. */
const mockupShot = async (browser: Browser, testInfo: TestInfo, section: string, name: string) => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 1100 } });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(MOCKUP).href);
    const path = testInfo.outputPath(`${name}.png`);
    await page.locator(section).screenshot({ path });
    await testInfo.attach(name, { path, contentType: "image/png" });
  } finally {
    await context.close();
  }
};

type Frame = { type?: string; payload?: Record<string, unknown> };
const framesOf = (frames: string[], type: string): Record<string, unknown>[] =>
  frames.flatMap((text) => {
    let frame: Frame;
    try {
      frame = JSON.parse(text) as Frame;
    } catch (error) {
      // Not every frame is JSON (pings); those carry no view.
      if (!(error instanceof SyntaxError)) throw error;
      return [];
    }
    return frame.type === type && frame.payload ? [frame.payload] : [];
  });

const saveQuitContinue = async (pad: Page, heroes: readonly string[]) => {
  await pad.locator('[data-action="menu"]').click();
  await pad.locator('button[data-gear-item="save-and-quit"]').click();
  await pad.locator("[data-menu]").getByRole("button", { name: "Stop for tonight" }).click();
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 30_000 });
  await act(pad, "continue-saved-game", "continue");
  await holdHeroesFromTest(pad, [...heroes]);
  await finishPieceCheck(pad);
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
};

const gearPanelOnPad = (pad: Page) =>
  pad.evaluate(() => (window as unknown as HookWindow).__btLastDeviceView?.gear?.panel ?? null);

const noRegroupOffer = (pad: Page) =>
  pad.evaluate(() =>
    ((window as unknown as HookWindow).__btLastDeviceView?.actions ?? []).every(
      (action) => !action.promptId.startsWith("regroup"),
    ),
  );

/**
 * One iPad shows no Regroup question: no regroup offer on its socket, no regroup button, no
 * "Stay together" text, and no groups card or its controls (the card is the board's only).
 */
const expectNoRegroupOnPad = async (pad: Page, what: string) => {
  expect(await noRegroupOffer(pad), `${what}: regroup offer`).toBe(true);
  const main = deviceMain(pad);
  await expect(main.locator('button[data-prompt-id^="regroup"]')).toHaveCount(0);
  await expect(main.locator("[data-groups-card], [data-day-step='regroup']")).toHaveCount(0);
  await expect(main).not.toContainText(REGROUP_TEXT);
};

/** Both iPads; the test must have joined the second. */
const bothPads = (game: { pad: Page; pad2: Page | null }): Page[] => {
  if (!game.pad2) throw new Error("This check needs the second iPad.");
  return [game.pad, game.pad2];
};

test.describe("CU/04 queued split and rejoin (PT-18, PT-06)", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-25: a party that never queues sees no Regroup prompt and no groups card", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await startGame(browser, testInfo, TWO, undefined, true, true, false, {
      markers: NO_EVENTS,
    });
    const { session, context, pad, board } = game;
    try {
      for (const day of [2, 3, 4]) {
        await playUntil(pad, board, atPhase(board, "roll", day), `day ${day}'s moves`);
        for (const [index, page] of bothPads(game).entries()) {
          await expectNoRegroupOnPad(page, `iPad ${index + 1}, day ${day} start`);
        }
      }
      await expect(board.locator("#roll")).toBeVisible();
      const tables = framesOf(game.boardFrames, "boardView").flatMap((view) =>
        view.table ? [view.table as WireTable] : [],
      );
      expect(tables.length).toBeGreaterThan(0);
      expect(tables.filter((table) => table.phase === "regroup")).toEqual([]);
      expect(tables.filter((table) => table.groupsCard)).toEqual([]);
      for (const day of [2, 3, 4]) {
        // The first phase of the day is its moves: the day start shows nothing before it.
        const first = tables.find((table) => table.day === day && table.phase);
        expect(first?.phase, `day ${day}`).toBe("roll");
      }
      // Every offer either iPad ever got, from its first frame.
      for (const frames of [game.padFrames, game.pad2Frames]) {
        const offers = framesOf(frames, "deviceView").flatMap(
          (view) => (view.actions as { promptId: string }[] | undefined) ?? [],
        );
        expect(offers.length).toBeGreaterThan(0);
        expect(offers.filter((offer) => offer.promptId.startsWith("regroup"))).toEqual([]);
      }
      for (const frames of [game.padFrames, game.pad2Frames, game.boardFrames]) {
        expect(frames.some((text) => text.includes(REGROUP_TEXT))).toBe(false);
      }
      await expect(boardMain(board)).not.toContainText(REGROUP_TEXT);
      await expect(board.locator("[data-groups-card]")).toHaveCount(0);
      // Still one group: nothing split it.
      expect((await wireTable(board))?.groups).toHaveLength(1);
    } finally {
      await game.context2?.close();
      await context.close();
      await session.host.close();
    }
  });

  test("EV-02, EV-09, EV-21, EV-07, EV-10, EV-25 and C3-11 EV-15/EV-16 (split halves): a queued split survives Continue and applies at the next day start", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const game = await startGame(browser, testInfo, TWO, undefined, true, true, false, {
      markers: NO_EVENTS,
    });
    const { session, context, pad, board } = game;
    const pad2 = bothPads(game)[1] as Page;
    try {
      await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn");

      // C3-11 EV-16 (split half): one "Split party" item, enabled, no reason; no Rejoin item.
      await pad.locator('[data-action="menu"]').click();
      const row = pad.locator('[data-menu] button[data-gear-item="split-party"]');
      await expect(row.locator(".bt-gear-label")).toHaveText("Split party");
      await expect(row).toBeEnabled();
      await expect(row.locator("[data-reason]")).toHaveCount(0);
      await expect(pad.locator('[data-gear-item="rejoin-party"]')).toHaveCount(0);
      const enabled = pad.locator("[data-menu] button[data-gear-item]:not([disabled])");
      for (const item of await enabled.all())
        await expect(item.locator("[data-reason]")).toHaveCount(0);
      await row.click();

      // EV-02 and C3-11 EV-15 (split half): the iPad has the picks, the board mirrors, paused.
      const panel = deviceMain(pad).locator('[data-gear-panel="split"]');
      await expect(panel).toBeVisible({ timeout: 20_000 });
      await expect(panel.locator("[data-see-board]")).toHaveText("See the Story board");
      await expect(panel.locator("h2")).toHaveText("Split party");
      // One pick per hero (in the group's seeded order), then Back.
      await expect(panel.locator("button")).toHaveCount(3);
      const labels = (await panel.locator("button").allTextContents()).map((text) => text.trim());
      expect(labels.at(-1)).toBe("Back");
      expect(labels.slice(0, 2).sort()).toEqual(["Split Halden off", "Split Tilda off"]);
      await expect(panel.locator("[data-copy]")).toHaveText([
        "[COPY: split-party-help]",
        "[COPY: queued-confirm] Queued: takes effect at the next day.",
      ]);
      const boardPanel = board.locator('[data-panel="split"]');
      await expect(boardPanel).toBeVisible({ timeout: 20_000 });
      await expect(boardPanel.locator("button")).toHaveCount(0);
      await expect(boardMain(board)).toHaveAttribute("data-paused", "true");
      // EV-09: the panel next to the draft's #gear-split.
      await waitForBoardAnimationsSettled(pad);
      const ipadShot = testInfo.outputPath("cu04-ev09-ipad-split-panel.png");
      await pad.screenshot({ path: ipadShot });
      await testInfo.attach("cu04-ev09-ipad-split-panel", {
        path: ipadShot,
        contentType: "image/png",
      });
      await mockupShot(browser, testInfo, "#gear-split", "cu04-ev09-mockup-gear-split");

      await panel.locator('button[data-regroup-pick="split"][data-hero="hero-b"]').click();
      await expect(panel.locator('[data-queued="split"][data-hero="hero-b"]')).toHaveText(
        "Split Tilda off",
      );
      await expect(boardPanel.locator('[data-queued="split"][data-hero="hero-b"]')).toBeVisible();
      await closeSplitPanel(pad);
      await expect(boardMain(board)).toHaveAttribute("data-paused", "false");
      // Nothing moves on day 2.
      expect((await wireTable(board))?.groups).toHaveLength(1);
      await expect(board.locator("[data-hero-panel]")).toHaveCount(1);

      // EV-21: quit and Continue keeps the queue. Each iPad takes its hero back.
      await saveQuitContinue(pad, ["hero-a"]);
      await holdHeroesFromTest(pad2, ["hero-b"]);
      await expect.poll(async () => (await wireTable(board))?.day, { timeout: 20_000 }).toBe(2);
      expect((await wireTable(board))?.groups).toHaveLength(1);
      await board.evaluate(() => {
        const win = window as unknown as HookWindow;
        win.__btCardShownAt = null;
        win.__btCardGoneAt = null;
      });
      await playUntil(pad, board, atPhase(board, "roll", 3), "day 3's moves");

      // EV-07, EV-10, C3-11 EV-15: the groups card, two groups, no button, then the day's moves.
      const card = board.locator("[data-groups-card]");
      await expect(card).toBeVisible({ timeout: 5_000 });
      await expect(card.locator("[data-groups-day]")).toHaveText("Day 3");
      await expect(card.locator("[data-group]")).toHaveText(["Group 1: Halden", "Group 2: Tilda"]);
      await expect(card.locator("button, a, [role='button'], [tabindex]")).toHaveCount(0);
      await expect(board.locator("#roll")).toHaveCount(0);
      // Nothing else sits over the card (EV-10): no waiting box while it shows.
      await expect(board.locator("[data-play-waiting]")).toHaveCount(0);
      // EV-07: neither iPad offers a regroup choice or shows the card's controls.
      for (const [index, page] of bothPads(game).entries()) {
        await expectNoRegroupOnPad(page, `iPad ${index + 1}, card day`);
      }
      // The card's frame fits and inks in first; the shot waits for that, inside the 4 s.
      await board.waitForFunction(() => {
        const frame = document.querySelector("[data-groups-card]");
        if (!frame || frame.getBoundingClientRect().width < 300) return false;
        return frame.getAnimations({ subtree: true }).every((a) => a.playState !== "running");
      });
      const boardShot = testInfo.outputPath("cu04-ev10-board-groups-card.png");
      await board.screenshot({ path: boardShot });
      await testInfo.attach("cu04-ev10-board-groups-card", {
        path: boardShot,
        contentType: "image/png",
      });
      await mockupShot(browser, testInfo, "#day-start", "cu04-ev10-mockup-day-start");
      await expect(card).toHaveCount(0, { timeout: 8_000 });
      await expect(board.locator("#roll")).toBeVisible();
      const held = await board.evaluate(() => {
        const win = window as unknown as HookWindow;
        return (win.__btCardGoneAt ?? 0) - (win.__btCardShownAt ?? 0);
      });
      testInfo.annotations.push({ type: "EV-07 card held (ms)", description: String(held) });
      expect(held).toBeGreaterThanOrEqual(3_500);
      expect(held).toBeLessThanOrEqual(6_000);
      expect((await wireTable(board))?.groups).toHaveLength(2);
      expect((await wireTable(board))?.rolls).toHaveLength(2);

      // C3-11 EV-16 (split half): the same item now reads "Rejoin party".
      await pad.locator('[data-action="menu"]').click();
      await expect(
        pad.locator('[data-menu] button[data-gear-item="split-party"] .bt-gear-label'),
      ).toHaveText("Rejoin party");
      await pad.locator("[data-menu]").getByRole("button", { name: "Close" }).click();

      // EV-21 and EV-25: day 4 adds no split and shows no card on a quiet day.
      await playUntil(pad, board, atPhase(board, "roll", 4), "day 4's moves");
      await holdsFor(1_000, async () => {
        await expect(board.locator("[data-groups-card]")).toHaveCount(0);
        expect((await wireTable(board))?.groupsCard ?? null).toBeNull();
        expect((await wireTable(board))?.groups).toHaveLength(2);
      });
      for (const [index, page] of bothPads(game).entries()) {
        await expectNoRegroupOnPad(page, `iPad ${index + 1}, quiet day 4`);
      }
    } finally {
      await game.context2?.close();
      await context.close();
      await session.host.close();
    }
  });

  test("EV-24: a queued Rejoin that cannot apply toasts on the Story board and tells the iPad that queued it", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const game = await startGame(browser, testInfo, TWO, undefined, true, true, false, {
      markers: NO_EVENTS,
    });
    const { session, context, pad, board } = game;
    const pad2 = bothPads(game)[1] as Page;
    try {
      await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn");
      await sendAct(pad, "gear", "pick", { item: "split", pick: "split", heroId: "hero-b" });
      await playUntil(pad, board, atPhase(board, "roll", 3), "day 3's moves");
      expect((await wireTable(board))?.groups).toHaveLength(2);

      // The second iPad queues the Rejoin while the two groups share a space.
      await sendAct(pad2, "gear", "pick", { item: "split", pick: "join", heroId: "hero-b" });
      // The first group walks off, so at day 4 the groups no longer share a space.
      // Poll: the walk prompt reaches the iPad once the card and the day's moves have had their time.
      const sendWalk = () =>
        pad.evaluate(() => {
          const win = window as unknown as HookWindow;
          const walk = (win.__btLastDeviceView?.actions ?? []).find(
            (action) => action.open && action.promptId.startsWith("walk--"),
          );
          if (!walk || !win.__btSessionSocket) return false;
          win.__btSessionSocket.send(
            JSON.stringify({
              v: 2,
              type: "act",
              payload: { promptId: walk.promptId, actionId: "walk", args: {} },
            }),
          );
          return true;
        });
      await expect.poll(sendWalk, { timeout: 15_000 }).toBe(true);
      await expect
        .poll(async () => new Set((await wireTable(board))?.groups?.map((g) => g.spaceId)).size)
        .toBe(2);
      await playUntil(pad, board, atPhase(board, "roll", 4), "day 4's moves");

      // Nothing applied, never silent: the board toasts the code, the queuing iPad is told.
      expect((await wireTable(board))?.groups).toHaveLength(2);
      await expect(board.locator('[data-error-code="regroup-dropped"]')).toBeVisible({
        timeout: 10_000,
      });
      const banner = deviceMain(pad2).locator('[data-presentation="banner"]');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      await expect(banner).toContainText("regroup-dropped");
      await expect(banner).toContainText("Rejoin");
      await expect(board.locator("[data-groups-card]")).toHaveCount(0);
      // The first iPad did not queue it, so it is not told.
      await expect(
        deviceMain(pad).locator('[data-presentation="banner"]', { hasText: "regroup-dropped" }),
      ).toHaveCount(0);
    } finally {
      await game.context2?.close();
      await context.close();
      await session.host.close();
    }
  });

  test("EV-27, EV-29: a cancel leaves nothing, and the host's action queues a split and a rejoin", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const { session, context, pad, board } = await startGame(
      browser,
      testInfo,
      TWO,
      undefined,
      true,
      false,
      false,
      { markers: NO_EVENTS },
    );
    try {
      await playUntil(pad, board, atPhase(board, "turn", 2), "day 2's turn");

      // EV-29: the host's split action, with no panel open, gives the iPad pick's queue entry.
      await sendAct(pad, "gear", "pick", { item: "split", pick: "split", heroId: "hero-b" });
      await openSplitPanel(pad);
      const panel = deviceMain(pad).locator('[data-gear-panel="split"]');
      await expect(panel.locator("[data-queued]")).toHaveCount(1);
      await expect(panel.locator('[data-queued="split"][data-hero="hero-b"]')).toHaveText(
        "Split Tilda off",
      );
      // EV-27: Rejoin for hero B cancels the queued split: no row left, not two.
      await panel.locator('button[data-regroup-pick="join"][data-hero="hero-b"]').click();
      await expect(panel.locator("[data-queued]")).toHaveCount(0);
      await closeSplitPanel(pad);
      await playUntil(pad, board, atPhase(board, "roll", 3), "day 3's moves");
      await holdsFor(1_000, async () => {
        await expect(board.locator("[data-groups-card]")).toHaveCount(0);
        expect((await wireTable(board))?.groups).toHaveLength(1);
      });
      await expect(board.locator('[data-error-code="regroup-dropped"]')).toHaveCount(0);

      // EV-29: the host's split, then its rejoin, each at the next day start through the queue.
      await sendAct(pad, "gear", "pick", { item: "split", pick: "split", heroId: "hero-b" });
      await expect.poll(async () => (await wireTable(board))?.groups?.length).toBe(1);
      await playUntil(pad, board, atPhase(board, "roll", 4), "day 4's moves");
      await expect(board.locator("[data-groups-card] [data-group]")).toHaveCount(2, {
        timeout: 5_000,
      });
      expect((await wireTable(board))?.groups).toHaveLength(2);
      await sendAct(pad, "gear", "pick", { item: "split", pick: "join", heroId: "hero-b" });
      await expect.poll(async () => (await wireTable(board))?.groups?.length).toBe(2);
      await playUntil(pad, board, atPhase(board, "roll", 5), "day 5's moves");
      expect((await wireTable(board))?.groups).toHaveLength(1);
      await expect(board.locator("[data-groups-card] [data-group]")).toHaveCount(1, {
        timeout: 5_000,
      });
      await expect(board.locator('[data-error-code="regroup-dropped"]')).toHaveCount(0);
    } finally {
      await context.close();
      await session.host.close();
    }
  });
});
