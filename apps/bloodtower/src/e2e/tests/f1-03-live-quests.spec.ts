import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import {
  act,
  actByAction,
  betweenTurnButtons,
  deviceMain,
  pressBetween,
} from "./support/device.ts";

/**
 * F1/03 EV-10 (DEC-949, DEC-948, DEC-821, C3-19): a real Ruined Keep game, with no `~test-quest:`,
 * `~test-at:`, `~test-skulls:` or `~test-gold:` marker. The Herald is open at Egan's End from the
 * story pack, so a group that walks there finds the Quest row and the pack's own labels.
 *
 * Party and seed: one hero (hero-a), seed `f103-e2e-2`. Hero A starts at the Arisilon citadel
 * (N-radiant-mountains) and Egan's End is 4 steps away. Two helping cards make day 1's moves 5, so
 * the group stands in the village with 1 move left.
 */

const STORY_ID = "test";
const SEED = "f103-e2e-2~test-event:none~test-virtues:hero-a=2";
const HERO = "hero-a";
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const START = "N-radiant-mountains";
const VILLAGE = "N-egans-end";
// The Herald's options, found by option id (DEC-949), so pack copy edits don't break this spec.
const TAKE = "--qopt--take-the-job";
const PAY = "--qopt--ask-pay-first";
const LEAVE = "--qleave";

type Space = { id: string; adjacent: string[] };
const spaces = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../engine/board/spaces.json"), "utf8"),
) as { spaces: Space[] };

/** The shortest path of space ids from `from` to `to`, `from` left out. */
const pathTo = (from: string, to: string): string[] => {
  const byId = new Map(spaces.spaces.map((space) => [space.id, space]));
  const before = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const here = queue.shift() as string;
    if (here === to) break;
    for (const next of byId.get(here)?.adjacent ?? []) {
      if (before.has(next)) continue;
      before.set(next, here);
      queue.push(next);
    }
  }
  const path: string[] = [];
  for (let at = to; at !== from; at = before.get(at) as string) path.unshift(at);
  return path;
};

const options = (pad: Page) => deviceMain(pad).locator("[data-building-option]");
const labelsOf = async (pad: Page) => {
  await expect(options(pad).first()).toBeVisible({ timeout: 20_000 });
  return (await options(pad).allInnerTexts()).map((text) => text.split("\n")[0]?.trim() ?? "");
};
const questIdsOf = async (pad: Page) => {
  await expect(options(pad).first()).toBeVisible({ timeout: 20_000 });
  const ids = await options(pad).evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-prompt-id") ?? ""),
  );
  return ids.map((id) => id.match(/--(qopt--.+|qleave)$/)?.[0] ?? id);
};
const optionById = (pad: Page, suffix: string) =>
  deviceMain(pad).locator(`[data-building-option][data-prompt-id$="${suffix}"]`);
const optionByLabel = (pad: Page, label: string) =>
  options(pad).filter({ hasText: new RegExp(`^${label.replace(/[[\]]/g, "\\$&")}`) });

const startGame = async (pad: Page, board: Page) => {
  await enterWithoutTower(pad);
  await act(pad, `continue-pick-story-${STORY_ID}`, "continue");
  const size = pad.locator(
    `button[data-setting="party-size"][data-option="n-1"][data-action="set"]`,
  );
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, [HERO]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
  // The day's moves have had their time on the TV: a group is acting (#1220).
  await expect(board.locator("[data-waiting]")).toHaveText(/is choosing/, { timeout: 20_000 });
};

const openBoard = async (browser: import("@playwright/test").Browser, baseURL: string) => {
  const context = await browser.newContext({ baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  return { context, pad, board };
};

test.describe("F1/03 a real game's Herald, from the story pack", { tag: "@ipad-only" }, () => {
  test("EV-10: walk to Egan's End, the Quest row, the pack's labels, the turn spent, and Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const first = await startAcceptanceHost(testInfo, { seed: SEED });
    const { databasePath } = first;
    let closed = false;
    const one = await openBoard(browser, first.baseURL);
    try {
      expect(SEED).not.toMatch(/~test-(quest|at|skulls|gold):/);
      await one.pad.goto(`/join?code=${first.host.joinCode}`);
      await startGame(one.pad, one.board);

      // Walk the 4 steps to Egan's End; one move is left.
      for (const step of pathTo(START, VILLAGE)) {
        await one.pad.locator(`button[data-prompt-id="walk--${HERO}--${step}"]`).click();
        await expect(deviceMain(one.pad).locator("p").first()).toHaveAttribute("data-space", step, {
          timeout: 20_000,
        });
      }
      await expect(deviceMain(one.pad).locator("p").first()).toHaveAttribute("data-moves", "1");

      await actByAction(one.pad, "enter");
      await expect(deviceMain(one.pad).locator("section[data-building]")).toBeVisible({
        timeout: 20_000,
      });
      expect((await labelsOf(one.pad))[0]).toBe("Quest");
      const quest = optionByLabel(one.pad, "Quest");
      await expect(quest).toBeEnabled();
      await expect(quest).toContainText("1 move");

      await quest.click();
      await expect(deviceMain(one.pad).locator('[data-building="quest"]')).toBeVisible();
      expect(await questIdsOf(one.pad)).toEqual([TAKE, PAY, LEAVE]);

      // C3/14: the rewards step and the end hook (4 s each, no audio) come before the menu.
      await optionById(one.pad, PAY).click();
      await expect(deviceMain(one.pad).locator('[data-building="menu"]')).toBeVisible({
        timeout: 20_000,
      });
      expect(await labelsOf(one.pad)).toEqual(["Rest", "Cleanse"]);
      await expect(optionByLabel(one.pad, "Rest")).toBeDisabled();
      await expect(optionByLabel(one.pad, "Cleanse")).toBeDisabled();
      await expect(deviceMain(one.pad).locator("[data-building-reason]").first()).toContainText(
        "No moves left.",
      );
      await expect(one.pad.locator('button[data-action-id="leave"]')).toBeEnabled();
      await one.pad.locator('button[data-action-id="leave"]').click();
      await expect(deviceMain(one.pad).locator("section[data-building]")).toHaveCount(0, {
        timeout: 20_000,
      });

      // Stop for tonight, restart the host, Continue.
      await one.pad.locator('[data-action="menu"]').click();
      await one.pad.locator('button[data-gear-item="save-and-quit"]').click();
      await one.pad
        .locator("[data-menu]")
        .getByRole("button", { name: "Stop for tonight" })
        .click();
      await expect(deviceMain(one.pad)).toHaveAttribute("data-screen", "session", {
        timeout: 30_000,
      });
      await one.context.close();
      await first.host.close();
      closed = true;
    } finally {
      if (!closed) {
        await one.context.close();
        await first.host.close();
      }
    }

    const restarted = await startAcceptanceHost(testInfo, { databasePath, seed: SEED });
    const two = await openBoard(browser, restarted.baseURL);
    try {
      await two.pad.goto(`/join?code=${restarted.host.joinCode}`);
      await act(two.pad, "continue-saved-game", "continue");
      // Continue seats the saved party on the iPads joined now (CU/16): pick, then play goes on.
      await holdHeroesFromTest(two.pad, [HERO]);
      await finishPieceCheck(two.pad);
      await expect(deviceMain(two.pad)).toHaveAttribute("data-screen", "play", {
        timeout: 30_000,
      });

      // Play on, as a table does, to the group's next turn at Egan's End; then Enter.
      const enter = two.pad.locator('button[data-action-id="enter"]');
      await test.step("play on to the next turn", async () => {
        const actions = ["continue", "record", "done"];
        for (let guard = 0; guard < 60 && (await enter.count()) === 0; guard += 1) {
          // The panel can swap or unmount under a press (an event scene, the next prompt): that
          // lost press is looked at again. The loop guard and the assertion below still fail the
          // test when Enter never comes.
          if (!(await pressBetween(two.pad, { actions }))) {
            await expect
              .poll(
                async () =>
                  (await enter.count()) > 0 ||
                  (await betweenTurnButtons(two.pad, actions).count()) > 0,
                { timeout: 20_000 },
              )
              .toBe(true);
          }
        }
        await expect(enter).toHaveCount(4, { timeout: 5_000 });
      });
      await test.step("press Enter at Egan's End", async () => {
        await actByAction(two.pad, "enter", { timeout: 10_000 });
        await expect(deviceMain(two.pad).locator("section[data-building]")).toBeVisible({
          timeout: 20_000,
        });
      });
      const labels = await labelsOf(two.pad);
      expect(labels).not.toContain("Quest");
      expect(labels).toEqual(expect.arrayContaining(["Rest", "Cleanse"]));
    } finally {
      await two.context.close();
      await restarted.host.close();
    }
  });
});
