import { assetIdSchema } from "@dark-tower/pack-core";
import { z } from "zod";
import {
  deviceIdSchema,
  heroIdSchema,
  levelSchema,
  lineIdSchema,
  message,
  offeredActionSchema,
  publicHeroSchema,
  viewScreenSchema,
} from "./common.ts";
import { refuseBoardContent } from "./refuse.ts";

const issue = (ctx: z.RefinementCtx, messageText: string) => {
  ctx.addIssue({ code: "custom", message: messageText });
};

const narrationSchema = z.strictObject({
  lineId: lineIdSchema,
  text: z.string().min(1).max(2000),
});

/**
 * A packed line the Story board plays from the Mac (A1-8b-2, D49). Ids and text only: the board
 * fetches each file from the host by asset id (`/packs/<packId>/by-id/<id>`), so no message
 * carries file bytes. `audio`, `painting` and `glow` are null when that file is not packed, and
 * the caption still shows. `play` goes up by one on each explicit play; a board plays only when
 * it sees `play` change, never on the first view after it loads (a reload does not replay).
 */
export const packedLineSchema = z.strictObject({
  packId: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  lineId: assetIdSchema,
  caption: z.string().min(1).max(500),
  audio: assetIdSchema.nullable(),
  painting: assetIdSchema.nullable(),
  glow: assetIdSchema.nullable(),
  play: z.number().int().min(1).max(1_000_000),
});
export type PackedLine = z.infer<typeof packedLineSchema>;

/** A served pack media URL: `/packs/<id>/media/<path>` (#952). */
const packMediaUrlSchema = z
  .string()
  .max(600)
  .regex(/^\/packs\/[a-z][a-z0-9-]*\/media\/[^?#]+$/);

/**
 * The beat the Story board plays now (#952): an Engine Beat Registry moment resolved against the
 * story's bindings (story first, then base) and flattened onto the StagePlayer channels. `ref` is
 * the asset the binding drew; null when no binding matched, and the board then keeps what it
 * shows. `seq` goes up by one per beat, so a board plays each once. Media are URLs on the host.
 */
export const stageBeatSchema = z.strictObject({
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  packId: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  beat: z.string().min(1).max(64),
  ref: assetIdSchema.nullable(),
  layer: z.enum(["story", "base"]).nullable(),
  binding: z.string().min(1).max(80).nullable(),
  context: z.strictObject({
    space: z.string().max(80).optional(),
    building_type: z.string().max(40).optional(),
    kingdom: z.string().max(4).optional(),
    terrain: z.string().max(40).optional(),
    quest: z.string().max(80).optional(),
    quest_type: z.string().max(40).optional(),
    character: z.string().max(80).optional(),
    boss: z.string().max(80).optional(),
    mood: z.string().max(80).optional(),
    phase: z.string().max(64).optional(),
    chapter: z.string().max(80).optional(),
    first_visit: z.boolean().optional(),
  }),
  backdrop: packMediaUrlSchema.nullable(),
  ambient: packMediaUrlSchema.nullable(),
  music: packMediaUrlSchema.nullable(),
  stage: z.strictObject({
    speaker: z
      .strictObject({
        character: z.string().min(1).max(80),
        name: z.string().min(1).max(120),
        mood: z.string().min(1).max(80).nullable(),
        portrait: packMediaUrlSchema.nullable(),
        mouths: packMediaUrlSchema.nullable(),
        anchor: packMediaUrlSchema.nullable(),
      })
      .nullable(),
    portrait: packMediaUrlSchema.nullable(),
    voice: packMediaUrlSchema.nullable(),
    sfx: packMediaUrlSchema.nullable(),
    captions: z.array(z.string().min(1).max(500)).max(8),
    towerCue: z.string().min(1).max(80).nullable(),
  }),
  transitions: z.array(z.enum(["cut", "fade", "crossfade", "wait"])).max(16),
  /**
   * The host's draws for this beat (ADR 0005): the variant each pool gave, by pool asset id, and
   * each speaker's portrait, mouth set and anchor. The board pins them, so its StagePlayer plays
   * exactly these and never draws again.
   */
  picks: z.strictObject({
    assets: z
      .record(assetIdSchema, assetIdSchema)
      .refine((value) => Object.keys(value).length <= 64, "at most 64 pool picks"),
    characters: z
      .record(
        z.string().min(1).max(80),
        z.strictObject({
          mood: z.string().min(1).max(80).nullable(),
          portrait: assetIdSchema.nullable(),
          mouths: assetIdSchema.nullable(),
          anchor: assetIdSchema.nullable(),
        }),
      )
      .refine((value) => Object.keys(value).length <= 8, "at most 8 speakers"),
  }),
});
export type StageBeatView = z.infer<typeof stageBeatSchema>;

const placeStillSchema = z.strictObject({
  building: z.enum(["village", "bazaar", "citadel", "sanctuary"]),
  stillId: z.string().min(1).max(80),
  caption: z.string().min(1).max(500),
});

const tableHeroSchema = z.strictObject({
  heroId: heroIdSchema,
  heroName: z.string().min(1).max(80),
  /** Null when unknown: shown as unavailable, never zero. */
  hp: z
    .strictObject({
      hp: z.number().int().min(0).max(999),
      max: z.number().int().min(0).max(999),
    })
    .nullable(),
  /** True only when `hp?.hp === 0` (DEC-119, #1034). */
  out: z.boolean(),
  corruptions: z.number().int().min(0).max(99),
});

const tableGroupSchema = z.strictObject({
  heroId: heroIdSchema,
  heroName: z.string().min(1).max(80),
  kingdom: z.enum(["N", "E", "S", "W"]),
  kingdomLabel: z.string().min(1).max(40),
  spaceId: z.string().min(1).max(80),
  spaceName: z.string().min(1).max(80),
  building: z.string().min(1).max(40).nullable(),
  inside: z.boolean(),
  alone: z.boolean(),
  /** The building the group stands on has fallen: no Enter (DEC-093). Absent on older views. */
  fallen: z.boolean().optional(),
  /** Live per-hero ledger for every hero in this group (#1054). Absent on older views. */
  heroes: z.array(tableHeroSchema).max(16).optional(),
});

/** A foe left standing on a space after a retreat or fall: the next battle there fights it again. */
const standingFoeSchema = z.strictObject({
  foeId: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  level: z.number().int().min(1).max(99),
  spaceId: z.string().min(1).max(80),
  spaceName: z.string().min(1).max(80),
});

/** One group's moves for the day: the fixed number and each modifier, so the TV can show the sum (UI-021). */
const dayRollSchema = z.strictObject({
  groupId: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  /** The number before modifiers: 3 (DEC-998), or the dice of a day from before #1220. `raw` is refused. */
  rolled: z.number().int().min(0).max(99),
  virtue: z.number().int().min(-99).max(99),
  terrain: z.number().int().min(-99).max(99),
  corruption: z.number().int().min(-99).max(99),
  /** The split shift of a day from before #1220 (PT-06). A new day has none (DEC-1001). */
  split: z.number().int().min(-99).max(99).optional(),
  /** A broken seal's boon on this day (DEC-303). Absent without one. */
  boon: z.number().int().min(0).max(99).optional(),
  total: z.number().int().min(0).max(99),
});

/**
 * How long a no-button day card stays on the board before it leaves by itself, in ms (Q4.4).
 * One constant: the groups card reads it now, and the day loop's 4 s timer (C3-11 Ruling 1)
 * must read it too when that step is built. It is not a tuning key.
 */
export const AUTO_ADVANCE_MS = 4000;

/**
 * The groups card (PT-18, Q4.1): only on a day whose start applied a queued Split or Rejoin.
 * One row per group in turn order, each with its heroes. No button; it leaves by itself.
 */
const groupsCardSchema = z.strictObject({
  day: z.number().int().min(1).max(99),
  holdMs: z.number().int().min(1).max(60_000),
  groups: z
    .array(
      z.strictObject({
        groupId: z.string().min(1).max(80),
        heroNames: z.array(z.string().min(1).max(80)).min(1).max(8),
      }),
    )
    .min(1)
    .max(8),
});

/**
 * A first-time hint (CU/09, DEC-571): one sentence on the Story board, no button, over the loop's
 * first view. Under art (`caption`) it is a line under the picture, not a Scroll. It ends by itself
 * after `holdMs` (the engine's `AUTO_ADVANCE_MS`). `voiceId` names the narrator clip to play.
 */
export const hintViewSchema = z.strictObject({
  id: z.string().regex(/^hint\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  text: z.string().min(1).max(120),
  caption: z.boolean(),
  holdMs: z.number().int().min(1).max(60_000),
  voiceId: z.string().min(1).max(80).nullable(),
});
export type HintView = z.infer<typeof hintViewSchema>;

/** The night's skulls: what the table does with the Tower (DEC-1003), or the simulated drop (DEC-305). */
const daySkullSchema = z.strictObject({
  /** Drop them, or place them. Null without the Tower: `lines` say it. */
  note: z.string().min(1).max(120).nullable(),
  /** Buildings that fell tonight, named for the board (DEC-093). */
  fell: z.array(z.string().min(1).max(80)).max(16),
  /** The simulated drop, one line per skull in drop order, never cut or merged (PT-07). */
  lines: z.array(z.string().min(1).max(120)).max(16).optional(),
});

const heroCorruptionSchema = z.strictObject({
  heroId: heroIdSchema,
  heroName: z.string().min(1).max(80),
  /** The hero whose panel (its group's lead, `groups[].heroId`) shows this row (UI-030). */
  panelHeroId: heroIdSchema,
  count: z.number().int().min(0).max(99),
});

/** What the Tower waits for, or has, while a turn runs (#1188, DEC-1004 to DEC-1006). */
const skullCueSchema = z.strictObject({
  state: z.enum(["ready", "has", "quiet", "extra"]),
  text: z.string().min(1).max(160),
});
export type SkullCueView = z.infer<typeof skullCueSchema>;

/**
 * The day on the board (C3 feature 11). Every field is optional so older views stay valid.
 * `phase` says which panel the board paints; unknown numbers are null, never zero.
 */
export const DAY_PHASES = ["regroup", "roll", "turn", "skull", "skull-sim", "effects"] as const;

/** The turn-start virtue panel (CU/14, UI-037). The options are the choice list, whatever the virtue. */
const virtuePanelSchema = z.strictObject({
  title: z.string().min(1).max(60),
  heroIds: z.array(heroIdSchema).max(16),
  lines: z
    .array(z.strictObject({ id: z.string().min(1).max(40), text: z.string().min(1).max(160) }))
    .min(1)
    .max(8),
  choice: z
    .strictObject({
      virtueId: z.string().min(1).max(40),
      prompt: z.string().min(1).max(120),
      options: z
        .array(
          z.strictObject({
            promptId: z.string().min(1).max(200),
            label: z.string().min(1).max(120),
            enabled: z.boolean(),
          }),
        )
        .min(1)
        .max(16),
    })
    .nullable(),
  picked: z
    .array(
      z.strictObject({
        virtueId: z.string().min(1).max(40),
        name: z.string().min(1).max(40),
        label: z.string().min(1).max(120),
      }),
    )
    .max(8),
});

/**
 * The quest scene (C3/14, UI-042): structure only; the board words it from the Copy table by
 * `questId`. It rides on the building panel while the group is inside a quest.
 */
const questSceneSchema = z.strictObject({
  questId: z.string().min(1).max(80),
  phase: z.enum(["choose", "hero", "rewards", "end"]),
  /** Steps done and steps to come (UI-025); a plain scene is one step. */
  track: z.strictObject({
    done: z.number().int().min(0).max(9),
    total: z.number().int().min(1).max(9),
  }),
  /** The option the group took, once it has taken one. */
  optionId: z.string().min(1).max(80).nullable(),
  options: z
    .array(
      z.strictObject({
        promptId: z.string().min(1).max(200),
        optionId: z.string().min(1).max(80),
        /** The option starts a battle; its label is Fight (C4/14). */
        fight: z.boolean().optional(),
        needsItem: z.string().min(1).max(80).nullable(),
        held: z.boolean(),
        cost: z
          .strictObject({
            kind: z.enum(["gold", "hp", "corruption", "toll"]),
            amount: z.number().int().min(0).max(999),
            hitPoints: z.number().int().min(0).max(99),
            /** Gold the present heroes hold; null when not known (never zero). */
            purse: z.number().int().min(0).max(9999).nullable(),
          })
          .nullable(),
        gains: z
          .array(
            z.discriminatedUnion("kind", [
              z.strictObject({
                kind: z.literal("gold"),
                amount: z.number().int().min(-999).max(999),
              }),
              z.strictObject({ kind: z.literal("item"), item: z.string().min(1).max(80) }),
            ]),
          )
          .max(3),
      }),
    )
    .max(3),
  /** The hero pick being asked: a corruption cost or an item. */
  pending: z.enum(["corruption", "item"]).nullable(),
  /** The item shown in the Reveal while its hero pick is open. */
  reveal: z.string().min(1).max(80).nullable(),
  /** The finished quest's rewards, in the rewards and end steps. */
  rewards: z
    .strictObject({
      gold: z.number().int().min(0).max(999),
      questGold: z.number().int().min(0).max(999),
      items: z.array(z.string().min(1).max(80)).max(3),
      tollShort: z.boolean(),
    })
    .nullable(),
  /**
   * The step's packed voice (#463): the opening while the choice is open, or the result line on
   * the rewards step, whose wait ends on its audio end (`waits`). Absent: caption only.
   */
  voice: z.strictObject({ lineId: z.string().min(1).max(80), waits: z.boolean() }).optional(),
});

/** The building menu (C3/13, UI-043): one panel for every step of it. */
const buildingPanelSchema = z.strictObject({
  title: z.string().min(1).max(60),
  step: z.enum([
    "menu",
    "who",
    "corruption",
    "rest-moves",
    "give-back",
    "result",
    "quest",
    "quest-hero",
    // C4/04: the quest's battle has the screen; the panel holds no buttons.
    "quest-battle",
    // C4/06: a Tomb visit has the screen, drawn from `tomb`.
    "tomb",
  ]),
  heroIds: z.array(heroIdSchema).max(16),
  prompt: z.string().min(1).max(160).nullable(),
  options: z
    .array(
      z.strictObject({
        promptId: z.string().min(1).max(200),
        label: z.string().min(1).max(120),
        detail: z.string().min(1).max(160).nullable(),
        enabled: z.boolean(),
        reason: z.string().min(1).max(160).nullable(),
      }),
    )
    .max(16),
  result: z
    .strictObject({
      pick: z.string().min(1).max(40),
      line: z.string().min(1).max(160),
      detail: z.string().min(1).max(160).nullable(),
      badge: z.string().min(1).max(60).nullable(),
      auto: z.boolean(),
    })
    .nullable(),
  holdMs: z.number().int().min(1).max(60_000),
  /** Null: the app does not know the count. Never shown as 0. */
  skulls: z.number().int().min(0).max(99).nullable(),
  movesLeft: z.number().int().min(0).max(99).nullable(),
  /** The quest scene, only while the group is inside a quest (C3/14). */
  quest: questSceneSchema.nullable().optional(),
});

/**
 * The event scene (C3/12, UI-041). Structured, never worded: the Story board words it from the Copy
 * table. `options` is the choice list, one button per option, present only while the heroes pick.
 * `heroIds` are the present heroes; only an iPad holding one is offered the buttons. A hero's hit
 * points or gold the game does not know are null (unavailable), never zero.
 */
export const EVENT_TYPES_VIEW = [
  "quiet",
  "windfall",
  "hazard",
  "foes",
  "disaster",
  "people",
] as const;

const eventResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("quiet") }),
  z.strictObject({ kind: z.literal("windfall"), gold: z.number().int().min(0).max(999) }),
  z.strictObject({
    kind: z.literal("saved"),
    counterHeroId: heroIdSchema,
    counterName: z.string().min(1).max(80),
  }),
  z.strictObject({ kind: z.literal("rumour") }),
  z.strictObject({ kind: z.literal("hit-points"), amount: z.number().int().min(-99).max(99) }),
  z.strictObject({ kind: z.literal("lose-turn") }),
  z.strictObject({ kind: z.literal("went-around"), amount: z.number().int().min(-99).max(99) }),
  z.strictObject({ kind: z.literal("paid"), gold: z.number().int().min(0).max(999) }),
]);

const eventViewSchema = z.strictObject({
  groupId: z.string().min(1).max(80),
  heroIds: z.array(heroIdSchema).min(1).max(16),
  type: z.enum(EVENT_TYPES_VIEW),
  hazard: z.enum(["plague", "lost", "storm", "trick"]).nullable(),
  offer: z.enum(["rumour", "trick"]).nullable(),
  stage: z.enum(["choose", "result"]),
  options: z
    .array(
      z.strictObject({
        promptId: z.string().min(1).max(200),
        optionId: z.enum(["hit-points", "lose-turn", "go-around", "pay-off", "fight"]),
        enabled: z.boolean(),
      }),
    )
    .max(4),
  result: eventResultSchema.nullable(),
  /** The narration line whose audio end ends the result step, or null for the 4 s timer. */
  line: z.string().min(1).max(80).nullable(),
  heroes: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        hp: z
          .strictObject({
            hp: z.number().int().min(-99).max(999),
            max: z.number().int().min(0).max(999),
          })
          .nullable(),
        gold: z.number().int().min(0).max(9999).nullable(),
      }),
    )
    .max(16),
  /** The group's gold together, or null when any hero's gold is not known. */
  purse: z.number().int().min(0).max(9999).nullable(),
});

/**
 * The chapter's beats (C3/15, UI-020, UI-044, PT-21): the card, the stamped won card, the close
 * Scroll, the seal's Reveal and Set the table. Only while one shows; the days carry none.
 */
const chapterBeatSchema = z.strictObject({
  stage: z.enum(["card", "stamp", "close", "reveal", "table", "seal"]),
  chapter: z.number().int().min(1).max(9),
  chapterId: z.string().min(1).max(80),
  label: z.string().min(1).max(40),
  name: z.string().min(1).max(80).nullable(),
  goal: z.string().min(1).max(200).nullable(),
  stamp: z.string().min(1).max(40).nullable(),
  close: z.string().min(1).max(200).nullable(),
  cue: z.enum(["CUE-004", "CUE-005"]).nullable(),
  /** The auto-advance line; null on Set the table, which waits for Done (EV-19). */
  tick: z.string().min(1).max(80).nullable(),
  holdMs: z.number().int().min(0).max(60_000),
  lineId: z.string().min(1).max(80).nullable(),
  seal: z
    .strictObject({
      name: z.string().min(1).max(80),
      glyph: z.string().min(1).max(40),
      /** Null on a game's last seal break, which reveals no glyph (C4/08 EV-07). */
      boon: z.string().min(1).max(200).nullable(),
      /** The iPad's card on a game's last seal break; null on the Reveal. */
      heading: z.string().min(1).max(100).nullable(),
      /** The seal line's words (Q-C4-10), and whether the board has its audio. */
      line: z.string().min(1).max(200).nullable(),
      clip: z.boolean(),
    })
    .nullable(),
  /** C4/13 `board.won`, on the close Scroll when a seal breaks next. */
  note: z.string().min(1).max(120).nullable(),
  table: z
    .strictObject({
      title: z.string().min(1).max(60),
      rows: z
        .array(
          z.strictObject({
            id: z.enum(["seal", "skulls", "tokens"]),
            label: z.string().min(1).max(200),
          }),
        )
        .min(1)
        .max(3),
      done: z.string().min(1).max(40),
      promptId: z.string().min(1).max(80),
      /** The seal row's tick, kept by the host so it survives a restart (C4/13 EV-05, EV-23). */
      sealTick: z
        .strictObject({ promptId: z.string().min(1).max(80), ticked: z.boolean() })
        .nullable(),
    })
    .nullable(),
});
export type ChapterBeatWire = z.infer<typeof chapterBeatSchema>;

/**
 * The outcome scene at the end of a game (C3/16, SCR-018, UI-046, DEC-144, DEC-627): win or loss
 * painting and narration, optional win closing line, then the one-line summary before Game stats.
 */
const outcomeViewSchema = z.strictObject({
  stage: z.enum(["drawn", "scene", "closing", "summary"]),
  /** The line above the caption, on a finale ending's beat (C5/09). */
  lead: z.string().min(1).max(80).nullable().optional(),
  /** Filled dots of the iPad's three-dot tick. */
  dots: z.number().int().min(1).max(3).optional(),
  outcome: z.enum(["won", "lost"]),
  reason: z.enum(["skulls", "corruption", "buildings", "tower"]).nullable(),
  sceneId: z.string().min(1).max(80),
  caption: z.string().min(1).max(300).nullable(),
  closingId: z.string().min(1).max(80).nullable(),
  summary: z.string().min(1).max(200).nullable(),
  cue: z.enum(["CUE-003"]).nullable(),
  tick: z.string().min(1).max(80),
  holdMs: z.number().int().min(0).max(60_000),
  lineId: z.string().min(1).max(80).nullable(),
  /** The line's clip is packed: the board plays it, and its end moves the scene on (#684). */
  clip: z.boolean(),
});
export type OutcomeWire = z.infer<typeof outcomeViewSchema>;

/**
 * A battle on the board and the iPads (C4 / 02, 05, 09, 10). Structured, never worded: the Story
 * board and the round picker word it from their Copy tables. `heroes` are the group's heroes in seat
 * order, with what the board needs to draw each panel; an iPad holds the ones it holds (`view.heroes`).
 * Unknown hit points are never sent as 0: the battle only starts with hit points known.
 */
export const BATTLE_BEATS = [
  "round-won",
  "round-lost",
  /** C5/08: the Tower's adversary changes phase (DEC-567): a new painting and a show, no press. */
  "boss-phase",
  "victory",
  /** C4/11 UI-040: the reward Reveal. It waits for the Give to pick when there is one to make. */
  "reward",
  /** C4/11: "{hero} takes {item}." after the Give to press. */
  "taken",
  "retreat",
  "fall",
  "game-lost",
] as const;
export type BattleBeatKind = (typeof BATTLE_BEATS)[number];

const battleHeroSchema = z.strictObject({
  heroId: heroIdSchema,
  name: z.string().min(1).max(80),
  hp: z.strictObject({
    hp: z.number().int().min(0).max(999),
    max: z.number().int().min(0).max(999),
  }),
  /** At 0 hit points: sits out the rest of the battle (DEC-119). */
  out: z.boolean(),
  corruptions: z.number().int().min(0).max(99),
  /** The hero has picked this round (Q-C4-16). */
  picked: z.boolean(),
  /** What the pick is, for the summary line "{hero}: {action}" (Copy `pick.summary`). */
  pickLabel: z.string().min(1).max(60).nullable(),
  canGuard: z.boolean(),
  spells: z
    .array(
      z.strictObject({
        id: z.enum(["magic_missile", "lightning", "fireball"]),
        label: z.string().min(1).max(40),
        used: z.boolean(),
      }),
    )
    .max(3),
  /** Cursed (DEC-466): "4 of N count". `counted` and `dimmed` are Advantage ids; null when not Cursed. */
  cursed: z
    .strictObject({
      total: z.number().int().min(0).max(99),
      limit: z.number().int().min(1).max(9),
      counted: z.array(z.string().min(1).max(40)).max(9),
      dimmed: z.array(z.string().min(1).max(40)).max(99),
    })
    .nullable(),
  /** One corruption from the loss (PT-17, DEC-676): 2 corruptions while standing. */
  marked: z.boolean(),
  /** The one-use cards this battle lets the hero spend (Tomas's Map, DEC-461); absent for none. */
  spendable: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().min(1).max(80),
        wild: z.number().int().min(1).max(99),
      }),
    )
    .max(9)
    .optional(),
});

const battleBeatSchema = z.strictObject({
  kind: z.enum(BATTLE_BEATS),
  round: z.number().int().min(0).max(999),
  heroId: heroIdSchema.nullable(),
  /** A won round's cut, in wounds (DEC-703). */
  cut: z.number().int().min(0).max(999).nullable(),
  /** A lost round's hit, in hit points (DEC-703, DEC-556). */
  hit: z.number().int().min(0).max(999).nullable(),
  /** A lost round whose Sweep struck more than one hero: each one's hit (DEC-557). */
  swept: z
    .array(z.strictObject({ heroId: heroIdSchema, hit: z.number().int().min(0).max(999) }))
    .max(16)
    .optional(),
  /** A lost round whose card was a Howl: the wounds the foe regrew (DEC-557). */
  regrown: z.number().int().min(0).max(999).optional(),
  /**
   * The Tower's adversary only (C5/08): the phase his painting shows while this beat is on, so the
   * painting changes with the "boss-phase" beat and not before it.
   */
  phase: z.number().int().min(1).max(3).optional(),
  /** A "boss-phase" beat: who plays the show, the tower (linked) or the board alone (Q-C5-08). */
  show: z.enum(["tower", "board"]).optional(),
  /** The battle's close; absent on a round's own beat. */
  holdMs: z.number().int().min(1).max(60_000),
  lineId: z.string().min(1).max(80).nullable(),
  /** The board has `lineId`'s packed file and plays it, then sends its end (#463). */
  clip: z.literal(true).optional(),
  /** The beat waits for a press (the reward's Give to pick), never for its narration or 4 s. */
  waitsForPick: z.boolean(),
});

/**
 * C4/11 (UI-039, UI-040): what the battle's close gave, took and moved, for the reward Reveal, the
 * retreat result and the fall result. Null until the battle closes.
 */
const battleEndSchema = z.strictObject({
  kind: z.enum(["won", "retreated", "fallen"]),
  /** Reward gold (DEC-547). */
  gold: z.number().int().min(0).max(9999),
  /** The drawn card, or null: every 1.0 win is gold only (DEC-120); cards come in 1.1. */
  card: z
    .strictObject({
      id: z.string().min(1).max(80),
      name: z.string().min(1).max(80),
      placeholder: z.boolean(),
    })
    .nullable(),
  /** Who holds the card now, or null while the group picks. */
  takenBy: heroIdSchema.nullable(),
  /** The Give to buttons while the pick is open: one per present hero (UI-040). */
  give: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        promptId: z.string().min(1).max(200),
      }),
    )
    .max(16),
  /** The fall's cost in gold the heroes paid (DEC-177: a shortfall is not passed on). */
  lost: z.number().int().min(0).max(9999),
  /** The retreat's last attack, in hit points, and whether it spent a move (DEC-313). */
  lastHit: z.number().int().min(0).max(999).nullable(),
  moveSpent: z.boolean(),
  /** The heroes who fell, seat order (DEC-119). */
  fallen: z.array(heroIdSchema).max(16),
  /** A standing foe's level before and after the step-up roll (DEC-555). */
  foeLevel: z
    .strictObject({
      from: z.number().int().min(1).max(9),
      to: z.number().int().min(1).max(9),
    })
    .nullable(),
  /** Each present hero's gold after the close. */
  purse: z.array(z.strictObject({ heroId: heroIdSchema, gold: z.number().int().min(0) })).max(16),
});

export const battleSceneSchema = z.strictObject({
  /** One id per battle, so the board plays the horn once per battle, never on a reload. */
  battleId: z.string().min(1).max(120),
  groupId: z.string().min(1).max(80),
  /** `choice`: Fight or Retreat; `actions`: the round picks; `beat`: a result shows; `closed`: over. */
  stage: z.enum(["choice", "actions", "retreat-guard", "beat", "closed"]),
  round: z.number().int().min(0).max(999),
  canRetreat: z.boolean(),
  /** DEC-680: the guard asked whether they cover a retreat's last attack, in `retreat-guard`. */
  guard: heroIdSchema.nullable(),
  foe: z.strictObject({
    id: z.string().min(1).max(80),
    name: z.string().min(1).max(80),
    level: z.number().int().min(1).max(9),
    /** The level whose foe this is, where it differs: a Tomb's guardian (DEC-608). */
    as: z.number().int().min(1).max(9).optional(),
    /** The Tomb quest whose guardian this is. */
    guardianOf: z.string().min(1).max(80).optional(),
    /** "Strength left" (DEC-563): the foe's wounds now and at the start. */
    wounds: z.number().int().min(0).max(999),
    start: z.number().int().min(0).max(999),
    /** Two chips from DEC-068's set, read from the foe entry (DEC-579). */
    traits: z.array(z.string().min(1).max(20)).max(2),
    /** The Tower's adversary only: the phase and what is left of their deck (DEC-567, DEC-909). */
    boss: z
      .strictObject({
        phase: z.number().int().min(1).max(3),
        cardsLeft: z.number().int().min(0).max(99),
        rendsLeft: z.number().int().min(0).max(99),
        /** The abilities the panel names beside the two trait chips (DEC-688, C5/08 `chip.ability`). */
        abilities: z.array(z.string().min(1).max(40)).max(4),
        /** `boss.opening`'s packed voice, while his opening line shows (#463). Absent: caption only. */
        openingLine: z.string().min(1).max(80).optional(),
      })
      .optional(),
  }),
  /**
   * DEC-979: the attack face-up this round, from the reveal until the round lands. What it does if
   * the round is lost, never its number and never a later card. Absent when no card is up.
   */
  attack: z
    .strictObject({
      name: z.string().min(1).max(40),
      kind: z.enum(["claw", "sweep", "howl", "rend", "falter", "trait"]),
      strikes: z.enum(["one", "all", "none"]),
      /** A Howl with strength to win back now: false at full strength, where only this round's cuts are. */
      regrows: z.boolean(),
      consequence: z.enum(["skull", "building-skull", "gold"]).nullable(),
    })
    .optional(),
  /**
   * #1192: what the way in did before the first round (DEC-492), until that round lands: On guard,
   * who the foe hit first; Bold, the strength the party cut. Absent outside a Tomb or a Tower room.
   */
  firstStrike: z
    .discriminatedUnion("by", [
      z.strictObject({
        by: z.literal("foe"),
        hits: z
          .array(z.strictObject({ heroId: heroIdSchema, hit: z.number().int().min(0).max(999) }))
          .max(16),
      }),
      z.strictObject({ by: z.literal("party"), cut: z.number().int().min(0).max(999) }),
    ])
    .optional(),
  heroes: z.array(battleHeroSchema).min(1).max(16),
  /** Heroes standing who have not picked (Copy `board.waiting`). */
  waiting: z.array(heroIdSchema).max(16),
  /**
   * While a card is picked to be spent on the round (C4/10 EV-27): the party's fight total without
   * the spenders' own numbers (DEC-484), the cards' Wild, and who spends. Absent otherwise.
   */
  spendTotal: z
    .strictObject({
      fight: z.number().int().min(0).max(9999),
      wild: z.number().int().min(1).max(999),
      heroIds: z.array(heroIdSchema).min(1).max(16),
    })
    .optional(),
  /** The group's pick for the round: the first press decides (DEC-019). */
  choice: z.enum(["fight", "retreat"]).nullable(),
  /** Heroes one corruption from the loss and still standing (PT-17); a sat-out hero is not named. */
  warn: z.array(heroIdSchema).max(16),
  /** PT-20: a silent seat's "Pick for" offers, one per hero who has not picked. */
  pickFor: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        promptId: z.string().min(1).max(200),
        /** Heroes whose iPads show the button. */
        shownTo: z.array(heroIdSchema).max(16),
      }),
    )
    .max(16),
  /** The result beat on now: no Next; it moves on when its narration or cue ends, or after `holdMs`. */
  beat: battleBeatSchema.nullable(),
  /** The close's gains and costs (C4/11), or null while the battle runs. */
  end: battleEndSchema.nullable(),
  /** The horn plays once at the battle's start (CUE-010). */
  horn: z.boolean(),
  /** The one standing Cursed hero's last round, for the dimmed row, or null. */
  lastRound: z
    .strictObject({
      round: z.number().int().min(0).max(999),
      heroes: z.array(
        z.strictObject({
          heroId: heroIdSchema,
          counted: z.array(z.string().min(1).max(40)),
          dimmed: z.array(z.string().min(1).max(40)),
        }),
      ),
    })
    .nullable(),
});
export type BattleScene = z.infer<typeof battleSceneSchema>;

/** The three ways out of a Tomb room (DEC-584, DEC-591), in the view's order. */
export const TOMB_DIRECTIONS = ["left", "ahead", "right"] as const;
/** The sides of a map cell a doorway can open on. */
export const TOMB_SIDES = ["north", "east", "south", "west"] as const;
/** What the view half of the Tomb shows (DEC-583, DEC-592). */
export const TOMB_VIEWS = ["corridors", "threshold", "trap", "battle", "signet", "exit"] as const;
export type TombViewKind = (typeof TOMB_VIEWS)[number];

const tombPromptSchema = z.string().min(1).max(200);
const tombCell = {
  x: z.number().int().min(0).max(3),
  y: z.number().int().min(0).max(3),
  current: z.boolean(),
};
const tombHeroPickSchema = z.strictObject({
  heroId: heroIdSchema,
  name: z.string().min(1).max(80),
  promptId: tombPromptSchema,
});

/** The Tomb (C4/12): the map, what the view half shows and the presses each part takes. */
export const tombSceneSchema = z.strictObject({
  questId: z.string().min(1).max(80),
  groupId: z.string().min(1).max(80),
  heroIds: z.array(heroIdSchema).min(1).max(16),
  view: z.enum(TOMB_VIEWS),
  roomsFound: z.number().int().min(1).max(16),
  /** The present heroes' Advantages against the Undead (DEC-487). */
  advantage: z.number().int().min(0).max(999),
  /** Found rooms only, numbered in the order found: the entrance is 1 (DEC-583). */
  rooms: z
    .array(
      z.strictObject({
        number: z.number().int().min(1).max(16),
        ...tombCell,
        doors: z.array(z.enum(TOMB_SIDES)).max(4),
      }),
    )
    .min(1)
    .max(16),
  /** The Exit is always on the map (DEC-487). */
  exit: z.strictObject(tombCell),
  /** The three corridors out of the current room; a wall takes no press. */
  corridors: z
    .array(
      z.strictObject({
        direction: z.enum(TOMB_DIRECTIONS),
        open: z.boolean(),
        listened: z.boolean(),
        listen: tombPromptSchema.nullable(),
        bold: tombPromptSchema.nullable(),
        guard: tombPromptSchema.nullable(),
      }),
    )
    .length(3),
  leave: tombPromptSchema.nullable(),
  /** The last listen from here: the board says it and plays the sound once per `serial` (DEC-586). */
  heard: z
    .strictObject({
      direction: z.enum(TOMB_DIRECTIONS),
      sound: z.enum(["snd.listen-nothing", "snd.listen-trap", "snd.listen-battle"]),
      serial: z.number().int().min(0),
    })
    .nullable(),
  trap: z
    .strictObject({
      kind: z.enum(["pit", "falling-rocks"]),
      heroes: z
        .array(
          z.strictObject({
            heroId: heroIdSchema,
            name: z.string().min(1).max(80),
            /** Null when unknown: shown as unavailable, never zero. */
            hp: z
              .strictObject({
                hp: z.number().int().min(0).max(999),
                max: z.number().int().min(0).max(999),
              })
              .nullable(),
          }),
        )
        .max(16),
      /** The Pit's pick, one per present hero; empty once the trap has sprung. */
      victims: z.array(tombHeroPickSchema).max(16),
      /** The result beat on now: no Next (Q-C4-17). Null while the Pit waits. */
      wait: z
        .strictObject({
          holdMs: z.number().int().min(1).max(60_000),
          lineId: z.string().min(1).max(80).nullable(),
        })
        .nullable(),
    })
    .nullable(),
  /** The guardian fell: who holds its item (DEC-653, DEC-674). */
  signet: z
    .strictObject({
      item: z.string().min(1).max(80),
      picks: z.array(tombHeroPickSchema).max(16),
    })
    .nullable(),
});
export type TombScene = z.infer<typeof tombSceneSchema>;

/** What the view half of the Tower shows (UI-066). */
export const TOWER_VIEWS = ["door", "shrine", "stairs", "trap", "battle", "warden"] as const;

const towerPromptSchema = z.string().min(1).max(200).nullable();

/** The Tower (C5/07): the level's room map, what the view half shows and the iPad's presses. */
/** One press of the last choice: the option and the prompt that casts it. */
const votePressSchema = z.strictObject({
  optionId: z.string().min(1).max(80),
  promptId: z.string().min(1).max(160),
});

/**
 * The last choice on the board and the iPads (C5/09). It says who has voted, never what they chose.
 * `voteFor` is DEC-954's offer for a silent or absent seat: `shownTo` names the other heroes whose
 * iPads draw its presses; empty for a solo hero, whose offer is the Story board's to show.
 */
export const lastChoiceSceneSchema = z.strictObject({
  round: z.union([z.literal(1), z.literal(2)]),
  options: z
    .array(z.strictObject({ id: z.string().min(1).max(80), label: z.string().min(1).max(80) }))
    .min(2)
    .max(4),
  voters: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        voted: z.boolean(),
        prompts: z.array(votePressSchema).max(4),
      }),
    )
    .min(1)
    .max(16),
  voteFor: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        shownTo: z.array(heroIdSchema).max(16),
        prompts: z.array(votePressSchema).max(4),
      }),
    )
    .max(16),
  /** This round's packed voice (#463): `last-choice.line` on the first vote, `tie.line` on the second. */
  line: z.string().min(1).max(80).optional(),
});
export type LastChoiceScene = z.infer<typeof lastChoiceSceneSchema>;

export const towerSceneSchema = z.strictObject({
  groupId: z.string().min(1).max(80),
  heroIds: z.array(heroIdSchema).min(1).max(16),
  level: z.number().int().min(1).max(3),
  /** Bottom to top (DEC-566). */
  levelName: z.enum(["basement", "main", "tower"]),
  /** Rooms opened in the whole Tower. */
  roomsFound: z.number().int().min(0).max(9),
  view: z.enum(TOWER_VIEWS),
  /** This level's rooms, the stair guard (or The Warden) last. */
  rooms: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(8),
        /** Null until opened. */
        kind: z.enum(["guard", "trap", "shrine", "stair_guard", "warden"]).nullable(),
        current: z.boolean(),
        cleared: z.boolean(),
      }),
    )
    .length(3),
  heroes: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        /** Null when unknown: shown as unavailable, never zero. */
        hp: z
          .strictObject({
            hp: z.number().int().min(0).max(999),
            max: z.number().int().min(0).max(999),
          })
          .nullable(),
        /** What the trap on show took from this hero (DEC-960's real loss). Null outside it. */
        lost: z.number().int().min(0).max(999).nullable(),
      }),
    )
    .max(16),
  open: towerPromptSchema,
  climb: towerPromptSchema,
  rest: towerPromptSchema,
  retreat: towerPromptSchema,
  /** The held trap's one Continue (EV-13). */
  proceed: towerPromptSchema,
  /** The Warden's room (EV-14): Fight starts their battle. */
  fight: towerPromptSchema,
});
export type TowerScene = z.infer<typeof towerSceneSchema>;

/** What the top bar knows during a fight or in the Tower (#673). Null: unknown, never zero. */
const partySchema = z.strictObject({
  /** Every seated hero, in seat order. */
  heroes: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        /** In the group that fights, or is in the Tower. */
        present: z.boolean(),
        hp: z
          .strictObject({
            hp: z.number().int().min(0).max(999),
            max: z.number().int().min(0).max(999),
          })
          .nullable(),
      }),
    )
    .max(16),
  /** The pooled gold (DEC-911, DEC-944). */
  purse: z.number().int().min(0).nullable(),
});

/** #1192: an open quest on the Board, and how far it is from the party the TV follows. */
const questLeadSchema = z.strictObject({
  questId: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  spaceId: z.string().min(1).max(80),
  spaceName: z.string().min(1).max(80),
  kingdomLabel: z.string().min(1).max(80),
  /** Spaces away; 0 is here. Null when no road joins the two, never zero. */
  spaces: z.number().int().min(0).max(99).nullable(),
  /** The story goes on without it. */
  detour: z.boolean(),
});

const tableBandSchema = z.strictObject({
  chapter: z.string().min(1).max(120),
  /** Full chapter title (e.g. "Chapter 1: The Roads"), or null when no chapter plan is active (#1054). */
  chapterTitle: z.string().min(1).max(120).nullable().optional(),
  day: z.number().int().min(0).max(99),
  daysLeft: z.number().int().min(0).max(99).nullable().optional(),
  /** The coming night's drop only (Q-C3-19). */
  threat: z.number().int().min(0).max(9).nullable().optional(),
  /** Public Tower mood from the skull reserve (DEC-971). Null when the reserve is unknown. */
  mood: z.enum(["watching", "hungry", "furious"]).nullable().optional(),
  phase: z.enum(DAY_PHASES).nullable().optional(),
  /** Broken and total seals in the active chapter plan, or null when seals are not in play (#1054). */
  seals: z
    .strictObject({
      broken: z.number().int().min(0).max(16),
      total: z.number().int().min(1).max(16),
    })
    .nullable()
    .optional(),
  /** Completed and total quests in the current chapter, or null when no quests are configured (#1054). */
  quests: z
    .strictObject({
      completed: z.number().int().min(0).max(32),
      total: z.number().int().min(1).max(32),
    })
    .nullable()
    .optional(),
  /** #1192: where the open quests are, nearest first. Absent when none is on the Board. */
  leads: z.array(questLeadSchema).max(32).optional(),
  rolls: z.array(dayRollSchema).max(8).optional(),
  effects: z.array(z.string().min(1).max(120)).max(16).optional(),
  skull: daySkullSchema.nullable().optional(),
  skullCue: skullCueSchema.nullable().optional(),
  corruptions: z.array(heroCorruptionSchema).max(16).optional(),
  groupsCard: groupsCardSchema.nullable().optional(),
  virtue: virtuePanelSchema.nullable().optional(),
  building: buildingPanelSchema.nullable().optional(),
  /** The event scene after a group's turn, only while it shows (C3/12). */
  event: eventViewSchema.nullable().optional(),
  /** The chapter's card, stamp, close, Reveal or Set the table, only while it shows (C3/15). */
  chapterBeat: chapterBeatSchema.nullable().optional(),
  /** The battle: foe panel, heroes, the round's picks and results, only while one runs (C4). */
  battle: battleSceneSchema.nullable().optional(),
  /** The Tomb, only while a group is in one (C4/12). */
  tomb: tombSceneSchema.nullable().optional(),
  /** The Tower, only while a group is in it (C5/07). */
  tower: towerSceneSchema.nullable().optional(),
  /** Only while a battle runs or a group is in the Tower. */
  party: partySchema.nullable().optional(),
  /** Foes a retreat or fall left standing on the board, with their level (C4/03 EV-11, #675). */
  // No cap: a view that fails validation is dropped whole, and foes pile up over a game (#829).
  standingFoes: z.array(standingFoeSchema).optional(),
  /** The outcome scene and summary at the end of a game, only while it shows (C3/16). */
  outcome: outcomeViewSchema.nullable().optional(),
  /** The Tower's last choice while it asks (C5/09). */
  lastChoice: lastChoiceSceneSchema.nullable().optional(),
  /** The board's line while a broken seal's freed skulls wait to be placed (C4/13). */
  skullsNote: z.string().min(1).max(120).nullable().optional(),
  skullsFell: z.array(z.string().min(1).max(120)).max(16).optional(),
  /** The iPad's "A building fell" list, kingdom then building (DEC-1003). */
  fallenPick: z
    .strictObject({
      kingdoms: z
        .array(
          z.strictObject({
            id: z.enum(["N", "E", "S", "W"]),
            label: z.string().min(1).max(80),
            buildings: z
              .array(
                z.strictObject({
                  name: z.string().min(1).max(80),
                  promptId: z.string().min(1).max(120).nullable(),
                }),
              )
              .max(64),
          }),
        )
        .max(4),
    })
    .nullable()
    .optional(),
  /** Count of piece-check steps skipped and still unconfirmed (MEC-018, C2-11). */
  unconfirmedPieces: z.number().int().min(0).max(16).optional(),
  /** Party health total when every seated hero's HP is known; null (or legacy "unavailable") when unknown, never 0 (#1054). */
  health: z
    .union([
      z.strictObject({
        hp: z.number().int().min(0).max(9999),
        max: z.number().int().min(0).max(9999),
      }),
      z.literal("unavailable"),
    ])
    .nullable(),
  /** Shared party purse (DEC-911, DEC-944) when every seated hero's gold is known; null (or legacy "unavailable") when unknown, never 0 (#1054). */
  purse: z.union([z.number().int().min(0).max(99_999), z.literal("unavailable")]).nullable(),
  actingGroup: z.string().min(1).max(80).nullable(),
  actingHeroId: heroIdSchema.nullable(),
  movesLeft: z.number().int().min(0).max(99).nullable(),
  /** The acting group's moves for the day, with no upper limit in the rules (DEC-999). */
  moveRoll: z.number().int().min(0).max(99).nullable(),
  modifier: z.literal("none"),
  waitingFor: z.string().min(1).max(120).nullable(),
  groups: z.array(tableGroupSchema).max(8),
});

const uniqueIds = (ids: string[], ctx: z.RefinementCtx, label: string) => {
  if (new Set(ids).size !== ids.length) issue(ctx, `A ${label} is listed twice.`);
};

/** Gear panels the iPad can open. The Story board only displays them. */
export const GEAR_PANELS = [
  "current-party",
  "game-board-setup",
  "volume",
  "look-up",
  "change-who-holds-whom",
  "join-another-ipad",
  "tower",
  "split",
  "items",
  "check-the-board",
] as const;
export const gearPanelSchema = z.enum(GEAR_PANELS);
export type GearPanelId = z.infer<typeof gearPanelSchema>;

const gearPartyHeroSchema = z.strictObject({
  id: heroIdSchema,
  name: z.string().min(1).max(80),
  hp: z.string().min(1).max(40),
  gold: z.string().min(1).max(40),
  items: z.string().min(1).max(200),
  corruptions: z.string().min(1).max(200),
  holder: z.string().min(1).max(80).nullable(),
  /** The items held, by id and name (CU/13). A name that is not known reads "unavailable". */
  heldItems: z
    .array(z.strictObject({ id: z.string().min(1).max(40), name: z.string().min(1).max(80) }))
    .max(16)
    .optional(),
  /** Story items a quest handed over (C3/14): carried, never usable. Not counted by "Use a potion or item". */
  storyItems: z
    .array(z.strictObject({ id: z.string().min(1).max(80), name: z.string().min(1).max(80) }))
    .max(16)
    .optional(),
});

/** One Split party pick or queued action, by hero (PT-18, Q4.2). */
const regroupRowSchema = z.strictObject({
  kind: z.enum(["split", "join"]),
  heroId: heroIdSchema,
  name: z.string().min(1).max(80),
});

/**
 * The Split party panel: the picks on offer (read against the groups after the queue) and the
 * queue in pick order. `open` is false when there is nothing to pick or cancel.
 */
const gearRegroupSchema = z.strictObject({
  open: z.boolean(),
  picks: z.array(regroupRowSchema).max(32),
  queue: z.array(regroupRowSchema).max(32),
});

const gearCardSchema = z.strictObject({
  id: z.string().min(1).max(40),
  title: z.string().min(1).max(80),
  /** A heading the iPad lists the card under (Look up, Rules). Absent on an ungrouped card. */
  group: z.string().min(1).max(40).optional(),
});

/**
 * Fix my position (CU/05, Q5.3): the groups (by lead hero) and every board space to pick from.
 * `refusal` is the reason line when the control is greyed in a battle, a scene or a building menu.
 */
const gearFixPositionSchema = z.strictObject({
  groups: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        name: z.string().min(1).max(80),
        spaceId: z.string().min(1).max(80).optional(),
      }),
    )
    .max(16),
  spaces: z
    .array(z.strictObject({ id: z.string().min(1).max(80), name: z.string().min(1).max(80) }))
    .max(400),
  refusal: z.string().min(1).max(120).nullable(),
});

/** A count the game may not know: a whole number, or "unavailable". Never 0 for unknown (DEC-978). */
const boardCountSchema = z.union([z.number().int().min(0).max(999), z.literal("unavailable")]);

/**
 * Check the Board (DEC-978, UI-033): a read-only list of the table as the game holds it now. Every
 * line is words for the TV. Building it moves nothing, draws nothing and sends no command.
 */
const gearBoardCheckSchema = z.strictObject({
  groups: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        heroes: z
          .array(z.strictObject({ id: heroIdSchema, name: z.string().min(1).max(80) }))
          .max(8),
        /** The space's name, or "In the Tower" while the group is inside it. */
        place: z.string().min(1).max(120),
        inTower: z.boolean(),
      }),
    )
    .max(8),
  /** The Warden: absent from the Board until roaming exists (#1102). */
  warden: z.strictObject({ onBoard: z.boolean(), line: z.string().min(1).max(120) }),
  quests: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().min(1).max(80),
        place: z.string().min(1).max(120),
        kind: z.enum(["required", "detour"]),
        /** `removed`: a detour the first Tower entry closed (DEC-968). */
        status: z.enum(["open", "removed"]),
      }),
    )
    .max(16),
  buildings: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().min(1).max(80),
        skulls: boardCountSchema,
        fallen: z.boolean(),
      }),
    )
    .max(64),
  /** Skulls left in the supply. */
  reserve: boardCountSchema,
  /** Skulls the game holds inside the Tower. */
  inside: boardCountSchema,
});
export type GearBoardCheck = z.infer<typeof gearBoardCheckSchema>;

/**
 * Shared gear snapshot. Absent on views built before this field.
 * `paused` is true while a panel is open. Closing the Menu is not in here.
 */
export const gearViewSchema = z.strictObject({
  paused: z.boolean(),
  panel: gearPanelSchema.nullable(),
  owner: z.string().min(1).max(64).nullable(),
  picked: z.string().min(1).max(80).nullable(),
  volume: z.number().int().min(0).max(2),
  pieceChecks: z.number().int().min(0).max(9999),
  opens: z.number().int().min(0).max(9999),
  card: z.string().min(1).max(80).nullable(),
  /** The open Look up card's title and page (display only on the board). Absent when none is open. */
  cardTitle: z.string().min(1).max(80).nullable().optional(),
  cardPage: z.string().min(1).max(600).nullable().optional(),
  inGame: z.boolean(),
  towerConnected: z.boolean(),
  sessionScreen: z.boolean(),
  /** Done for tonight was confirmed: every gear item is disabled (DEC-713). */
  sessionOver: z.boolean(),
  beforeBegin: z.boolean(),
  partySplit: z.boolean(),
  /** Absent on views built before CU/04. */
  regroup: gearRegroupSchema.optional(),
  /** Absent on views built before CU/05, and outside a game. */
  fixPosition: gearFixPositionSchema.optional(),
  /** Present only while the Check the Board panel is open (DEC-978). */
  boardCheck: gearBoardCheckSchema.optional(),
  party: z.array(gearPartyHeroSchema).max(16),
  /** Hero ids of the acting group: only these may use an item (CU/13, EV-20). */
  actingHeroes: z.array(heroIdSchema).max(16).optional(),
  cards: z.array(gearCardSchema).max(8),
  joinUrl: z.string().min(1).max(500).nullable(),
  setupSteps: z.array(z.string().min(1).max(200)).max(12),
  helpScreen: z.string().min(1).max(40),
  firstHero: z.string().min(1).max(80).nullable(),
});
export type GearView = z.infer<typeof gearViewSchema>;

/** One Game settings row: every value it can take and the one chosen. */
const settingSchema = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  optionId: z.string().min(1).max(64),
  options: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(64),
        label: z.string().min(1).max(80),
      }),
    )
    .min(1)
    .max(16),
});
export type SettingView = z.infer<typeof settingSchema>;

/** Help on the TV (#1180): the sheet's id and the iPad that asked for it. Any iPad may close it. */
const sharedHelpSchema = z.strictObject({
  screen: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  by: deviceIdSchema,
});
export type SharedHelp = z.infer<typeof sharedHelpSchema>;

/**
 * The starting-purse step (CU/15, UI-045, #1185). The amount is never shown as zero when unknown.
 * `cue` goes up by one per roll: a TV rolls the die only when it sees it change. `rolling` is true
 * while the TV's moment runs and the iPads offer no way on.
 */
const chanceSchema = z.strictObject({
  sides: z.array(z.number().int().min(0).max(9999)).min(1).max(12),
  rolling: z.boolean(),
  title: z.string().min(1).max(60),
  amount: z.union([z.number().int().min(0).max(9999), z.literal("unavailable")]).nullable(),
  line: z.string().min(1).max(120).nullable(),
  cue: z.number().int().min(0).max(9999),
});
export type ChanceView = z.infer<typeof chanceSchema>;

/** Continue's piece check step ids in order (C2-11, DEC-710, DEC-716, DEC-717, PT-08). */
export const PIECE_CHECK_STEP_IDS = [
  "hero-minis",
  "skulls",
  "foes",
  "broken-seals",
  "quest-tokens",
  "drums",
  "trapped-skulls",
] as const;
export type PieceCheckStepIdWire = (typeof PIECE_CHECK_STEP_IDS)[number];

const pieceCheckDrumSideSchema = z.strictObject({
  side: z.enum(["north", "east", "south", "west"]),
  glyph: z.string().min(1).max(40).nullable(),
});

const pieceCheckDrumSchema = z.strictObject({
  level: z.enum(["top", "middle", "bottom"]),
  position: z.number().int().min(0).max(3),
  side: z.enum(["north", "east", "south", "west"]),
  turned: z.boolean(),
  faces: z.array(pieceCheckDrumSideSchema).length(4),
});

export const pieceCheckViewSchema = z.strictObject({
  stepId: z.enum(PIECE_CHECK_STEP_IDS),
  stepNumber: z.enum(["1", "2", "3", "4", "4a", "5", "6"]),
  stepIndex: z.number().int().min(0).max(15),
  stepCount: z.number().int().min(1).max(16),
  title: z.string().min(1).max(120).nullable(),
  line: z.string().min(1).max(200).nullable(),
  skippedCount: z.number().int().min(0).max(16),
  heroes: z
    .array(
      z.strictObject({
        heroId: heroIdSchema,
        heroName: z.string().min(1).max(80),
        spaceId: z.string().min(1).max(80),
        spaceName: z.string().min(1).max(80),
        kingdom: z.enum(["N", "E", "S", "W"]),
      }),
    )
    .max(16)
    .optional(),
  buildings: z
    .array(
      z.strictObject({
        spaceId: z.string().min(1).max(80),
        name: z.string().min(1).max(80),
        kingdom: z.enum(["N", "E", "S", "W"]),
        skulls: z.number().int().min(0).max(99),
        fallen: z.boolean(),
      }),
    )
    .max(64)
    .optional(),
  /** Skulls landed that nobody reported (DEC-1003): a building not listed is not known, never 0. */
  skullCounts: z.literal("unavailable").optional(),
  foes: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().min(1).max(80),
        spaceId: z.string().min(1).max(80),
        spaceName: z.string().min(1).max(80),
      }),
    )
    .max(32)
    .optional(),
  seals: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().min(1).max(80),
        glyph: z.string().min(1).max(40).nullable(),
      }),
    )
    .max(12)
    .optional(),
  questTokens: z
    .array(
      z.strictObject({
        questId: z.string().min(1).max(80),
        spaceId: z.string().min(1).max(80),
        spaceName: z.string().min(1).max(80),
        kingdom: z.enum(["N", "E", "S", "W"]),
      }),
    )
    .max(16)
    .optional(),
  drums: z
    .strictObject({
      turned: z.boolean(),
      turning: z.boolean(),
      rows: z.array(pieceCheckDrumSchema).length(3),
    })
    .optional(),
  /** Unavailable: skulls can be inside the Tower and nobody counted (#1223). */
  trappedSkulls: z.union([z.number().int().min(1).max(99), z.literal("unavailable")]).optional(),
});
export type PieceCheckView = z.infer<typeof pieceCheckViewSchema>;

/** Stop for tonight's skull count (#1223), the same on the TV and every iPad. */
export const skullCountViewSchema = z.strictObject({
  kingdoms: z
    .array(
      z.strictObject({
        id: z.enum(["N", "E", "S", "W"]),
        label: z.string().min(1).max(80),
        buildings: z
          .array(
            z.strictObject({
              spaceId: z.string().min(1).max(80),
              name: z.string().min(1).max(80),
              /** Null: no answer yet, or a fallen building. Never a guess at 0. */
              skulls: z.number().int().min(0).max(3).nullable(),
              fallen: z.boolean(),
            }),
          )
          .max(16),
      }),
    )
    .max(4),
  /** Standing buildings with no answer yet. */
  blank: z.number().int().min(0).max(64),
  /** Skulls worked out to be inside the Tower. Null until every building has an answer. */
  inside: z.number().int().min(0).max(99).nullable(),
  /** Why the counts cannot be right, in words for the table. */
  problem: z.string().min(1).max(200).nullable(),
});
export type SkullCountView = z.infer<typeof skullCountViewSchema>;

/**
 * Public view for the story board. Loop levels and the text each one shows,
 * which heroes are held, the public narration line, and the actions on offer.
 * No private line and no `ipad:` channel.
 */
export const boardViewPayloadSchema = z
  .strictObject({
    screen: viewScreenSchema,
    levels: z.array(levelSchema).min(1).max(8),
    heroes: z.array(publicHeroSchema).max(16),
    narration: narrationSchema.nullable(),
    actions: z.array(offeredActionSchema).max(32),
    /** Status band for the move. Absent on setup screens. */
    table: tableBandSchema.nullable().optional(),
    /** Place still and caption. Story board only, and only while a group is inside. */
    place: placeStillSchema.nullable().optional(),
    /** The first-time hint on now (CU/09). Story board only; the iPads show nothing new. */
    hint: hintViewSchema.nullable().optional(),
    /** Gear panel the Story board displays. Omitted when the host has no gear snapshot. */
    gear: gearViewSchema.optional(),
    /** The starting purse's roll, result and cue (CU/15). Present only on that setup step. */
    chance: chanceSchema.nullable().optional(),
    /** Game settings only (#1180): the story, every row with its values, and the row in hand. */
    storyTitle: z.string().min(1).max(120).optional(),
    settings: z.array(settingSchema).max(8).optional(),
    settingFocus: z.string().min(1).max(64).optional(),
    /** Help an iPad put on the TV (#1180). */
    /** The TV shows the words and has no use for whose iPad asked. */
    help: sharedHelpSchema.omit({ by: true }).optional(),
    /** Continue's piece check step (C2-11). Present only while screen is "piece-check". */
    pieceCheck: pieceCheckViewSchema.nullable().optional(),
    /** Present only while screen is "skull-count" (#1223). */
    skullCount: skullCountViewSchema.nullable().optional(),
    /** The demo's packed line (A1-8b-2, D49). Omitted until the demo entry plays one. */
    packedLine: packedLineSchema.nullable().optional(),
    /** The Beat Registry beat on the StagePlayer now (#952). Omitted until the first beat. */
    stage: stageBeatSchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    refuseBoardContent(value, ctx);
    uniqueIds(
      value.levels.map((level) => level.id),
      ctx,
      "level",
    );
    uniqueIds(
      value.heroes.map((hero) => hero.id),
      ctx,
      "hero",
    );
  });
export type BoardView = z.infer<typeof boardViewPayloadSchema>;

const privateLineSchema = z.strictObject({
  id: lineIdSchema,
  text: z.string().min(1).max(2000),
});

const deviceDoorSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  title: z.string().min(1).max(120),
  focus: z.boolean(),
});

const deviceHeroSchema = z
  .strictObject({
    id: heroIdSchema,
    name: z.string().min(1).max(80),
    lines: z.array(privateLineSchema).max(8),
    /** Claim-heroes only. `taken` is greyed for this iPad (DEC-098). */
    claim: z.enum(["open", "yours", "taken"]).optional(),
  })
  .superRefine((value, ctx) => {
    for (const line of value.lines) {
      if (!line.id.endsWith(`.private.${value.id}`)) {
        issue(ctx, "A private line id ends with .private.<hero id>.");
      }
    }
  });

/**
 * The unfinished game when the night ended (#1189), read back from the store. `failed` when its last
 * save did not go through; `none` when there is nothing to continue.
 */
export const nightSaveSchema = z.strictObject({
  status: z.enum(["saved", "failed", "none"]),
  story: z.string().min(1).max(120).optional(),
  day: z.number().int().min(1).optional(),
});
export type NightSave = z.infer<typeof nightSaveSchema>;

/**
 * One iPad. Heroes are only the ones this device holds, each with its own private lines.
 * `shows` is the public line the board is showing. Actions are the ones offered to this device.
 */
export const deviceViewPayloadSchema = z
  .strictObject({
    deviceId: deviceIdSchema,
    screen: viewScreenSchema,
    shows: z.string().min(1).max(500),
    heroes: z.array(deviceHeroSchema).max(16),
    actions: z.array(offeredActionSchema).max(32),
    /** Same status band as the board. No place still and no caption. */
    table: tableBandSchema.nullable().optional(),
    /**
     * True while a first-time hint is on the Story board (CU/09): this is the screen from before
     * the hint, kept as it was, and every control on it is greyed until the hint ends.
     */
    held: z.literal(true).optional(),
    /**
     * Pick Story doors, in catalog order. Present only while the board is listing doors.
     * Previous and Next send `focus-story`; the iPad does not draw the carousel.
     */
    doors: z.array(deviceDoorSchema).max(8).optional(),
    /** Game settings only. Existing `set-setting` act; not a new message type. */
    settings: z.array(settingSchema).max(8).optional(),
    /** The Game settings row the TV has in focus: the last one any iPad touched (#1180). */
    settingFocus: z.string().min(1).max(64).optional(),
    /** The help on the TV now, whoever asked for it (#1180). */
    help: sharedHelpSchema.optional(),
    /** The starting purse, as the TV has it (#1185). Present only on that setup step. */
    chance: chanceSchema.nullable().optional(),
    /** Same gear snapshot as the board, so this iPad can press the panel's buttons. */
    gear: gearViewSchema.optional(),
    /** Continue's piece check step (C2-11). Present only while screen is "piece-check". */
    pieceCheck: pieceCheckViewSchema.nullable().optional(),
    /** Present only while screen is "skull-count" (#1223). */
    skullCount: skullCountViewSchema.nullable().optional(),
    /** Stopping for tonight counts the skulls first: the app does not know where they are. */
    countToStop: z.literal(true).optional(),
    /** Session over only (#1189): what the night left for the next one. */
    nightSave: nightSaveSchema.optional(),
    /** Per-device broadcast counter stamped by the host (CU/17). Starts at 1 per device id in a host process. */
    seq: z.number().int().min(0).optional(),
    /** Count of presses from this device the host has finished handling (CU/17). */
    acked: z.number().int().min(0).optional(),
  })
  .superRefine((value, ctx) => {
    uniqueIds(
      value.heroes.map((hero) => hero.id),
      ctx,
      "hero",
    );
    if (value.doors) {
      uniqueIds(
        value.doors.map((door) => door.id),
        ctx,
        "door",
      );
    }
    const lineIds = value.heroes.flatMap((hero) => hero.lines.map((line) => line.id));
    uniqueIds(lineIds, ctx, "line");
  });
export type DeviceView = z.infer<typeof deviceViewPayloadSchema>;

export const boardViewMessageSchema = message("boardView", boardViewPayloadSchema);
export const deviceViewMessageSchema = message("deviceView", deviceViewPayloadSchema);
