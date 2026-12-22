import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
} from "@playwright/test";
import {
  enterWithoutTower,
  enterWithoutTowerKeepSound,
  enterWithTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./acceptance.ts";
import { capturePair } from "./capturePair.ts";
import { act, actByAction, actOn, deviceMain } from "./device.ts";

/**
 * Shared steps of the C4 battle specs (C4/09 and C4/10): a game on the test pack, four heroes in one
 * group (on one iPad or split over two), a foes event with Fight on, and Fight pressed. Time runs on
 * the host's fake wait clock (`fakeWait`), so a result beat's 4 s and the silent seat's 30 s are
 * moved by the test with `tick`, never waited for. A spec that needs the tower mock passes `tower`.
 */

export const STORY_ID = "test";
export const FOUR = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
export const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
export const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
export const VILLAGE = "N-egans-end";
const BUILDINGS = ["N-radiant-mountains", "N-upper-ice-fangs", VILLAGE, "N-dayside"] as const;
/** A wait for a button or a screen gets this long: some host holds last about 4 s. */
export const WAIT_MS = 30_000;

/** `four-pads` gives each of the four heroes an iPad of their own. */
export type Layout = "together" | "two-pads" | "four-pads";

/**
 * `heroes` is the party size, 1 to 4 (default 4). A smaller party sits on one iPad ("together"):
 * the first `heroes` of `FOUR` are held, so a solo game holds hero-a only (C4/11 EV-02).
 */
export type GameOptions = {
  seed: string;
  layout?: Layout;
  databasePath?: string;
  tower?: boolean;
  heroes?: 1 | 2 | 3 | 4;
  /** A copy of the packs, for a run under an edited tuning (C4/14). */
  packsDir?: string;
  /** Test seed markers set while chapter 1's card is up, before the first group turn. */
  onChapterCard?: string;
  /** Runs on the Story board before it loads, for an init script. */
  onBoard?: (board: Page) => Promise<void>;
};

const each = (marker: string, value: (id: string) => string) =>
  `${marker}${FOUR.map((id) => `${id}=${value(id)}`).join(",")}`;
const SKULLS = `~test-skulls:${BUILDINGS.map((id) => `${id}=1`).join(",")}`;

/** A foes event at the village, every hero at 9/9 hit points, plus any extra markers. */
export const battleSeed = (name: string, extra = "") =>
  // A seed marker is read once: extra markers that set hit points name every hero's own.
  `c4-${name}~test-event:foes~test-at:${VILLAGE}${SKULLS}${extra.includes("~test-hp:") ? "" : each("~test-hp:", () => "9/9")}${extra}`;

/** The board says the narration line `lineId` ended, as its audio would (C4/09 EV-11). */
export const reportNarrationEnded = (board: Page, lineId: string) =>
  board.evaluate((id) => {
    const socket = (window as unknown as { __btBoardSocket?: WebSocket }).__btBoardSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No board socket.");
    socket.send(JSON.stringify({ v: 2, type: "narration-ended", payload: { lineId: id } }));
  }, lineId);

/**
 * Screenshots of both screens for the verifier, through `capturePair` (#868): attached to the
 * report, and written to `BT_SHOTS_DIR` with a `shots.json` row when it is set. `name` carries the
 * mockup id it is compared with. A spec with two pads calls `capturePair` with `padsOf(game)`.
 */
export const shoot = async (testInfo: TestInfo, name: string, pad: Page, board: Page) => {
  await capturePair(testInfo, { board, pads: [pad], pairId: name });
};

export const installBoardSocket = async (page: Page) => {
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

/** Counts every frame the page sends, so help can be shown to send nothing (C4/09 EV-09). */
export const installSendCounter = async (page: Page) => {
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data) {
      const win = window as unknown as { __btSent?: number };
      win.__btSent = (win.__btSent ?? 0) + 1;
      return send.call(this, data);
    };
  });
};
export const sentCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __btSent?: number }).__btSent ?? 0);

export const grantWakeLock = async (page: Page) => {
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

export const startGame = async (browser: Browser, testInfo: TestInfo, options: GameOptions) => {
  const layout = options.layout ?? "together";
  const partySize = options.heroes ?? 4;
  if (partySize < 4 && layout !== "together") {
    throw new Error("A party smaller than four sits on one iPad: use the together layout.");
  }
  const session = await startAcceptanceHost(testInfo, {
    seed: options.seed,
    databasePath: options.databasePath,
    ...(options.packsDir ? { packsDir: options.packsDir } : {}),
    lanHost: () => "192.0.2.10",
    seatTogether: true,
    fakeWait: true,
  });
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await installBoardSocket(board);
  await options.onBoard?.(board);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await installSendCounter(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  const joinAnother = async () => {
    const other = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
    const page = await other.newPage();
    await installSessionSocketHook(page);
    await installSendCounter(page);
    await grantWakeLock(page);
    await page.goto(`/join?code=${session.host.joinCode}`);
    await expect(page).toHaveURL(/\/device/);
    return { context: other, page };
  };
  let pad2: Page | null = null;
  let context2: BrowserContext | null = null;
  const more: Array<{ context: BrowserContext; page: Page }> = [];
  if (layout !== "together") {
    await enterWithoutTowerKeepSound(pad);
    ({ context: context2, page: pad2 } = await joinAnother());
    if (layout === "four-pads") {
      more.push(await joinAnother());
      more.push(await joinAnother());
    }
    await setSoundAndKeep(pad);
  } else if (options.tower) {
    await enterWithTower(pad);
  } else {
    await enterWithoutTower(pad);
  }
  await act(pad, `continue-pick-story-${STORY_ID}`, "continue");
  const size = pad.locator(
    `button[data-setting="party-size"][data-option="n-${partySize}"][data-action="set"]`,
  );
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  if (pad2 && layout === "four-pads") {
    // One hero each, in seat order: iPad A holds hero-a, B hero-b, C hero-c, D hero-d.
    for (const [at, page] of [pad, pad2, ...more.map((row) => row.page)].entries()) {
      await holdHeroesFromTest(page, FOUR.slice(at, at + 1));
    }
  } else if (pad2) {
    await holdHeroesFromTest(pad, FOUR.slice(0, -1));
    await holdHeroesFromTest(pad2, FOUR.slice(-1));
  } else {
    await holdHeroesFromTest(pad, FOUR.slice(0, partySize));
  }
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: WAIT_MS });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  if (options.onChapterCard) {
    await expect(deviceMain(pad)).toHaveAttribute("data-chapter-stage", "card", {
      timeout: WAIT_MS,
    });
    await session.host.applyTestSeed(options.onChapterCard);
  }
  await passChapterCard(pad, session.waitClock);
  await actByAction(pad, "continue");
  await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: WAIT_MS });
  return { session, context, pad, board, pad2, context2, more };
};

export type Game = Awaited<ReturnType<typeof startGame>>;

/** Ends the acting group's turn (on whichever iPad holds it): the seeded event opens on the board. */
export const reachEvent = async (game: Game) => {
  const pads = [game.pad, game.pad2].filter((page): page is Page => page !== null);
  const end = (page: Page) => page.locator('button[data-action-id="end-turn"]');
  await expect
    .poll(
      async () => (await Promise.all(pads.map((page) => end(page).count()))).some((n) => n > 0),
      {
        timeout: WAIT_MS,
      },
    )
    .toBe(true);
  for (const page of pads) {
    if ((await end(page).count()) > 0) {
      await act(page, (await end(page).first().getAttribute("data-prompt-id")) ?? "", "end-turn");
      break;
    }
  }
  await expect(game.board.locator("[data-event-scene]")).toBeVisible({ timeout: WAIT_MS });
};

/** The pads, in the order they were opened. */
export const padsOf = (game: Game): Page[] =>
  [game.pad, game.pad2, ...game.more.map((row) => row.page)].filter(
    (page): page is Page => page !== null,
  );

/** Presses Fight at the event, on whichever iPad holds a hero of the group. */
export const pressEventFight = async (game: Game) => {
  for (const page of padsOf(game)) {
    const fight = page.locator('main.bt-device [data-event-option="fight"]');
    if ((await fight.count()) > 0) {
      await actOn(page, fight);
      return;
    }
  }
  throw new Error("No iPad offers Fight at the event.");
};

/** A game to the battle's Fight or Retreat. */
export const playToBattle = async (
  browser: Browser,
  testInfo: TestInfo,
  options: GameOptions,
): Promise<Game> => {
  const game = await startGame(browser, testInfo, options);
  await reachEvent(game);
  await pressEventFight(game);
  await expect(game.board.locator("[data-battle-scene]")).toBeVisible({ timeout: WAIT_MS });
  return game;
};

export const closeAll = async (
  game: Pick<Game, "context" | "session" | "context2"> & Partial<Pick<Game, "more">>,
) => {
  await game.context.close();
  await game.context2?.close();
  for (const row of game.more ?? []) await row.context.close();
  await game.session.host.close();
};

/** Time on the host's fake clock; what it ends is waited for by the retrying check after it. */
export const tick = (game: Pick<Game, "session">, ms: number) => {
  game.session.waitClock?.advance(ms);
};

/** The iPad picker of the battle, on a pad. */
export const picker = (pad: Page) => pad.locator("main.bt-device [data-round-picker]");
export const battleButtons = (pad: Page) =>
  pad.locator('main.bt-device button[data-action-id="battle"]');
export const chooseButton = (pad: Page, choice: "fight" | "retreat") =>
  pad.locator(`main.bt-device button[data-prompt-id$="--${choice}"]`);
export const attackButton = (pad: Page, heroId: string) =>
  pad.locator(
    `main.bt-device button[data-prompt-id^="battle-act--${heroId}--"][data-prompt-id$="--attack"]`,
  );

/** Fight, then every hero attacks: the round runs when the last one picks. */
export const fightAndAttack = async (game: Game) => {
  const pads = padsOf(game);
  const first = pads[0];
  if (!first) throw new Error("No iPad.");
  await actOn(first, chooseButton(first, "fight"));
  await attackAll(game);
};

/** Every hero a pad holds presses Attack (the picks are all at once, Q-C4-16). */
export const attackAll = async (game: Game) => {
  for (const page of padsOf(game)) {
    for (const heroId of FOUR) {
      const attack = attackButton(page, heroId);
      if ((await attack.count()) > 0) await actOn(page, attack);
    }
  }
};

/** C4/11: the Give to buttons of the reward Reveal, on a pad. */
export const giveButtons = (pad: Page) => pad.locator("main.bt-device button[data-give]");

/**
 * The battle scene's beat kind on the board, read in one browser step: the beat's kind, "none" for
 * a scene with no beat on, "gone" when no scene is up. The scene and its beat leave the page on
 * their own (the host's 4 s), so a count and then a getAttribute is two reads, and the getAttribute
 * waits for an element that no longer comes: the 30 s timeout of #849. One evaluateAll cannot wait.
 */
export const battleBeat = (board: Page): Promise<string> =>
  board
    .locator("[data-battle-scene]")
    .evaluateAll((scenes) =>
      scenes[0] ? (scenes[0].getAttribute("data-battle-beat") ?? "none") : "gone",
    );

/**
 * Walks the battle's close to the day (C4/11): a reward Reveal that waits is given to the first
 * hero offered; every other close beat ends on the fake clock's 4 s. Stops when the battle is gone.
 */
export const finishBattleEnd = async (game: Game) => {
  for (let step = 0; step < 6; step += 1) {
    const before = await battleBeat(game.board);
    if (before === "gone") return;
    // A Reveal that waits for its pick has no "Moves on by itself." under it.
    const waits =
      before === "reward" &&
      (await game.board.locator("[data-battle-reward] [data-battle-tick]").count()) === 0;
    if (waits) {
      const pads = padsOf(game);
      await expect
        .poll(
          async () =>
            (await Promise.all(pads.map((p) => giveButtons(p).count()))).some((n) => n > 0),
          {
            timeout: WAIT_MS,
          },
        )
        .toBe(true);
      for (const page of pads) {
        if ((await giveButtons(page).count()) > 0) {
          await actOn(page, giveButtons(page));
          break;
        }
      }
    } else {
      tick(game, 4_100);
    }
    await expect.poll(() => battleBeat(game.board), { timeout: WAIT_MS }).not.toBe(before);
  }
};

export const expectToolbar = async (page: Page) => {
  const footer = page.locator("footer.bt-bar--bottom");
  await expect(footer).toBeVisible();
  await expect(footer).toBeInViewport();
  const buttons = footer.locator("button");
  await expect(buttons.first()).toHaveText("?");
  await expect(buttons.last()).toHaveAttribute("data-action", "menu");
};

/** "?" then Close: this screen's sheet, nothing sent, the state kept (C2-04, C3 rule). */
export const checkHelp = async (pad: Page, screen: string, line: string) => {
  const sentBefore = await sentCount(pad);
  const paused = await deviceMain(pad).getAttribute("data-paused");
  await pad.locator('footer.bt-bar--bottom [data-action="help"]').click();
  const sheet = pad.locator("[data-help]");
  await expect(sheet).toHaveAttribute("data-help-screen", screen);
  await expect(sheet.locator("p")).toHaveText(line);
  await expect(deviceMain(pad)).toHaveAttribute("data-paused", paused ?? "false");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  expect(await sentCount(pad)).toBe(sentBefore);
};

export const quitToSession = async (pad: Page) => {
  await pad.locator('[data-action="menu"]').click();
  await pad.locator('button[data-gear-item="save-and-quit"]').click();
  await pad.locator("[data-menu]").getByRole("button", { name: "Save and quit" }).click();
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session", { timeout: WAIT_MS });
};

/** Closes the host, starts another on the same file, joins and Continues; the heroes are held. */
export const resumeGame = async (
  browser: Browser,
  testInfo: TestInfo,
  from: {
    databasePath: string;
    seed: string;
    packsDir?: string;
    onBoard?: (board: Page) => Promise<void>;
    /** The saved game had a tower and this host has none: say so once the heroes are held. */
    goOnWithoutTower?: boolean;
  },
) => {
  const session = await startAcceptanceHost(testInfo, {
    databasePath: from.databasePath,
    seed: from.seed,
    ...(from.packsDir ? { packsDir: from.packsDir } : {}),
    seatTogether: true,
    fakeWait: true,
  });
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await installBoardSocket(board);
  await from.onBoard?.(board);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await installSendCounter(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  if (from.goOnWithoutTower) await setSoundAndKeep(pad);
  await act(pad, "continue-saved-game", "continue");
  await holdHeroesFromTest(pad, [...FOUR]);
  if (from.goOnWithoutTower) {
    await pad.locator('button[data-pause-ask="go-on-without"]').click({ timeout: WAIT_MS });
    await actByAction(pad, "go-on-without");
  }
  await finishPieceCheck(pad);
  await expect(deviceMain(pad)).toHaveAttribute("data-screen", "play", { timeout: WAIT_MS });
  // One iPad takes every hero back: the shape of a `Game`, so the shared steps take it too.
  return { session, context, pad, board, pad2: null, context2: null, more: [] };
};
