import { expect, type Page, test } from "@playwright/test";
import {
  battleSeed,
  checkHelp,
  chooseButton,
  closeAll,
  expectToolbar,
  fightAndAttack,
  type Game,
  giveButtons,
  padsOf,
  playToBattle,
  pressEventFight,
  quitToSession,
  reachEvent,
  reportNarrationEnded,
  resumeGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { capturePair } from "./support/capturePair.ts";
import { actOn, betweenTurnButtons, deviceMain, holdsFor, pressBetween } from "./support/device.ts";

/**
 * C4/11 (UI-039, UI-040) with C4/03's close underneath: the reward Reveal and who takes the card,
 * the retreat and fall results, their auto-advance, the toolbar and help, and restart survival.
 * `~test-battle:` fixes the foe level, its count, the round rolls and the step-up roll; time is the
 * host's fake wait clock, moved with `tick`. Every 1.0 level is gold only (DEC-120, Bob 2026-11-30),
 * so the pick's tests draw a test card with `card=potion`; the pick stays for 1.1's reward decks.
 */

const HOLD_MS = 400;
const HELP = "Tap Give to a hero on an iPad to choose who takes the card.";
/**
 * The Ruined Keep's ordinary foes draw an eight-card deck (DEC-980), and a Howl or Falter strikes
 * nobody. These four open the deck so each lost round of a level-3 foe fells one 3 hit point hero
 * (a Claw hits for 3, a Rend for 6, a Melee trait card for more) and none leaves a gold or skull
 * consequence.
 */
const FALL_CARDS = "claw-1.claw-2.rend-1.trait-melee";
const FOUR_GOLD = "~test-gold:hero-a=0,hero-b=0,hero-c=0,hero-d=0";

const scene = (board: Page) => board.locator("[data-battle-scene]");
const beat = (board: Page, kind: string) =>
  board.locator(`[data-battle-scene][data-battle-beat="${kind}"]`);
const rewardLines = (board: Page) => board.locator("[data-reward-line]");
const menuOpens = (pad: Page) => pad.locator("[data-menu]");

/** A raw battle press frame, sent without waiting to see it answered (a true race, EV-06). */
const sendBattlePress = (page: Page, promptId: string) =>
  page.evaluate((prompt) => {
    const socket = (window as unknown as { __btSessionSocket?: WebSocket }).__btSessionSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No session socket.");
    socket.send(
      JSON.stringify({
        v: 2,
        type: "act",
        payload: { promptId: prompt, actionId: "battle", args: {} },
      }),
    );
  }, promptId);

/** The fall's lost rounds, each ended the way the test asks, until the fall result shows. */
const loseToFall = async (game: Game, rounds: number, endRound: () => Promise<void>) => {
  const { board } = game;
  for (let round = 0; round < rounds; round += 1) {
    await fightAndAttack(game);
    await expect
      .poll(async () => await scene(board).getAttribute("data-battle-beat"), {
        timeout: WAIT_MS,
      })
      .toMatch(/^(round-lost|fall)$/);
    if ((await beat(board, "fall").count()) > 0) break;
    await endRound();
    await expect(beat(board, "round-lost")).toHaveCount(0, { timeout: WAIT_MS });
  }
  await expect(beat(board, "fall")).toBeVisible({ timeout: WAIT_MS });
};

/** Fight one won round, then let the round's beat and the victory move on: the Reveal is next. */
const winToReveal = async (game: Game) => {
  await fightAndAttack(game);
  await expect(beat(game.board, "round-won")).toBeVisible({ timeout: WAIT_MS });
  tick(game, 4_100);
  await expect(beat(game.board, "victory")).toBeVisible({ timeout: WAIT_MS });
  tick(game, 4_100);
  await expect(beat(game.board, "reward")).toBeVisible({ timeout: WAIT_MS });
};

test.describe("C4/11 the reward Reveal and who takes the card", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-02, EV-06, EV-07, EV-08, EV-09, EV-10, EV-12: two iPads pick, the first Give to wins", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("reward", `${FOUR_GOLD}~test-battle:level=2+wounds=1+rolls=w+card=potion`),
      layout: "two-pads",
    });
    const { board, pad } = game;
    const pad2 = game.pad2 as Page;
    try {
      await winToReveal(game);
      // EV-01: the gold and the card on a Reveal.
      await expect(rewardLines(board).first()).toHaveText("Victory. You found 4 gold and a card.");
      await expect(rewardLines(board).last()).toHaveText("Who takes Healing potion?");
      await expect(board.locator("[data-reveal-gold]")).toHaveAttribute("data-reveal-gold", "4");
      await expect(board.locator('[data-reveal-card="potion"]')).toBeVisible();
      // EV-02: both iPads list every present hero.
      await expect(giveButtons(pad)).toHaveCount(4, { timeout: WAIT_MS });
      await expect(giveButtons(pad2)).toHaveCount(4, { timeout: WAIT_MS });
      // EV-07, EV-09: the toolbar and this screen's help on the Give to state.
      await expectToolbar(pad);
      await checkHelp(pad, "reward-and-retreat", HELP);
      await capturePair(testInfo, { board, pads: padsOf(game), pairId: "c4-11-ev04-reward" });
      // EV-12: the Reveal waits for the pick, however long.
      tick(game, 30_000);
      await holdsFor(HOLD_MS, () => expect(beat(board, "reward")).toHaveCount(1));
      // EV-06: two iPads press one after the other; the first press's hero takes the card.
      const first = giveButtons(pad2).filter({ hasText: /./ }).nth(2);
      const firstName = ((await first.textContent()) ?? "").replace("Give to ", "");
      // The second iPad's press, for another hero, read while its button is still offered.
      const late = giveButtons(pad).first();
      await expect(late).not.toHaveText(`Give to ${firstName}`);
      const latePrompt = (await late.getAttribute("data-prompt-id")) ?? "";
      expect(latePrompt).not.toBe("");
      // `actOn` returns once the host has answered, so the second press cannot overtake the first
      // (#778). It goes as a raw frame, as from an iPad that had not yet drawn the answer.
      await actOn(pad2, first);
      const acked = async () => Number(await deviceMain(pad).getAttribute("data-acked"));
      const before = await acked();
      await sendBattlePress(pad, latePrompt);
      await expect.poll(acked, { timeout: WAIT_MS }).toBeGreaterThan(before);
      await expect(beat(board, "taken")).toBeVisible({ timeout: WAIT_MS });
      await expect(rewardLines(board)).toHaveText(`${firstName} takes Healing potion.`);
      await expect(giveButtons(pad)).toHaveCount(0);
      await expect(giveButtons(pad2)).toHaveCount(0);
      // EV-10: Card taken has no Next and moves on 4 s after it shows.
      await expect(deviceMain(pad).locator('button[data-action-id="continue"]')).toHaveCount(0);
      await expectToolbar(pad);
      await checkHelp(pad, "reward-and-retreat", HELP);
      tick(game, 3_800);
      await holdsFor(HOLD_MS, () => expect(beat(board, "taken")).toHaveCount(1));
      tick(game, 300);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
      // EV-08: the happy path never opened the Menu.
      await expect(menuOpens(pad)).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-06: two iPads press different heroes' live Give to before either is acknowledged", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "reward-race",
        `${FOUR_GOLD}~test-battle:level=2+wounds=1+rolls=w+card=potion`,
      ),
      layout: "two-pads",
    });
    const { board, pad } = game;
    const pad2 = game.pad2 as Page;
    try {
      await winToReveal(game);
      await expect(giveButtons(pad)).toHaveCount(4, { timeout: WAIT_MS });
      await expect(giveButtons(pad2)).toHaveCount(4, { timeout: WAIT_MS });
      // Both prompts are read while both buttons are live; then both presses go out together,
      // as raw frames, so neither iPad has seen the other's press answered (the true race).
      const promptOf = async (page: Page, heroId: string) =>
        (await page
          .locator(`main.bt-device button[data-give="${heroId}"]`)
          .getAttribute("data-prompt-id")) ?? "";
      const nameOf = async (page: Page, heroId: string) =>
        ((await page.locator(`main.bt-device button[data-give="${heroId}"]`).textContent()) ?? "")
          .replace("Give to ", "")
          .trim();
      const promptA = await promptOf(pad, "hero-a");
      const promptD = await promptOf(pad2, "hero-d");
      const names = [await nameOf(pad, "hero-a"), await nameOf(pad2, "hero-d")];
      expect(promptA).not.toBe("");
      expect(promptD).not.toBe("");
      await Promise.all([sendBattlePress(pad, promptA), sendBattlePress(pad2, promptD)]);
      await expect(beat(board, "taken")).toBeVisible({ timeout: WAIT_MS });
      // One press won: the card is Taken once, by one of the two heroes pressed.
      await expect(rewardLines(board)).toHaveCount(1);
      const line = (await rewardLines(board).first().textContent()) ?? "";
      expect(names.map((name) => `${name} takes Healing potion.`)).toContain(line);
      await expect(giveButtons(pad)).toHaveCount(0);
      await expect(giveButtons(pad2)).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-02: a solo hero's card is theirs: no Give to, and the Reveal moves on by itself", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "reward-solo",
        "~test-hp:hero-a=9/9~test-gold:hero-a=0~test-battle:level=2+wounds=1+rolls=w+card=potion",
      ),
      heroes: 1,
    });
    const { board, pad } = game;
    try {
      await winToReveal(game);
      await expect(rewardLines(board).first()).toHaveText(
        /^Victory\. You found \d+ gold and a card\.$/,
      );
      await expect(rewardLines(board).last()).toHaveText(/ takes Healing potion\.$/);
      await expect(giveButtons(pad)).toHaveCount(0);
      await expect(pad.locator("main.bt-device [data-see-board]")).toBeVisible();
      // With no pick to wait for, the Reveal ends on its 4 s.
      await expect(board.locator("[data-battle-reward] [data-battle-tick]")).toBeVisible();
      tick(game, 4_100);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-10, EV-11: Card taken moves on when its narration ends, never on the 4 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const line = "battle.end.02";
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "taken-narration",
        `${FOUR_GOLD}~test-battle:level=2+wounds=1+rolls=w+card=potion~test-battle-line:${line}`,
      ),
    });
    const { board, pad } = game;
    try {
      // Every beat carries the line: each one waits for its narration to end, not for the 4 s.
      await fightAndAttack(game);
      await expect(beat(board, "round-won")).toBeVisible({ timeout: WAIT_MS });
      await reportNarrationEnded(board, line);
      await expect(beat(board, "victory")).toBeVisible({ timeout: WAIT_MS });
      await reportNarrationEnded(board, line);
      await expect(beat(board, "reward")).toBeVisible({ timeout: WAIT_MS });
      await actOn(pad, giveButtons(pad).first());
      await expect(beat(board, "taken")).toBeVisible({ timeout: WAIT_MS });
      tick(game, 4_500);
      await holdsFor(HOLD_MS, () => expect(beat(board, "taken")).toHaveCount(1));
      await reportNarrationEnded(board, line);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-01: a level-3 win shows the gold and no card, and moves on by itself", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("gold-only", `${FOUR_GOLD}~test-battle:level=3+wounds=1+rolls=w`),
    });
    const { board, pad } = game;
    try {
      await winToReveal(game);
      await expect(rewardLines(board)).toHaveText("Victory. You found 6 gold.");
      await expect(board.locator("[data-reveal-card]")).toHaveCount(0);
      await expect(giveButtons(pad)).toHaveCount(0);
      await expect(pad.locator("main.bt-device [data-see-board]")).toBeVisible();
      tick(game, 4_100);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });
});

test.describe("C4/11 the retreat and fall results", { tag: "@ipad-only" }, () => {
  test("EV-03, EV-07, EV-09, EV-10, EV-11: a retreat shows its cost and the step-up, and moves on when its narration ends", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const line = "battle.end.01";
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "retreat",
        `~test-battle:level=2+step=up+cards=claw-1~test-battle-line:${line}`,
      ),
    });
    const { board, pad } = game;
    try {
      await actOn(pad, chooseButton(pad, "retreat"));
      await expect(beat(board, "retreat")).toBeVisible({ timeout: WAIT_MS });
      await expect(board.locator("[data-result-line]")).toHaveText(
        "You fell back. It cost 2 hit points.",
      );
      await expect(board.locator("[data-step-up]")).toHaveText("The foe grows stronger.");
      await expect(board.locator("[data-foe-level]")).toHaveAttribute("data-foe-level", "2 → 3");
      await expect(board.locator("[data-foe-painting]")).toBeVisible();
      await expectToolbar(pad);
      await checkHelp(pad, "reward-and-retreat", HELP);
      await expect(pad.locator("main.bt-device [data-battle-tick]")).toHaveText(
        "Moves on by itself.",
      );
      await capturePair(testInfo, { board, pads: padsOf(game), pairId: "c4-11-ev04-retreat" });
      // EV-11: with narration playing, 4.5 s is not enough; its end moves the result on.
      tick(game, 4_500);
      await holdsFor(HOLD_MS, () => expect(beat(board, "retreat")).toHaveCount(1));
      await reportNarrationEnded(board, line);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("#830: a foe that stepped up is fought again on a later day at its new level", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("again", "~test-battle:level=2+step=up"),
    });
    const { board, pad } = game;
    const daysLeft = board.locator("#band [data-days-left]");
    try {
      const firstDay = await daysLeft.getAttribute("data-days-left");
      await actOn(pad, chooseButton(pad, "retreat"));
      await expect(board.locator("[data-foe-level]")).toHaveAttribute("data-foe-level", "2 → 3");
      tick(game, 4_100);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
      // The day closes and the next one comes to the group's turn, still on the foe's space.
      const endTurn = betweenTurnButtons(pad, ["end-turn"]);
      await expect
        .poll(
          async () => {
            if ((await endTurn.count()) > 0) return true;
            if (!(await pressBetween(pad, { actions: ["continue", "record", "done"] }))) {
              tick(game, 4_100);
            }
            return false;
          },
          { timeout: 90_000, intervals: [500] },
        )
        .toBe(true);
      await expect(daysLeft).not.toHaveAttribute("data-days-left", firstDay ?? "");
      // Only the step-up roll is fixed: the level is the foe's own. A new foe would be level 1.
      await game.session.host.applyTestSeed("~test-event:foes~test-battle:step=up");
      await reachEvent(game);
      await expect(deviceMain(pad).locator('[data-event-option="fight"]')).toBeEnabled({
        timeout: WAIT_MS,
      });
      await pressEventFight(game);
      await actOn(pad, chooseButton(pad, "retreat"));
      await expect(board.locator("[data-foe-level]")).toHaveAttribute("data-foe-level", "3 → 4", {
        timeout: WAIT_MS,
      });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-10, EV-11: a retreat with no narration moves on after 4 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("retreat-silent", "~test-battle:level=2+step=up"),
    });
    const { board, pad } = game;
    try {
      await actOn(pad, chooseButton(pad, "retreat"));
      await expect(beat(board, "retreat")).toBeVisible({ timeout: WAIT_MS });
      tick(game, 3_800);
      await holdsFor(HOLD_MS, () => expect(beat(board, "retreat")).toHaveCount(1));
      tick(game, 300);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-10, EV-11: the fall moves on when its narration ends, never on the 4 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const line = "battle.end.03";
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "fall-narration",
        `~test-hp:hero-a=3/9,hero-b=3/9,hero-c=3/9,hero-d=3/9~test-gold:hero-a=25,hero-b=2,hero-c=0,hero-d=0~test-battle:level=3+rolls=llll+step=no+cards=${FALL_CARDS}~test-battle-line:${line}`,
      ),
    });
    const { board } = game;
    try {
      await loseToFall(game, 4, () => reportNarrationEnded(board, line));
      tick(game, 4_500);
      await holdsFor(HOLD_MS, () => expect(beat(board, "fall")).toHaveCount(1));
      await reportNarrationEnded(board, line);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-05: two heroes holding 25 and 2 gold fall: 6 owed, 1 short, the cost line says 5", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    // Two heroes at 3 hit points fall in two lost rounds against a level-3 foe. The loss is 6: shares
    // of 3, hero A gives 3, hero B holds 2 and gives 2, and the 1 short is never passed on (DEC-177).
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "fall-two",
        "~test-hp:hero-a=3/9,hero-b=3/9~test-gold:hero-a=25,hero-b=2~test-battle:level=3+rolls=ll+step=no+cards=claw-1.claw-2",
      ),
      heroes: 2,
    });
    const { board } = game;
    try {
      await loseToFall(game, 2, async () => tick(game, 4_100));
      await expect(board.locator("[data-result-line]")).toHaveText(/ fell\. It cost 5 gold\.$/);
      await expect(board.locator('[data-hero-gold="hero-a"]')).toHaveAttribute("data-gold", "22");
      await expect(board.locator('[data-hero-gold="hero-b"]')).toHaveAttribute("data-gold", "0");
      await expect(board.locator('[data-hero-gold="hero-a"]')).toContainText("22 gold left");
    } finally {
      await closeAll(game);
    }
  });

  test("EV-05, EV-07, EV-09, EV-10: the fall names the fallen and what it cost, then moves on after 4 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    // Four lost rounds against a level-3 foe fell four heroes at 3 hit points. The loss is 6:
    // shares of 1 (hero B gives 1, C and D hold none), the 2 left from the richest, hero A.
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "fall",
        `~test-hp:hero-a=3/9,hero-b=3/9,hero-c=3/9,hero-d=3/9~test-gold:hero-a=25,hero-b=2,hero-c=0,hero-d=0~test-battle:level=3+rolls=llll+step=no+cards=${FALL_CARDS}`,
      ),
    });
    const { board, pad } = game;
    try {
      for (let round = 0; round < 4; round += 1) {
        await fightAndAttack(game);
        await expect
          .poll(async () => await scene(board).getAttribute("data-battle-beat"), {
            timeout: WAIT_MS,
          })
          .toMatch(/^(round-lost|fall)$/);
        if ((await beat(board, "fall").count()) > 0) break;
        tick(game, 4_100);
        await expect(beat(board, "round-lost")).toHaveCount(0, { timeout: WAIT_MS });
      }
      await expect(beat(board, "fall")).toBeVisible({ timeout: WAIT_MS });
      await expect(board.locator("[data-result-line]")).toHaveText(/ fell\. It cost 4 gold\.$/);
      await expect(board.locator('[data-hero-gold="hero-a"]')).toHaveAttribute("data-gold", "22");
      await expect(board.locator('[data-hero-gold="hero-b"]')).toHaveAttribute("data-gold", "1");
      await expect(board.locator('[data-hero-gold="hero-b"]')).toContainText("1 gold left");
      await expect(board.locator("[data-step-up]")).toHaveCount(0);
      await expectToolbar(pad);
      await checkHelp(pad, "reward-and-retreat", HELP);
      await capturePair(testInfo, { board, pads: padsOf(game), pairId: "c4-11-ev04-fall" });
      tick(game, 3_800);
      await holdsFor(HOLD_MS, () => expect(beat(board, "fall")).toHaveCount(1));
      tick(game, 300);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });
});

test.describe("C4/11 survival: Continue after a restart", { tag: "@ipad-only" }, () => {
  test("EV-13, EV-15, EV-16 (C4/03 EV-11 shape): an untaken card waits again, the gear is closed, the card is given once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(900_000);
    const seed = battleSeed(
      "survive-reward",
      `${FOUR_GOLD}~test-battle:level=2+wounds=1+rolls=w+card=potion`,
    );
    const game = await playToBattle(browser, testInfo, { seed });
    let resumed: Awaited<ReturnType<typeof resumeGame>> | null = null;
    let again: Awaited<ReturnType<typeof resumeGame>> | null = null;
    try {
      await winToReveal(game);
      await expect(giveButtons(game.pad)).toHaveCount(4, { timeout: WAIT_MS });
      const databasePath = game.session.databasePath;
      await quitToSession(game.pad);
      await closeAll(game);
      // EV-13: Continue shows the same Reveal with the same card and the pick.
      resumed = await resumeGame(browser, testInfo, { databasePath, seed });
      await expect(beat(resumed.board, "reward")).toBeVisible({ timeout: WAIT_MS });
      await expect(resumed.board.locator('[data-reveal-card="potion"]')).toBeVisible();
      await expect(giveButtons(resumed.pad)).toHaveCount(4, { timeout: WAIT_MS });
      // EV-15: the gear comes back closed, not paused, the toolbar back.
      await expect(resumed.board.locator("[data-menu]")).toHaveCount(0);
      await expect(resumed.board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(resumed.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(resumed.pad);
      // EV-16: give the card, then restart during "Card taken".
      const give = giveButtons(resumed.pad).first();
      const name = ((await give.textContent()) ?? "").replace("Give to ", "");
      await actOn(resumed.pad, give);
      await expect(beat(resumed.board, "taken")).toBeVisible({ timeout: WAIT_MS });
      await quitToSession(resumed.pad);
      await resumed.context.close();
      await resumed.session.host.close();
      resumed = null;
      again = await resumeGame(browser, testInfo, { databasePath, seed });
      // "Card taken" shows again (or the day has moved on); the card is given once, never offered.
      await expect
        .poll(
          async () =>
            (await beat(again?.board as Page, "taken").count()) > 0 ||
            (await scene(again?.board as Page).count()) === 0,
          { timeout: WAIT_MS },
        )
        .toBe(true);
      await expect(giveButtons(again.pad)).toHaveCount(0);
      if ((await beat(again.board, "taken").count()) > 0) {
        await expect(rewardLines(again.board)).toHaveText(`${name} takes Healing potion.`);
        tick(again, 4_100);
        await expect(scene(again.board)).toHaveCount(0, { timeout: WAIT_MS });
      }
    } finally {
      for (const run of [resumed, again]) {
        if (run) {
          await run.context.close();
          await run.session.host.close();
        }
      }
    }
  });

  test("EV-15: a Volume panel left open before a restart comes back closed on the same Reveal", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = battleSeed(
      "survive-volume",
      `${FOUR_GOLD}~test-battle:level=2+wounds=1+rolls=w+card=potion`,
    );
    const game = await playToBattle(browser, testInfo, { seed });
    const databasePath = game.session.databasePath;
    let resumed: Awaited<ReturnType<typeof resumeGame>> | null = null;
    try {
      await winToReveal(game);
      await expect(giveButtons(game.pad)).toHaveCount(4, { timeout: WAIT_MS });
      await game.pad.locator('[data-action="menu"]').click();
      const volume = game.pad.locator('[data-menu] button[data-gear-item="volume"]');
      await expect(volume).toBeVisible();
      // With no tower linked the Menu greys Volume out, and the party panel stands in (#829).
      await expect(volume).toBeDisabled();
      await game.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(game.board.locator("[data-panel]")).toHaveAttribute(
        "data-panel",
        "current-party",
        { timeout: WAIT_MS },
      );
    } finally {
      await closeAll(game);
    }
    try {
      resumed = await resumeGame(browser, testInfo, { databasePath, seed });
      await expect(beat(resumed.board, "reward")).toBeVisible({ timeout: WAIT_MS });
      await expect(giveButtons(resumed.pad)).toHaveCount(4, { timeout: WAIT_MS });
      await expect(resumed.pad.locator("[data-menu]")).toHaveCount(0);
      await expect(resumed.pad.locator("[data-panel]")).toHaveCount(0);
      await expect(resumed.board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(resumed.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(resumed.pad);
    } finally {
      if (resumed) {
        await resumed.context.close();
        await resumed.session.host.close();
      }
    }
  });

  test("EV-14, C4/03 EV-11: a restart during the retreat result shows it again with the grown foe, applied once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = battleSeed("survive-retreat", "~test-battle:level=2+step=up");
    const game = await playToBattle(browser, testInfo, { seed });
    let resumed: Awaited<ReturnType<typeof resumeGame>> | null = null;
    try {
      await actOn(game.pad, chooseButton(game.pad, "retreat"));
      await expect(beat(game.board, "retreat")).toBeVisible({ timeout: WAIT_MS });
      const hp = await game.board.locator("[data-battle-hero] [data-hp]").allTextContents();
      const databasePath = game.session.databasePath;
      await quitToSession(game.pad);
      await closeAll(game);
      resumed = await resumeGame(browser, testInfo, { databasePath, seed });
      const { board } = resumed;
      await expect(beat(board, "retreat")).toBeVisible({ timeout: WAIT_MS });
      // The grown foe keeps its level, and the last attack is not run again.
      await expect(board.locator("[data-foe-level]")).toHaveAttribute("data-foe-level", "2 → 3");
      expect(await board.locator("[data-battle-hero] [data-hp]").allTextContents()).toEqual(hp);
      tick(resumed, 4_100);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      if (resumed) {
        await resumed.context.close();
        await resumed.session.host.close();
      }
    }
  });
});
