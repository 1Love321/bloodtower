import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packIssues, type Tuning, tuningSchema } from "@dark-tower/pack-core";
import { afterAll, describe, expect, it, onTestFinished } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { dayTuningFrom } from "../../engine/loops/day/rules.ts";
import { eventTuningFrom } from "../../engine/loops/event/rules.ts";
import { battleTuningFrom } from "../../engine/rules/battle/index.ts";
import {
  autosaveGame,
  beginGame,
  continueGame,
  drawStandardEvent,
  runDay,
  supplyTotal,
  winQuest,
} from "../../engine/state.ts";
import { FIXTURE_SOURCE_DIR } from "./fixture.ts";

/*
 * The base tuning is the pack-v3 fixture's (`packs/fixture/base/pack.json`, #952), written out as
 * a `tuning.yaml` so these tests keep editing it as text, and checked with pack-core's strict
 * `tuningSchema` the way the compiler checks it.
 */
const writeBaseTuning = (dir: string) => {
  const pack = JSON.parse(readFileSync(join(FIXTURE_SOURCE_DIR, "base", "pack.json"), "utf8"));
  writeFileSync(
    join(dir, "tuning.yaml"),
    `# Base tuning, from packs/fixture\n${stringifyYaml(pack.tuning)}`,
  );
};
const basePack = mkdtempSync(join(tmpdir(), "bt-base-tuning-"));
writeBaseTuning(basePack);
afterAll(() => rmSync(basePack, { recursive: true, force: true }));

type TuningIssue = { file: string; path: string; message: string };
type TuningLoad =
  | { ok: true; kind: "base-content"; pack: { tuning: Tuning } }
  | { ok: false; issues: TuningIssue[] };

const loadTuningDir = (dir: string): TuningLoad => {
  const parsed = tuningSchema.safeParse(parseYaml(readFileSync(join(dir, "tuning.yaml"), "utf8")));
  if (parsed.success) return { ok: true, kind: "base-content", pack: { tuning: parsed.data } };
  return {
    ok: false,
    issues: packIssues(parsed.error).map((item) => ({
      file: "tuning.yaml",
      path: item.path,
      message: item.message,
    })),
  };
};

/** Fixture copied from DEC-703's rows, with DEC-1008's 22 skulls and DEC-998's fixed moves: setup, day and moves, skulls, battle, heroes, gold, Tomb and Tower. */
const DEC_703 = {
  fight_enabled: true,
  game_length_targets: { short: 90, standard: 120 },
  setup: {
    purse_wheel: { sides: [10, 20, 30, 40], floor: 10 },
    difficulty: {
      easy: { foe_level: -1, purse_percent: 50, full_hit_points: 2 },
      hard: { foe_level: 1, purse_percent: -25, purse_round: "down" },
    },
    foe_level_by_chapter: { chapter_1: 1, per_chapter: 1 },
    skull_supply: 22,
  },
  day: {
    moves: { base: 3, floor: 2 },
    shifts: { per_helping_virtue: 1, per_corruption: -1 },
    event_chance: { short: 30, standard: 40 },
    event_weights: { quiet: 30, windfall: 15, hazard: 20, foes: 20, disaster: 5, people: 10 },
    hazard: { hit_points: -2 },
    windfall: { gold: 5 },
    go_around: { hit_points: -2, minimum: 1 },
  },
  skulls: {
    supply: 22,
    drops_a_night: {
      heroes_1_to_2: 1,
      heroes_3_to_4: { each_night: 1, every_other_night: 2 },
    },
    quest_won_suppresses_drop: true,
    simulated_drop: { skulls: 1, kingdom_die: "d4" },
    tower_drop: [
      { count: 0, percent: 30 },
      { count: 1, percent: 50 },
      { count: 2, percent: 20 },
    ],
    seal_break: { min: 0, max: "held" },
  },
  battle: {
    foe_count: { per_level: 4, per_extra_hero: 1 },
    round_odds: { min_percent: 10, max_percent: 90, heroes_divisor: 2 },
    won_round: { fraction: "half", round: "up", minimum: 2 },
    lost_round: { heroes: 1, hit_points: "foe_level" },
    trait_extra_hit_points: 1,
    step_up: { chance: { n: 1, d: 3 }, level: 1 },
    hex: { target: "random_attacking_hero", min_group: 3 },
    shield_wall: { cut_less: 1, small_group_max_heroes: 2, small_group_minimum_cut: 2 },
    automatic_advantage: { per_match: 1, max: 10 },
    potion_hit_points: 4,
    silent_seat_seconds: 30,
  },
  heroes: {
    fighter: { fight: 3, hit_points: 12 },
    ranger: { fight: 2, hit_points: 10 },
    scout: { fight: 2, hit_points: 9 },
    healer: { fight: 1, hit_points: 9 },
    magic_user: { fight: 1, hit_points: 8 },
    bard: { fight: 1, hit_points: 8 },
    solo: { fight: 1, hit_points: 2 },
  },
  spells: {
    magic_missile: -2,
    lightning: -4,
    fireball: -4,
    mend: 3,
    silver_tongue: { off: "quarter" },
  },
  gold: {
    won_battle: { per_level: 2, disaster: "double" },
    // DEC-827 (BE-03): the group's total for a won quest, not an amount a hero.
    won_quest: 10,
    lost_on_fall: { per_level: 2, split: true, capped: true },
    citadel_rally: { gold: 5, moves: 1, heal: "full" },
    sanctuary_cure: { gold: 10, moves: 1, corruption: 1, first_each_chapter: "free" },
    tavern_rest: { hit_points: 3 },
    virtue_draw: 10,
    corruption: {
      cruel_loss: 2,
      greedy_loss: 2,
      feral_loss: 2,
      lost_loss: 1,
      tempted_buy_extra: 2,
    },
  },
  tomb: {
    rooms: {
      short: { min: 4, max: 5 },
      standard: { min: 6, max: 7 },
      guardian_included: true,
    },
    deal: { nothing: 40, battle: 30, trap: 30, at_least_battle: 1, at_least_trap: 1 },
    guardian: { level_up: 1 },
    listen_wrong: { n: 1, d: 5 },
  },
  tower: {
    rooms: {
      kinds: ["guard", "trap", "shrine"],
      each: { n: 1, d: 3 },
      third: "stair_guard",
    },
    guard: { level_offset: -2 },
    shrine: { hit_points: 2, once: true },
    trap: { hit_points: -2 },
    warden: {
      level: 5,
      counts_as: "any_foe",
      phase_lines: [
        { n: 2, d: 3 },
        { n: 1, d: 3 },
      ],
      crushing_blow: { hit_points: 1, per_phase: 1 },
      howl_regrow: 2,
    },
  },
} satisfies Tuning;

const tuningOf = (dir: string): Tuning => {
  const result = loadTuningDir(dir);
  expect(result.ok).toBe(true);
  if (!result.ok || result.kind !== "base-content" || !result.pack.tuning) {
    throw new Error("The base pack did not load its tuning.");
  }
  return result.pack.tuning;
};

/** A copy of the base pack, removed when the current test ends, passed or failed. A removal that
 *  throws fails that test (decision 0003). */
const copyBase = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "bt-tuning-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir, { recursive: true });
  writeBaseTuning(dir);
  return dir;
};

const withTuning = (edit: (text: string) => string): { dir: string; result: TuningLoad } => {
  const dir = copyBase();
  const file = join(dir, "tuning.yaml");
  const next = edit(readFileSync(file, "utf8"));
  expect(next).not.toBe(readFileSync(file, "utf8"));
  writeFileSync(file, next);
  return { dir, result: loadTuningDir(dir) };
};

const expectLint = (result: TuningLoad, key: string) => {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(
    result.issues.some((item) => item.file.includes("tuning.yaml") && item.path.includes(key)),
  ).toBe(true);
};

/** The strict schema refuses a key it does not know and names it in the message. */
const expectUnknownField = (result: TuningLoad, key: string) => {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(
    result.issues.some(
      (item) => item.file.includes("tuning.yaml") && item.message.includes(`"${key}"`),
    ),
  ).toBe(true);
};

describe("tuning.yaml", () => {
  it("matches DEC-703", () => {
    const tuning = tuningOf(basePack);
    expect(tuning.skulls.supply).toBe(22);
    expect(tuning.day.moves).toEqual({ base: 3, floor: 2 });
    expect(tuning.day.event_chance).toEqual({ short: 30, standard: 40 });
    expect(tuning.gold.won_quest).toBe(10);
    expect(tuning.gold.sanctuary_cure.gold).toBe(10);
    expect(tuning).toEqual(DEC_703);
  });

  it("reads changed skull supply, moves, event chance and quest gold", () => {
    const { result } = withTuning((text) =>
      text
        .replace("skull_supply: 22", "skull_supply: 30")
        .replace("\n  supply: 22\n", "\n  supply: 30\n")
        .replace("base: 3\n    floor: 2", "base: 4\n    floor: 3")
        .replace("standard: 40", "standard: 50")
        .replace("won_quest: 10", "won_quest: 7"),
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "base-content" || !result.pack.tuning) {
      throw new Error("The edited base pack did not load tuning.");
    }
    const tuning = result.pack.tuning;
    expect(tuning.skulls.supply).toBe(30);
    expect(tuning.day.moves).toEqual({ base: 4, floor: 3 });
    expect(tuning.day.event_chance.standard).toBe(50);
    expect(tuning.gold.won_quest).toBe(7);

    const seed = "c3-02";
    const started = beginGame(seed, tuning);
    const day = runDay(started);
    expect(supplyTotal(day.state)).toBe(30);
    expect(day.move).toBe(4);
    const won = winQuest(day.state, 1);
    if (!day.state.play || !won.play) throw new Error("The game has no tuning.");
    expect(won.play.gold - day.state.play.gold).toBe(7);

    let drawing = beginGame(seed, tuning);
    let hits = 0;
    const draws = 10_000;
    for (let i = 0; i < draws; i++) {
      const drawn = drawStandardEvent(drawing);
      if (drawn.hit) hits += 1;
      drawing = drawn.state;
    }
    const percent = (hits / draws) * 100;
    expect(Math.abs(percent - tuning.day.event_chance.standard)).toBeLessThanOrEqual(2);
  });

  it("a won quest pays won_quest once to the group, whatever its size (DEC-827, BE-03)", () => {
    const started = beginGame("won-quest-group", tuningOf(basePack));
    const before = started.play?.gold ?? Number.NaN;
    for (const heroes of [1, 2, 3, 6]) {
      expect(winQuest(started, heroes).play?.gold).toBe(before + 10);
    }
  });

  it("a group with no heroes present cannot win a quest and is not paid (DEC-957)", () => {
    const started = beginGame("won-quest-empty", tuningOf(basePack));
    expect(() => winQuest(started, 0)).toThrow(/no heroes/);
    expect(started.play?.gold).toBe(0);
  });

  it("cuts a flat 4 with Lightning and with Fireball, and Fireball no longer halves (DEC-801)", () => {
    const tuning = tuningOf(basePack);
    expect(tuning.spells.magic_missile).toBe(-2);
    expect(tuning.spells.lightning).toBe(-4);
    expect(tuning.spells.fireball).toBe(-4);

    const halving = withTuning((text) =>
      text.replace("fireball: -4", "fireball: {fraction: half, round: down}"),
    );
    const notANumber = withTuning((text) => text.replace("lightning: -4", "lightning: 'big'"));
    expectLint(halving.result, "spells.fireball");
    expectLint(notANumber.result, "spells.lightning");
  });

  it("names tuning.yaml and skulls.supply when supply is missing or not a number", () => {
    const missing = withTuning((text) => text.replace("\n  supply: 22\n", "\n"));
    const lots = withTuning((text) => text.replace("\n  supply: 22\n", "\n  supply: 'lots'\n"));
    expectLint(missing.result, "skulls.supply");
    expectLint(lots.result, "skulls.supply");
  });

  it("DEC-1008 refuses a pack whose two skull supplies disagree", () => {
    const { result } = withTuning((text) => text.replace("\n  supply: 22\n", "\n  supply: 30\n"));
    expectLint(result, "setup.skull_supply");
  });

  it("C3/10 EV-20 holds Short and Standard targets only (PT-10)", () => {
    const tuning = tuningOf(basePack);
    expect(Object.keys(tuning.game_length_targets).sort()).toEqual(["short", "standard"]);
  });

  it("C3/10 EV-20 a missing Standard target is rejected and named", () => {
    const { result } = withTuning((text) => text.replace("  standard: 120\n", ""));
    expectLint(result, "game_length_targets");
  });

  it("C3/10 EV-20 a Long target is rejected: Long is 1.1 (PT-10)", () => {
    const { result } = withTuning((text) =>
      text.replace("  standard: 120\n", "  standard: 120\n  long: 240\n"),
    );
    expectLint(result, "game_length_targets");
  });

  it("C4-01 EV-01 base tuning has Fight on, and no early-end switch is left (C5/04)", () => {
    const raw = parseYaml(readFileSync(join(basePack, "tuning.yaml"), "utf8")) as Tuning;
    expect(raw.fight_enabled).toBe(true);
    expect(raw).not.toHaveProperty("c3_end_after_chapter_1");
    expect(raw).not.toHaveProperty("c4_end_after_chapter_3");
    const loaded = tuningOf(basePack);
    expect(loaded.fight_enabled).toBe(true);
    expect(eventTuningFrom(loaded).fightEnabled).toBe(true);
  });

  it("C5/04 EV-03 a tuning file with c4_end_after_chapter_3 is rejected and the field is named", () => {
    const run = withTuning((text) =>
      text.replace(
        "\nfight_enabled: true\n",
        "\nfight_enabled: true\nc4_end_after_chapter_3: true\n",
      ),
    );
    expectUnknownField(run.result, "c4_end_after_chapter_3");
  });

  it("C5/04 EV-04 a tuning file with c3_end_after_chapter_1 is rejected and the field is named", () => {
    const run = withTuning((text) =>
      text.replace(
        "\nfight_enabled: true\n",
        "\nfight_enabled: true\nc3_end_after_chapter_1: false\n",
      ),
    );
    expectUnknownField(run.result, "c3_end_after_chapter_1");
  });

  it("C4/02 EV-15 the base file carries battle.silent_seat_seconds: 30 and the battle reads it (PT-20)", () => {
    const raw = parseYaml(readFileSync(join(basePack, "tuning.yaml"), "utf8")) as Tuning;
    expect(raw.battle.silent_seat_seconds).toBe(30);
    expect(battleTuningFrom(tuningOf(basePack)).silentSeatSeconds).toBe(30);
  });

  it("C4/02 EV-15 a missing or misspelled silent_seat_seconds is rejected and named", () => {
    for (const edit of [
      (text: string) => text.replace(/\n {2}silent_seat_seconds: 30[^\n]*\n/, "\n"),
      (text: string) => text.replace("silent_seat_seconds: 30", "silent_seat_second: 30"),
      (text: string) => text.replace("silent_seat_seconds: 30", "silent_seat_seconds: 0"),
    ]) {
      const run = withTuning(edit);
      expectLint(run.result, "silent_seat_second");
    }
  });

  it("C4-01 EV-04 an unknown switch is rejected and the field is named", () => {
    const run = withTuning((text) =>
      text.replace("\nfight_enabled: true\n", "\nfight_enabled: true\nfight_enable: true\n"),
    );
    expect(run.result.ok).toBe(false);
    if (run.result.ok) return;
    expect(
      run.result.issues.some(
        (item) => item.file.includes("tuning.yaml") && item.message.includes('"fight_enable"'),
      ),
    ).toBe(true);
  });

  it("requires the Fight switch to be a boolean", () => {
    const cases = [
      (text: string) => text.replace("\nfight_enabled: true\n", "\n"),
      (text: string) => text.replace("fight_enabled: true", 'fight_enabled: "yes"'),
    ];
    for (const edit of cases) {
      const run = withTuning(edit);
      expectLint(run.result, "fight_enabled");
    }
  });

  it("#1220 a pack from before the fixed moves still loads: its dice and split shift are optional", () => {
    expect(tuningOf(basePack).day.shifts.per_split_group).toBeUndefined();
    const old = (text: string) =>
      text
        .replace("moves:\n    base: 3\n    floor: 2", "move_roll:\n    dice: 2d3\n    floor: 2")
        .replace("per_corruption: -1", "per_corruption: -1\n    per_split_group: -1");
    const { result } = withTuning(old);
    if (!result.ok || result.kind !== "base-content" || !result.pack.tuning) {
      throw new Error("The older pack did not load.");
    }
    const { tuning } = result.pack;
    expect(tuning.day.move_roll).toEqual({ dice: "2d3", floor: 2 });
    expect(dayTuningFrom(tuning)).toMatchObject({ moveBase: 3, moveFloor: 2, perSplitGroup: -1 });
    expect(runDay(beginGame("old-pack", tuning)).move).toBe(3);
    // A misspelled key is still refused.
    const typo = withTuning((text) => old(text).replace("per_split_group:", "per_split_groups:"));
    expectLint(typo.result, "shifts");
  });

  it("CU/04 EV-28 the groups card reads AUTO_ADVANCE_MS: no literal 4000, no tuning key", () => {
    const src = join(import.meta.dirname, "../..");
    const panels = readFileSync(join(src, "web/components/board/DayPanels.tsx"), "utf8");
    expect(panels).toContain("card.holdMs");
    expect(panels).not.toMatch(/\b4_?000\b/);
    const view = readFileSync(join(src, "engine/loops/session/view.ts"), "utf8");
    expect(view).toContain("holdMs: AUTO_ADVANCE_MS");
    const views = readFileSync(join(src, "protocols/v2/views.ts"), "utf8");
    expect(views.match(/export const AUTO_ADVANCE_MS = /g)).toHaveLength(1);
    const tuning = readFileSync(join(basePack, "tuning.yaml"), "utf8");
    expect(tuning).not.toMatch(/4_?000|auto_advance|groups_card|card_ms/);
  });

  it("Continue keeps the tuning fixed at Begin", () => {
    const dir = copyBase();
    const startedTuning = tuningOf(dir);
    const started = beginGame("c3-02-continue", startedTuning);
    const saved = autosaveGame(started);
    const file = join(dir, "tuning.yaml");
    const edited = readFileSync(file, "utf8")
      .replace("skull_supply: 22", "skull_supply: 30")
      .replace("\n  supply: 22\n", "\n  supply: 30\n");
    writeFileSync(file, edited);
    const changed = tuningOf(dir);
    expect(changed.skulls.supply).toBe(30);
    const resumed = continueGame(saved);
    expect(supplyTotal(resumed)).toBe(22);
    expect(resumed.play?.tuning).toEqual(started.play?.tuning);
    expect(resumed.play?.tuning).not.toEqual(changed);
  });

  it("C3-08 EV-05: Cruel's key is read from the file, so 3 in a copy gives a loss of 3", () => {
    const { result } = withTuning((text) => text.replace("cruel_loss: 2", "cruel_loss: 3"));
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "base-content" || !result.pack.tuning) {
      throw new Error("The edited base pack did not load tuning.");
    }
    expect(result.pack.tuning.gold.corruption.cruel_loss).toBe(3);
    expect(dayTuningFrom(result.pack.tuning).corruption.cruelLoss).toBe(3);
    expect(dayTuningFrom(tuningOf(basePack)).corruption).toEqual({
      cruelLoss: 2,
      greedyLoss: 2,
      feralLoss: 2,
      lostLoss: 1,
      temptedBuyExtra: 2,
    });
  });

  it("C3-08 EV-13: each of the five corruption keys is required, with no default", () => {
    for (const key of [
      "cruel_loss",
      "greedy_loss",
      "feral_loss",
      "lost_loss",
      "tempted_buy_extra",
    ]) {
      const { result } = withTuning((text) =>
        text
          .split("\n")
          .filter((line) => !line.trim().startsWith(`${key}:`))
          .join("\n"),
      );
      expectLint(result, key);
    }
  });
});
