import { type Browser, expect, type TestInfo, test } from "@playwright/test";
import {
  attackAll,
  checkHelp,
  chooseButton,
  closeAll,
  expectToolbar,
  FOUR,
  type Game,
  quitToSession,
  reportNarrationEnded,
  resumeGame,
  shoot,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain, holdsFor } from "./support/device.ts";
import { measureMockup } from "./support/mockupDiff.ts";
import { editedPacks, unvoiceStoryLines } from "./support/packs.ts";
import { savedBattleKinds, savedClockEvents } from "./support/tower.ts";

/**
 * C5/08 (DEC-567, Q-C5-02, Q-C5-08): The Warden on screen through the real host. A test seed unlocks
 * the Tower with only The Warden left. Four heroes start him at 23 wounds, so his lines are 15 and 7;
 * a won round cuts 4. At 2 wounds one blow crosses both lines and fells him; at 9 it leaves him in
 * phase 3 with 5.
 */

const HELP = "The Warden's last battle. Pick Fight or Retreat on your iPad, then your action.";
const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;
const seedOf = (name: string, wounds: number, extra = "") =>
  `c508-${name}~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=${wounds}+rolls=wwww+cards=claw-1${HP}${extra}`;
/** Real time a beat is watched while the host's fake clock stands still. */
const HOLD_MS = 1_000;

type Seats = Pick<Game, "board" | "pad" | "session">;

/** His three voiced lines in the test pack (#463). */
const WARDEN_LINES = ["boss.opening~vo-01", "board.phase~vo-01", "board.falls~vo-01"] as const;

const removers: (() => void)[] = [];
let silentDir: Promise<string> | null = null;
test.afterAll(() => {
  silentDir = null;
  for (const remove of removers.splice(0)) remove();
});

/**
 * The fixture with his lines unvoiced: the audio-off run, on the host's 4 s timer. Every test
 * driven by `tick` uses this so packed voice clips (#463) cannot end a beat on real wall-clock
 * time before `tick` or a restart (#1035).
 */
const silentPacks = (): Promise<string> => {
  silentDir ??= editedPacks(({ test: story }) => unvoiceStoryLines(story, WARDEN_LINES)).then(
    (packs) => {
      removers.push(packs.remove);
      return packs.packsDir;
    },
  );
  return silentDir;
};

/** The board played this line: the browser played it, not only asked to. */
const expectPlayed = async (game: Pick<Game, "board">, selector: string) => {
  const audio = game.board.locator(selector);
  await expect(audio).toHaveCount(1, { timeout: WAIT_MS });
  await expect
    .poll(() => audio.evaluate((element: HTMLAudioElement) => element.played.length), {
      timeout: WAIT_MS,
    })
    .toBeGreaterThan(0);
};

const towerButton = (game: Pick<Game, "pad">, verb: string) =>
  deviceMain(game.pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);
const panel = (game: Pick<Game, "board">) => game.board.locator("[data-foe-panel]");
const scene = (game: Pick<Game, "board">) => game.board.locator("[data-battle-scene]");
const result = (game: Pick<Game, "board">) => game.board.locator("[data-battle-result]");
const cue = (game: Pick<Game, "board">) => game.board.locator("audio[data-boss-cue]");
const shaking = (game: Pick<Game, "board">) => game.board.locator("[data-boss-shake]");
const battleButtons = (game: Pick<Game, "pad">) =>
  deviceMain(game.pad).locator('button[data-action-id="battle"]');

/** His light shows and the victory sound (38), in the order the tower was sent them. */
const towerShows = (game: Pick<Game, "session">) =>
  game.session.tower.sent().flatMap((row) => {
    if (row.type === "sound") return row.soundIndex === 38 ? ["victory"] : [];
    if (row.type !== "sequence") return [];
    const name = row.sequence ?? "";
    return ["wholeTowerBreathing", "flareThenFlicker"].includes(name) ? [name] : [];
  });

/** The battle shows this beat, with the painting of this phase, loaded. */
const expectBeat = async (game: Pick<Game, "board">, kind: string, phase: number) => {
  await expect(scene(game)).toHaveAttribute("data-battle-beat", kind, { timeout: WAIT_MS });
  await expectPainting(game, phase);
};

const expectPainting = async (game: Pick<Game, "board">, phase: number) => {
  await expect(panel(game)).toHaveAttribute("data-foe-phase", String(phase), { timeout: WAIT_MS });
  const image = panel(game).locator(`[data-foe-painting="warden-phase-${phase}"] img`).last();
  await expect(image).toHaveAttribute("src", new RegExp(`foe\\.warden~phase-${phase}\\.webp$`));
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  // The whole painting shows: a box of another shape would cut his head off.
  const stretch = await image.evaluate(
    (img: HTMLImageElement) =>
      img.clientWidth / img.clientHeight / (img.naturalWidth / img.naturalHeight),
  );
  expect(stretch).toBeCloseTo(1, 1);
};

const compare = async (
  browser: Browser,
  testInfo: TestInfo,
  game: Pick<Game, "board" | "pad">,
  tab: number,
  name: string,
) => {
  await shoot(testInfo, name, game.pad, game.board);
  for (const [device, page] of [
    ["board", game.board],
    ["ipad", game.pad],
  ] as const) {
    await measureMockup(browser, testInfo, page, {
      brief: "C5/08-boss-screen",
      tab: `s=${tab}`,
      device,
      name: `${name}-${device}`,
    });
  }
};

/** Into the Tower, open The Warden's door, press the room panel's Fight: his battle is up. */
const meetTheWarden = async (game: Seats) => {
  await actOn(game.pad, towerButton(game, "enter"));
  await actOn(game.pad, towerButton(game, "open"));
  await actOn(game.pad, towerButton(game, "fight"));
  // The room panel's own Fight ends with `--fight` too, so wait for it to go.
  await expect(towerButton(game, "fight")).toHaveCount(0, { timeout: WAIT_MS });
  await expectPainting(game, 1);
  await expect(chooseButton(game.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
  // His battle is one card of its own inside the v4.1 art frame, not the Tower's two halves (Bob, 2026-12-07; #1056).
  await expect(game.board.locator("main.bt-board .bt-v4-art .bt-battle[data-boss]")).toHaveCount(1);
  await expect(game.board.locator("[data-tower]")).toHaveCount(0);
};

/** The log rows that a cut and a phase change write, each counted. */
const cutRows = (databasePath: string) => {
  const kinds = savedBattleKinds(databasePath);
  return {
    results: kinds.filter((kind) => kind === "round.result").length,
    phases: kinds.filter((kind) => kind === "boss.phase").length,
  };
};

const fight = async (game: Game) => {
  await actOn(game.pad, chooseButton(game.pad, "fight"));
  await attackAll(game);
};

/** A beat holds to 3.8 s of the host's clock and has gone by 4.1 s (Q-C4-17, 4 s ± 200 ms). */
const endsAtFourSeconds = async (game: Seats, kind: string, phase: number) => {
  const here = game.board.locator(
    `[data-battle-scene][data-battle-beat="${kind}"] [data-foe-panel][data-foe-phase="${phase}"]`,
  );
  await holdsFor(HOLD_MS, () => expect(here).toHaveCount(1));
  tick(game, 3_800);
  await holdsFor(HOLD_MS, () => expect(here).toHaveCount(1));
  tick(game, 300);
  await expect(here).toHaveCount(0, { timeout: WAIT_MS });
};

/** What every beat of his battle shows on the iPad: nothing to press, the toolbar, his help. */
const checkBeatOnPad = async (game: Seats) => {
  await expect(battleButtons(game)).toHaveCount(0);
  await expect(deviceMain(game.pad).locator('button[data-action-id="continue"]')).toHaveCount(0);
  await expectToolbar(game.pad);
  await checkHelp(game.pad, "boss-screen", HELP);
  await expect(game.board.locator("[data-help]")).toHaveCount(0);
};

test.describe("C5/08 The Warden on screen", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-02, EV-05, EV-07, EV-08, EV-10: no tower, from his arrival to his fall", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    // EV-08's audio-off run: his lines have no file, so each beat ends at 4 s.
    const game = await startGame(browser, testInfo, {
      seed: seedOf("fall", 2),
      packsDir: await silentPacks(),
    });
    try {
      await meetTheWarden(game);
      await expect(panel(game).locator("[data-foe-trait]")).toHaveText(["Melee", "Humanoid"]);
      await expect(panel(game).locator("[data-foe-ability]")).toHaveText(["Crushing blow", "Ward"]);
      await expect(panel(game).locator("[data-foe-caption]")).toHaveText(
        "The Warden. Strength left: 2.",
      );
      await expect(game.board.locator("[data-boss-opening]")).toHaveText(
        'The Warden waits at the top, in what is left of his armour. "I kept it forty years," he says. "Then it spoke."',
      );
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "boss-screen", HELP);
      await compare(browser, testInfo, game, 0, "c5-08-phase1");

      // A table has touched the screen by now; a browser plays no sound on a page nobody has.
      await game.board.mouse.click(5, 5);

      // Picking.
      await actOn(game.pad, chooseButton(game.pad, "fight"));
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "boss-screen", HELP);
      await attackAll(game);

      // The round's result, still in phase 1.
      await expectBeat(game, "round-won", 1);
      await expect(shaking(game)).toHaveCount(0);
      await expect(cue(game)).toHaveAttribute("data-cue-plays", "0");
      await checkBeatOnPad(game);
      await endsAtFourSeconds(game, "round-won", 1);

      // One blow over both lines: phase 2, then phase 3, each with the board's own show.
      for (const [phase, plays] of [
        [2, "1"],
        [3, "2"],
      ] as const) {
        await expectBeat(game, "boss-phase", phase);
        await expect(result(game)).toHaveText("The Warden changes.");
        await expect(shaking(game)).toHaveCount(1);
        await expect(cue(game)).toHaveAttribute("data-cue-plays", plays);
        // EV-02: the browser played it, not only asked to.
        await expect
          .poll(() => cue(game).evaluate((audio: HTMLAudioElement) => audio.played.length))
          .toBeGreaterThan(0);
        await expect(game.board.locator("[data-battle-tick]")).toHaveText("Moves on by itself.");
        await checkBeatOnPad(game);
        await endsAtFourSeconds(game, "boss-phase", phase);
      }

      await expectBeat(game, "victory", 3);
      await expect(result(game)).toHaveText("The Warden falls.");
      await expect(shaking(game)).toHaveCount(0);
      await checkBeatOnPad(game);
      await compare(browser, testInfo, game, 5, "c5-08-falls");
      await endsAtFourSeconds(game, "victory", 3);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-03, EV-06: with the tower, three shows are sent and neither the gear nor help is needed", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await startGame(browser, testInfo, {
      seed: seedOf("tower", 2),
      tower: true,
      packsDir: await silentPacks(),
    });
    const shows = () => towerShows(game);
    const arrival = "wholeTowerBreathing";
    const flare = "flareThenFlicker";
    try {
      await meetTheWarden(game);
      await expect.poll(shows).toEqual([arrival]);
      await fight(game);
      // The round's result: he has not changed yet, so the tower has been asked for nothing more.
      await expectBeat(game, "round-won", 1);
      await holdsFor(HOLD_MS, async () => expect(shows()).toEqual([arrival]));
      tick(game, 4_100);
      await expectBeat(game, "boss-phase", 2);
      // The tower has the show: the board changes the painting and nothing else.
      await expect(shaking(game)).toHaveCount(0);
      await expect(cue(game)).toHaveAttribute("data-cue-plays", "0");
      await expect.poll(shows).toEqual([arrival, flare]);
      await holdsFor(HOLD_MS, async () => expect(shows()).toEqual([arrival, flare]));
      tick(game, 4_100);
      await expectBeat(game, "boss-phase", 3);
      await expect.poll(shows).toEqual([arrival, flare, flare]);
      await holdsFor(HOLD_MS, async () => expect(shows()).toEqual([arrival, flare, flare]));
      tick(game, 4_100);
      await expectBeat(game, "victory", 3);
      await expect.poll(shows).toEqual([arrival, flare, flare, "victory"]);
      // EV-06: on to the last choice with no Menu and no help opened.
      await expect
        .poll(
          async () => {
            tick(game, 4_100);
            return deviceMain(game.pad).locator('button[data-action-id="last-choice"]').count();
          },
          { timeout: WAIT_MS, intervals: [500] },
        )
        .toBeGreaterThan(0);
      await expect(game.board.locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      await expect(game.pad.locator("[data-menu], [data-help]")).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-09, EV-11: each beat with narration holds past 4 s and moves on when its audio ends", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const line = "boss.beat.01";
    const game = await startGame(browser, testInfo, {
      seed: seedOf("narrated", 2, `~test-battle-line:${line}`),
    });
    try {
      await meetTheWarden(game);
      await fight(game);
      for (const [kind, phase] of [
        ["round-won", 1],
        ["boss-phase", 2],
        ["boss-phase", 3],
        ["victory", 3],
      ] as const) {
        await expectBeat(game, kind, phase);
        const here = game.board.locator(
          `[data-battle-scene][data-battle-beat="${kind}"] [data-foe-panel][data-foe-phase="${phase}"]`,
        );
        tick(game, 4_500);
        await holdsFor(HOLD_MS, () => expect(here).toHaveCount(1));
        await expect(battleButtons(game)).toHaveCount(0);
        await reportNarrationEnded(game.board, line);
        await expect(here).toHaveCount(0, { timeout: WAIT_MS });
      }
    } finally {
      await closeAll(game);
    }
  });

  test("#463, EV-08, EV-11: his opening, phase and fall lines play, and each beat ends with its line", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await startGame(browser, testInfo, { seed: seedOf("voiced", 2) });
    try {
      // A table has touched the screen first; a browser plays no sound on a page nobody has.
      await game.board.mouse.click(5, 5);
      await meetTheWarden(game);
      // The opening plays while Fight or Retreat is open, and holds nothing.
      await expectPlayed(game, 'audio[data-board-line="boss.opening~vo-01"]');
      await fight(game);
      await expect(game.board.locator("audio[data-board-line]")).toHaveCount(0, {
        timeout: WAIT_MS,
      });
      await expectBeat(game, "round-won", 1);
      await expect(game.board.locator("audio[data-outcome-audio]")).toHaveCount(0);
      await endsAtFourSeconds(game, "round-won", 1);
      for (const [kind, phase, lineId] of [
        ["boss-phase", 2, "board.phase~vo-01"],
        ["boss-phase", 3, "board.phase~vo-01"],
        ["victory", 3, "board.falls~vo-01"],
      ] as const) {
        await expectBeat(game, kind, phase);
        await expectPlayed(game, `audio[data-outcome-audio="${lineId}"]`);
        await expect(battleButtons(game)).toHaveCount(0);
        // The host's clock stands still: only the line's own end moves the beat on.
        const here = game.board.locator(
          `[data-battle-scene][data-battle-beat="${kind}"] [data-foe-panel][data-foe-phase="${phase}"]`,
        );
        await expect(here).toHaveCount(0, { timeout: WAIT_MS });
      }
    } finally {
      await closeAll(game);
    }
  });

  test("EV-12, EV-13, EV-14: a restart during a phase change, and in phase 3 with a gear panel open", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(900_000);
    const seed = seedOf("restart", 9);
    const packsDir = await silentPacks();
    const first = await startGame(browser, testInfo, { seed, packsDir });
    const { databasePath } = first.session;
    try {
      await meetTheWarden(first);
      await fight(first);
      await expectBeat(first, "round-won", 1);
      tick(first, 4_100);
      await expectBeat(first, "boss-phase", 2);
    } finally {
      await closeAll(first);
    }
    const before = cutRows(databasePath);
    expect(before).toEqual({ results: 1, phases: 2 });

    const second = await resumeGame(browser, testInfo, { databasePath, seed, packsDir });
    try {
      // The same beat again; a page that loads in the middle of it plays no sound.
      await expectBeat(second, "boss-phase", 2);
      await expect(result(second)).toHaveText("The Warden changes.");
      await expect(cue(second)).toHaveAttribute("data-cue-plays", "0");
      tick(second, 4_100);
      await expectBeat(second, "boss-phase", 3);
      tick(second, 4_100);
      await expect(chooseButton(second.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
      await expectPainting(second, 3);
      await expect(second.board.locator("[data-boss-opening]")).toHaveCount(0);
      await expect(panel(second).locator("[data-foe-strength]")).toHaveAttribute(
        "data-foe-strength",
        "5",
      );
      // The mockup's "Pick an action" tab: the heroes are picking.
      await actOn(second.pad, chooseButton(second.pad, "fight"));
      await expect(deviceMain(second.pad).locator('[data-round-picker="actions"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      await compare(browser, testInfo, second, 3, "c5-08-phase3");
      // Volume is greyed with no tower linked, so the party panel stands in, as in C4/09.
      await second.pad.locator('[data-action="menu"]').click();
      await second.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(second.board.locator('[data-panel="current-party"]')).toBeVisible({
        timeout: WAIT_MS,
      });
    } finally {
      await closeAll(second);
    }
    // The phase beats shown again and ended: still one cut and the same two phase rows.
    expect(cutRows(databasePath)).toEqual(before);

    const third = await resumeGame(browser, testInfo, { databasePath, seed, packsDir });
    try {
      await expectPainting(third, 3);
      await expect(third.board.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(third.pad.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(deviceMain(third.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(third.pad);
    } finally {
      await closeAll(third);
    }
  });

  test("EV-13: a restart during the round result shows it again and cuts once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    // 16 wounds: the won round leaves 12, past his first line only.
    const seed = seedOf("result-restart", 16);
    const packsDir = await silentPacks();
    const first = await startGame(browser, testInfo, { seed, packsDir });
    const { databasePath } = first.session;
    try {
      await meetTheWarden(first);
      await fight(first);
      await expectBeat(first, "round-won", 1);
    } finally {
      await closeAll(first);
    }
    expect(cutRows(databasePath)).toEqual({ results: 1, phases: 1 });

    const again = await resumeGame(browser, testInfo, { databasePath, seed, packsDir });
    try {
      await expectBeat(again, "round-won", 1);
      await expect(panel(again).locator("[data-foe-strength]")).toHaveAttribute(
        "data-foe-strength",
        "12",
      );
      tick(again, 4_100);
      await expectBeat(again, "boss-phase", 2);
      tick(again, 4_100);
      await expect(chooseButton(again.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
      await expect(panel(again).locator("[data-foe-strength]")).toHaveAttribute(
        "data-foe-strength",
        "12",
      );
      // No quit: the checkpoint of a game saved and quit holds no battle to read.
    } finally {
      await closeAll(again);
    }
    expect(cutRows(databasePath)).toEqual({ results: 1, phases: 1 });
  });

  test("EV-04: the round result and phase 2 as the mockup draws them", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    for (const tower of [false, true]) {
      // One line crossed, so he still stands in phase 2 with strength to draw.
      const seed = seedOf(tower ? "shot-tower" : "shot-board", 16);
      const game = await startGame(browser, testInfo, {
        seed,
        tower,
        packsDir: await silentPacks(),
      });
      try {
        await meetTheWarden(game);
        await fight(game);
        await expectBeat(game, "round-won", 1);
        await expect(panel(game).locator("[data-foe-caption]")).toHaveText(
          "The Warden. Strength left: 12.",
        );
        if (!tower) await compare(browser, testInfo, game, 4, "c5-08-round-result");
        tick(game, 4_100);
        await expectBeat(game, "boss-phase", 2);
        await compare(
          browser,
          testInfo,
          game,
          tower ? 1 : 2,
          tower ? "c5-08-phase2-tower" : "c5-08-phase2-no-tower",
        );
      } finally {
        await closeAll(game);
      }
    }
  });

  test("EV-15: a restart during The Warden falls writes the win once", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = seedOf("falls-restart", 2);
    const packsDir = await silentPacks();
    const first = await startGame(browser, testInfo, { seed, packsDir });
    const { databasePath } = first.session;
    try {
      await meetTheWarden(first);
      await fight(first);
      for (const [kind, phase] of [
        ["round-won", 1],
        ["boss-phase", 2],
        ["boss-phase", 3],
      ] as const) {
        await expectBeat(first, kind, phase);
        tick(first, 4_100);
      }
      await expectBeat(first, "victory", 3);
    } finally {
      await closeAll(first);
    }

    const again = await resumeGame(browser, testInfo, { databasePath, seed, packsDir });
    try {
      await expect(result(again)).toHaveText("The Warden falls.", { timeout: WAIT_MS });
      tick(again, 4_100);
      await expect(result(again)).toHaveCount(0, { timeout: WAIT_MS });
      await quitToSession(again.pad);
    } finally {
      await closeAll(again);
    }
    expect(
      savedClockEvents(databasePath).filter((row) => row.kind === "boss.defeated"),
    ).toHaveLength(1);
  });
});
