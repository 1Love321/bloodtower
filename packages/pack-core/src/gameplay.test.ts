import { describe, expect, it } from "vitest";
import {
  buildingTypeSchema,
  conditionSchema,
  coverSchema,
  effectSchema,
  endingsSchema,
  flagReadsInCondition,
  heroSchema,
  packMetadataSchema,
  plainSceneSchema,
  questTypeSchema,
  runtimePackSchema,
  sealBoonSchema,
  settingSchema,
  settingsSchema,
  sourcePackSchema,
  towerModeSchema,
  towerSchema,
  towerUnlockIssues,
  tuningSchema,
} from "./index.ts";

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

const option = (id: string, effects: unknown[] = [{ kind: "gold", amount: 5 }], extra = {}) => ({
  id,
  label: `Option ${id}`,
  effects,
  ...extra,
});
const scene = { id: "ambush", options: [option("fight"), option("pay")] };

describe("conditions", () => {
  it("parses leaves and nested and/or/not, defaulting a flag to true", () => {
    const parsed = conditionSchema.parse({
      type: "and",
      all: [
        { type: "flag", flag: "met-mara" },
        { type: "not", cond: { type: "kingdom", kingdom: "N" } },
      ],
    });
    expect(flagReadsInCondition(parsed)).toEqual(["met-mara"]);
    expect(conditionSchema.parse({ type: "flag", flag: "a" })).toMatchObject({ value: true });
  });

  it("rejects an empty and, a zero day and an unknown type", () => {
    expect(ok(conditionSchema, { type: "and", all: [] })).toBe(false);
    expect(ok(conditionSchema, { type: "day", op: "gte", value: 0 })).toBe(false);
    expect(ok(conditionSchema, { type: "weather" })).toBe(false);
  });
});

describe("effects", () => {
  it("accepts each story effect kind", () => {
    const effects = [
      { kind: "narrate", lines: [{ speaker: "mara", text: "Hello." }] },
      { kind: "place-token", token: "crown" },
      { kind: "remove-token", token: "crown" },
      { kind: "open-lead", lead: "tomb" },
      { kind: "set-flag", flag: "a" },
      { kind: "clear-flag", flag: "a" },
      { kind: "add-counter", counter: "dread", amount: -1 },
    ];
    for (const effect of effects) expect(ok(effectSchema, effect)).toBe(true);
    expect(effectSchema.parse(effects[0])).toMatchObject({ target: "storyboard" });
  });

  it("rejects an empty narration and an unknown kind", () => {
    expect(ok(effectSchema, { kind: "narrate", lines: [] })).toBe(false);
    expect(ok(effectSchema, { kind: "explode" })).toBe(false);
  });
});

describe("plain scenes", () => {
  it("accepts two or three options", () => {
    expect(ok(plainSceneSchema, scene)).toBe(true);
    expect(
      ok(plainSceneSchema, { ...scene, options: [option("a"), option("b"), option("c")] }),
    ).toBe(true);
  });

  it("rejects a lone shown option, but allows one beside a hidden battle", () => {
    expect(
      ok(plainSceneSchema, {
        id: "s",
        options: [option("a"), option("b"), option("c"), option("d")],
      }),
    ).toBe(false);
    expect(ok(plainSceneSchema, { id: "s", options: [option("a")] })).toBe(false);
    const battle = option("b", [{ kind: "battle" }]);
    expect(ok(plainSceneSchema, { id: "s", options: [option("a"), battle] })).toBe(true);
    expect(
      ok(plainSceneSchema, { id: "s", options: [battle, option("c", [{ kind: "battle" }])] }),
    ).toBe(false);
  });

  it("rejects duplicate option ids, bad effect counts and bad leave or battle use", () => {
    expect(ok(plainSceneSchema, { id: "s", options: [option("a"), option("a")] })).toBe(false);
    expect(ok(plainSceneSchema, { id: "s", options: [option("a", []), option("b")] })).toBe(false);
    const four = Array.from({ length: 4 }, () => ({ kind: "gold", amount: 1 }));
    expect(ok(plainSceneSchema, { id: "s", options: [option("a", four), option("b")] })).toBe(
      false,
    );
    const leave = [{ kind: "leave" }];
    expect(ok(plainSceneSchema, { id: "s", options: [option("a", leave), option("b")] })).toBe(
      true,
    );
    const leaveCost = option("a", leave, { cost: { kind: "gold", amount: 1 } });
    expect(ok(plainSceneSchema, { id: "s", options: [leaveCost, option("b")] })).toBe(false);
    const twoBattles = option("a", [{ kind: "battle" }, { kind: "battle" }]);
    expect(ok(plainSceneSchema, { id: "s", options: [twoBattles, option("b")] })).toBe(false);
  });

  it("rejects a zero gold effect and an item cost", () => {
    const zero = option("a", [{ kind: "gold", amount: 0 }]);
    expect(ok(plainSceneSchema, { id: "s", options: [zero, option("b")] })).toBe(false);
    const itemCost = option("a", undefined, { cost: { kind: "item", item: "key" } });
    expect(ok(plainSceneSchema, { id: "s", options: [itemCost, option("b")] })).toBe(false);
  });
});

describe("endings", () => {
  it("needs a win line and defaults loss to none", () => {
    const parsed = endingsSchema.parse({ win: [{ id: "good", text: "You won." }] });
    expect(parsed.loss).toEqual([]);
    expect(ok(endingsSchema, { win: [] })).toBe(false);
  });
});

const tuning = {
  fight_enabled: true,
  game_length_targets: { short: 60, standard: 120 },
  setup: {
    purse_wheel: { sides: [1, 2, 3, 4], floor: 1 },
    difficulty: {
      easy: { foe_level: 1, purse_percent: 100, full_hit_points: 10 },
      hard: { foe_level: 2, purse_percent: 50, purse_round: "down" },
    },
    foe_level_by_chapter: { chapter_1: 1, per_chapter: 1 },
    skull_supply: 12,
  },
  day: {
    move_roll: { dice: "2d4", floor: 1 },
    shifts: { per_helping_virtue: 1, per_corruption: 1, per_split_group: 1 },
    event_chance: { short: 50, standard: 50 },
    event_weights: { quiet: 20, windfall: 20, hazard: 20, foes: 20, disaster: 10, people: 10 },
    hazard: { hit_points: -1 },
    windfall: { gold: 5 },
    go_around: { hit_points: -1, minimum: 1 },
  },
  skulls: {
    supply: 12,
    drops_a_night: { heroes_1_to_2: 1, heroes_3_to_4: { each_night: 2, every_other_night: 1 } },
    quest_won_suppresses_drop: true,
    simulated_drop: { skulls: 1, kingdom_die: "d4" },
    tower_drop: [
      { count: 0, percent: 50 },
      { count: 1, percent: 30 },
      { count: 2, percent: 20 },
    ],
    seal_break: { min: 0, max: "held" },
  },
  battle: {
    foe_count: { per_level: 1, per_extra_hero: 1 },
    round_odds: { min_percent: 10, max_percent: 90, heroes_divisor: 2 },
    won_round: { fraction: "half", round: "up", minimum: 1 },
    lost_round: { heroes: 1, hit_points: "foe_level" },
    trait_extra_hit_points: 1,
    step_up: { chance: { n: 1, d: 6 }, level: 1 },
    hex: { target: "random_attacking_hero", min_group: 2 },
    shield_wall: { cut_less: 1, small_group_max_heroes: 2, small_group_minimum_cut: 1 },
    automatic_advantage: { per_match: 1, max: 3 },
    potion_hit_points: 5,
    silent_seat_seconds: 30,
  },
  heroes: {
    fighter: { fight: 3, hit_points: 10 },
    ranger: { fight: 2, hit_points: 8 },
    scout: { fight: 2, hit_points: 8 },
    healer: { fight: 1, hit_points: 8 },
    magic_user: { fight: 1, hit_points: 6 },
    bard: { fight: 1, hit_points: 7 },
    solo: { fight: 2, hit_points: 9 },
  },
  spells: {
    magic_missile: 1,
    lightning: 2,
    fireball: 3,
    mend: 4,
    silver_tongue: { off: "quarter" },
  },
  gold: {
    won_battle: { per_level: 5, disaster: "double" },
    won_quest: 10,
    lost_on_fall: { per_level: 2, split: true, capped: false },
    citadel_rally: { gold: 5, moves: 2, heal: "full" },
    sanctuary_cure: { gold: 5, moves: 2, corruption: 1, first_each_chapter: "free" },
    tavern_rest: { hit_points: 3 },
    virtue_draw: 1,
    corruption: {
      cruel_loss: 1,
      greedy_loss: 1,
      feral_loss: 1,
      lost_loss: 1,
      tempted_buy_extra: 1,
    },
  },
  tomb: {
    rooms: {
      short: { min: 2, max: 3 },
      standard: { min: 3, max: 5 },
      guardian_included: true,
    },
    deal: { nothing: 40, battle: 40, trap: 20, at_least_battle: 1, at_least_trap: 1 },
    guardian: { level_up: 1 },
    listen_wrong: { n: 1, d: 4 },
  },
  tower: {
    rooms: { kinds: ["guard", "trap", "shrine"], each: { n: 1, d: 3 }, third: "stair_guard" },
    guard: { level_offset: 1 },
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
};

describe("tuning", () => {
  it("accepts a full table", () => {
    expect(ok(tuningSchema, tuning)).toBe(true);
    // DEC-1008: the pack holds the skull supply twice, and the two must agree.
    const setup = { ...tuning.setup, skull_supply: 13 };
    expect(ok(tuningSchema, { ...tuning, setup })).toBe(false);
  });

  it("rejects event weights, tower drops and tomb deals that do not add up to 100", () => {
    const weights = { ...tuning.day.event_weights, quiet: 25 };
    expect(ok(tuningSchema, { ...tuning, day: { ...tuning.day, event_weights: weights } })).toBe(
      false,
    );
    const drop = [{ count: 0, percent: 40 }, ...tuning.skulls.tower_drop.slice(1)];
    expect(ok(tuningSchema, { ...tuning, skulls: { ...tuning.skulls, tower_drop: drop } })).toBe(
      false,
    );
    const deal = { ...tuning.tomb.deal, trap: 30 };
    expect(ok(tuningSchema, { ...tuning, tomb: { ...tuning.tomb, deal } })).toBe(false);
  });

  it("rejects an unknown key", () => {
    expect(ok(tuningSchema, { ...tuning, extra: 1 })).toBe(false);
  });
});

const hero = (id: string, role: string) => ({
  id,
  name: id,
  role,
  might: 3,
  stealth: 2,
  magic: 1,
  wits: 2,
  ability: "Does a thing.",
  portrait: `${id}-portrait`,
});

describe("heroes and seal boons", () => {
  it("accepts a hero with an optional voice and bounded stats", () => {
    expect(ok(heroSchema, hero("tomas", "fighter"))).toBe(true);
    expect(ok(heroSchema, { ...hero("tomas", "fighter"), voice: "tomas-voice" })).toBe(true);
    expect(ok(heroSchema, { ...hero("tomas", "fighter"), might: 6 })).toBe(false);
    expect(ok(heroSchema, hero("tomas", "paladin"))).toBe(false);
  });

  it("accepts a seal boon and bounds its move", () => {
    const boon = { glyph: "sun", text: "Walk further.", move: 2, status: "draft" };
    expect(ok(sealBoonSchema, boon)).toBe(true);
    expect(ok(sealBoonSchema, { ...boon, move: 10 })).toBe(false);
    expect(ok(sealBoonSchema, { ...boon, status: "wip" })).toBe(false);
  });
});

describe("catalogs, settings, cover, tower and metadata", () => {
  it("accepts building and quest types and rejects an unknown id", () => {
    expect(ok(buildingTypeSchema, { id: "citadel", name: "Citadel" })).toBe(true);
    expect(ok(buildingTypeSchema, { id: "castle", name: "Castle" })).toBe(false);
    expect(ok(questTypeSchema, { id: "tomb", name: "Tomb" })).toBe(true);
    expect(ok(questTypeSchema, { id: "dungeon", name: "Dungeon" })).toBe(false);
  });

  it("takes a cover only directly inside assets/", () => {
    expect(ok(coverSchema, "assets/cover.png")).toBe(true);
    expect(ok(coverSchema, "assets/sub/cover.png")).toBe(false);
    expect(ok(coverSchema, "cover.png")).toBe(false);
    expect(ok(coverSchema, "assets/cover.gif")).toBe(false);
  });

  it("needs a setting default among its options", () => {
    const setting = {
      id: "length",
      label: "Length",
      options: [
        { id: "short", label: "Short" },
        { id: "standard", label: "Standard" },
      ],
      default: "short",
    };
    expect(ok(settingSchema, setting)).toBe(true);
    expect(ok(settingsSchema, [setting])).toBe(true);
    expect(ok(settingsSchema, [{ ...setting, default: "long" }])).toBe(false);
    expect(ok(settingsSchema, [setting, setting])).toBe(false);
    const oddLength = { ...setting, options: [{ id: "epic", label: "Epic" }], default: "epic" };
    expect(ok(settingsSchema, [oddLength])).toBe(false);
  });

  it("knows the tower modes and needs exactly one unlock trigger (DEC-645)", () => {
    expect(towerModeSchema.parse("optional")).toBe("optional");
    expect(ok(towerModeSchema, "sometimes")).toBe(false);
    expect(ok(towerSchema, { unlock: { chapter_opens: 3 } })).toBe(true);
    expect(ok(towerSchema, { unlock: {} })).toBe(false);
    expect(ok(towerSchema, { unlock: { chapter_opens: 3, quest_done: "q" } })).toBe(false);
  });

  it("lints a playable story with no unlock, or an unlock naming something undeclared", () => {
    const declared = { playable: true, chapters: [{ index: 1, quests: [{ id: "q" }] }], items: [] };
    expect(towerUnlockIssues({ ...declared, tower: undefined })).toEqual([
      expect.objectContaining({ rule: "P2-1", path: "tower.unlock" }),
    ]);
    expect(towerUnlockIssues({ ...declared, playable: false, tower: undefined })).toEqual([]);
    expect(towerUnlockIssues({ ...declared, tower: { unlock: { quest_done: "q" } } })).toEqual([]);
    const missing = towerUnlockIssues({ ...declared, tower: { unlock: { chapter_opens: 9 } } });
    expect(missing).toEqual([expect.objectContaining({ rule: "P2-2" })]);
  });

  it("parses the metadata manifest of an unplayable pack", () => {
    const meta = {
      pack_id: "dracula",
      title: "Dracula",
      version: "0.1.0",
      engine_min: "1.0.0",
      playable: false,
    };
    expect(packMetadataSchema.parse(meta)).toMatchObject({ tower: "optional", settings: [] });
    expect(ok(packMetadataSchema, { ...meta, playable: true })).toBe(false);
  });

  it("carries types, settings, cover and tower on packs", () => {
    const base = {
      format: "pack-v3",
      kind: "base",
      id: "base",
      version: "1.0.0",
      name: "Base",
      cover: "assets/cover.png",
      building_types: [{ id: "village", name: "Village" }],
      quest_types: [{ id: "tomb", name: "Tomb" }],
    };
    expect(ok(sourcePackSchema, base)).toBe(true);
    expect(ok(sourcePackSchema, { ...base, quest_types: [{ id: "x", name: "X" }] })).toBe(false);
    const story = {
      format: "pack-v3",
      kind: "story",
      id: "funeral",
      version: "0.1.0",
      name: "Funeral",
      extends: "base",
      cover: "assets/cover.png",
      settings: [],
      tower: { unlock: { quest_done: "keep-raid" } },
    };
    expect(ok(sourcePackSchema, story)).toBe(true);
    expect(ok(sourcePackSchema, { ...story, tower: { unlock: {} } })).toBe(false);
  });
});

const slot = (ref: string) => ({ type: "pool", refs: [ref] });
const mara = {
  name: "Mara",
  voice: { voice: "alloy" },
  presentation: { default: { portrait: slot("p"), mouths: slot("m"), anchor: slot("a") } },
};
const basePack = {
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  characters: { mara },
  assets: {
    p: { type: "atomic", kind: "portrait" },
    m: { type: "atomic", kind: "mouth_set" },
    a: { type: "atomic", kind: "image" },
    "tomas-portrait": { type: "atomic", kind: "portrait" },
  },
  heroes: [hero("tomas", "fighter")],
  tuning,
  seal_boons: [{ glyph: "sun", text: "Walk further.", move: 2, status: "draft" }],
};

describe("gameplay data in packs", () => {
  it("accepts heroes, tuning and seal boons on a base pack", () => {
    expect(ok(sourcePackSchema, basePack)).toBe(true);
  });

  it("rejects duplicate hero ids and roles (DEC-100)", () => {
    const sameId = { ...basePack, heroes: [hero("tomas", "fighter"), hero("tomas", "bard")] };
    const sameRole = { ...basePack, heroes: [hero("tomas", "fighter"), hero("ana", "fighter")] };
    expect(ok(sourcePackSchema, sameId)).toBe(false);
    expect(ok(sourcePackSchema, sameRole)).toBe(false);
  });

  it("rejects a hero portrait that is not an asset of the base pack", () => {
    const { "tomas-portrait": _gone, ...assets } = basePack.assets;
    expect(ok(sourcePackSchema, { ...basePack, assets })).toBe(false);
  });

  it("accepts scenes, items and endings on a story pack", () => {
    const story = {
      format: "pack-v3",
      kind: "story",
      id: "funeral",
      version: "0.1.0",
      name: "Funeral",
      extends: "base",
      scenes: [scene],
      items: [{ id: "key", label: "A key", from: { quest: "keep", option: "fight" } }],
      endings: { win: [{ id: "good", text: "Done.", when: { type: "flag", flag: "won" } }] },
    };
    expect(ok(sourcePackSchema, story)).toBe(true);
    expect(ok(sourcePackSchema, { ...story, scenes: [{ id: "s", options: [] }] })).toBe(false);
  });

  it("carries the same data in a compiled runtime pack", () => {
    const runtime = {
      format: "pack-v3-runtime",
      id: "funeral",
      version: "0.1.0",
      name: "Funeral",
      compiledFrom: ["base"],
      characters: { mara },
      assets: {
        p: { type: "atomic", kind: "portrait", file: "p.png" },
        m: { type: "atomic", kind: "mouth_set", file: "m.png" },
        a: { type: "atomic", kind: "image", file: "a.png" },
        "tomas-portrait": { type: "atomic", kind: "portrait", file: "t.png" },
      },
      quests: {},
      heroes: basePack.heroes,
      tuning,
      seal_boons: basePack.seal_boons,
      scenes: [scene],
    };
    expect(ok(runtimePackSchema, runtime)).toBe(true);
    expect(ok(runtimePackSchema, { ...runtime, tuning: { ...tuning, extra: 1 } })).toBe(false);
  });
});
