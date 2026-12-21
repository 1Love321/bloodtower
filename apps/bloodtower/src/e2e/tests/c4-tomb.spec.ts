import {
  type Browser,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";
import { TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { TOMB_TUNING } from "../../engine/loops/tomb/fixtures.ts";
import {
  buildTomb,
  DIRECTIONS,
  type Direction,
  type Door,
  type TombLayout,
  type TombRoom,
} from "../../engine/loops/tomb/layout.ts";
import {
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { capturePair } from "./support/capturePair.ts";
import { act, actByAction, deviceMain, holdsFor, pressBetween } from "./support/device.ts";
import { expectUpperCornersClear, showErrorBanner } from "./support/ipadLayout.ts";

/**
 * C4/12 (the Tomb on screen) and C4/06 EV-14 and EV-17, through the real host. The group stands at
 * Utar's Barrows (`~test-at:`) and a test seed opens the pack's Barrow there. A tomb is built from
 * the game's seed, so each test picks a seed whose tomb has the rooms it walks. Time runs on the
 * host's fake wait clock.
 */

const STORY_ID = "test";
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const OPENING_IDS = ["grey-stair.01", "grey-stair.02", "grey-stair.03", "grey-stair.04"] as const;
const BARROW = "E-utars-barrows";
const SOLO = ["hero-a"] as const;
const THREE = ["hero-a", "hero-b", "hero-c"] as const;

const HELP_LINE =
  "Pick Left, Ahead or Right on your iPad, then Listen, Bold or On guard on that card. Tap Leave to get out.";
const PIT_LINE = "The floor gives way. Choose one hero to take the fall and lose 4 hit points.";
const ROCKS_LINE = "Stones crash from the ceiling. Every hero loses 2 hit points.";
const LISTEN_LINE = "You listen down the corridor.";
const SIGNET_LINE = "On one bony hand is a ring with the same crest: the Warden's Signet.";

const hpSeed = (party: readonly string[], hp: number) =>
  `~test-hp:${party.map((id) => `${id}=${hp}/10`).join(",")}`;

/** The first seed under `tag` whose tomb `wanted` accepts, with what it found there. */
const findSeed = <T>(
  tag: string,
  extra: string,
  wanted: (tomb: TombLayout) => T | null,
  quest = "barrow",
): { seed: string; found: T } => {
  for (let at = 0; at < 20_000; at += 1) {
    // The quest is in the starting seed: a wild space offers Enter only while a quest is open there.
    const seed = `c412-${tag}-${at}~test-event:none~test-at:${BARROW}~test-quest:${BARROW}=${quest}${extra}`;
    const tomb = buildTomb({
      seed: `${seed}${TEST_SEAT_TOGETHER}:tomb:${quest}`,
      tuning: TOMB_TUNING,
    });
    const found = wanted(tomb);
    if (found !== null) return { seed, found };
  }
  throw new Error(`No seed under ${tag} builds the tomb this test needs.`);
};

const roomBehind = (tomb: TombLayout, door: Door | undefined): TombRoom | null =>
  typeof door === "number" ? (tomb.rooms[door] ?? null) : null;

/** The way from the entrance to the first door `goal` accepts, through empty rooms only. */
const pathTo = (
  tomb: TombLayout,
  goal: (door: Door, room: TombRoom | null) => boolean,
): Direction[] | null => {
  const queue: { at: number; path: Direction[] }[] = [{ at: 0, path: [] }];
  for (const { at, path } of queue) {
    for (const direction of DIRECTIONS) {
      const door = tomb.rooms[at]?.doors[direction];
      if (door === undefined) continue;
      const room = roomBehind(tomb, door);
      if (goal(door, room)) return [...path, direction];
      if (room?.kind === "nothing") queue.push({ at: room.id, path: [...path, direction] });
    }
  }
  return null;
};

type Step = { direction: Direction; kind: TombRoom["kind"]; trap: TombRoom["trap"] };

/**
 * The way from the entrance through `count` rooms that would act again if they were not kept
 * cleared: traps, and at most one battle (the one a test seed can make a one-cut win). Empty
 * rooms may lie between them.
 */
const wayThrough = (tomb: TombLayout, count: number): Step[] | null => {
  const queue: { at: number; way: Step[]; passed: number[] }[] = [{ at: 0, way: [], passed: [0] }];
  for (const { at, way, passed } of queue) {
    for (const direction of DIRECTIONS) {
      const room = roomBehind(tomb, tomb.rooms[at]?.doors[direction]);
      if (!room || passed.includes(room.id) || room.kind === "guardian") continue;
      const next = [...way, { direction, kind: room.kind, trap: room.trap }];
      if (next.filter((step) => step.kind === "battle").length > 1) continue;
      if (next.filter((step) => step.kind !== "nothing").length === count) return next;
      queue.push({ at: room.id, way: next, passed: [...passed, room.id] });
    }
  }
  return null;
};

/** The entrance corridor whose room `wanted` accepts. */
const entranceDoor = (tomb: TombLayout, wanted: (room: TombRoom) => boolean): Direction | null =>
  DIRECTIONS.find((direction) => {
    const room = roomBehind(tomb, tomb.rooms[0]?.doors[direction]);
    return room !== null && wanted(room);
  }) ?? null;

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

/** Counts every time the iPad's Menu or help sheet comes up, however it was asked for. */
const installOpenCounter = async (page: Page) => {
  await page.addInitScript(() => {
    const win = window as unknown as { __btOpens: { menu: number; help: number } };
    win.__btOpens = { menu: 0, help: 0 };
    const up = { menu: false, help: false };
    new MutationObserver(() => {
      for (const key of ["menu", "help"] as const) {
        const now = document.querySelector(`[data-${key}]`) !== null;
        if (now && !up[key]) win.__btOpens[key] += 1;
        up[key] = now;
      }
    }).observe(document, { childList: true, subtree: true });
  });
};
const opens = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __btOpens: { menu: number; help: number } }).__btOpens,
  );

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

const grantWakeLock = async (page: Page) => {
  await page.addInitScript(() => {
    const lock = {
      request: async () => ({
        released: false,
        release: async () => {},
        addEventListener: () => {},
      }),
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, get: () => lock });
  });
};

type Host = Awaited<ReturnType<typeof startAcceptanceHost>>;
type Game = { session: Host; context: BrowserContext; pad: Page; board: Page };

const openTable = async (browser: Browser, session: Host): Promise<Game> => {
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await installBoardSocket(board);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await installSendCounter(pad);
  await installOpenCounter(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  return { session, context, pad, board };
};

const hostFor = (testInfo: TestInfo, seed: string, databasePath?: string) =>
  startAcceptanceHost(testInfo, {
    seed,
    databasePath,
    lanHost: () => "192.0.2.10",
    seatTogether: true,
    fakeWait: true,
  });

const startGame = async (
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  party: readonly string[],
): Promise<Game> => {
  const game = await openTable(browser, await hostFor(testInfo, seed));
  const { pad, board, session } = game;
  await enterWithoutTower(pad);
  await act(pad, `continue-pick-story-${STORY_ID}`, "continue");
  const size = pad.locator(
    `button[data-setting="party-size"][data-option="n-${party.length}"][data-action="set"]`,
  );
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, [...party]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "continue-begin", "continue");
  for (const id of OPENING_IDS) {
    await act(pad, `continue-opening-${id.replace(".", "-")}`, "continue");
  }
  await passChapterCard(pad, session.waitClock);
  await actByAction(pad, "continue");
  await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
  return game;
};

/** Continue on a new host over the same database: the saved party is picked, then play goes on. */
const resume = async (
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  databasePath: string,
  party: readonly string[],
): Promise<Game> => {
  const game = await openTable(browser, await hostFor(testInfo, seed, databasePath));
  await act(game.pad, "continue-saved-game", "continue");
  await holdHeroesFromTest(game.pad, [...party]);
  await finishPieceCheck(game.pad);
  await expect(deviceMain(game.pad)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
  return game;
};

const closeAll = async (game: Game) => {
  await game.context.close();
  await game.session.host.close();
};

const quit = async (game: Game) => {
  await game.pad.locator('[data-action="menu"]').click();
  await game.pad.locator('button[data-gear-item="save-and-quit"]').click();
  await game.pad.locator("[data-menu]").getByRole("button", { name: "Save and quit" }).click();
  await expect(deviceMain(game.pad)).toHaveAttribute("data-screen", "session", { timeout: 30_000 });
};

const tombState = (board: Page, state: string) =>
  board.locator(`[data-tomb][data-tomb-state="${state}"]`);
const tombLine = (board: Page, key: string) => board.locator(`[data-tomb-line="${key}"]`);
const corridor = (pad: Page, direction: Direction) =>
  deviceMain(pad).locator(`[data-corridor="${direction}"]`);

/** Enters the space and picks Quest: the pack's Barrow (or the seed's test Tomb) is up. */
const enterTomb = async (game: Game) => {
  await actByAction(game.pad, "enter");
  const quest = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  await expect(quest).toBeEnabled({ timeout: 20_000 });
  await quest.click();
  await expect(game.board.locator("[data-tomb]")).toBeVisible({ timeout: 20_000 });
};

/** One button per hero, each its name and nothing else, in the group's own order. */
const expectNameButtons = async (buttons: Locator, names: readonly string[]) => {
  await expect(buttons).toHaveCount(names.length);
  await expect.poll(async () => (await buttons.allInnerTexts()).sort()).toEqual([...names]);
};

/** One Tomb press, acknowledged by the host. */
const tombPress = async (pad: Page, selector: string) => {
  const button = deviceMain(pad).locator(selector);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${selector} has no prompt id.`);
  await act(pad, promptId, "tomb");
};

const go = (pad: Page, direction: Direction, how: "bold" | "guard" | "listen") =>
  tombPress(pad, `[data-corridor="${direction}"] [data-tomb-press="${how}"]`);

/** Walks empty rooms, bold, waiting for each to be the current one on the map. */
const walk = async (game: Game, path: readonly Direction[], from = 1) => {
  for (const [index, direction] of path.entries()) {
    await go(game.pad, direction, "bold");
    await expect(game.board.locator(`[data-room="${from + index + 1}"][data-current]`)).toBeVisible(
      {
        timeout: 20_000,
      },
    );
  }
};

const battleButton = (pad: Page, suffix: string) =>
  deviceMain(pad).locator(`button[data-action-id="battle"][data-prompt-id$="${suffix}"]`);

const pressBattle = async (pad: Page, suffix: string) => {
  const button = battleButton(pad, suffix);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${suffix} has no prompt id.`);
  await act(pad, promptId, "battle");
};

/** Runs the fake clock until `done` shows: result beats move on by themselves. */
const tickUntil = async (game: Game, done: () => Promise<boolean>) => {
  await expect
    .poll(
      async () => {
        if (await done()) return true;
        game.session.waitClock?.advance(4_100);
        return false;
      },
      { timeout: 30_000, intervals: [300] },
    )
    .toBe(true);
};

const shows = async (page: Page, selector: string) => (await page.locator(selector).count()) > 0;

/** The group's turn is over or has moves left: plays the day round until Enter is offered here. */
const untilEnterOffered = async (game: Game) => {
  const enter = deviceMain(game.pad).locator('button[data-action-id="enter"]:enabled');
  await expect
    .poll(
      async () => {
        if ((await enter.count()) > 0) return true;
        const presses = { actions: ["continue", "record", "done", "end-turn"] };
        if (!(await pressBetween(game.pad, presses))) game.session.waitClock?.advance(4_100);
        return false;
      },
      { timeout: 90_000, intervals: [300] },
    )
    .toBe(true);
};

/**
 * A way from a three-door entrance to the Exit through a Falling Rocks room and exactly one battle,
 * and an entrance door beside it to listen at.
 */
const wayThroughEverything = (tomb: TombLayout) => {
  const first = DIRECTIONS.filter((d) => tomb.rooms[0]?.doors[d] !== undefined);
  if (first.length !== 3) return null;
  type Step = { direction: Direction; kind: "nothing" | "trap" | "battle" | "exit" };
  const queue: { at: number; steps: Step[] }[] = [{ at: 0, steps: [] }];
  for (const { at, steps } of queue) {
    for (const direction of DIRECTIONS) {
      const door = tomb.rooms[at]?.doors[direction];
      if (door === undefined) continue;
      if (door === "exit") {
        const battles = steps.filter((s) => s.kind === "battle").length;
        const listen = first.find((d) => d !== steps[0]?.direction);
        if (battles === 1 && steps.some((s) => s.kind === "trap") && listen) {
          return { listen, steps: [...steps, { direction, kind: "exit" as const }] };
        }
        continue;
      }
      const room = tomb.rooms[door];
      if (!room || room.kind === "guardian" || room.trap === "pit") continue;
      queue.push({ at: room.id, steps: [...steps, { direction, kind: room.kind }] });
    }
  }
  return null;
};

const expectToolbar = async (page: Page) => {
  const footer = page.locator("footer.bt-bar--bottom");
  await expect(footer).toBeVisible();
  await expect(footer).toBeInViewport();
  const buttons = footer.locator("button");
  await expect(buttons.first()).toHaveText("?");
  await expect(buttons.last()).toHaveAttribute("data-action", "menu");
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

/** "?" then Close: the Tomb's sheet on the iPad only, nothing sent, the same state after (EV-11). */
const checkHelp = async (game: Game, state: string) => {
  const { pad, board } = game;
  const sentBefore = await sentCount(pad);
  const paused = await deviceMain(pad).getAttribute("data-paused");
  await pad.locator('footer.bt-bar--bottom [data-action="help"]').click();
  const sheet = pad.locator("[data-help]");
  await expect(sheet).toHaveAttribute("data-help-screen", "tomb-screens");
  await expect(sheet.locator("p")).toHaveText(HELP_LINE);
  await expect(board.locator("[data-help]")).toHaveCount(0);
  await expect(deviceMain(pad)).toHaveAttribute("data-paused", paused ?? "false");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  expect(await sentCount(pad)).toBe(sentBefore);
  await expect(tombState(board, state)).toBeVisible();
};

/** The board and the iPad, through capturePair (#868). */
const shoot = (testInfo: TestInfo, name: string, game: Game) =>
  capturePair(testInfo, { board: game.board, pads: [game.pad], pairId: name });

/** The picture is on the board and its file decoded: a broken image has no natural width. */
const expectArt = async (board: Page, assetId: string) => {
  const picture = board.locator(`img[data-tomb-art="${assetId}"]`).first();
  await expect(picture).toHaveCount(1);
  await expect
    .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
};

/** Every found room and the Exit, as the map draws them. */
const mapCells = (board: Page) =>
  board
    .locator("[data-tomb-map] [data-room], [data-tomb-map] [data-exit]")
    .evaluateAll((cells) =>
      cells.map(
        (cell) =>
          `${cell.getAttribute("data-cell")}:${cell.getAttribute("data-room") ?? "exit"}:${cell.hasAttribute("data-current")}`,
      ),
    );

/** Each corridor card's three presses share one row, each label on one line, inside its card. */
const expectPressRows = async (pad: Page, at: string) => {
  const cards = await pad.locator("[data-corridor]").evaluateAll((rows) =>
    rows.map((card) => {
      const presses = [...card.querySelectorAll("button")].map((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top / 8)));
        const box = button.getBoundingClientRect();
        return { top: Math.round(box.top), right: box.right, lines: lines.size };
      });
      return { inner: card.getBoundingClientRect().right, presses };
    }),
  );
  expect(cards.length, `${at}: corridor cards`).toBe(3);
  for (const card of cards) {
    expect(card.presses.length, `${at}: presses on a card`).toBe(3);
    expect(new Set(card.presses.map((p) => p.top)).size, `${at}: press rows`).toBe(1);
    for (const press of card.presses) {
      expect(press.lines, `${at}: lines in a press label`).toBe(1);
      expect(press.right, `${at}: press inside its card`).toBeLessThanOrEqual(card.inner);
    }
  }
};

test.describe("C4/12 the Tomb on screen", { tag: "@ipad-only" }, () => {
  test("#658: with an error banner the Tomb clears the upper corners, one press row a card", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const { seed } = findSeed("banner", "", (tomb) =>
      Object.keys(tomb.rooms[0]?.doors ?? {}).length === 3 ? true : null,
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad } = game;
    try {
      await enterTomb(game);
      await expect(deviceMain(pad).locator("[data-corridor]")).toHaveCount(3);
      await showErrorBanner(pad);
      await expect(pad.locator(".bt-device-banner")).toBeVisible();
      await expectUpperCornersClear(pad, "tomb with an error banner");
      await expectPressRows(pad, "768x1024 with an error banner");
      await pad.screenshot({ path: testInfo.outputPath("tomb-banner.png") });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-01, 02, 03, 06, 09, 10, 11 and C4/06 EV-17(a): the happy path to a won battle", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed(
      "happy",
      "~test-advantages:hero-a=1+2~test-battle:wounds=1",
      (tomb) => {
        if (Object.keys(tomb.rooms[0]?.doors ?? {}).length !== 3) return null;
        for (const first of DIRECTIONS) {
          const room = roomBehind(tomb, tomb.rooms[0]?.doors[first]);
          if (room?.kind !== "nothing") continue;
          for (const second of DIRECTIONS) {
            if (roomBehind(tomb, room.doors[second])?.kind === "battle") return { first, second };
          }
        }
        return null;
      },
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad, board } = game;
    try {
      await enterTomb(game);
      // EV-01, #1191: the room fills the frame, with the plan in its upper right corner.
      await expect(tombLine(board, "title")).toHaveText("The barrow. Rooms found: 1.");
      const map = await board.locator("[data-tomb-map]").boundingBox();
      const view = await board.locator("[data-tomb] [data-view]").boundingBox();
      if (!map || !view) throw new Error("The room or its plan is not drawn.");
      expect(map.x).toBeGreaterThan(view.x + view.width / 2);
      expect(map.x + map.width).toBeLessThanOrEqual(view.x + view.width);
      expect(map.y + map.height).toBeLessThan(view.y + view.height * 0.6);
      await expect(tombLine(board, "corridor")).toHaveText("A cold corridor. Three doors wait.");
      // EV-02: three corridor cards, each with its own presses, and Leave.
      await expect(deviceMain(pad).locator("[data-corridor]")).toHaveCount(3);
      await expect(deviceMain(pad).locator('[data-tomb-press="listen"]')).toHaveCount(3);
      await expect(deviceMain(pad).locator('[data-tomb-press="leave"]')).toHaveText("Leave");
      await expect(deviceMain(pad).locator("[data-tomb-title]")).toHaveText("Choose a way");
      await expectToolbar(pad);
      await checkHelp(game, "corridors");
      await expectArt(board, "painting.keep-crypt~ahead-corridor");
      await shoot(testInfo, "ev05-tomb", game);

      // EV-06: into room 2, which glows; the Exit is drawn; the Advantages are counted.
      await walk(game, [found.first]);
      await expect(board.locator("[data-undead-advantage]")).toHaveAttribute(
        "data-undead-advantage",
        "3",
      );
      await expect(board.locator("[data-undead-advantage]")).toHaveText("Undead Advantage: 3.");
      await expect(board.locator("[data-exit]")).toBeVisible();
      await expect(board.locator("[data-tomb-map] [data-current]")).toHaveCount(1);

      // EV-03, C4/06 EV-17(a): Bold into a count-1 foe is won at once, in the view half.
      await go(pad, found.second, "bold");
      await expect(tombState(board, "battle")).toBeVisible({ timeout: 20_000 });
      await expect(tombLine(board, "battle")).toHaveText("Something wakes in the dark.");
      await expect(board.locator('[data-view="battle"] [data-battle-scene]')).toBeVisible();
      await expect(board.locator("[data-tomb-map]")).toBeVisible();
      await expect(board.locator("[data-foe-strength]")).toHaveAttribute("data-foe-strength", "0");
      await expect(board.locator("[data-battle-scene]")).toHaveAttribute(
        "data-battle-beat",
        /victory|reward/,
      );
      await expect(battleButton(pad, "--fight")).toHaveCount(0);
      await expect(battleButton(pad, "--retreat")).toHaveCount(0);
      await expectToolbar(pad);
      await shoot(testInfo, "ev03-battle", game);
      await checkHelp(game, "battle");
      // The won battle gives way to the next screen by itself.
      await tickUntil(game, () => shows(board, '[data-tomb-state="corridors"]'));
    } finally {
      await closeAll(game);
    }
  });

  test("EV-10, EV-01: three cards, a listen, a trap, a battle and the Exit with no Menu or help", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed(
      "everything",
      `${hpSeed(SOLO, 10)}~test-battle:wounds=1`,
      wayThroughEverything,
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad, board } = game;
    try {
      const before = await opens(pad);
      await enterTomb(game);
      await expect(deviceMain(pad).locator("[data-corridor]")).toHaveCount(3);
      await go(pad, found.listen, "listen");
      await expect(deviceMain(pad).locator("[data-tomb-listen-line]")).toHaveText(LISTEN_LINE);
      let room = 1;
      for (const step of found.steps) {
        await go(pad, step.direction, "bold");
        if (step.kind === "exit") break;
        room += 1;
        await expect(board.locator(`[data-room="${room}"][data-current]`)).toBeVisible({
          timeout: 20_000,
        });
        if (step.kind === "nothing") continue;
        await expect(tombState(board, step.kind)).toBeVisible({ timeout: 20_000 });
        await tickUntil(game, () => shows(board, '[data-tomb-state="corridors"]'));
      }
      // EV-01: the barrow's own words at the Exit.
      await expect(tombState(board, "exit")).toBeVisible({ timeout: 20_000 });
      await expect(tombLine(board, "title")).toHaveText(`The barrow. Rooms found: ${room}.`);
      await expect(tombLine(board, "exit")).toHaveText("The way out is open.");
      await tombPress(pad, '[data-tomb-press="leave"]');
      await expect(board.locator("[data-tomb]")).toHaveCount(0, { timeout: 20_000 });
      // EV-10: neither came up on the whole way, and the counter does see one when asked for.
      expect(await opens(pad)).toEqual(before);
      await pad.locator('footer.bt-bar--bottom [data-action="help"]').click();
      await pad.locator("[data-help]").getByRole("button", { name: "Close" }).click();
      await pad.locator('footer.bt-bar--bottom [data-action="menu"]').click();
      await expect(pad.locator("[data-menu]")).toBeVisible();
      expect(await opens(pad)).toEqual({ menu: before.menu + 1, help: before.help + 1 });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-08, 09, 11, 14: a listen sounds on the board and strikes Bold out", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed("listen", "", (tomb) =>
      entranceDoor(tomb, (room) => room.kind === "trap" && room.hint === "trap"),
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad, board } = game;
    try {
      await enterTomb(game);
      const sound = board.waitForResponse((response) =>
        response.url().endsWith("/packs/base/by-id/snd.listen-trap"),
      );
      await go(pad, found, "listen");
      await expect(tombLine(board, "listen-hint")).toHaveText(
        "You hear something behind the door.",
      );
      const cue = board.locator("audio[data-tomb-cue]");
      await expect(cue).toHaveAttribute("data-tomb-cue", "snd.listen-trap");
      await expect(cue).toHaveAttribute("data-cue-plays", "1");
      expect((await sound).ok()).toBe(true);
      await expect(deviceMain(pad).locator("[data-tomb-listen-line]")).toHaveText(LISTEN_LINE);
      await expect(deviceMain(pad).getByText("You hear something behind the door.")).toHaveCount(0);
      await expect(corridor(pad, found).locator("[data-tomb-struck] s")).toHaveText("Bold");
      await expect(corridor(pad, found).locator('[data-tomb-press="bold"]')).toHaveCount(0);
      await expect(corridor(pad, found).locator('[data-tomb-press="guard"]')).toBeEnabled();
      await expectToolbar(pad);
      await checkHelp(game, "corridors");
      await shoot(testInfo, "ev05-listen", game);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-07, 09, 11, 14, 15: the Pit waits for the pick and hurts only that hero", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed("pit", hpSeed(THREE, 10), (tomb) =>
      entranceDoor(tomb, (room) => room.trap === "pit"),
    );
    const game = await startGame(browser, testInfo, seed, THREE);
    const { pad, board } = game;
    try {
      await enterTomb(game);
      await go(pad, found, "bold");
      await expect(board.locator('[data-view="trap"]')).toBeVisible({ timeout: 20_000 });
      await expect(tombLine(board, "trap")).toHaveText("A trap.");
      await expect(tombLine(board, "trap-result")).toHaveText(PIT_LINE);
      await expect(board.locator("[data-tomb-map]")).toBeVisible();
      await expectArt(board, "painting.trap-pit");
      const picks = deviceMain(pad).locator('[data-tomb-picker="pit"] button');
      game.session.waitClock?.advance(30_000);
      await holdsFor(500, () => expect(picks).toHaveCount(3));
      await expectNameButtons(picks, ["Halden", "Silas", "Tilda"]);
      await expect(deviceMain(pad).locator("[data-tomb-title]")).toHaveText("Who takes the fall?");
      await expect(deviceMain(pad).locator("[data-tomb-pit-line]")).toHaveText(PIT_LINE);
      await expectToolbar(pad);
      await checkHelp(game, "trap");
      await shoot(testInfo, "ev05-trap", game);
      await tombPress(pad, '[data-tomb-press="victim-hero-b"]');
      await expect(board.locator('[data-trap-hero="hero-b"] [data-hp]')).toHaveAttribute(
        "data-hp",
        "6/10",
      );
      for (const id of ["hero-a", "hero-c"]) {
        await expect(board.locator(`[data-trap-hero="${id}"] [data-hp]`)).toHaveAttribute(
          "data-hp",
          "10/10",
        );
      }
    } finally {
      await closeAll(game);
    }
  });

  test("EV-12, 13, 14, 17: Falling Rocks moves on by itself, once, across a restart", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed("rocks", hpSeed(SOLO, 10), (tomb) =>
      entranceDoor(tomb, (room) => room.trap === "falling-rocks"),
    );
    const first = await startGame(browser, testInfo, seed, SOLO);
    const { databasePath } = first.session;
    try {
      await enterTomb(first);
      await go(first.pad, found, "bold");
      await expect(tombState(first.board, "trap")).toBeVisible({ timeout: 20_000 });
      await expect(tombLine(first.board, "trap-result")).toHaveText(ROCKS_LINE);
      await expect(first.board.locator("[data-trap-hero] [data-hp]")).toHaveAttribute(
        "data-hp",
        "8/10",
      );
    } finally {
      // EV-17: the host stops during the beat, with no quit.
      await closeAll(first);
    }
    const game = await resume(browser, testInfo, seed, databasePath, SOLO);
    const { pad, board } = game;
    try {
      await expect(tombState(board, "trap")).toBeVisible({ timeout: 20_000 });
      await expect(board.locator("[data-trap-hero] [data-hp]")).toHaveAttribute("data-hp", "8/10");
      await expect(deviceMain(pad).locator("[data-see-board]")).toHaveText("See the Story board.");
      await expect(deviceMain(pad).locator("[data-tick-auto]")).toHaveText("Moves on by itself.");
      await expect(deviceMain(pad).getByRole("button", { name: "Next" })).toHaveCount(0);
      // EV-12 with no audio: still on the beat just before 4 s, gone just after.
      game.session.waitClock?.advance(3_800);
      await holdsFor(500, () => expect(tombState(board, "trap")).toBeVisible());
      game.session.waitClock?.advance(400);
      await expect(tombState(board, "corridors")).toBeVisible({ timeout: 20_000 });
      await expect(board.locator("[data-tomb-map] [data-current]")).toHaveAttribute(
        "data-room",
        "2",
      );
    } finally {
      await closeAll(game);
    }
  });

  test("EV-12, 13: a narrated trap beat holds past 4 s and ends with its audio", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const line = "tomb.rocks.test";
    const { seed, found } = findSeed("narrated", `~test-battle-line:${line}`, (tomb) =>
      entranceDoor(tomb, (room) => room.trap === "falling-rocks"),
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad, board } = game;
    try {
      await enterTomb(game);
      await go(pad, found, "bold");
      await expect(board.locator("[data-tomb]")).toHaveAttribute("data-trap-line", line, {
        timeout: 20_000,
      });
      game.session.waitClock?.advance(4_500);
      await holdsFor(500, () => expect(tombState(board, "trap")).toBeVisible());
      await reportNarrationEnded(board, line);
      await expect(tombState(board, "corridors")).toBeVisible({ timeout: 20_000 });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-04, EV-01: seven rooms and the Exit on the grid; a test Tomb reads the plain lines", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed(
      "seven",
      "",
      (tomb) => (tomb.rooms.length === 7 ? pathTo(tomb, (door) => door === "exit") : null),
      "crypt",
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad, board } = game;
    try {
      await enterTomb(game);
      await expect(tombLine(board, "title")).toHaveText("The Tomb. Rooms found: 1.");
      await walk(game, found.slice(0, -1));
      await go(pad, found.at(-1) as Direction, "bold");
      await expect(tombState(board, "exit")).toBeVisible({ timeout: 20_000 });
      await expect(tombLine(board, "exit")).toHaveText("The Exit is open.");
      await expect(deviceMain(pad).locator("[data-tomb-title]")).toHaveText("The Exit");
      await expect(deviceMain(pad).locator('[data-tomb-press="leave"]')).toHaveClass(/bt-primary/);
      await expect(deviceMain(pad).locator("[data-corridor]")).toHaveCount(0);
      await expectToolbar(pad);
      await checkHelp(game, "exit");
      await game.session.host.applyTestSeed("~test-tomb-reveal");
      await expect(board.locator("[data-tomb-map] [data-room]")).toHaveCount(7);
      await expect(board.locator("[data-tomb-map] [data-exit]")).toHaveCount(1);
      await expect(board.locator("[data-tomb-map] [data-cell]")).toHaveCount(16);
      const entrance = await board.locator('[data-room="1"]').getAttribute("data-cell");
      expect(entrance?.split("-").some((n) => n === "0" || n === "3")).toBe(true);
      await shoot(testInfo, "ev04-map", game);
      await tombPress(pad, '[data-tomb-press="leave"]');
      await expect(board.locator("[data-tomb]")).toHaveCount(0, { timeout: 20_000 });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-16, EV-18 and C4/06 EV-14: the map and its rooms survive a quit and Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    // A way that clears three rooms that would act again (the entrance, dealt already cleared, is
    // not one of them). A build that forgot any of them would spring or fight it on the way back.
    const deeper = findSeed("keep", "~test-hp:hero-a=30/30~test-battle:wounds=1", (tomb) =>
      wayThrough(tomb, 3),
    );
    const first = await startGame(browser, testInfo, deeper.seed, SOLO);
    const { databasePath } = first.session;
    let before: string[] = [];
    try {
      await enterTomb(first);
      for (const [index, step] of deeper.found.entries()) {
        await walk(first, [step.direction], index + 1);
        if (step.kind === "nothing") continue;
        const view = step.kind === "trap" ? "trap" : "battle";
        await expect(first.board.locator(`[data-view="${view}"]`)).toBeVisible({ timeout: 20_000 });
        if (step.trap === "pit") await tombPress(first.pad, '[data-tomb-press="victim-hero-a"]');
        await tickUntil(first, () => shows(first.board, '[data-tomb-state="corridors"]'));
      }
      before = await mapCells(first.board);
      expect(before).toHaveLength(deeper.found.length + 2);
      await quit(first);
    } finally {
      await closeAll(first);
    }
    const second = await resume(browser, testInfo, deeper.seed, databasePath, SOLO);
    try {
      await expect(tombState(second.board, "corridors")).toBeVisible({ timeout: 20_000 });
      expect(await mapCells(second.board)).toEqual(before);
      // EV-18: a gear panel is open when the host stops.
      await second.pad.locator('[data-action="menu"]').click();
      // The Menu greys Volume out with no tower linked, so the party panel stands in.
      await expect(
        second.pad.locator('[data-menu] button[data-gear-item="volume"]'),
      ).toBeDisabled();
      await second.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(second.board.locator('[data-panel="current-party"]')).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await closeAll(second);
    }
    const third = await resume(browser, testInfo, deeper.seed, databasePath, SOLO);
    try {
      await expect(tombState(third.board, "corridors")).toBeVisible({ timeout: 20_000 });
      expect(await mapCells(third.board)).toEqual(before);
      await expect(third.pad.locator("[data-menu], [data-gear-panel]")).toHaveCount(0);
      await expect(third.board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(third.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(third.pad);
      // C4/06 EV-14: leave and re-enter after the Continues. The same map, all three still cleared.
      await tombPress(third.pad, '[data-tomb-press="leave"]');
      await expect(third.board.locator("[data-tomb]")).toHaveCount(0, { timeout: 20_000 });
      await untilEnterOffered(third);
      await enterTomb(third);
      const spots = (cells: string[]) => cells.map((cell) => cell.replace(/:(true|false)$/, ""));
      expect(spots(await mapCells(third.board))).toEqual(spots(before));
      for (const [index, step] of deeper.found.entries()) {
        await walk(third, [step.direction], index + 1);
        // A cleared room asks nothing: no trap springs and no foe waits, the corridors are there
        // at once. The host's wait clock stands still here, so a trap that sprang would stay.
        await expect(tombState(third.board, "corridors")).toBeVisible({ timeout: 20_000 });
        await expect(third.board.locator('[data-view="trap"], [data-view="battle"]')).toHaveCount(
          0,
        );
        await expect(deviceMain(third.pad).locator('[data-tomb-picker="pit"]')).toHaveCount(0);
        await expect(deviceMain(third.pad).locator('button[data-action-id="battle"]')).toHaveCount(
          0,
        );
      }
      expect(await mapCells(third.board)).toEqual(before);
    } finally {
      await closeAll(third);
    }
  });

  test("EV-19, EV-20: the threshold, the guardian's fall and the Signet pick", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed(
      "signet",
      `${hpSeed(THREE, 10)}~test-battle:wounds=1+rolls=w`,
      (tomb) => pathTo(tomb, (_door, room) => room?.kind === "guardian"),
    );
    const game = await startGame(browser, testInfo, seed, THREE);
    const { pad, board } = game;
    const last = found.at(-1) as Direction;
    try {
      await enterTomb(game);
      await walk(game, found.slice(0, -1));
      await go(pad, last, "listen");
      await go(pad, last, "guard");
      // EV-19: the sealed door first, then On guard or Leave, never Bold.
      await expect(tombState(board, "threshold")).toBeVisible({ timeout: 20_000 });
      await expectArt(board, "painting.keep-sealed-door");
      await expect(deviceMain(pad).locator("[data-corridor]")).toHaveCount(1);
      await expect(deviceMain(pad).locator('[data-tomb-press="guard"]')).toBeEnabled();
      await expect(deviceMain(pad).locator('[data-tomb-press="leave"]')).toBeEnabled();
      await expect(deviceMain(pad).getByRole("button", { name: "Bold" })).toHaveCount(0);
      await go(pad, last, "guard");
      await expect(tombState(board, "battle")).toBeVisible({ timeout: 20_000 });
      await expect(board.locator('[data-foe-painting="guardian-barrow"]')).toBeVisible();
      // On guard the foe strikes first; then the group fights its count-1 foe down.
      await pressBattle(pad, "--fight");
      for (const id of THREE) await pressBattle(pad, `${id}--r1--attack`);
      await tickUntil(game, () => shows(board, '[data-tomb-state="signet"]'));
      // EV-20: the Reveal on the board, one button per present hero, not in the quest scene.
      await expect(tombLine(board, "signet")).toHaveText(SIGNET_LINE);
      await expectArt(board, "item.signet");
      await expect(board.locator("[data-quest-scene]")).toHaveCount(0);
      await expect(deviceMain(pad).locator("[data-tomb-title]")).toHaveText(
        "Who takes the Signet?",
      );
      await expectNameButtons(deviceMain(pad).locator('[data-tomb-picker="signet"] button'), [
        "Halden",
        "Silas",
        "Tilda",
      ]);
      await expectToolbar(pad);
      await shoot(testInfo, "ev20-signet", game);
      await tombPress(pad, '[data-tomb-press="signet-hero-b"]');
      await expect(board.locator('[data-quest-scene="barrow"]')).toBeVisible({ timeout: 20_000 });
      await expect(board.locator("[data-quest-rewards-line]")).toContainText("Signet");
      await pad.locator('[data-action="menu"]').click();
      await pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      const party = board.locator('[data-panel="current-party"]');
      await expect(party.locator('[data-hero="hero-b"]')).toContainText("Signet", {
        timeout: 20_000,
      });
      for (const id of ["hero-a", "hero-c"]) {
        await expect(party.locator(`[data-hero="${id}"]`)).not.toContainText("Signet");
      }
    } finally {
      await closeAll(game);
    }
  });

  test("C4/06 EV-17(b): on guard into a 1-HP hero goes straight to the fall", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed("fall", hpSeed(SOLO, 1), (tomb) =>
      entranceDoor(tomb, (room) => room.kind === "battle"),
    );
    const game = await startGame(browser, testInfo, seed, SOLO);
    const { pad, board } = game;
    try {
      await enterTomb(game);
      await go(pad, found, "guard");
      await expect(board.locator("[data-battle-scene]")).toHaveAttribute(
        "data-battle-beat",
        "fall",
        { timeout: 20_000 },
      );
      await expect(deviceMain(pad).locator('button[data-action-id="battle"]')).toHaveCount(0);
      await expect(deviceMain(pad).locator('button[data-action-id="tomb"]')).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("C4/06 EV-17(c) and (d): a retreat leaves the room's foe; a reload cuts it no further", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, found } = findSeed(
      "retreat",
      `${hpSeed(SOLO, 10)}~test-battle:wounds=7`,
      (tomb) => entranceDoor(tomb, (room) => room.kind === "battle"),
    );
    const first = await startGame(browser, testInfo, seed, SOLO);
    const { databasePath } = first.session;
    const strength = (board: Page) => board.locator("[data-foe-strength]");
    try {
      await enterTomb(first);
      // (c) On guard cuts nothing: the foe stands at 7, and the group retreats.
      await go(first.pad, found, "guard");
      await expect(strength(first.board)).toHaveAttribute("data-foe-strength", "7", {
        timeout: 20_000,
      });
      await pressBattle(first.pad, "--retreat");
      await tickUntil(first, async () => (await first.board.locator("[data-tomb]").count()) === 0);
      // The group's turn ended: play the day round to its next turn here.
      await untilEnterOffered(first);
      await enterTomb(first);
      // The room is not cleared: Bold meets the same foe and cuts it to 6.
      await go(first.pad, found, "bold");
      await expect(strength(first.board)).toHaveAttribute("data-foe-strength", "6", {
        timeout: 20_000,
      });
    } finally {
      // (d) The host stops mid-battle, after the cut.
      await closeAll(first);
    }
    const second = await resume(browser, testInfo, seed, databasePath, SOLO);
    try {
      await expect(strength(second.board)).toHaveAttribute("data-foe-strength", "6", {
        timeout: 20_000,
      });
      await holdsFor(500, () =>
        expect(strength(second.board)).toHaveAttribute("data-foe-strength", "6"),
      );
    } finally {
      await closeAll(second);
    }
  });
});
