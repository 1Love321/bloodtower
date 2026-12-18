import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  attackAll,
  attackButton,
  battleBeat,
  battleSeed,
  checkHelp,
  closeAll,
  expectToolbar,
  fightAndAttack,
  finishBattleEnd,
  type Game,
  padsOf,
  playToBattle,
  pressEventFight,
  quitToSession,
  reachEvent,
  reportNarrationEnded,
  resumeGame,
  shoot,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { act, deviceMain, holdsFor } from "./support/device.ts";
import { measureMockup } from "./support/mockupDiff.ts";

/**
 * C4/09 (UI-026, CUE-010, PT-17) and the C4/02 and C4/05 Playwright halves: the battle on the
 * Story board through the real host. A foes event, Fight, then the board's panel, lines and cues.
 * Time is the host's fake wait clock: a result beat's 4 s is moved with `tick`, never waited for.
 */

const HOLD_MS = 400;
/** The board against a state of the C4/09 mockup. */
const compare = (browser: Browser, testInfo: TestInfo, board: Page, tab: string, name: string) =>
  measureMockup(browser, testInfo, board, {
    brief: "C4/09-battle-board",
    tab,
    device: "board",
    name,
  });
/** The iPad against the same state of the C4/09 mockup (EV-04 and EV-23 compare both devices). */
const compareIpad = (browser: Browser, testInfo: TestInfo, pad: Page, tab: string, name: string) =>
  measureMockup(browser, testInfo, pad, {
    brief: "C4/09-battle-board",
    tab,
    device: "ipad",
    name: `${name}-ipad`,
  });
const BOARD_HELP =
  "Pick Fight or Retreat on your iPad, then Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard.";
const PICKER_HELP =
  "Choose Fight or Retreat, then each hero picks Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard. The round starts when everyone has picked.";

const scene = (board: Page) => board.locator("[data-battle-scene]");
const result = (board: Page) => board.locator("[data-battle-result]");
const prompt = (board: Page) => board.locator("[data-battle-prompt]");
const warning = (board: Page) => board.locator("[data-corruption-warning]");
const marks = (board: Page) => board.locator("[data-corruption-mark]");
const strength = (board: Page) => board.locator("[data-foe-strength]");

/** The beat after a round: its words are the round result or, when the battle ends, a close line. */
const ROUND_LINE =
  /^Round 1: (.+ struck for \d+\.|the foe hit .+\.|the foe regrows \d+\.|the foe faltered\.)$/;

test.describe("C4/09 the battle on the Story board", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-02, EV-12, EV-18: the foe panel, the horn once, no warning without a marked hero", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, { seed: battleSeed("panel") });
    const { board, pad } = game;
    try {
      await expect(board.locator("[data-foe-painting]")).toBeVisible();
      // Q-C4-15: the level-1 foe shows the pack's painting, served and decoded.
      const painting = board.locator('[data-foe-painting="level-1"] img');
      await expect(painting).toHaveAttribute("src", /\/packs\/test\/assets\/foe\.level-1\.webp$/);
      await expect
        .poll(() => painting.evaluate((img: HTMLImageElement) => img.naturalWidth), {
          timeout: WAIT_MS,
        })
        .toBeGreaterThan(0);
      await expect(board.locator("[data-foe-name]")).toHaveText(/\S/);
      await expect(board.locator("[data-foe-trait]")).toHaveCount(2);
      await expect(board.locator("[data-foe-trait]").first()).toHaveText("Humanoid");
      await expect(board.locator("[data-foe-trait]").last()).toHaveText("Melee");
      // Level 1, four heroes: 4 + 3 wounds (DEC-563).
      await expect(strength(board)).toHaveAttribute("data-foe-strength", "7");
      // The bar's line and its explainer, together (Copy rows 25 and 26, DEC-563).
      await expect(board.locator("[data-foe-strength-line]")).toHaveText(
        "Strength left: 7. (4 per level, plus 1 for each hero after the first.)",
      );
      await expect(board.locator("[data-battle-hero]")).toHaveCount(4);
      await expect(prompt(board)).toHaveText("Fight or Retreat?");
      await expect(warning(board)).toHaveCount(0);
      await expect(marks(board)).toHaveCount(0);
      // The horn plays once, on the board speakers with no tower (Q-C4-14).
      const horn = board.locator('audio[data-battle-cue="snd.battle_start"]');
      await expect(horn).toHaveAttribute("data-cue-plays", "1");
      await holdsFor(HOLD_MS, () => expect(horn).toHaveAttribute("data-cue-plays", "1"));
      // The top bar shows what the game knows of every hero, the gold and the moves (#673).
      await expect(board.locator("#band")).not.toContainText("unavailable");
      // C4/09 EV-04: the board and the iPad at Fight or Retreat, for the mockup's `#battle`.
      await shoot(testInfo, "c4-09-ev04-battle", pad, board);
      await compare(browser, testInfo, board, "battle", "c4-09-battle");
      await compareIpad(browser, testInfo, pad, "battle", "c4-09-battle");
    } finally {
      await closeAll(game);
    }
  });

  test("EV-05, EV-10, EV-11, EV-13: a round's result line, no Next, and it moves on after 4 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, { seed: battleSeed("round") });
    const { board, pad } = game;
    try {
      await fightAndAttack(game);
      await expect(result(board)).toHaveText(ROUND_LINE, { timeout: WAIT_MS });
      await expect(board.locator("[data-battle-tick]")).toHaveText("Moves on by itself.");
      // No Next on the iPad: nothing to press while the result shows (Q-C4-17).
      await expect(deviceMain(pad).locator('button[data-action-id="battle"]')).toHaveCount(0);
      await expect(deviceMain(pad).locator('button[data-action-id="continue"]')).toHaveCount(0);
      // The mockup's `#round-won` or `#round-lost`, whichever this seed's round was.
      const kind = await board.locator("[data-battle-beat]").getAttribute("data-battle-beat");
      await shoot(testInfo, `c4-09-ev04-${kind ?? "round"}`, pad, board);
      // It holds (the clock has not moved) and at 3.8 s, 200 ms short of the 4 s ...
      await holdsFor(HOLD_MS, () => expect(result(board)).toHaveCount(1));
      tick(game, 3_800);
      await holdsFor(HOLD_MS, () => expect(result(board)).toHaveCount(1));
      // ... and goes with the last 200 ms.
      tick(game, 300);
      await expect(result(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-11: a beat with narration holds past 4 s and moves on only when its audio ends", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const line = "battle.beat.01";
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("narrated", `~test-battle-line:${line}`),
    });
    const { board } = game;
    try {
      await fightAndAttack(game);
      await expect(result(board)).toHaveText(ROUND_LINE, { timeout: WAIT_MS });
      // 4.5 s of the host's clock with no audio end: the beat is still on.
      tick(game, 4_500);
      await holdsFor(HOLD_MS, () => expect(result(board)).toHaveCount(1));
      // Its audio ends: it moves on.
      await reportNarrationEnded(board, line);
      await expect(result(board)).toHaveCount(0, { timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  test("EV-07, EV-08, EV-09: the toolbar and the help are on every state; the gear is never needed", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, { seed: battleSeed("toolbar") });
    const { board, pad } = game;
    try {
      // Fight or Retreat and the picks: the iPad has a choice to make, so it shows the picker's help.
      await expectToolbar(pad);
      await checkHelp(pad, "round-picker", PICKER_HELP);
      await act(
        pad,
        (await pad.locator('button[data-prompt-id$="--fight"]').getAttribute("data-prompt-id")) ??
          "",
        "battle",
      );
      await expectToolbar(pad);
      await checkHelp(pad, "round-picker", PICKER_HELP);
      await attackAll(game);
      // A result: the iPad has nothing to choose and shows the board's help.
      await expect(result(board)).toBeVisible({ timeout: WAIT_MS });
      await expectToolbar(pad);
      await checkHelp(pad, "battle-board", BOARD_HELP);
      await expect(board.locator("[data-menu]")).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  /** C4/09 EV-05 and EV-13's fixture: one hero at 10 HP, a level-2 foe (8 wounds, DEC-563). */
  const duel = (name: string) =>
    battleSeed(name, "~test-hp:hero-a=10/10~test-battle:level=2+rolls=wlwww+step=no");

  /** The duel from its first Fight to the victory beat; `atState` runs on each result state. */
  const fightTheDuel = async (
    game: Game,
    atState: (state: "round-won" | "round-lost" | "victory") => Promise<void>,
  ) => {
    const { board } = game;
    const beat = board.locator("[data-battle-scene][data-battle-beat]");
    for (const round of [
      "round-won",
      "round-lost",
      "round-won",
      "round-won",
      "round-won",
    ] as const) {
      await fightAndAttack(game);
      await expect(beat).toHaveAttribute("data-battle-beat", round, { timeout: WAIT_MS });
      await atState(round);
      tick(game, 4_100);
      await expect(board.locator(`[data-battle-scene][data-battle-beat="${round}"]`)).toHaveCount(
        0,
        { timeout: WAIT_MS },
      );
    }
    await expect(beat).toHaveAttribute("data-battle-beat", "victory", { timeout: WAIT_MS });
    await atState("victory");
    await finishBattleEnd(game);
    await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
  };

  test("EV-04: the fixed duel's first won and lost rounds, against `#round-won` and `#round-lost`", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, { seed: duel("duel-shots"), heroes: 1 });
    const { board, pad } = game;
    try {
      for (const state of ["round-won", "round-lost"] as const) {
        await fightAndAttack(game);
        await expect(board.locator(`[data-battle-scene][data-battle-beat="${state}"]`)).toBeVisible(
          {
            timeout: WAIT_MS,
          },
        );
        await expect(board.locator("#band")).not.toContainText("unavailable");
        await shoot(testInfo, `c4-09-ev04-${state}`, pad, board);
        await compare(browser, testInfo, board, state, `c4-09-${state}`);
        // The iPad has nothing to pick: See the Story board, moving on by itself, no round title.
        await expect(deviceMain(pad).locator("[data-battle-tick]")).toHaveText(
          "Moves on by itself.",
        );
        await expect(deviceMain(pad).locator("[data-round-label]")).toHaveCount(0);
        await compareIpad(browser, testInfo, pad, state, `c4-09-${state}`);
        tick(game, 4_100);
        await expect(board.locator(`[data-battle-beat="${state}"]`)).toHaveCount(0, {
          timeout: WAIT_MS,
        });
      }
    } finally {
      await closeAll(game);
    }
  });

  test("EV-05, EV-07, EV-08, EV-13 (#670): 8 to 6, the cut and the hit, the toolbar on every result, no gear", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, { seed: duel("duel"), heroes: 1 });
    const { board, pad } = game;
    try {
      await expect(strength(board)).toHaveAttribute("data-foe-strength", "8");
      const name = (
        await board.locator('[data-battle-hero="hero-a"] .bt-row__title').innerText()
      ).trim();
      let round = 0;
      await fightTheDuel(game, async (state) => {
        round += 1;
        await expectToolbar(pad);
        if (round === 1) {
          await expect(result(board)).toHaveText(`Round 1: ${name} struck for 2.`);
          await expect(strength(board)).toHaveAttribute("data-foe-strength", "6");
        }
        if (state === "round-lost") {
          const row = board.locator('[data-battle-hero="hero-a"]');
          await expect(row.locator("[data-hit-chip]")).toHaveText("−2 hit points");
          await expect(row.locator('[data-hp="8/10"]')).toHaveCount(1);
        }
      });
      // EV-08: the whole way to the day with no Menu opened and no help sheet.
      await expect(board.locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      await expect(pad.locator("[data-menu], [data-help]")).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-09 (#670): help on the won, lost and victory states is the board's, and sends nothing", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, { seed: duel("duel-help"), heroes: 1 });
    try {
      const seen = new Set<string>();
      await fightTheDuel(game, async (state) => {
        if (seen.has(state)) return;
        seen.add(state);
        await checkHelp(game.pad, "battle-board", BOARD_HELP);
        await expect(game.board.locator("[data-help]")).toHaveCount(0);
      });
      expect([...seen]).toEqual(["round-won", "round-lost", "victory"]);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-15 (#670): a restart during a round result or the victory shows it or what follows, applied once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(900_000);
    const broke = "~test-gold:hero-a=0,hero-b=0,hero-c=0,hero-d=0";
    const during = battleSeed("restart-round", "~test-battle:wounds=30+rolls=w+step=no");
    const winning = battleSeed("restart-victory", `${broke}~test-battle:wounds=1+rolls=w+step=no`);
    const round = await playToBattle(browser, testInfo, { seed: during });
    let left: string | null = null;
    const roundPath = round.session.databasePath;
    try {
      await fightAndAttack(round);
      await expect(result(round.board)).toHaveText(ROUND_LINE, { timeout: WAIT_MS });
      left = await strength(round.board).getAttribute("data-foe-strength");
    } finally {
      await closeAll(round);
    }
    const roundAgain = await resumeGame(browser, testInfo, {
      databasePath: roundPath,
      seed: during,
    });
    try {
      // The same beat again, with the wounds cut once; then the next Fight on the same count.
      await expect(result(roundAgain.board)).toHaveText(ROUND_LINE, { timeout: WAIT_MS });
      await expect(strength(roundAgain.board)).toHaveAttribute("data-foe-strength", left ?? "");
      tick(roundAgain, 4_100);
      await expect(prompt(roundAgain.board)).toHaveText("Fight or Retreat?", { timeout: WAIT_MS });
      await expect(strength(roundAgain.board)).toHaveAttribute("data-foe-strength", left ?? "");
    } finally {
      await closeAll(roundAgain);
    }

    const victory = await playToBattle(browser, testInfo, { seed: winning });
    const winPath = victory.session.databasePath;
    try {
      await fightAndAttack(victory);
      await expect(victory.board.locator("[data-battle-beat]")).toHaveAttribute(
        "data-battle-beat",
        "round-won",
        { timeout: WAIT_MS },
      );
      tick(victory, 4_100);
      await expect(victory.board.locator("[data-battle-beat]")).toHaveAttribute(
        "data-battle-beat",
        "victory",
        { timeout: WAIT_MS },
      );
    } finally {
      await closeAll(victory);
    }
    const victoryAgain = await resumeGame(browser, testInfo, {
      databasePath: winPath,
      seed: winning,
    });
    try {
      const { board, pad } = victoryAgain;
      await expect(board.locator("[data-battle-beat]")).toHaveAttribute(
        "data-battle-beat",
        /^(victory|reward)$/,
        { timeout: WAIT_MS },
      );
      await finishBattleEnd(victoryAgain);
      await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
      // A level-1 win pays 2 gold: paid twice, the party would hold 4.
      await pad.locator('[data-action="menu"]').click();
      await pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      // The panel lists every hero of the pack; the four who play are the ones with a holder.
      const gold = board.locator(
        '[data-panel="current-party"] [data-hero]:not([data-holder=""]) [data-gold]',
      );
      await expect(gold).toHaveCount(4, { timeout: WAIT_MS });
      const held = (await gold.allInnerTexts()).map((text) => Number(text.replace(/\D/g, "")));
      expect(held.reduce((sum, one) => sum + one, 0)).toBe(2);
    } finally {
      await closeAll(victoryAgain);
    }
  });

  test("EV-16 (#670) and C4/10 EV-12: a gear panel open when the host stops comes back closed", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = battleSeed("restart-gear");
    const game = await playToBattle(browser, testInfo, { seed });
    const { databasePath } = game.session;
    try {
      await game.pad.locator('[data-action="menu"]').click();
      // The Menu greys Volume out with no tower linked, so the party panel stands in.
      await expect(game.pad.locator('[data-menu] button[data-gear-item="volume"]')).toBeDisabled();
      await game.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(game.board.locator('[data-panel="current-party"]')).toBeVisible({
        timeout: WAIT_MS,
      });
    } finally {
      await closeAll(game);
    }
    const resumed = await resumeGame(browser, testInfo, { databasePath, seed });
    try {
      const { board, pad } = resumed;
      await expect(scene(board)).toBeVisible({ timeout: WAIT_MS });
      await expect(board.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(pad.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(deviceMain(pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(pad);
    } finally {
      await closeAll(resumed);
    }
  });

  test("EV-03: a Cursed hero's panel reads `4 of 6 count`, and the round names the 4 that counted", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("cursed", "~test-named:hero-a=cursed~test-advantages:hero-a=1+1+1+2+2+3"),
    });
    const { board } = game;
    try {
      await expect(board.locator('[data-cursed-line="hero-a"]')).toHaveText(
        /is Cursed: 4 of 6 count\.$/,
      );
      await expect(board.locator("[data-cursed-chip]")).toHaveText("4 of 6");
      await fightAndAttack(game);
      await expect(result(board)).toBeVisible({ timeout: WAIT_MS });
      // The chip names the Advantages that counted and the ones dimmed (Q-C4-05, DEC-466).
      const chip = board.locator("[data-cursed-chip]");
      const counted = (await chip.getAttribute("data-cursed-counted")) ?? "";
      const dimmed = (await chip.getAttribute("data-cursed-dimmed")) ?? "";
      expect(counted.split(" ").filter(Boolean)).toHaveLength(4);
      expect(dimmed.split(" ").filter(Boolean)).toHaveLength(2);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-17, EV-19, EV-20, EV-25: one line names every hero one fall from defeat, with a mark on each", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("warn", "~test-corruption:hero-a=2,hero-b=2,hero-c=1"),
    });
    const { board, pad } = game;
    try {
      await expect(prompt(board)).toHaveText("Fight or Retreat?");
      await shoot(testInfo, "c4-09-ev23-battle-warn", pad, board);
      await compare(browser, testInfo, board, "battle-warn", "c4-09-battle-warn");
      await compareIpad(browser, testInfo, pad, "battle-warn", "c4-09-battle-warn");
      await expect(warning(board)).toHaveCount(1);
      await expect(warning(board)).toHaveText(
        /^.+ and .+: two corruptions\. A third ends the game\.$/,
      );
      await expect(marks(board)).toHaveCount(2);
      await expect(board.locator('[data-battle-hero="hero-a"] [data-corruption-mark]')).toHaveCount(
        1,
      );
      await expect(board.locator('[data-battle-hero="hero-b"] [data-corruption-mark]')).toHaveCount(
        1,
      );
      // A hero at 1 corruption is not marked, and the mark is more than a colour.
      await expect(board.locator('[data-battle-hero="hero-c"] [data-corruption-mark]')).toHaveCount(
        0,
      );
      await expect(marks(board).first()).toHaveAttribute(
        "aria-label",
        /has two corruptions\. A third ends the game\.$/,
      );
    } finally {
      await closeAll(game);
    }
  });

  test("EV-22 (#670): with no foe panel drawn the band carries the mark, so there is always one", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await startGame(browser, testInfo, {
      seed: battleSeed("one-mark", "~test-corruption:hero-a=2"),
      layout: "two-pads",
    });
    const { board } = game;
    const panelMarks = board.locator("[data-battle-hero] [data-corruption-mark]");
    try {
      await reachEvent(game);
      await pressEventFight(game);
      // The first battle's hint is a Scroll that holds the foe panel back.
      await expect(board.locator("main.bt-board")).toHaveAttribute("data-hint-hold", "true", {
        timeout: WAIT_MS,
      });
      await expect(scene(board)).toHaveCount(0);
      await expect(marks(board)).toHaveCount(1);
      // The panel is drawn: its mark is the only one.
      await expect(scene(board)).toBeVisible({ timeout: WAIT_MS });
      await expect(panelMarks).toHaveCount(1);
      await expect(marks(board)).toHaveCount(1);
      // A dropped iPad pauses the game and the panel goes: the band carries the mark again.
      await game.context2?.close();
      await expect(board.locator("[data-tower-quiet]")).toBeVisible({ timeout: WAIT_MS });
      await expect(scene(board)).toHaveCount(0);
      await expect(marks(board)).toHaveCount(1);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-25: a sat-out hero at 0 HP is not named or marked; with every marked hero sat out there is no warning", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    // Hero A stands at 2 corruptions, hero B is at 2 and 0 HP, hero C has none.
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "sat-out",
        "~test-corruption:hero-a=2,hero-b=2~test-hp:hero-a=9/9,hero-b=0/9,hero-c=9/9,hero-d=9/9",
      ),
    });
    const { board } = game;
    try {
      await expect(warning(board)).toHaveCount(1);
      await expect(warning(board)).not.toContainText(" and ");
      await expect(marks(board)).toHaveCount(1);
      await expect(board.locator('[data-battle-hero="hero-a"] [data-corruption-mark]')).toHaveCount(
        1,
      );
      await expect(board.locator('[data-battle-hero="hero-b"] [data-corruption-mark]')).toHaveCount(
        0,
      );
      await expect(board.locator('[data-battle-hero="hero-c"] [data-corruption-mark]')).toHaveCount(
        0,
      );
    } finally {
      await closeAll(game);
    }
    const alsoOut = await playToBattle(browser, testInfo, {
      seed: battleSeed(
        "all-sat-out",
        "~test-corruption:hero-a=2,hero-b=2~test-hp:hero-a=0/9,hero-b=0/9,hero-c=9/9,hero-d=9/9",
      ),
    });
    try {
      await expect(prompt(alsoOut.board)).toHaveText("Fight or Retreat?");
      await expect(warning(alsoOut.board)).toHaveCount(0);
      await expect(marks(alsoOut.board)).toHaveCount(0);
    } finally {
      await closeAll(alsoOut);
    }
  });

  test("EV-24, EV-14, EV-16: the warning, the foe and the picks come back after a restart and Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    // Hero B is Cursed (C4/05 EV-05): the corruption survives Continue with the hero's panel.
    const seed = battleSeed("restart", "~test-corruption:hero-a=2~test-named:hero-b=cursed");
    const game = await playToBattle(browser, testInfo, { seed });
    let resumed: Awaited<ReturnType<typeof resumeGame>> | null = null;
    try {
      await expect(warning(game.board)).toHaveCount(1);
      await expect(
        game.board.locator('[data-battle-hero="hero-b"] [data-cursed-chip]'),
      ).toHaveCount(1);
      const wounds = await strength(game.board).getAttribute("data-foe-strength");
      const databasePath = game.session.databasePath;
      await quitToSession(game.pad);
      await closeAll(game);
      resumed = await resumeGame(browser, testInfo, { databasePath, seed });
      const { board, pad } = resumed;
      await expect(scene(board)).toBeVisible({ timeout: WAIT_MS });
      await expect(strength(board)).toHaveAttribute("data-foe-strength", wounds ?? "");
      await expect(board.locator("[data-battle-hero]")).toHaveCount(4);
      // The warning and the mark are redrawn from the saved count, for the same hero (EV-24).
      await expect(warning(board)).toHaveCount(1);
      await expect(marks(board)).toHaveCount(1);
      await expect(board.locator('[data-battle-hero="hero-a"] [data-corruption-mark]')).toHaveCount(
        1,
      );
      await expect(board.locator('[data-battle-hero="hero-b"] [data-cursed-chip]')).toHaveCount(1);
      // The gear comes back closed and the game is not paused (EV-16).
      await expect(board.locator("[data-menu]")).toHaveCount(0);
      await expect(board.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(pad);
    } finally {
      if (resumed) {
        await resumed.context.close();
        await resumed.session.host.close();
      }
    }
  });

  test("EV-11 (C4/02), EV-15: a pick made before the restart is kept, and a round is not run twice", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = battleSeed("picks");
    const game = await playToBattle(browser, testInfo, { seed });
    let resumed: Awaited<ReturnType<typeof resumeGame>> | null = null;
    try {
      const first = padsOf(game)[0] as Page;
      await act(
        first,
        (await first.locator('button[data-prompt-id$="--fight"]').getAttribute("data-prompt-id")) ??
          "",
        "battle",
      );
      const pickPrompt = await attackButton(first, "hero-a").getAttribute("data-prompt-id");
      await act(first, pickPrompt ?? "", "battle");
      await expect(
        game.board.locator('[data-battle-hero="hero-a"][data-picked="true"]'),
      ).toHaveCount(1);
      const databasePath = game.session.databasePath;
      const wounds = await strength(game.board).getAttribute("data-foe-strength");
      await quitToSession(game.pad);
      await closeAll(game);
      resumed = await resumeGame(browser, testInfo, { databasePath, seed });
      const { board, pad } = resumed;
      // Same round, same wounds, the one pick kept (C4/02 EV-11, C4/09 EV-14).
      await expect(board.locator('[data-battle-hero="hero-a"][data-picked="true"]')).toHaveCount(
        1,
        {
          timeout: WAIT_MS,
        },
      );
      await expect(board.locator('[data-battle-hero="hero-b"][data-picked="true"]')).toHaveCount(0);
      await expect(strength(board)).toHaveAttribute("data-foe-strength", wounds ?? "");
      await expect(pad.locator('[data-hero-picker="hero-a"][data-picked="true"]')).toBeVisible();
    } finally {
      if (resumed) {
        await resumed.context.close();
        await resumed.session.host.close();
      }
    }
  });
});

test.describe("C4/09 the hit and victory cues (CUE-010) with the tower", {
  tag: "@ipad-only",
}, () => {
  test("EV-06: the horn once at the start, a hit light for each lost round, the victory sound once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(900_000);
    const game: Game = await playToBattle(browser, testInfo, {
      seed: battleSeed("cues"),
      tower: true,
    });
    const { board, session } = game;
    try {
      let lost = 0;
      let won = false;
      let over = false;
      const beat = board.locator("[data-battle-scene][data-battle-beat]");
      // One read: a beat that ends between a count and a getAttribute left the getAttribute waiting
      // for a beat that did not come back (#849).
      const beatKind = async () => {
        const kind = await battleBeat(board);
        return kind === "gone" ? "none" : kind;
      };
      for (let round = 1; round <= 30 && !over; round += 1) {
        await fightAndAttack(game);
        // A round's result, then (when it ends the battle) the victory or the fall, then the next Fight.
        for (let step = 0; step < 4; step += 1) {
          await expect(beat).toBeVisible({ timeout: WAIT_MS });
          const kind = await beatKind();
          if (kind === "round-lost") lost += 1;
          if (kind === "victory") won = true;
          const terminal = kind === "victory" || kind === "fall" || kind === "retreat";
          if (terminal) {
            over = true;
            // C4/11: a win shows its reward Reveal (and its taker) before the day goes on.
            await finishBattleEnd(game);
            await expect(scene(board)).toHaveCount(0, { timeout: WAIT_MS });
            break;
          }
          tick(game, 4_100);
          await expect.poll(beatKind, { timeout: WAIT_MS }).not.toBe(kind);
          if ((await beatKind()) === "none") break;
        }
      }
      const sent = session.tower.sent();
      expect(sent.filter((row) => row.type === "sound" && row.soundIndex === 37)).toHaveLength(1);
      expect(
        sent.filter((row) => row.type === "sequence" && row.sequence === "angryStrobe01"),
      ).toHaveLength(lost);
      expect(sent.filter((row) => row.type === "sound" && row.soundIndex === 38)).toHaveLength(
        won ? 1 : 0,
      );
    } finally {
      await closeAll(game);
    }
  });
});
