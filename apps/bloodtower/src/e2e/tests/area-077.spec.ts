import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { replaySittingLog } from "../../server/core/replaySitting.ts";
import { openDatabase } from "../../server/db/client.ts";
import { createEventStore } from "../../server/events/store.ts";
import { createHostLogger } from "../../server/log/hostLog.ts";
import type { MockTower } from "../../server/tower/mock.ts";
import { bloodtowerTowerFromMock } from "../../server/tower/testAdapter.ts";
import {
  enterWithoutTower,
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
import { act, actByAction, actOn, deviceMain, readStatus } from "./support/device.ts";

const STORY_ID = "test";
const HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const PLACE_TYPES = ["village", "bazaar", "citadel", "sanctuary"] as const;

const CAPTION: Record<(typeof PLACE_TYPES)[number], string> = {
  village: "Quiet roofs. A well, a few doors. Nothing stirs.",
  bazaar: "Stalls stand empty. The cloth still smells of spice.",
  citadel: "Stone walls, a closed gate. The kingdom\u2019s mark above the door.",
  sanctuary: "A low stone sanctuary. The door is shut, but the threshold is dry.",
};

type Space = { id: string; name: string; building?: string; adjacent: string[] };

const spaces = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../engine/board/spaces.json"), "utf8"),
) as { spaces: Space[] };

const spaceById = new Map(spaces.spaces.map((space) => [space.id, space]));

const offerIds = async (page: Page) =>
  page.locator("main button[data-prompt-id]").evaluateAll((nodes) =>
    nodes
      .map((node) => node.getAttribute("data-prompt-id"))
      .filter((id): id is string => id != null)
      .sort()
      .join("|"),
  );

const nearestMissing = (start: string, seen: Set<string>): string[] | null => {
  const queue: string[][] = [[start]];
  const visited = new Set([start]);
  while (queue.length > 0) {
    const path = queue.shift();
    if (!path) break;
    const here = path.at(-1);
    const space = here ? spaceById.get(here) : undefined;
    if (!space) continue;
    if (path.length > 1 && space.building && !seen.has(space.building)) return path;
    for (const next of space.adjacent) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push([...path, next]);
    }
  }
  return null;
};

const marker = async (page: Page) => {
  const now = await readStatus(page);
  return `${now.hero}|${now.space}|${now.inside}|${now.moves}|${now.day}|${await offerIds(page)}`;
};

const settle = async (page: Page, before: string) => {
  await expect.poll(async () => marker(page), { timeout: 15_000 }).not.toBe(before);
};

const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const OPENING_IDS = ["grey-stair.01", "grey-stair.02", "grey-stair.03", "grey-stair.04"] as const;

/** Done on the three setup steps, Begin, then Continue through the four opening moments. No walk. */
const finishSetup = async (page: Page) => {
  for (const id of SETUP_IDS) {
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "setup", { timeout: 20_000 });
    await expect(deviceMain(page)).toHaveAttribute("data-setup-step", id);
    if (id === "starting-purse") await act(page, "spin-setup-starting-purse", "spin");
    await act(page, `continue-setup-${id}`, "continue");
  }
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "begin", { timeout: 20_000 });
  await act(page, "continue-begin", "continue");
  for (const id of OPENING_IDS) {
    await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
    await act(page, `continue-opening-${id.replace(".", "-")}`, "continue");
  }
  await expect(deviceMain(page)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
  await expect(page.locator('button[data-action-id="walk"]')).toHaveCount(0);
};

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

const readSitting = (databasePath: string, gameId?: string) => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const autosave = store.getAutosave();
    const id = gameId ?? autosave?.gameId ?? null;
    const outcomes = id
      ? store
          .listEvents(id)
          .filter((row) => row.kind === "game-record")
          .map((row) => (JSON.parse(row.payload) as { outcome?: string }).outcome ?? "")
      : [];
    return { autosaveGameId: autosave?.gameId ?? null, outcomes };
  } finally {
    opened.close();
  }
};

const commandFailures = (databasePath: string) => {
  const dir = join(dirname(databasePath), "logs");
  return readdirSync(dir).flatMap((name) =>
    readFileSync(join(dir, name), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { level?: string; code?: string })
      .filter((entry) => entry.level === "error" && entry.code === "tower-command-failed"),
  );
};

const replayLog = async (databasePath: string, tower: MockTower) => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const log = createHostLogger({
      dataDir: join(dirname(databasePath), "replay"),
      mirror: false,
    });
    return await replaySittingLog(store, bloodtowerTowerFromMock(tower), log);
  } finally {
    opened.close();
  }
};

const expectNoExitExtras = async (page: Page) => {
  await expect(page.getByText("Play again")).toHaveCount(0);
  await expect(page.getByText(/past game/i)).toHaveCount(0);
  await expect(page.getByText("Quit game")).toHaveCount(0);
  await expect(page.getByText(/seed/i)).toHaveCount(0);
};

/** Done for tonight, confirmed: the board is the landing painting and the iPad has no button (EV-05, EV-17). */
const expectSessionOver = async (device: Page, board: Page) => {
  await expect(deviceMain(device)).toHaveAttribute("data-screen", "session-over");
  const boardMain = board.locator("main.bt-board");
  await expect(boardMain).toHaveAttribute("data-screen", "session-over");
  await expect(boardMain).toHaveAttribute("data-board-mode", "startup");
  await expect(boardMain.locator(".bt-dialog-frame")).toHaveCount(0);
  await expect(boardMain.locator(":is(button, input, textarea, select)")).toHaveCount(0);
  await expect(device.getByText("The session is over")).toBeVisible();
  await expect(deviceMain(device).locator(".bt-scroll button")).toHaveCount(0);
  for (const actionId of ["new-game", "done-for-tonight", "quit-story", "continue"]) {
    await expect(device.locator(`button[data-action-id="${actionId}"]`)).toHaveCount(0);
  }
  await expect(device.getByRole("button", { name: "Play again" })).toHaveCount(0);
  await expect(board.getByText("Play again")).toHaveCount(0);
};

const walkOnce = async (page: Page) => {
  const roll = page.locator('button[data-action-id="continue"][data-prompt-id*="roll-done"]');
  // The last opening Continue lands on play before the roll offer is on the device.
  // Moves stay 0 until that control is there, so a one-shot count misses it.
  await expect
    .poll(
      async () => {
        if ((await roll.count()) > 0) return "roll";
        const moves = Number((await readStatus(page)).moves);
        return moves > 0 ? "moves" : "";
      },
      { timeout: 20_000 },
    )
    .not.toBe("");
  if ((await roll.count()) > 0) {
    await expect(roll).toBeEnabled({ timeout: 20_000 });
    await roll.click();
    await expect.poll(async () => Number((await readStatus(page)).moves)).toBeGreaterThan(0);
  }
  const before = await readStatus(page);
  expect(Number(before.moves)).toBeGreaterThan(0);
  const here = before.space ? spaceById.get(before.space) : undefined;
  const nextId = here?.adjacent[0];
  expect(nextId).toBeTruthy();
  const walk = page.locator(`button[data-prompt-id="walk--${before.hero}--${nextId}"]`);
  await expect(walk).toBeEnabled({ timeout: 20_000 });
  await walk.click();
  await expect.poll(async () => (await readStatus(page)).space).toBe(nextId);
};

const reachPlay = async (device: Page, joinCode: string, linked: boolean) => {
  await installSessionSocketHook(device);
  await device.goto(`/join?code=${joinCode}`);
  await expect(device).toHaveURL(/\/device/);
  if (linked) {
    await enterWithTower(device);
  } else {
    await enterWithoutTower(device);
  }
  await expect(deviceMain(device)).toHaveAttribute("data-screen", "pick-story");
  await act(device, `continue-pick-story-${STORY_ID}`, "continue");
  await act(device, "continue-game-settings", "continue");
  await expect(deviceMain(device)).toHaveAttribute("data-screen", "claim-heroes");
  await holdHeroesFromTest(device, [...HERO_IDS]);
  await act(device, "continue-claim-heroes", "continue");
  await finishSetup(device);
  // The mock browser has no wake lock, so its notice can sit over the phone's Menu dialog.
  const dismissWake = device.locator('[data-action="dismiss-wake-notice"]');
  if ((await dismissWake.count()) > 0) await dismissWake.click();
};

const checkpointSeed = (databasePath: string): string => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const autosave = store.getAutosave();
    if (!autosave) throw new Error("No autosave.");
    const checkpoint = store.lastCheckpoint(autosave.gameId);
    if (!checkpoint) throw new Error("No checkpoint.");
    return checkpoint.seed;
  } finally {
    opened.close();
  }
};

test("AREA-077 cold start plays, enters every place, and leaves the session", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const session = await startAcceptanceHost(testInfo, { seed: "area-077-cold" });
  const { databasePath } = session;
  let gameId = "";
  const context = await browser.newContext({ baseURL: session.baseURL });
  const board = await context.newPage();
  const device = await context.newPage();
  try {
    await board.goto("/board");
    await expect(board.locator("main :is(button, input, textarea, select)")).toHaveCount(0);
    await skipTowerToClaim(device, session.host.joinCode);
    expect(session.tower.sent().filter((item) => item.type === "connect")).toHaveLength(0);

    await holdHeroesFromTest(device, ["hero-a"]);
    const contextB = await browser.newContext({ baseURL: session.baseURL });
    const other = await contextB.newPage();
    await installSessionSocketHook(other);
    await other.goto(`/join?code=${session.host.joinCode}`);
    await expect(deviceMain(other)).toHaveAttribute("data-screen", "claim-heroes");
    const claimed = other.locator('button[data-hunter="hero-a"]');
    await expect(claimed).toBeDisabled();
    await expect(claimed).toHaveAttribute("data-claim", "taken");
    await contextB.close();

    await holdHeroesFromTest(device, [...HERO_IDS]);
    await act(device, "continue-claim-heroes", "continue");
    await finishSetup(device);

    await expect(device.locator("[data-kingdom='Arisilon (N)']")).toContainText(
      "Radiant Mountains",
    );
    await expect(device.locator("[data-kingdom='Brynthia (E)']")).toContainText("Inner Kinghills");
    await expect(device.locator("[data-kingdom='Durnin (S)']")).toContainText("Howling Desert");
    await expect(device.locator("[data-kingdom='Zenon (W)']")).toContainText("Hissing Groves");
    await expect(device.locator("[data-alone='true']")).toHaveCount(4);
    await expect(device.locator('[data-hero-place="hero-a"]')).toHaveAttribute(
      "data-kingdom",
      "Arisilon (N)",
    );
    await expect(device.locator('[data-hero-place="hero-b"]')).toHaveAttribute(
      "data-kingdom",
      "Brynthia (E)",
    );
    await expect(device.locator('[data-hero-place="hero-c"]')).toHaveAttribute(
      "data-kingdom",
      "Durnin (S)",
    );
    await expect(device.locator('[data-hero-place="hero-d"]')).toHaveAttribute(
      "data-kingdom",
      "Zenon (W)",
    );
    await expect(device.locator('[data-hero-place="hero-e"]')).toHaveCount(0);
    await expect(device.locator('[data-hero-place="hero-f"]')).toHaveCount(0);
    await expect(board.locator("main :is(button, input, textarea, select, a)")).toHaveCount(0);
    await expect(board.locator("[data-hero-place], [data-kingdom], [data-roster]")).toHaveCount(0);
    await expect(device.locator('button[data-action-id="split"]')).toHaveCount(0);
    await expect(device.locator('button[data-action-id="join"]')).toHaveCount(0);

    // Fresh heroes stand at full health and the purse is the seed's draw: exact values, so a
    // blank, 0/0 or unavailable ledger fails.
    for (const [heroId, hp] of [
      ["hero-a", "12/12"],
      ["hero-b", "9/9"],
      ["hero-c", "8/8"],
      ["hero-d", "9/9"],
    ] as const) {
      const mark = board.locator(`[data-band] [data-ledger-hero="${heroId}"] [data-health]`);
      await expect(mark).toHaveText(`HP ${hp}`);
      await expect(mark).toHaveAttribute("data-health", hp);
    }
    await expect(board.locator("[data-band] [data-purse]")).toHaveText("Purse 40");
    await expect(board.locator("[data-band] [data-purse]")).toHaveAttribute("data-purse", "40");
    await expect(board.locator("[data-chapter]")).toHaveText("The Ruined Keep");
    await expect(board.locator("[data-day]")).toHaveText(/Day \d+/);
    await expect(board.locator("[data-waiting]")).toHaveText(/is choosing/);
    await expect(device.locator("[data-bottom-bar]")).toBeVisible();
    await expect(device.locator('[data-action="back"]')).toBeDisabled();
    await expect(device.locator('[data-action="replay"]')).toBeDisabled();
    await expect(device.locator('[data-action="menu"]')).toBeVisible();
    await expect(device.locator("main img")).toHaveCount(0);

    const rolled = await readStatus(device);
    expect(Number(rolled.roll)).toBeGreaterThanOrEqual(2);
    expect(Number(rolled.roll)).toBeLessThanOrEqual(8);
    expect(rolled.modifier).toBe("none");
    expect(await deviceMain(device).innerText()).not.toMatch(/modifier|\+\d/i);
    await actByAction(device, "continue");
    await expect.poll(async () => (await readStatus(device)).moves).not.toBeNull();

    const seen = new Set<string>();
    const tourHero = (await readStatus(device)).hero;
    expect(tourHero).toBeTruthy();
    let steps = 0;
    while (seen.size < PLACE_TYPES.length && steps < 90) {
      steps += 1;
      const now = await readStatus(device);
      const before = await marker(device);
      const rollButton = device.locator('button[data-prompt-id*="roll-done"]');
      if ((await rollButton.count()) > 0) {
        await actOn(device, rollButton);
        await settle(device, before);
        continue;
      }
      const skull = device.locator('button[data-prompt-id*="skull-drop"]');
      if ((await skull.count()) > 0) {
        await actOn(device, skull);
        await settle(device, before);
        continue;
      }
      // Without the tower the app draws the drop; the iPad only acknowledges it (DEC-305).
      const drop = device.locator('button[data-prompt-id^="skull-sim-day-"]');
      if ((await drop.count()) > 0) {
        await actOn(device, drop);
        await settle(device, before);
        continue;
      }
      const record = device.locator('button[data-action-id="record"]');
      if ((await record.count()) > 0) {
        const inside = device.locator('button[data-prompt-id$="--inside"]');
        if ((await inside.count()) > 0) await actOn(device, inside);
        else await actOn(device, record);
        await settle(device, before);
        continue;
      }
      if (now.hero && now.hero !== tourHero) {
        await actByAction(device, "end-turn");
        await settle(device, before);
        continue;
      }
      if (now.inside === "true" && now.building && now.building in CAPTION) {
        const building = now.building as (typeof PLACE_TYPES)[number];
        await expect(board.locator("figcaption")).toHaveText(CAPTION[building]);
        await expect(board.locator("[data-still]")).toHaveAttribute(
          "data-still",
          `place.${building}`,
        );
        await expect(device.getByText(CAPTION[building])).toHaveCount(0);
        await expect(device.locator("main img")).toHaveCount(0);
        const src = await board.locator("[data-place] img").getAttribute("src");
        expect(src).toBeTruthy();
        const image = await device.request.get(src ?? "");
        expect(image.status()).toBe(200);
        const moves = now.moves;
        const hero = now.hero;
        await actByAction(device, "leave");
        await settle(device, before);
        const afterLeave = await readStatus(device);
        if (moves && Number(moves) > 0) {
          expect(afterLeave.hero).toBe(hero);
          expect(afterLeave.moves).toBe(moves);
        }
        seen.add(building);
        continue;
      }
      if (now.building && !seen.has(now.building) && now.building in CAPTION) {
        if (Number(now.moves) > 0) {
          await expect(device.locator('button[data-action-id="walk"]').first()).toBeVisible();
        }
        const moves = now.moves;
        await actByAction(device, "enter");
        await settle(device, before);
        expect((await readStatus(device)).moves).toBe(moves);
        continue;
      }
      if (!now.moves || Number(now.moves) < 1) {
        const end = device.locator('button[data-action-id="end-turn"]');
        // With no End turn offered the table waits for its next view (a timer, the next roll).
        if ((await end.count()) > 0) await actOn(device, end);
        await settle(device, before);
        continue;
      }
      const path = now.space ? nearestMissing(now.space, seen) : null;
      const nextId = path?.[1];
      const here = now.space ? spaceById.get(now.space) : undefined;
      if (!nextId || !here?.adjacent.includes(nextId)) {
        await actByAction(device, "end-turn");
        await settle(device, before);
        continue;
      }
      const next = spaceById.get(nextId);
      const walk = device.locator(`button[data-prompt-id="walk--${tourHero}--${nextId}"]`);
      await expect(walk).toContainText(next?.name ?? nextId);
      await act(device, `walk--${tourHero}--${nextId}`, "walk");
      await settle(device, before);
    }
    expect([...seen].sort()).toEqual([...PLACE_TYPES].sort());

    await device.locator('[data-action="menu"]').click();
    await act(device, "menu-quit", "quit-story");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "session");
    const boardMain = board.locator("main.bt-board");
    await expect(boardMain).toHaveAttribute("data-screen", "session");
    await expect(boardMain).toHaveAttribute("data-board-mode", "startup");
    const offered = device.locator("main .bt-scroll button[data-action-id]");
    await expect(offered).toHaveCount(4);
    await expect(offered.nth(0)).toHaveText("Continue");
    await expect(offered.nth(1)).toHaveText("New game");
    await expect(offered.nth(2)).toHaveText(/^Game 1/);
    await expect(offered.nth(3)).toHaveText("Done for tonight");
    await expect(
      device.locator('button[data-prompt-id="session-new-game"][data-action-id="new-game"]'),
    ).toBeVisible();
    await expect(
      device.locator(
        'button[data-prompt-id="session-done-tonight"][data-action-id="done-for-tonight"]',
      ),
    ).toBeVisible();
    await expect(boardMain.locator("[data-next-prompt] b")).toHaveText(
      "Waiting for an iPad to go on, start a new game, or be done for tonight.",
    );
    await expectNoExitExtras(device);
    await expectNoExitExtras(board);
    const sitting = readSitting(session.databasePath);
    expect(sitting.autosaveGameId).toBeTruthy();
    expect(sitting.outcomes).toEqual(["quit"]);
    gameId = sitting.autosaveGameId ?? "";
    const sent = session.tower.sent().map((item) => item.type);
    expect(sent).not.toContain("connect");
    expect(sent).not.toContain("calibrate");
    expect(sent).not.toContain("idle");

    await finishTonight(device);
    await expectSessionOver(device, board);
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);
    expect(session.tower.sent().filter((item) => item.type === "connect")).toHaveLength(0);
  } finally {
    await context.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "area-077-cold",
  });
  const context2 = await browser.newContext({ baseURL: restarted.baseURL });
  const board2 = await context2.newPage();
  try {
    await board2.goto("/board");
    await expect(board2.locator("main.bt-board")).toHaveAttribute("data-screen", "table-join");
    const sitting = readSitting(databasePath);
    expect(sitting.autosaveGameId).toBe(gameId);
    expect(sitting.outcomes).toEqual(["quit"]);
  } finally {
    await context2.close();
    await restarted.host.close();
  }
});

test("AREA-077 one shared press wins and a private line stays on its iPad", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const session = await startAcceptanceHost(testInfo);
  const contextA = await browser.newContext({ baseURL: session.baseURL });
  const contextB = await browser.newContext({ baseURL: session.baseURL });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const gateA = await gateControls(pageA);
  const gateB = await gateControls(pageB);
  try {
    await skipTowerToClaim(pageA, session.host.joinCode);
    await installSessionSocketHook(pageB);
    await pageB.goto(`/join?code=${session.host.joinCode}`);
    await expect(deviceMain(pageB)).toHaveAttribute("data-screen", "claim-heroes");
    await holdHeroesFromTest(pageA, ["hero-a", "hero-b"]);
    await holdHeroesFromTest(pageB, ["hero-c", "hero-d"]);
    await expect(pageA.getByText("Only Halden hears this.")).toHaveCount(0);
    await expect(pageB.getByText("Only Fenn hears this.")).toHaveCount(0);
    await expect(pageA.locator("[data-private-line]")).toHaveCount(0);
    await expect(pageB.locator("[data-private-line]")).toHaveCount(0);

    gateA.hold();
    gateB.hold();
    // Both presses wait at the gate until released together, so no ack comes yet: plain clicks.
    await pageA.locator('button[data-prompt-id="continue-claim-heroes"]').click();
    await pageB.locator('button[data-prompt-id="continue-claim-heroes"]').click();
    await gateA.held(1);
    await gateB.held(1);
    expect(releaseTogether(gateA, gateB)).toBe(2);
    await expect
      .poll(() =>
        session.host
          .loadRun()
          .presses.filter((press) => press.promptId === "continue-claim-heroes"),
      )
      .toHaveLength(2);
    const presses = session.host
      .loadRun()
      .presses.filter((press) => press.promptId === "continue-claim-heroes");
    expect(presses.filter((press) => press.winner)).toHaveLength(1);
  } finally {
    await contextA.close();
    await contextB.close();
    await session.host.close();
  }
});

test("AREA-077 continue after a walk stays in play when the tower was never connected", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "area-077-continue" });
  const { databasePath } = session;
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  let snapshot: Awaited<ReturnType<typeof readStatus>> | null = null;
  try {
    await skipTowerToClaim(device, session.host.joinCode);
    await holdHeroesFromTest(device, [...HERO_IDS]);
    await act(device, "continue-claim-heroes", "continue");
    await finishSetup(device);
    await actByAction(device, "continue");
    await device.locator('[data-action="menu"]').click();
    // A game that never had the tower reaches it from the Menu's Tower item (DEC-301).
    await expect(device.locator('button[data-gear-item="tower"]')).toBeEnabled();
    await device.locator('[data-action="menu"]').click();
    const before = await readStatus(device);
    expect(Number(before.moves)).toBeGreaterThanOrEqual(2);
    const here = before.space ? spaceById.get(before.space) : undefined;
    const nextId = here?.adjacent[0];
    expect(nextId).toBeTruthy();
    await device.locator(`button[data-prompt-id="walk--${before.hero}--${nextId}"]`).click();
    await expect.poll(async () => (await readStatus(device)).space).toBe(nextId);
    snapshot = await readStatus(device);
    expect(snapshot.space).toBe(nextId);
    expect(Number(snapshot.moves)).toBe(Number(before.moves) - 1);
    session.tower.loseConnection();
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "play");
    expect(await device.getByText(/seed/i).count()).toBe(0);
    expect(checkpointSeed(databasePath)).toBe("area-077-continue");
  } finally {
    await context.close();
    await session.host.close();
  }

  const restarted = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "area-077-continue",
  });
  const context2 = await browser.newContext({ baseURL: restarted.baseURL });
  const page = await context2.newPage();
  try {
    await installSessionSocketHook(page);
    await page.goto(`/join?code=${restarted.host.joinCode}`);
    await setSoundAndKeep(page);
    await act(page, "continue-saved-game", "continue");
    await holdHeroesFromTest(page, [...HERO_IDS]);
    await finishPieceCheck(page);
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "play");
    const restored = await readStatus(page);
    expect(restored.space).toBe(snapshot?.space);
    expect(restored.moves).toBe(snapshot?.moves);
    expect(restored.day).toBe(snapshot?.day);
    expect(restored.hero).toBe(snapshot?.hero);
    const here = restored.space ? spaceById.get(restored.space) : undefined;
    const nextId = here?.adjacent[0];
    expect(nextId).toBeTruthy();
    await page.locator(`button[data-prompt-id="walk--${restored.hero}--${nextId}"]`).click();
    await expect(deviceMain(page)).toHaveAttribute("data-screen", "play");
    await expect.poll(async () => (await readStatus(page)).space).toBe(nextId);
  } finally {
    await context2.close();
    await restarted.host.close();
  }
});

test("AREA-077 a connected tower pauses on drop and a never-connected one does not", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const cold = await startAcceptanceHost(testInfo, { seed: "area-077-off" });
  const coldContext = await browser.newContext({ baseURL: cold.baseURL });
  const coldDevice = await coldContext.newPage();
  try {
    await skipTowerToClaim(coldDevice, cold.host.joinCode);
    await holdHeroesFromTest(coldDevice, [...HERO_IDS]);
    await act(coldDevice, "continue-claim-heroes", "continue");
    await finishSetup(coldDevice);
    cold.tower.loseConnection();
    await expect(deviceMain(coldDevice)).toHaveAttribute("data-screen", "play");
    await expect(deviceMain(coldDevice).locator('button[data-action-id="reconnect"]')).toHaveCount(
      0,
    );
  } finally {
    await coldContext.close();
    await cold.host.close();
  }

  const linked = await startAcceptanceHost(testInfo, { seed: "area-077-on" });
  const context = await browser.newContext({ baseURL: linked.baseURL });
  const device = await context.newPage();
  try {
    await installSessionSocketHook(device);
    await device.goto(`/join?code=${linked.host.joinCode}`);
    await enterWithTower(device);
    await act(device, `continue-pick-story-${STORY_ID}`, "continue");
    await act(device, "continue-game-settings", "continue");
    await holdHeroesFromTest(device, [...HERO_IDS]);
    await act(device, "continue-claim-heroes", "continue");
    await finishSetup(device);
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "play");
    linked.tower.loseConnection();
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "pause", { timeout: 20_000 });
    await expect(device.locator('button[data-action-id="reconnect"]')).toBeVisible();
    await expect(device.locator('button[data-pause-ask="go-on-without"]')).toBeVisible();
    await expect(device.locator('button[data-pause-ask="quit-story"]')).toBeVisible();
  } finally {
    await context.close();
    await linked.host.close();
  }
});

test("AREA-077 Done for tonight idles a connected tower once and replay does not send it again", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "area-077-idle" });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const board = await context.newPage();
  const device = await context.newPage();
  try {
    await board.goto("/board");
    await reachPlay(device, session.host.joinCode, true);
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "play");
    await walkOnce(device);
    expect(session.tower.sent().some((item) => item.type === "connect")).toBe(true);
    expect(session.tower.sent().some((item) => item.type === "calibrate")).toBe(true);
    await device.locator('[data-action="menu"]').click();
    await act(device, "menu-quit", "quit-story");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "session");
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);

    await finishTonight(device);
    await expectSessionOver(device, board);
    expect(session.tower.sent().filter((item) => item.type === "idle")).toEqual([{ type: "idle" }]);
    expect(session.tower.idleAttempts()).toBe(1);

    const replayed = await replayLog(session.databasePath, session.tower);
    expect(replayed.skippedTowerCommands).toBe(1);
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(1);
    expect(readSitting(session.databasePath).outcomes).toEqual(["quit"]);
  } finally {
    await context.close();
    await session.host.close();
  }
});

test("AREA-077 a refused idle ends the session anyway and toasts once", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const databasePath = join(
    mkdtempSync(join(tmpdir(), `w8-idle-fail-${testInfo.project.name}-`)),
    "session.sqlite",
  );
  const session = await startAcceptanceHost(testInfo, {
    databasePath,
    seed: "area-077-idle-fail",
  });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const board = await context.newPage();
  const device = await context.newPage();
  try {
    await board.goto("/board");
    await reachPlay(device, session.host.joinCode, true);
    await device.locator('[data-action="menu"]').click();
    await act(device, "menu-quit", "quit-story");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "session");
    session.tower.failNextIdle();
    await finishTonight(device);
    await expect(board.locator('[data-error-code="tower-command-failed"]')).toHaveCount(1);
    await expectSessionOver(device, board);
    expect(commandFailures(session.databasePath)).toHaveLength(1);
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(1);
    expect(session.tower.idleAttempts()).toBe(1);
    expect(session.tower.sent().filter((item) => item.type === "connect")).toHaveLength(1);
  } finally {
    await context.close();
    await session.host.close();
  }
});

test("AREA-077 New game keeps the quit autosave until Begin and sends no idle", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const session = await startAcceptanceHost(testInfo, { seed: "area-077-new" });
  const context = await browser.newContext({ baseURL: session.baseURL });
  const device = await context.newPage();
  try {
    await reachPlay(device, session.host.joinCode, false);
    await device.locator('[data-action="menu"]').click();
    await act(device, "menu-quit", "quit-story");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "session");
    const sitting = readSitting(session.databasePath);
    expect(sitting.autosaveGameId).toBeTruthy();
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);

    await act(device, "session-new-game", "new-game");
    await act(device, "session-new-confirm", "new-game");
    await expect(deviceMain(device)).toHaveAttribute("data-screen", "pick-story");
    const after = readSitting(session.databasePath, sitting.autosaveGameId ?? undefined);
    expect(after.autosaveGameId).toBe(sitting.autosaveGameId);
    expect(after.outcomes).toEqual(["quit"]);
    expect(session.tower.sent().filter((item) => item.type === "idle")).toHaveLength(0);
  } finally {
    await context.close();
    await session.host.close();
  }
});
