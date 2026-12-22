import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { projectGameRecords } from "../../server/events/gameStats.ts";
import { createEventStore } from "../../server/events/store.ts";
import {
  enterWithoutTower,
  enterWithTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
  type WaitClock,
  waitForBoardAnimationsSettled,
} from "./support/acceptance.ts";
import { act, betweenTurnButtons, deviceMain, holdsFor, pressBetween } from "./support/device.ts";
import { editedPacks, unvoiceStoryLines } from "./support/packs.ts";

/**
 * C3/16 (SCR-018, UI-046): the outcome scene on the Story board (1920×1080) and iPad portrait
 * (768×1024). Covers EV-01 through EV-15 plus PT-02 (four fallen buildings). Waits run on the
 * host's fake clock (`fakeWait: true`).
 */

const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const BASE_SEED = "c316-e2e~test-event:none";

const COPY = {
  winScene: "Chapter cleared.",
  winFinaleShattered: "The shard shatters. The Tower's call goes quiet, and the roads are yours.",
  winFinaleHolds:
    "You swear his oath and take up his watch. The Tower called to him once. It will call to you.",
  lossSkulls:
    "The last skull falls. The Tower's shadow covers the land, and the roads are his for good.",
  lossCorruption:
    "One of you hears the Tower call, and goes to it. Without them, the hunt is over.",
  lossBuildings:
    "Four strongholds have fallen. There is nowhere left to hold, and his raiders own the land.",
  tickAuto: "Moves on by itself.",
  help: "The chapter is over. See how it ended; the game stats come next.",
} as const;

const SUMMARY_RE = /^\d+ days\. \d+ quests done\. \d+ skulls on the board\.$/;

type Space = { id: string; kingdom: string; building: string | null };
const EAST_BUILDINGS = (
  JSON.parse(readFileSync(join(import.meta.dirname, "../../engine/board/spaces.json"), "utf8")) as {
    spaces: Space[];
  }
).spaces.filter((space) => space.kingdom === "E" && space.building);
if (EAST_BUILDINGS.length < 4) throw new Error("The base board needs four buildings in E.");

const boardMain = (page: Page) => page.locator("main.bt-board");

/** The outcome narrator lines of the fixture story (#684). */
const OUTCOME_LINES = [
  "chapter-win.01~vo-01",
  "chapter-win.03~vo-01",
  "finale-win.shattered~vo-01",
  "finale-win.oath~vo-01",
  "finale-loss.skulls~vo-01",
  "finale-loss.corruption~vo-01",
  "finale-loss.fallen-buildings~vo-01",
];

type Packs = Awaited<ReturnType<typeof editedPacks>>;

/** The packs with no outcome narration clip, so each outcome beat runs on the host's 4 s timer. */
const silentPacks = () => editedPacks(({ test: story }) => unvoiceStoryLines(story, OUTCOME_LINES));

/** The packs with a clip for one loss line that no browser can play (#684); the rest have none. */
const brokenClipPacks = async (lineId: string): Promise<Packs> => {
  const packs = await editedPacks(({ test: story }) =>
    unvoiceStoryLines(
      story,
      OUTCOME_LINES.filter((id) => id !== lineId),
    ),
  );
  const manifest = JSON.parse(readFileSync(join(packs.packsDir, "test", "manifest.json"), "utf8"));
  const file = manifest.assets[lineId]?.file;
  if (typeof file !== "string") throw new Error(`The fixture story has no clip for ${lineId}.`);
  writeFileSync(join(packs.packsDir, "test", file), "not audio");
  return packs;
};

const installSendCounter = async (page: Page) => {
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data) {
      const win = window as unknown as { __btSent?: number };
      win.__btSent = (win.__btSent ?? 0) + 1;
      return send.call(this, data);
    };
  });
};
const sentCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __btSent?: number }).__btSent ?? 0);

/** A toast fades after a few seconds, so the page notes that it showed, however late we look. */
const recordToast = (page: Page, code: string) =>
  page.evaluate((wanted) => {
    new MutationObserver(() => {
      if (document.querySelector(`[data-error-code="${wanted}"]`)) {
        (window as unknown as { __btToast?: boolean }).__btToast = true;
      }
    }).observe(document.body, { childList: true, subtree: true });
  }, code);
const toastShowed = (page: Page) =>
  page.evaluate(() => (window as unknown as { __btToast?: boolean }).__btToast ?? false);

const installBoardSocket = async (page: Page) => {
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    class BoardSocket extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes("/ws")) {
          (window as unknown as { __btBoardSocket?: WebSocket }).__btBoardSocket = this;
        }
      }
    }
    window.WebSocket = BoardSocket;
  });
};

const reportNarrationEnded = (board: Page, lineId: string) =>
  board.evaluate((id) => {
    const socket = (window as unknown as { __btBoardSocket?: WebSocket }).__btBoardSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No board socket.");
    socket.send(JSON.stringify({ v: 2, type: "narration-ended", payload: { lineId: id } }));
  }, lineId);

type Table = {
  host: Awaited<ReturnType<typeof startAcceptanceHost>>;
  pad: Page;
  board: Page;
  clock: WaitClock;
  close: () => Promise<void>;
};

const openTable = async (
  browser: Browser,
  testInfo: TestInfo,
  options: {
    packs?: Packs;
    /** The fixture as it compiles, every narrator clip and all. */
    voiced?: boolean;
    tower?: boolean;
    seed?: string;
    hints?: "on" | "off";
  } = {},
): Promise<Table> => {
  const packs = options.packs ?? (options.voiced ? undefined : await silentPacks());
  const packsDir = packs?.packsDir;
  const host = await startAcceptanceHost(testInfo, {
    seed: options.seed ?? BASE_SEED,
    fakeWait: true,
    ...(packsDir ? { packsDir } : {}),
  });
  const clock = host.waitClock;
  if (!clock) throw new Error("The host has no fake wait clock.");
  const padContext = await browser.newContext({ baseURL: host.baseURL, ...PORTRAIT });
  const boardContext = await browser.newContext({ baseURL: host.baseURL, viewport: BOARD_SIZE });
  const pad = await padContext.newPage();
  const board = await boardContext.newPage();
  await installBoardSocket(board);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await installSendCounter(pad);
  await pad.goto(`/join?code=${host.host.joinCode}`);
  if (options.tower) await enterWithTower(pad);
  else await enterWithoutTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  const size = pad.locator('button[data-setting="party-size"][data-option="n-1"]');
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  if ((options.hints ?? "off") === "off") {
    const hintsOff = pad.locator('button[data-setting="hints"][data-option="off"]');
    await hintsOff.click();
    await expect(hintsOff).toHaveAttribute("aria-pressed", "true");
  } else {
    const hintsOnBtn = pad.locator('button[data-setting="hints"][data-option="on"]');
    await expect(hintsOnBtn).toHaveAttribute("aria-pressed", "true");
  }
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, ["hero-a"]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await passChapterCard(pad, clock);
  return {
    host,
    pad,
    board,
    clock,
    close: async () => {
      await padContext.close();
      await boardContext.close();
      await host.host.close();
      packs?.remove();
    },
  };
};

const outcomeStageIs = async (table: Pick<Table, "pad" | "board">, stage: string) => {
  await expect(deviceMain(table.pad)).toHaveAttribute("data-outcome-stage", stage, {
    timeout: 20_000,
  });
  await expect(boardMain(table.board)).toHaveAttribute("data-outcome-stage", stage, {
    timeout: 20_000,
  });
};

/** EV-08: bottom toolbar is in viewport, "?" first and gear last, nothing covering them. */
const expectToolbar = async (pad: Page) => {
  const bar = pad.locator("footer.bt-bar--bottom");
  await expect(bar).toBeInViewport();
  const controls = bar.locator(":scope > button, :scope > span > button");
  const helpBtn = controls.first();
  const menuBtn = controls.last();
  await expect(helpBtn).toHaveAttribute("aria-label", "Help");
  await expect(menuBtn).toHaveAttribute("aria-label", "Menu");
  for (const button of [helpBtn, menuBtn]) {
    const covered = await button.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !(top && (top === el || el.contains(top)));
    });
    expect(covered).toBe(false);
  }
};

/** EV-10: "?" opens outcome-scene help, sends only its open and close, does not pause, Close returns cleanly. */
const expectHelp = async (pad: Page, stage: string, sceneId: string) => {
  const beforeSent = await sentCount(pad);
  await pad.locator('footer.bt-bar--bottom button[aria-label="Help"]').click();
  const sheet = pad.locator("[data-help]");
  await expect(sheet).toHaveAttribute("data-help-screen", "outcome-scene");
  await expect(sheet.locator("p")).toHaveText(COPY.help);
  await expect(deviceMain(pad)).toHaveAttribute("data-paused", "false");
  await expect.poll(() => sentCount(pad)).toBe(beforeSent + 1);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  expect(await sentCount(pad)).toBe(beforeSent + 2);
  await expect(deviceMain(pad)).toHaveAttribute("data-outcome-stage", stage);
  await expect(deviceMain(pad)).toHaveAttribute("data-outcome-scene", sceneId);
};

/** EV-01 & EV-11: no Next/Done body buttons on the outcome scene, and auto-advance tick shown. */
const expectNoNext = async (pad: Page) => {
  await expect(deviceMain(pad).locator(".bt-scroll button")).toHaveCount(0);
  await expect(
    deviceMain(pad).locator(
      'button[data-action-id="continue"], button[data-action-id="next"], button[data-action-id="done"]',
    ),
  ).toHaveCount(0);
  await expect(deviceMain(pad).locator("[data-tick-auto]")).toHaveText(COPY.tickAuto);
};

/** Play turns and advance chapter beats until the outcome scene appears on both screens. */
const playUntilOutcome = async (table: Table) => {
  for (let guard = 0; guard < 150; guard += 1) {
    if (await deviceMain(table.pad).getAttribute("data-outcome-stage")) {
      await expect(boardMain(table.board)).toHaveAttribute("data-outcome-stage", /.+/, {
        timeout: 20_000,
      });
      return;
    }
    const actions = ["continue", "record", "end-turn"];
    // A press the panel swaps out from under is looked at again on the next pass.
    if (!(await pressBetween(table.pad, { actions }))) {
      // Nothing is offered: each poll moves the clock, until a button or the outcome shows.
      await expect
        .poll(
          async () => {
            const ready =
              (await deviceMain(table.pad).getAttribute("data-outcome-stage")) !== null ||
              (await betweenTurnButtons(table.pad, actions).count()) > 0;
            // Look first, then move the clock: an advance past the scene would skip it.
            if (!ready) table.clock.advance(4_000);
            return ready;
          },
          { timeout: 20_000 },
        )
        .toBe(true);
    }
  }
  await expect(deviceMain(table.pad)).toHaveAttribute("data-outcome-stage", "scene", {
    timeout: 20_000,
  });
};

const readMenu = async (pad: Page) => {
  await pad.locator('[data-action="menu"]').click();
  const rows = pad.locator("[data-menu] button[data-gear-item]");
  await expect(rows.first()).toBeVisible();
  const states = await rows.evaluateAll((els) =>
    els.map((el) => ({
      id: el.getAttribute("data-gear-item"),
      disabled: (el as HTMLButtonElement).disabled,
      reason: el.querySelector("[data-reason]")?.textContent?.trim() ?? null,
    })),
  );
  await pad.locator("[data-menu]").getByRole("button", { name: "Close" }).click();
  await expect(pad.locator("[data-menu]")).toHaveCount(0);
  return states;
};

const inspectRecords = (databasePath: string) => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const records = projectGameRecords(store);
    const gameId = records[0]?.gameId ?? "";
    const gameRecords = gameId
      ? store.listEvents(gameId).filter((row) => row.kind === "game-record")
      : [];
    return { records, gameRecords, autosave: store.getAutosave() };
  } finally {
    opened.close();
  }
};

const shot = async (page: Page, testInfo: TestInfo, name: string) => {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
};

test.describe("C3/16 outcome scene: win or loss (SCR-018, UI-046)", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-04, EV-06, EV-07, EV-08, EV-09, EV-10, EV-11: skulls loss, CUE-003, toolbar, help, 4 s hold to Game stats", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, {
      tower: true,
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
    });
    try {
      const { pad, board, clock } = table;
      await playUntilOutcome(table);
      await outcomeStageIs(table, "scene");

      // EV-09: happy path reached the outcome scene with 0 gear opens.
      await expect(boardMain(board)).toHaveAttribute("data-gear-opens", "0");

      // EV-01: loss-skulls scene, Painting, exact Loremaster line, no Next.
      const scene = board.locator(
        '.bt-dialog-frame[data-outcome-scene="loss-skulls"][data-outcome-stage="scene"]',
      );
      await expect(scene).toBeVisible();
      await expect(scene.locator("[data-painting]")).toBeVisible();
      await expect(scene.locator("[data-outcome-caption]")).toHaveText(COPY.lossSkulls);
      await expectNoNext(pad);

      // EV-07: CUE-003 fired once on the tower for this loss.
      await expect(scene).toHaveAttribute("data-cue", "CUE-003");
      const defeats = table.host.tower
        .sent()
        .filter((entry) => entry.type === "sequence" && entry.sequence === "defeat");
      expect(defeats).toEqual([{ type: "sequence", sequence: "defeat", soundIndex: 96 }]);

      // EV-04: loss screenshots (board + iPad).
      await waitForBoardAnimationsSettled(board);
      await shot(board, testInfo, "board-loss");
      await shot(pad, testInfo, "ipad-loss");

      // EV-08 & EV-10: toolbar + Help on loss scene.
      await expectToolbar(pad);
      await expectHelp(pad, "scene", "loss-skulls");

      // EV-11: 4 s (±200 ms) auto-advance without audio.
      clock.advance(3_800);
      await holdsFor(250, () => outcomeStageIs(table, "scene"));
      clock.advance(200);
      await outcomeStageIs(table, "summary");

      // EV-01: exact summary line matching regex and fixture numbers; no painting, no Next.
      const summary = board.locator('.bt-dialog-frame[data-outcome-stage="summary"]');
      await expect(summary.locator("[data-painting]")).toHaveCount(0);
      const summaryText = (await summary.locator("[data-outcome-summary]").innerText()).trim();
      expect(summaryText).toMatch(SUMMARY_RE);
      expect(summaryText).toBe("1 days. 0 quests done. 1 skulls on the board.");
      await expectNoNext(pad);

      // EV-08 & EV-10: toolbar + Help on summary line.
      await expectToolbar(pad);
      await expectHelp(pad, "summary", "loss-skulls");

      // EV-06 & EV-11: summary holds 4 s (±200 ms), then moves both devices to Game stats (not session list).
      clock.advance(3_800);
      await holdsFor(250, () => outcomeStageIs(table, "summary"));
      clock.advance(200);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toBeVisible({ timeout: 20_000 });
      await expect(pad.locator("[data-session-buttons]")).toHaveCount(0);
      await expect(board.locator('[data-startup-panel="game-stats"]')).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await table.close();
    }
  });

  test("PT-02: fourth fallen building plays loss-buildings with exact Copy table line", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const skulls = EAST_BUILDINGS.slice(0, 4)
      .map((space, index) => `${space.id}=${index < 3 ? 4 : 3}`)
      .join(",");
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-skulls:${skulls}~test-kingdom:E`,
    });
    try {
      await playUntilOutcome(table);
      await outcomeStageIs(table, "scene");
      const scene = table.board.locator(
        '.bt-dialog-frame[data-outcome-scene="loss-buildings"][data-outcome-stage="scene"]',
      );
      await expect(scene).toBeVisible();
      await expect(scene.locator("[data-painting]")).toBeVisible();
      await expect(scene.locator("[data-outcome-caption]")).toHaveText(COPY.lossBuildings);
      table.clock.advance(4_000);
      await outcomeStageIs(table, "summary");
      await expect(table.board.locator("[data-outcome-summary]")).toHaveText(SUMMARY_RE);
    } finally {
      await table.close();
    }
  });

  test("EV-02: third corruption in a quest scene reaches loss-corruption at once, before day end", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-at:N-dayside~test-quest:N-dayside=curse~test-named:hero-a=feral+lost`,
    });
    try {
      const { pad, board } = table;
      await act(pad, "day-1-roll-done", "continue");
      await act(pad, "enter--hero-a--N-dayside", "enter");
      await pad.locator('button[data-prompt-id$="--pick--quest"]').click();
      await pad.locator('button[data-prompt-id$="--qopt--take-the-curse"]').click();
      await pad.locator('button[data-prompt-id$="--qhero--hero-a"]').click();

      // Immediately on loss-corruption: no skull drop or day end first, and no place still covering it.
      await outcomeStageIs(table, "scene");
      const scene = board.locator(
        '.bt-dialog-frame[data-outcome-scene="loss-corruption"][data-outcome-stage="scene"]',
      );
      await expect(scene).toBeVisible();
      await expect(scene.locator("[data-painting]")).toBeVisible();
      await expect(scene.locator("[data-outcome-caption]")).toHaveText(COPY.lossCorruption);
      await expect(board.locator(".bt-place-still")).toHaveCount(0);
      await expect(pad.locator('button[data-prompt-id^="skull-record--"]')).toHaveCount(0);
    } finally {
      await table.close();
    }
  });

  test("EV-04, EV-05, EV-07, EV-08, EV-09, EV-10: a finale win plays its flag's line, win scene, summary, Game stats; no CUE-003", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, { tower: true });
    try {
      const { pad, board, clock } = table;
      await table.host.host.applyTestSeed(
        "~test-quests-done:herald+ambush~test-finale~test-flag:seal-broken",
      );
      // C5/09: a finale win opens on the ending's line, with no painting and no outcome-scene help.
      await playUntilOutcome(table);
      await outcomeStageIs(table, "closing");

      // EV-09: happy path reached the ending with 0 gear opens.
      await expect(boardMain(board)).toHaveAttribute("data-gear-opens", "0");

      // EV-05: the closing line of the flag first, and not the other one (DEC-664).
      const closing = board.locator(
        '.bt-dialog-frame[data-outcome-scene="win"][data-outcome-stage="closing"]',
      );
      await expect(closing.locator("[data-outcome-caption]")).toHaveText(COPY.winFinaleShattered);
      await expect(closing).not.toContainText(COPY.winFinaleHolds);
      await expectNoNext(pad);

      // EV-05: the win scene second. C5/09 EV-10: with no clip the line holds 4 s (±200 ms).
      clock.advance(3_800);
      await holdsFor(250, () => outcomeStageIs(table, "closing"));
      clock.advance(200);
      await outcomeStageIs(table, "scene");
      const scene = board.locator(
        '.bt-dialog-frame[data-outcome-scene="win"][data-outcome-stage="scene"]',
      );
      await expect(scene).toBeVisible();
      await expect(scene.locator("[data-painting]")).toBeVisible();
      await expect(scene.locator("[data-outcome-caption]")).toHaveText(COPY.winScene);
      await expect(scene).not.toHaveAttribute("data-cue", "CUE-003");
      await expectNoNext(pad);

      // EV-07: CUE-003 never fires on a win.
      expect(
        table.host.tower
          .sent()
          .filter((entry) => entry.type === "sequence" && entry.sequence === "defeat"),
      ).toEqual([]);

      // EV-04: win screenshots (board + iPad).
      await waitForBoardAnimationsSettled(board);
      await shot(board, testInfo, "board-win");
      await shot(pad, testInfo, "ipad-win");

      // EV-08 & EV-10: toolbar + Help on win scene.
      await expectToolbar(pad);
      await expectHelp(pad, "scene", "win");

      // EV-05: summary line third.
      clock.advance(4_000);
      await outcomeStageIs(table, "summary");
      await expect(board.locator("[data-outcome-summary]")).toHaveText(
        "1 days. 2 quests done. 1 skulls on the board.",
      );
      await expectNoNext(pad);
      await expectToolbar(pad);
      await expectHelp(pad, "summary", "win");

      // EV-06: auto-advances to Game stats; still zero defeat cues on the tower.
      clock.advance(4_000);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toBeVisible({ timeout: 20_000 });
      await expect(board.locator('[data-startup-panel="game-stats"]')).toBeVisible({
        timeout: 20_000,
      });
      expect(
        table.host.tower
          .sent()
          .filter((entry) => entry.type === "sequence" && entry.sequence === "defeat"),
      ).toEqual([]);
    } finally {
      await table.close();
    }
  });

  test("EV-03: finale win with seal-broken vs oath-sworn plays two distinct closing lines", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const runFinale = async (flag: string): Promise<string> => {
      const table = await openTable(browser, testInfo);
      try {
        await table.host.host.applyTestSeed(`~test-finale~test-flag:${flag}`);
        await playUntilOutcome(table);
        await outcomeStageIs(table, "closing");
        return (await table.board.locator("[data-outcome-caption]").innerText()).trim();
      } finally {
        await table.close();
      }
    };
    const shattered = await runFinale("seal-broken");
    const holds = await runFinale("oath-sworn");
    expect(shattered).toBe(COPY.winFinaleShattered);
    expect(holds).toBe(COPY.winFinaleHolds);
    expect(shattered).not.toBe(holds);
  });

  test("EV-06, EV-11, EV-12: narrated outcome waits past 4.5 s for audio-end, then summary holds 4 s to Game stats", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E~test-outcome-line:outcome.loss-1`,
    });
    try {
      const { pad, board, clock } = table;
      await playUntilOutcome(table);
      await outcomeStageIs(table, "scene");
      await expectNoNext(pad);

      // EV-12: 4.5 s on the fake clock without audio-end does NOT advance.
      clock.advance(4_500);
      await holdsFor(350, () => outcomeStageIs(table, "scene"));

      // Another line's end does nothing.
      await reportNarrationEnded(board, "unrelated.line");
      await holdsFor(250, () => outcomeStageIs(table, "scene"));

      // Its own narration-ended moves to summary.
      await reportNarrationEnded(board, "outcome.loss-1");
      await outcomeStageIs(table, "summary");

      // EV-06: summary holds 4 s (±200 ms), then moves to Game stats.
      clock.advance(3_800);
      await holdsFor(250, () => outcomeStageIs(table, "summary"));
      clock.advance(200);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toBeVisible({ timeout: 20_000 });
      await expect(board.locator('[data-startup-panel="game-stats"]')).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await table.close();
    }
  });

  test("#684: a real loss names the pack's narration line, and with no clip the 4 s hold runs", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
    });
    try {
      await playUntilOutcome(table);
      await outcomeStageIs(table, "scene");
      await expect(table.board.locator("[data-outcome-line]")).toHaveAttribute(
        "data-outcome-line",
        "finale-loss.skulls~vo-01",
      );
      await expect(table.board.locator("[data-outcome-audio]")).toHaveCount(0);
      table.clock.advance(4_000);
      await outcomeStageIs(table, "summary");
    } finally {
      await table.close();
    }
  });

  test("#684: the test pack's narrator clip plays on the board, and its end moves the scene on", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
      voiced: true,
    });
    try {
      const errors: string[] = [];
      table.board.on("console", (message) => {
        if (message.text().includes("outcome-line-audio")) errors.push(message.text());
      });
      // A real board has been pressed before play begins, which lets the browser start audio.
      await table.board.locator("body").click({ position: { x: 5, y: 5 } });
      await playUntilOutcome(table);
      await expect(table.board.locator("[data-outcome-audio]")).toHaveAttribute(
        "data-outcome-audio",
        "finale-loss.skulls~vo-01",
        { timeout: 20_000 },
      );
      // The host's clock never moves: only the end of the clip can do this.
      await outcomeStageIs(table, "summary");
      expect(errors).toEqual([]);
    } finally {
      await table.close();
    }
  });

  test("#684: a packed clip that cannot play is asked for, and the scene still moves on", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const lineId = "finale-loss.skulls~vo-01";
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
      packs: await brokenClipPacks(lineId),
    });
    try {
      await playUntilOutcome(table);
      await expect(table.board.locator("[data-outcome-audio]")).toHaveAttribute(
        "data-outcome-audio",
        lineId,
        { timeout: 20_000 },
      );
      // The host's clock never moves: only the board's report of the line's end can do this.
      await outcomeStageIs(table, "summary");
    } finally {
      await table.close();
    }
  });

  for (const [name, break_] of [
    [
      "stalls with no error",
      // The request is never answered, so the clip neither plays nor fails.
      (board: Page) => board.route(/finale-loss\.skulls/, () => undefined),
    ],
    [
      "is aborted before it starts",
      (board: Page) =>
        board.evaluate(() => {
          HTMLMediaElement.prototype.play = () =>
            Promise.reject(new DOMException("aborted by the test", "AbortError"));
        }),
    ],
  ] as const) {
    test(`#684: a clip that ${name} does not hold the outcome scene for ever`, async ({
      browser,
    }, testInfo) => {
      test.setTimeout(240_000);
      const table = await openTable(browser, testInfo, {
        seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
        voiced: true,
      });
      try {
        await break_(table.board);
        await recordToast(table.board, "outcome-line-audio");
        await playUntilOutcome(table);
        // The host's clock never moves: only the board's report of the line's end can do this.
        await outcomeStageIs(table, "summary");
        // Never silently: the error toasts on the Story board.
        await expect.poll(() => toastShowed(table.board)).toBe(true);
      } finally {
        await table.close();
      }
    });
  }

  test("EV-13 (run 1), EV-14, EV-15: restart on outcome lands on session screen (lost), Continue closes panels and applies outcome once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const seed = `${BASE_SEED}~test-supply:1~test-kingdom:E`;
    const first = await openTable(browser, testInfo, { seed });
    const { databasePath } = first.host;
    let menuBefore: Awaited<ReturnType<typeof readMenu>> = [];
    try {
      await playUntilOutcome(first);
      await outcomeStageIs(first, "scene");
      menuBefore = await readMenu(first.pad);
      expect(menuBefore.length).toBeGreaterThan(3);

      // Open a gear panel while on the outcome scene before stopping the host.
      await first.pad.locator('[data-action="menu"]').click();
      await first.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(first.board.locator('[data-panel="current-party"]')).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await first.close();
    }

    // Restart the host on the same database.
    const restarted = await startAcceptanceHost(testInfo, { databasePath, seed, fakeWait: true });
    const clock = restarted.waitClock;
    if (!clock) throw new Error("The restarted host has no fake wait clock.");
    const padContext = await browser.newContext({ baseURL: restarted.baseURL, ...PORTRAIT });
    const boardContext = await browser.newContext({
      baseURL: restarted.baseURL,
      viewport: BOARD_SIZE,
    });
    const pad = await padContext.newPage();
    const board = await boardContext.newPage();
    try {
      await board.goto("/board");
      await installSessionSocketHook(pad);
      await pad.goto(`/join?code=${restarted.host.joinCode}`);

      // EV-14: lands on the session screen with the game listed as lost (not half-shown, not in progress).
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-session-buttons]")).toBeVisible({ timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toHaveCount(0);
      await expect(board.locator("[data-outcome-stage]")).toHaveCount(0);
      const rowTexts = (await pad.locator("[data-game-row]").allInnerTexts()).map((t) =>
        t.trim().replace(/\s+/g, " "),
      );
      expect(rowTexts).toContain("Game 1 lost");
      await expect(board.locator("[data-session-row='game']").first()).toContainText(/lost/i);

      // Continue resumes the outcome scene.
      await act(pad, "continue-saved-game", "continue");
      await holdHeroesFromTest(pad, ["hero-a"]);
      await finishPieceCheck(pad);
      await outcomeStageIs({ pad, board }, "scene");

      // EV-15: Menu and panels are closed, unpaused, toolbar present, menu items recomputed identically.
      await expect(pad.locator("[data-menu]")).toHaveCount(0);
      await expect(pad.locator("[data-panel], [data-gear-panel]")).toHaveCount(0);
      await expect(board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(pad);
      expect(await readMenu(pad)).toEqual(menuBefore);

      // EV-13 (run 1): auto-advances once through scene -> summary -> Game stats, one record written.
      clock.advance(4_000);
      await outcomeStageIs({ pad, board }, "summary");
      clock.advance(4_000);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toBeVisible({ timeout: 20_000 });
      const db = inspectRecords(databasePath);
      expect(db.records).toHaveLength(1);
      expect(db.records[0]).toMatchObject({ outcome: "lost", sceneId: "loss-skulls" });
      expect(db.gameRecords).toHaveLength(1);
      expect(db.autosave).toBeNull();
    } finally {
      await padContext.close();
      await boardContext.close();
      await restarted.host.close();
    }
  });

  test("EV-15 (Volume panel with tower): Volume open at restart comes back closed with Volume recomputed", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const seed = `${BASE_SEED}~test-supply:1~test-kingdom:E`;
    const first = await openTable(browser, testInfo, { tower: true, seed });
    const { databasePath } = first.host;
    try {
      await playUntilOutcome(first);
      await outcomeStageIs(first, "scene");
      await first.pad.locator('[data-action="menu"]').click();
      const volume = first.pad.locator('[data-menu] button[data-gear-item="volume"]');
      await expect(volume).toBeEnabled();
      await volume.click();
      await expect(first.pad.locator('[data-gear-panel="volume"]')).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await first.close();
    }

    const restarted = await startAcceptanceHost(testInfo, { databasePath, seed, fakeWait: true });
    const padContext = await browser.newContext({ baseURL: restarted.baseURL, ...PORTRAIT });
    const boardContext = await browser.newContext({
      baseURL: restarted.baseURL,
      viewport: BOARD_SIZE,
    });
    const pad = await padContext.newPage();
    const board = await boardContext.newPage();
    try {
      await board.goto("/board");
      await installSessionSocketHook(pad);
      await pad.goto(`/join?code=${restarted.host.joinCode}`);
      await act(pad, "continue-saved-game", "continue");
      // A saved game that used the tower asks whether to reconnect or go on without on Continue.
      await act(pad, "play-without-tower", "play-without-tower");
      await holdHeroesFromTest(pad, ["hero-a"]);
      await finishPieceCheck(pad);
      await outcomeStageIs({ pad, board }, "scene");

      await expect(pad.locator("[data-menu]")).toHaveCount(0);
      await expect(pad.locator("[data-panel], [data-gear-panel]")).toHaveCount(0);
      await expect(board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(pad);
      const afterMenu = await readMenu(pad);
      expect(afterMenu.find((row) => row.id === "volume")).toEqual({
        id: "volume",
        disabled: true,
        reason: "Only with the tower.",
      });
      expect(afterMenu.find((row) => row.id === "tower")).toEqual({
        id: "tower",
        disabled: false,
        reason: null,
      });
    } finally {
      await padContext.close();
      await boardContext.close();
      await restarted.host.close();
    }
  });

  test("EV-13 (run 2): quit on outcome summary and Continue resumes summary and applies outcome once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const table = await openTable(browser, testInfo, {
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
    });
    try {
      const { pad, board, clock } = table;
      await playUntilOutcome(table);
      await outcomeStageIs(table, "scene");
      clock.advance(4_000);
      await outcomeStageIs(table, "summary");

      // Quit from the gear Menu while on summary.
      await pad.locator('[data-action="menu"]').click();
      await pad.locator('[data-menu] button[data-gear-item="save-and-quit"]').click();
      await pad.locator("[data-menu]").getByRole("button", { name: "Save and quit" }).click();
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-session-buttons]")).toBeVisible({ timeout: 20_000 });

      // Continue from the session screen resumes the exact summary step and advances once.
      await act(pad, "continue-saved-game", "continue");
      await holdHeroesFromTest(pad, ["hero-a"]);
      await finishPieceCheck(pad);
      await outcomeStageIs(table, "summary");
      clock.advance(4_000);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toBeVisible({ timeout: 20_000 });
      await expect(board.locator('[data-startup-panel="game-stats"]')).toBeVisible({
        timeout: 20_000,
      });

      const db = inspectRecords(table.host.databasePath);
      expect(db.records).toHaveLength(1);
      expect(db.records[0]).toMatchObject({ outcome: "lost", sceneId: "loss-skulls" });
      const finished = db.gameRecords.filter(
        (row) => (JSON.parse(row.payload) as { outcome?: string }).outcome !== "quit",
      );
      expect(finished).toHaveLength(1);
      expect(db.autosave).toBeNull();
    } finally {
      await table.close();
    }
  });

  test("Hints On: Day 1 losses (corruption and skulls) show the outcome scene without being hidden by hint.first-day-end", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    // (1) Day 1 corruption loss in a quest scene with default Hints: On.
    const corruptionTable = await openTable(browser, testInfo, {
      hints: "on",
      seed: `${BASE_SEED}~test-at:N-dayside~test-quest:N-dayside=curse~test-named:hero-a=feral+lost`,
    });
    try {
      const { pad, board, clock } = corruptionTable;
      await act(pad, "day-1-roll-done", "continue");
      await act(pad, "enter--hero-a--N-dayside", "enter");
      // First building hint runs on the 4 s real timer; wait until the quest option is enabled.
      const questBtn = pad.locator('button[data-prompt-id$="--pick--quest"]');
      await expect(questBtn).toBeEnabled({ timeout: 20_000 });
      await questBtn.click();
      await pad.locator('button[data-prompt-id$="--qopt--take-the-curse"]').click();
      await pad.locator('button[data-prompt-id$="--qhero--hero-a"]').click();

      await outcomeStageIs(corruptionTable, "scene");
      await expect(boardMain(board)).not.toHaveAttribute("data-hint-hold", "true");
      await expect(board.locator("[data-hint]")).toHaveCount(0);
      const scene = board.locator(
        '.bt-dialog-frame[data-outcome-scene="loss-corruption"][data-outcome-stage="scene"]',
      );
      await expect(scene).toBeVisible();
      await expect(scene.locator("[data-outcome-caption]")).toHaveText(COPY.lossCorruption);
      clock.advance(3_800);
      await holdsFor(250, () => outcomeStageIs(corruptionTable, "scene"));
      clock.advance(200);
      await outcomeStageIs(corruptionTable, "summary");
    } finally {
      await corruptionTable.close();
    }

    // (2) Day 1 skulls loss with default Hints: On.
    const skullsTable = await openTable(browser, testInfo, {
      hints: "on",
      tower: true,
      seed: `${BASE_SEED}~test-supply:1~test-kingdom:E`,
    });
    try {
      const { pad, board, clock } = skullsTable;
      await act(pad, "day-1-roll-done", "continue");
      await act(pad, "end-turn--hero-a", "end-turn");
      // First skull-drop hint runs on the 4 s real timer; wait until skull-drop continue enables,
      // then record the skull landing.
      const dropBtn = pad.locator('button[data-action-id="continue"]').first();
      await expect(dropBtn).toBeEnabled({ timeout: 20_000 });
      await dropBtn.click();
      const recordBtn = pad.locator('button[data-action-id="record"]').first();
      await expect(recordBtn).toBeEnabled({ timeout: 20_000 });
      await recordBtn.click();

      await outcomeStageIs(skullsTable, "scene");
      await expect(boardMain(board)).not.toHaveAttribute("data-hint-hold", "true");
      await expect(board.locator("[data-hint]")).toHaveCount(0);
      const scene = board.locator(
        '.bt-dialog-frame[data-outcome-scene="loss-skulls"][data-outcome-stage="scene"]',
      );
      await expect(scene).toBeVisible();
      await expect(scene.locator("[data-outcome-caption]")).toHaveText(COPY.lossSkulls);
      clock.advance(3_800);
      await holdsFor(250, () => outcomeStageIs(skullsTable, "scene"));
      clock.advance(200);
      await outcomeStageIs(skullsTable, "summary");
      clock.advance(4_000);
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: 20_000 });
      await expect(pad.locator("[data-game-stats]")).toBeVisible({ timeout: 20_000 });
    } finally {
      await skullsTable.close();
    }
  });
});
