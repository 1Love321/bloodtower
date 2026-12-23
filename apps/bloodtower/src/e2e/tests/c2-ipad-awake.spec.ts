import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { startSessionHost } from "../../server/hub/host.ts";
import { createMockTower } from "../../server/tower/mock.ts";
import { bloodtowerTowerFromMock } from "../../server/tower/testAdapter.ts";
import {
  enterWithoutTower,
  finishTonight,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, deviceMain, holdsFor } from "./support/device.ts";
import { copyToE2eArtifacts } from "./support/e2e-artifacts.ts";
import { watchHostErrors } from "./support/hostErrors.ts";
import { e2ePacksDir } from "./support/packs.ts";
import { turnTvOn } from "./support/tv.ts";

const WEB_ROOT = resolve(import.meta.dirname, "../../web/out");
const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const NOTICE = "This iPad may go to sleep. The Menu shows how to keep it awake.";
const IPAD = { width: 768, height: 1024 } as const;

// Acceptance hosts share one logs folder (the database directory). These tests
// run one at a time so a count of new lines is this iPad's line only.
test.describe.configure({ mode: "serial" });

type WakeMode = "grant" | "reject" | "missing";
type WakeCall = { type: string; path: string };

const wakeCalls = async (page: Page): Promise<WakeCall[]> =>
  page.evaluate(() => {
    const raw = sessionStorage.getItem("bt-wake-calls");
    if (!raw) return [];
    return JSON.parse(raw) as WakeCall[];
  });

const screenCalls = (calls: WakeCall[]) => calls.filter((call) => call.type === "screen");

const installWakeLockStub = async (page: Page, mode: WakeMode) => {
  await page.addInitScript((stubMode: WakeMode) => {
    const key = "bt-wake-calls";
    const read = (): WakeCall[] => {
      const raw = sessionStorage.getItem(key);
      if (!raw) return [];
      try {
        return JSON.parse(raw) as WakeCall[];
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        sessionStorage.setItem("bt-wake-calls-error", message);
        return [];
      }
    };
    const push = (type: string) => {
      const next = read();
      next.push({ type, path: location.pathname });
      sessionStorage.setItem(key, JSON.stringify(next));
    };

    if (stubMode === "missing") {
      try {
        delete (navigator as { wakeLock?: unknown }).wakeLock;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        (window as unknown as { __btWakeDeleteError?: string }).__btWakeDeleteError = message;
      }
      Object.defineProperty(navigator, "wakeLock", {
        configurable: true,
        get: () => undefined,
      });
      return;
    }

    const sentinels: Array<{
      released: boolean;
      release: () => Promise<void>;
    }> = [];
    (window as unknown as { __btWakeSentinels: typeof sentinels }).__btWakeSentinels = sentinels;

    const wakeLock = {
      request: async (type: string) => {
        push(type);
        if (stubMode === "reject") {
          throw new DOMException("Wake Lock permission request denied", "NotAllowedError");
        }
        let released = false;
        const listeners: Array<() => void> = [];
        const sentinel = {
          get released() {
            return released;
          },
          release: async () => {
            if (released) return;
            released = true;
            push("release");
            for (const listener of listeners) listener();
          },
          addEventListener: (event: string, listener: () => void) => {
            if (event === "release") listeners.push(listener);
          },
        };
        sentinels.push(sentinel);
        return sentinel;
      },
    };
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      get: () => wakeLock,
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "hidden") return;
      for (const sentinel of [...sentinels]) void sentinel.release();
    });
  }, mode);
};

const errorLines = (databasePath: string, code: string): number => {
  const dir = join(dirname(databasePath), "logs");
  if (!existsSync(dir)) return 0;
  let count = 0;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    const text = readFileSync(join(dir, name), "utf8");
    for (const line of text.split("\n")) {
      if (!line.startsWith("{")) continue;
      const entry = JSON.parse(line) as { code?: string; level?: string };
      if (entry.level === "error" && entry.code === code) count += 1;
    }
  }
  return count;
};

const joinDevice = async (page: Page, joinCode: string) => {
  await page.goto(`/join?code=${joinCode}`);
  await expect(page).toHaveURL(/\/device/);
};

const setVisibility = async (page: Page, state: "hidden" | "visible") => {
  await page.evaluate((next) => {
    const define = (key: "visibilityState" | "hidden", value: string | boolean) => {
      Object.defineProperty(document, key, { configurable: true, get: () => value });
    };
    define("visibilityState", next);
    define("hidden", next === "hidden");
    if (document.visibilityState !== next) {
      throw new Error(`visibilityState stayed ${document.visibilityState}`);
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
};

const openBoard = async (browser: Browser, baseURL: string) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
  const board = await context.newPage();
  await board.goto("/board");
  await expect(board.locator("main")).toBeVisible();
  return { context, board };
};

const expectNoticeLayout = async (page: Page) => {
  const layout = await page.evaluate(() => {
    const notice = document.querySelector("[data-error-code='wake-lock-refused']");
    const bar = document.querySelector("[data-bottom-bar]");
    if (!notice || !bar) return { ok: false, reason: "missing notice or bar" };
    const noticeBox = notice.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const view = { width: window.innerWidth, height: window.innerHeight };
    const missed: string[] = [];
    for (const button of document.querySelectorAll("button")) {
      const box = button.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (x < 0 || y < 0 || x > view.width || y > view.height) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !button.contains(hit))
        missed.push(button.getAttribute("data-action") ?? button.textContent ?? "button");
    }
    return {
      ok: noticeBox.bottom <= barBox.top + 0.5 && missed.length === 0,
      reason: missed.length === 0 ? "" : missed.join(", "),
      noticeBottom: noticeBox.bottom,
      barTop: barBox.top,
    };
  });
  expect(layout.ok, `${layout.reason} notice ${layout.noticeBottom} bar ${layout.barTop}`).toBe(
    true,
  );
};

/** Opens the Menu, reads its keep-awake row, and closes it again (#1181). */
const expectMenuStatus = async (page: Page, status: string, words: RegExp) => {
  await page.locator('[data-action="menu"]').click();
  const row = page.locator("[data-menu] [data-wake-status]");
  await expect(row).toHaveAttribute("data-wake-status", status);
  await expect(row).toContainText(words);
  const close = page.locator("[data-menu] > .bt-menu-close");
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(page.locator("[data-menu]")).toHaveCount(0);
};

test(
  "a joined iPad holds a screen wake lock",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-hold" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    try {
      await installWakeLockStub(page, "grant");
      await joinDevice(page, session.host.joinCode);
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(1);
      const calls = await wakeCalls(page);
      expect(screenCalls(calls).every((call) => call.path === "/device")).toBe(true);
      expect(calls.filter((call) => call.type === "release")).toHaveLength(0);
      const released = await page.evaluate(() => {
        const sentinels =
          (window as unknown as { __btWakeSentinels?: { released: boolean }[] })
            .__btWakeSentinels ?? [];
        return sentinels.some((sentinel) => sentinel.released);
      });
      expect(released).toBe(false);
      await expectMenuStatus(page, "held", /This iPad stays awake/);
      // The browser may take the lock back while the page shows (a low battery): it says so.
      await page.evaluate(async () => {
        const sentinels =
          (window as unknown as { __btWakeSentinels?: { release: () => Promise<void> }[] })
            .__btWakeSentinels ?? [];
        for (const sentinel of sentinels) await sentinel.release();
      });
      await expectMenuStatus(page, "released", /may go to sleep[\s\S]*Auto-Lock/);
      await setVisibility(page, "visible");
      await expectMenuStatus(page, "held", /This iPad stays awake/);
    } finally {
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "the wake lock is asked again when the page is visible",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-visible" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    try {
      await installWakeLockStub(page, "grant");
      await joinDevice(page, session.host.joinCode);
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(1);
      await setVisibility(page, "hidden");
      expect(screenCalls(await wakeCalls(page))).toHaveLength(1);
      await setVisibility(page, "visible");
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(2);
    } finally {
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "a refused wake lock is logged and shown",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-refused" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    const board = await openBoard(browser, session.baseURL);
    const loggedBefore = errorLines(session.databasePath, "wake-lock-refused");
    try {
      await installWakeLockStub(page, "reject");
      await joinDevice(page, session.host.joinCode);
      const banner = page.locator("[data-error-code='wake-lock-refused']");
      await expect(banner).toBeVisible();
      await expect(banner).toContainText(NOTICE);
      await expect(page.locator("[data-action='dismiss-wake-notice']")).toBeEnabled();
      await expect
        .poll(() => errorLines(session.databasePath, "wake-lock-refused") - loggedBefore)
        .toBe(1);
      await expect(board.board.locator("[data-error-code='wake-lock-refused']")).toHaveCount(1);
      await enterWithoutTower(page);
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "pick-story");
      await expect(banner).toBeVisible();
    } finally {
      await board.context.close().catch(() => undefined);
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "a browser with no wake lock API shows wake-lock-unavailable",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-missing" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    const board = await openBoard(browser, session.baseURL);
    const loggedBefore = errorLines(session.databasePath, "wake-lock-unavailable");
    try {
      await installWakeLockStub(page, "missing");
      await joinDevice(page, session.host.joinCode);
      const banner = page.locator("[data-error-code='wake-lock-unavailable']");
      await expect(banner).toBeVisible();
      await expectMenuStatus(page, "unavailable", /cannot keep the screen on[\s\S]*Auto-Lock/);
      await expect
        .poll(() => errorLines(session.databasePath, "wake-lock-unavailable") - loggedBefore)
        .toBe(1);
      await expect(board.board.locator("[data-error-code='wake-lock-unavailable']")).toHaveCount(1);
      await enterWithoutTower(page);
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "pick-story");
    } finally {
      await board.context.close().catch(() => undefined);
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "reload of a joined iPad asks for the wake lock again",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-reload" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    try {
      await installWakeLockStub(page, "grant");
      await joinDevice(page, session.host.joinCode);
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(1);
      await page.reload();
      await expect(page).toHaveURL(/\/device/);
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(2);
    } finally {
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "Done for tonight releases the wake lock",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-leave" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    try {
      await installWakeLockStub(page, "grant");
      await installSessionSocketHook(page);
      await joinDevice(page, session.host.joinCode);
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(1);
      await enterWithoutTower(page);
      await act(page, `continue-pick-story-${STORY_ID}`, "continue");
      await act(page, "continue-game-settings", "continue");
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "claim-heroes");
      await holdHeroesFromTest(page, [...HERO_IDS]);
      await act(page, "continue-claim-heroes", "continue");
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "setup");
      for (const id of SETUP_IDS) {
        await expect(deviceMain(page)).toHaveAttribute("data-setup-step", id);
        if (id === "starting-purse") await act(page, "spin-setup-starting-purse", "spin");
        await act(page, `continue-setup-${id}`, "continue");
      }
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "play");
      await page.locator('[data-action="menu"]').click();
      await act(page, "menu-quit", "quit-story");
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "session");
      const beforeLeave = screenCalls(await wakeCalls(page)).length;
      await finishTonight(page);
      await expect
        .poll(async () => (await wakeCalls(page)).filter((call) => call.type === "release").length)
        .toBe(1);
      expect(screenCalls(await wakeCalls(page))).toHaveLength(beforeLeave);
      await holdsFor(700, async () =>
        expect(screenCalls(await wakeCalls(page))).toHaveLength(beforeLeave),
      );
    } finally {
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "the refused notice matches the mockup and the granted iPad has none",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-mockup" });
    const refusedContext = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const grantedContext = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const refused = await refusedContext.newPage();
    const granted = await grantedContext.newPage();
    try {
      await refused.setViewportSize(IPAD);
      await granted.setViewportSize(IPAD);
      await installWakeLockStub(refused, "reject");
      await installWakeLockStub(granted, "grant");
      await joinDevice(refused, session.host.joinCode);
      await joinDevice(granted, session.host.joinCode);
      const notice = refused.locator("[data-error-code='wake-lock-refused']");
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(NOTICE);
      await expect(granted.locator("[data-error-code]")).toHaveCount(0);
      await expectNoticeLayout(refused);
      const refusedShot = testInfo.outputPath("c2-09-refused-notice.png");
      await refused.screenshot({ path: refusedShot });
      copyToE2eArtifacts(testInfo, refusedShot, "c2-09-refused-notice.png");
      const grantedShot = testInfo.outputPath("c2-09-granted-normal.png");
      await granted.screenshot({ path: grantedShot });
      copyToE2eArtifacts(testInfo, grantedShot, "c2-09-granted-normal.png");
      await refused.locator("[data-action='dismiss-wake-notice']").click();
      await expect(refused.locator("[data-error-code='wake-lock-refused']")).toHaveCount(0);
      await expect(granted.locator("[data-wake-notice]")).toHaveCount(0);
      // Read once is read: coming back asks again and is refused again, and says so in the Menu only.
      await setVisibility(refused, "visible");
      await expect.poll(async () => screenCalls(await wakeCalls(refused)).length).toBe(2);
      await expectMenuStatus(refused, "refused", /refused[\s\S]*Auto-Lock/);
      await expect(refused.locator("[data-wake-notice]")).toHaveCount(0);
    } finally {
      await refusedContext.close().catch(() => undefined);
      await grantedContext.close().catch(() => undefined);
      await session.host.close();
    }
  },
);

test(
  "a host restart asks for the wake lock again",
  { tag: "@ipad-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const session = await startAcceptanceHost(testInfo, { seed: "c2-wake-restart" });
    const context = await browser.newContext({ baseURL: session.baseURL, viewport: IPAD });
    const page = await context.newPage();
    const port = session.host.port;
    const joinCode = session.host.joinCode;
    const { databasePath } = session;
    try {
      await installWakeLockStub(page, "grant");
      await joinDevice(page, joinCode);
      await expect.poll(async () => screenCalls(await wakeCalls(page)).length).toBe(1);
      await session.host.close();
      const tower = createMockTower();
      const restarted = watchHostErrors(
        await startSessionHost({
          port,
          host: "127.0.0.1",
          webRoot: WEB_ROOT,
          packsDir: e2ePacksDir(),
          databasePath,
          tower: bloodtowerTowerFromMock(tower),
          towerWatchMs: 50,
          sleep: async () => undefined,
          seed: "c2-wake-restart",
          graceMs: 100,
          joinCode,
        }),
        "c2-wake-restart",
        testInfo,
      );
      await turnTvOn(restarted.port);
      try {
        await expect
          .poll(async () => screenCalls(await wakeCalls(page)).length, { timeout: 20_000 })
          .toBe(2);
        await expect(page.locator("button[data-prompt-id='base-board-done']")).toBeEnabled();
      } finally {
        await restarted.close();
      }
    } finally {
      await context.close().catch(() => undefined);
      await session.host.close();
    }
  },
);
