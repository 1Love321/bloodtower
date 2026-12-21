import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { TOMB_TUNING } from "../../engine/loops/tomb/fixtures.ts";
import { buildTomb, DIRECTIONS } from "../../engine/loops/tomb/layout.ts";
import { dealTower } from "../../engine/loops/tower/deal.ts";
import { TOWER_TUNING } from "../../engine/loops/tower/fixtures.ts";
import { waitForBoardAnimationsSettled } from "./support/acceptance.ts";
import {
  attackAll,
  battleSeed,
  chooseButton,
  closeAll,
  FOUR,
  type Game,
  playToBattle,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { act, actByAction, actOn, deviceMain, pressBetween } from "./support/device.ts";

/**
 * Story board v4.1 (#1057, game-look.md §4b): every specialised scene fits the 1312x738 art box.
 * Each screen is measured at the TV size and two smaller ones: nothing leaves the art or is cut,
 * no text is under 28px, the strip and side rails stay clear (and are gone on the endings), and the
 * lantern touches nothing.
 */

const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
] as const;

/** Every layout fault on the board as it stands, as readable lines. Empty means it fits. */
const layoutFaults = (board: Page, ending: boolean) =>
  board.evaluate((isEnding) => {
    const faults: string[] = [];
    const u = Math.min(innerWidth / 1920, innerHeight / 1080);
    const root = document.documentElement;
    if (root.scrollWidth > innerWidth + 1) faults.push(`page is ${root.scrollWidth} wide`);
    if (root.scrollHeight > innerHeight + 1) faults.push(`page is ${root.scrollHeight} tall`);

    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""} "${(el.textContent ?? "").trim().slice(0, 40)}"`;
    const rectOf = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const shown = (el: Element) => {
      if (!el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false;
      if (el.closest(".bt-visually-hidden")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    };
    const ownText = (el: Element) =>
      [...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
      );
    const inside = (rect: DOMRect, box: DOMRect) =>
      rect.left >= box.left - 1 &&
      rect.right <= box.right + 1 &&
      rect.top >= box.top - 1 &&
      rect.bottom <= box.bottom + 1;
    const overlaps = (a: DOMRect, b: DOMRect) =>
      a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const checkText = (el: Element) => {
      if (!ownText(el) || el.closest("svg")) return;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      if (size < 27.99) faults.push(`${size}px text: ${name(el)}`);
      const box = el as HTMLElement;
      if (box.clientWidth > 0 && box.scrollWidth > box.clientWidth + 1) {
        faults.push(`text cut sideways: ${name(el)}`);
      }
    };

    const frame = rectOf("[data-board-frame]");
    const art = rectOf("[data-board-art]");
    const band = rectOf("[data-caption-band]");
    const lantern = rectOf("[data-board-lantern]");
    const artNode = document.querySelector("[data-board-art]");
    if (!frame || !art || !band || !lantern || !artNode) return ["the v4.1 frame is not up"];
    if (Math.abs(art.width - 1312 * u) > 2 || Math.abs(art.height - 738 * u) > 2) {
      faults.push(`art is ${art.width}x${art.height}, not ${1312 * u}x${738 * u}`);
    }
    if (band.top < frame.bottom - 1) faults.push("the caption band covers the frame");

    const content = artNode.querySelector(".bt-v4-art-content");
    for (const el of content?.querySelectorAll("*") ?? []) {
      // A scene's painting drifts inside its own clipped box, wider than it by design.
      if (el.closest(".bt-scene-painting") || el.closest("audio") || !shown(el)) continue;
      if (el.parentElement?.closest("svg")) continue;
      if (!inside(el.getBoundingClientRect(), art)) faults.push(`leaves the art: ${name(el)}`);
      checkText(el);
      const box = el as HTMLElement;
      const clips = getComputedStyle(el).overflowY !== "visible";
      if (clips && box.scrollHeight > box.clientHeight + 1) {
        faults.push(`clipped by ${box.scrollHeight - box.clientHeight}px: ${name(el)}`);
      }
    }
    for (const el of document.querySelectorAll("[data-fit-hidden]")) {
      faults.push(`line dropped to fit: ${name(el)}`);
    }
    const threat = content?.querySelector(":scope > .bt-threat");
    if (threat) {
      const bar = threat.getBoundingClientRect();
      for (const scene of content?.querySelectorAll(".bt-dialog-frame") ?? []) {
        if (overlaps(bar, scene.getBoundingClientRect())) faults.push("the threat bar covers it");
      }
    }

    for (const el of document.querySelectorAll("[data-caption-band] *")) {
      if (shown(el)) checkText(el);
    }

    const rails = [...document.querySelectorAll("[data-rail]")];
    const strip = document.querySelector(".bt-v4-strip");
    if (isEnding) {
      if (strip || rails.length > 0) faults.push("an ending shows the strip or the rails");
    } else if (!strip || rails.length !== 2) {
      faults.push("the strip or a rail is missing");
    } else {
      const bar = strip.getBoundingClientRect();
      if (overlaps(bar, frame)) faults.push("the strip covers the frame");
      if (bar.left < 0 || bar.right > innerWidth) faults.push("the strip leaves the page");
      for (const el of strip.querySelectorAll("*")) {
        if (el.closest("[data-rail]") || el.parentElement?.closest("svg") || !shown(el)) continue;
        if (!inside(el.getBoundingClientRect(), bar)) faults.push(`leaves the strip: ${name(el)}`);
        checkText(el);
      }
      const page = new DOMRect(0, 0, innerWidth, innerHeight);
      for (const rail of rails) {
        const box = rail.getBoundingClientRect();
        if (overlaps(box, frame)) faults.push("a rail covers the frame");
        if (!inside(box, page)) faults.push("a rail leaves the page");
        if (overlaps(box, lantern)) faults.push("a rail touches the lantern");
        for (const el of rail.querySelectorAll("*")) if (shown(el)) checkText(el);
      }
    }
    if (overlaps(lantern, frame)) faults.push("the lantern touches the frame");
    if (overlaps(lantern, band)) faults.push("the lantern touches the captions");
    return faults;
  }, ending);

/** Measures the board at each size, then leaves it at the TV size. */
const expectFits = async (game: Pick<Game, "board">, screen: string, ending = false) => {
  const { board } = game;
  for (const size of SIZES) {
    await board.setViewportSize(size);
    await waitForBoardAnimationsSettled(board);
    const faults = await layoutFaults(board, ending);
    expect.soft(faults, `${screen} at ${size.width}x${size.height}`).toEqual([]);
    await board.screenshot({
      path: test.info().outputPath(`${screen}-${size.width}x${size.height}.png`),
    });
  }
  await board.setViewportSize(SIZES[0]);
};

const lantern = (game: Pick<Game, "board">) => game.board.locator("[data-board-lantern]");

const BARROW = "E-utars-barrows";
const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;

type TombRoom = ReturnType<typeof buildTomb>["rooms"][number];

/** A Tomb whose entrance has a wanted room behind one door. */
const tombSeed = (wanted: (room: TombRoom) => boolean) => {
  for (let at = 0; at < 20_000; at += 1) {
    const seed = `v4-tomb-${at}~test-event:none~test-at:${BARROW}~test-quest:${BARROW}=barrow${HP}`;
    const tomb = buildTomb({
      seed: `${seed}${TEST_SEAT_TOGETHER}:tomb:barrow`,
      tuning: TOMB_TUNING,
    });
    const way = DIRECTIONS.find((direction) => {
      const door = tomb.rooms[0]?.doors[direction];
      const room = typeof door === "number" ? tomb.rooms[door] : undefined;
      return room !== undefined && wanted(room);
    });
    if (way) return { seed, way };
  }
  throw new Error("No seed builds a Tomb with the wanted room by the entrance.");
};

/** Enters the Barrow and goes Bold through the given door. */
const enterBarrow = async (game: Game) => {
  await actByAction(game.pad, "enter");
  await deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ })
    .click();
  await expect(game.board.locator('[data-tomb-state="corridors"]')).toBeVisible({
    timeout: WAIT_MS,
  });
};

const goBold = async (game: Game, way: string) => {
  const bold = deviceMain(game.pad).locator(`[data-corridor="${way}"] [data-tomb-press="bold"]`);
  await expect(bold).toBeEnabled({ timeout: WAIT_MS });
  await act(game.pad, (await bold.getAttribute("data-prompt-id")) ?? "", "tomb");
};

const towerSeed = () => {
  for (let at = 0; at < 20_000; at += 1) {
    const seed = `v4-tower-${at}~test-event:none~test-at:N-tower-scar-desert${HP}`;
    const { levels } = dealTower(`${seed}${TEST_SEAT_TOGETHER}:tower`, TOWER_TUNING);
    if (levels[0]?.[0] === "trap" && levels[0][1] === "guard") return seed;
  }
  throw new Error("No seed deals a trap and then a guard.");
};

const towerPress = (pad: Page, verb: string) =>
  deviceMain(pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);

type Space = { id: string; kingdom: string; building: string | null };
const EAST_BUILDINGS = (
  JSON.parse(readFileSync(join(import.meta.dirname, "../../engine/board/spaces.json"), "utf8")) as {
    spaces: Space[];
  }
).spaces.filter((space) => space.kingdom === "E" && space.building);

test.describe("Story board v4.1 scene layout (#1057)", { tag: "@desktop-only" }, () => {
  test("the Tomb's map and view fit the art, corridors and a full trap", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, way } = tombSeed((room) => room.trap === "falling-rocks");
    const game = await startGame(browser, testInfo, { seed });
    try {
      await enterBarrow(game);
      await expectFits(game, "tomb-corridors");
      // Reduced motion stills the torchlight in every bay, the open ones too (#1191).
      const torches = () =>
        game.board
          .locator("[data-bay-open]")
          .evaluateAll((bays) => bays.map((bay) => getComputedStyle(bay, "::after").animationName));
      expect(new Set(await torches())).toEqual(new Set(["bt-torch"]));
      await game.board.emulateMedia({ reducedMotion: "reduce" });
      expect(new Set(await torches())).toEqual(new Set(["none"]));
      await game.board.emulateMedia({ reducedMotion: "no-preference" });

      await goBold(game, way);
      await expect(game.board.locator('[data-tomb-state="trap"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      await expect(game.board.locator("[data-trap-hero]")).toHaveCount(FOUR.length);
      await expectFits(game, "tomb-trap");
    } finally {
      await closeAll(game);
    }
  });

  test("a battle in the Tomb keeps the map and the foe inside the art", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { seed, way } = tombSeed((room) => room.kind === "battle");
    const game = await startGame(browser, testInfo, { seed });
    try {
      await enterBarrow(game);
      await goBold(game, way);
      await expect(game.board.locator('[data-tomb-state="battle"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      await expect(game.board.locator("[data-foe-painting]")).toBeVisible();
      await expectFits(game, "tomb-battle");
    } finally {
      await closeAll(game);
    }
  });

  test("the Tower's level map and view fit the art, a trap and a guard battle", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await startGame(browser, testInfo, {
      seed: towerSeed(),
      onChapterCard: "~test-tower-open",
    });
    try {
      await actOn(game.pad, towerPress(game.pad, "enter"));
      await expect(game.board.locator('[data-tower-state="door"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      await expectFits(game, "tower-door");

      await actOn(game.pad, towerPress(game.pad, "open"));
      await expect(game.board.locator("[data-trap-line]")).toHaveCount(FOUR.length, {
        timeout: WAIT_MS,
      });
      await expectFits(game, "tower-trap");

      await actOn(game.pad, towerPress(game.pad, "continue"));
      await actOn(game.pad, towerPress(game.pad, "open"));
      await expect(
        game.board.locator('[data-tower] [data-view="battle"] [data-battle-scene]'),
      ).toBeVisible({ timeout: WAIT_MS });
      await expectFits(game, "tower-battle");
    } finally {
      await closeAll(game);
    }
  });

  test("the foe and the battle's beats fit the art", async ({ browser }, testInfo) => {
    test.setTimeout(300_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("v4-battle", "~test-battle:wounds=9+rolls=llllllll"),
    });
    try {
      await expectFits(game, "battle-choice");
      await actOn(game.pad, chooseButton(game.pad, "fight"));
      await expectFits(game, "battle-actions");
      await attackAll(game);
      await expect(game.board.locator("[data-battle-result]")).toBeVisible({ timeout: WAIT_MS });
      await expectFits(game, "battle-beat");
      // The next choice still says what the last round did (#1190).
      const last = game.board.locator('[data-last-round="round-lost"]');
      await expect
        .poll(
          async () => {
            if ((await last.count()) > 0) return true;
            tick(game, 4_100);
            return false;
          },
          { timeout: WAIT_MS, intervals: [500] },
        )
        .toBe(true);
    } finally {
      await closeAll(game);
    }
  });

  test("each way a battle can go fits the art: a win's reward and a retreat (#1190)", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const [win, retreat] = await Promise.all([
      playToBattle(browser, testInfo, {
        seed: battleSeed("v4-win", "~test-battle:wounds=1+rolls=w"),
        databasePath: testInfo.outputPath("win.sqlite"),
      }),
      playToBattle(browser, testInfo, {
        seed: battleSeed("v4-retreat", "~test-battle:level=2+step=up"),
        databasePath: testInfo.outputPath("retreat.sqlite"),
      }),
    ]);
    const beat = (game: Game, kind: string) =>
      game.board.locator(`[data-battle-scene][data-battle-beat="${kind}"]`);
    try {
      await actOn(win.pad, chooseButton(win.pad, "fight"));
      await attackAll(win);
      await expect(beat(win, "round-won")).toBeVisible({ timeout: WAIT_MS });
      await expectFits(win, "battle-won");
      await expect
        .poll(
          async () => {
            if ((await beat(win, "reward").count()) > 0) return true;
            tick(win, 4_100);
            return false;
          },
          { timeout: WAIT_MS, intervals: [500] },
        )
        .toBe(true);
      await expectFits(win, "battle-reward");

      await actOn(retreat.pad, chooseButton(retreat.pad, "retreat"));
      await expect(beat(retreat, "retreat")).toBeVisible({ timeout: WAIT_MS });
      await expectFits(retreat, "battle-retreat");
    } finally {
      await closeAll(win);
      await closeAll(retreat);
    }
  });

  test("the road names the place and the moves, holds still for reduced motion, and stands without its art (#1187)", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await startGame(browser, testInfo, { seed: "v4-road~test-event:none" });
    const { board } = game;
    const plate = board.locator("[data-travel-plate]");
    try {
      await expect(plate).toBeVisible({ timeout: WAIT_MS });
      await expectFits(game, "travel");
      const place = await plate.locator("[data-travel-place]").textContent();
      const moves = await plate.locator("[data-travel-moves]").getAttribute("data-travel-moves");
      expect(Number(moves)).toBeGreaterThan(0);

      // A board that loads again (a Continue) shows the same place and count, with no picture to load.
      await board.emulateMedia({ reducedMotion: "reduce" });
      await board.route(/\/packs\/[^/]+\/assets\//, (route) => route.abort());
      await board.reload();
      await expect(plate.locator("[data-travel-place]")).toHaveText(place ?? "", {
        timeout: WAIT_MS,
      });
      await expect(plate.locator("[data-travel-moves]")).toHaveAttribute(
        "data-travel-moves",
        moves ?? "",
      );
      const stand = board.locator(".bt-travel img[data-stand-in]");
      await expect(stand).toHaveCount(1);
      await expect
        .poll(() => stand.evaluate((img) => (img as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      await expect(board.locator('[data-error-code="travel-painting"]')).toHaveCount(1);
      expect(await stand.evaluate((img) => getComputedStyle(img).animationName)).toBe("none");
      await expectFits(game, "travel-no-art");
    } finally {
      await closeAll(game);
    }
  });

  test("the last choice and a win keep the frame, hide the strip and rails, stay lit", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const seed = `v4-vote~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w+cards=claw-1${HP}`;
    const game = await startGame(browser, testInfo, { seed });
    const stage = () => game.board.locator("main.bt-board").getAttribute("data-outcome-stage");
    /** Runs the host's beats until the board shows the ending's stage. */
    const reach = async (name: string) => {
      await expect
        .poll(
          async () => {
            if ((await stage()) === name) return true;
            tick(game, 4_100);
            return false;
          },
          { timeout: WAIT_MS, intervals: [500] },
        )
        .toBe(true);
    };
    try {
      await actOn(game.pad, towerPress(game.pad, "enter"));
      await actOn(game.pad, towerPress(game.pad, "open"));
      await expectFits(game, "warden-room");
      await actOn(game.pad, towerPress(game.pad, "fight"));
      await expect(towerPress(game.pad, "fight")).toHaveCount(0, { timeout: WAIT_MS });
      await expect(chooseButton(game.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
      await expectFits(game, "warden-battle");
      await actOn(game.pad, chooseButton(game.pad, "fight"));
      await attackAll(game);
      const votes = deviceMain(game.pad).locator('button[data-action-id="last-choice"]');
      await expect
        .poll(
          async () => {
            if ((await votes.count()) > 0) return true;
            tick(game, 4_100);
            return false;
          },
          { timeout: WAIT_MS, intervals: [500] },
        )
        .toBe(true);

      // A quiet table: the whole line, both options and the four names it waits on.
      tick(game, 30_100);
      await expect(game.board.locator("[data-vote-waiting]")).toBeVisible({ timeout: WAIT_MS });
      await expect(lantern(game)).toHaveAttribute("data-lantern-state", "lit");
      await expectFits(game, "vote", true);

      for (const [at, heroId] of FOUR.entries()) {
        const option = at === 0 ? "swear-the-oath" : "break-the-seal";
        const button = deviceMain(game.pad).locator(
          `button[data-prompt-id="vote--1--${heroId}--${option}"]`,
        );
        await actOn(game.pad, button);
        await expect(button).toHaveCount(0, { timeout: WAIT_MS });
        if (at === 0) await expectFits(game, "vote-ticks", true);
      }

      await reach("closing");
      await expect(lantern(game)).toHaveAttribute("data-lantern-state", "lit");
      await expectFits(game, "win-closing", true);
      await reach("scene");
      await expect(lantern(game)).toHaveAttribute("data-lantern-state", "lit");
      await expectFits(game, "win-scene", true);
      await reach("summary");
      await expectFits(game, "win-summary", true);
    } finally {
      await closeAll(game);
    }
  });

  test("a loss keeps the frame, hides the strip and rails, and puts the lantern out", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const skulls = EAST_BUILDINGS.slice(0, 4)
      .map((space, index) => `${space.id}=${index < 3 ? 4 : 3}`)
      .join(",");
    const game = await startGame(browser, testInfo, {
      seed: `v4-loss~test-event:none~test-skulls:${skulls}~test-kingdom:E`,
    });
    const outcome = game.board.locator("main.bt-board[data-outcome-stage]");
    try {
      const presses = { actions: ["continue", "record", "end-turn"] };
      await expect
        .poll(
          async () => {
            if ((await outcome.count()) > 0) return true;
            if (!(await pressBetween(game.pad, presses))) tick(game, 4_000);
            return false;
          },
          { timeout: 180_000, intervals: [300] },
        )
        .toBe(true);
      await expect(outcome).toHaveAttribute("data-outcome-stage", "scene");
      await expect(lantern(game)).toHaveAttribute("data-lantern-state", "extinguished");
      await expectFits(game, "loss-scene", true);
    } finally {
      await closeAll(game);
    }
  });
});
