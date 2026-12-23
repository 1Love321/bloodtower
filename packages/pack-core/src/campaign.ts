import { z } from "zod";
import { conditionSchema } from "./conditions.ts";
import { effectSchema } from "./effects.ts";
import {
  assetIdSchema,
  idSchema,
  kingdomIdSchema,
  questTypeIdSchema,
  semverSchema,
  spaceIdSchema,
} from "./ids.ts";
import type { PackIssue } from "./lint.ts";
import { type PackTower, towerUnlockIssues } from "./tower.ts";

/*
 * A story's campaign and session structure, ported from pack-v2 `story.ts`: who plays, how a day
 * rolls, where heroes start, the setup steps, the game and chapter entry points, the chapters with
 * their quests, and the seals. Every field is optional on a pack, so a pack without them parses.
 */

/** `when` gates an entry point; its effects run in order. */
export const entryPointSchema = z.strictObject({
  when: conditionSchema.optional(),
  effects: z.array(effectSchema).min(1),
});

export const timedBeatSchema = z.strictObject({
  id: idSchema,
  when: conditionSchema,
  effects: z.array(effectSchema).min(1),
});

/** Where a quest stands (DEC-662): a village or a wild space. */
export const QUEST_PLACE_TYPES = ["village", "wild"] as const;

export const questPlaceSchema = z.strictObject({
  space: spaceIdSchema,
  type: z.enum(QUEST_PLACE_TYPES),
});

/**
 * A chapter's quest. The pack-v2 fields, plus pack-v3's `boss`, so a migrated v2 story and a new
 * v3 story both fit.
 */
export const chapterQuestSchema = z.strictObject({
  id: idSchema,
  /** Omitted by a plain-scene quest (C3-19); lint requires a `scene` then. */
  quest_type: questTypeIdSchema.optional(),
  label: z.string().min(1).max(120).optional(),
  when: conditionSchema.optional(),
  /** The space it stands on and whether that is a village or the wild (C3-18, DEC-662). */
  place: questPlaceSchema.optional(),
  /** The plain scene that is this quest's one step (MEC-077), by id in `scenes`. */
  scene: idSchema.optional(),
  /** A named character boss (pack-v3). */
  boss: idSchema.optional(),
});

export const chapterSchema = z.strictObject({
  id: idSchema,
  index: z.number().int().positive(),
  kingdoms: z.array(kingdomIdSchema).min(1),
  timed_beats: z.array(timedBeatSchema).default([]),
  start: entryPointSchema.optional(),
  end: entryPointSchema.optional(),
  quests: z.array(chapterQuestSchema).default([]),
});

/** The chapters of a story: ids and indexes are unique. */
export const chaptersSchema = z
  .array(chapterSchema)
  .min(1)
  .superRefine((chapters, ctx) => {
    const ids = chapters.map((chapter) => chapter.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each chapter id is unique." });
    }
    const indexes = chapters.map((chapter) => chapter.index);
    if (new Set(indexes).size !== indexes.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each chapter index is unique." });
    }
  });

export const playersSchema = z
  .strictObject({
    min: z.number().int().min(1),
    max: z.number().int().min(1),
  })
  .superRefine((players, ctx) => {
    if (players.min > players.max) {
      ctx.addIssue({ code: "custom", message: "P2-1: players.min is above players.max." });
    }
  });

/** From before #1220, when a story named the dice. Still accepted, and read by nothing. */
export const moveRollSchema = z.strictObject({
  dice: z.literal("2d4"),
  floor: z.number().int().min(1).max(8),
  modifiers: z.literal(false),
});

export const daySchema = z.strictObject({ move_roll: moveRollSchema });

export const startAssignmentSchema = z.strictObject({
  hero: idSchema,
  kingdom: kingdomIdSchema,
});

export const storyStartSchema = z.strictObject({
  mode: z.literal("one-per-kingdom-citadel"),
  assignments: z.array(startAssignmentSchema).min(1),
});

/** The engine's own setup step; a pack never lists it. */
export const ENGINE_SETUP_STEP_ID = "seals-and-skulls";

/** A physical setup step the pack adds after the engine seals-and-skulls step. */
export const setupStepSchema = z.strictObject({
  id: idSchema,
  label: z.string().min(1).max(200),
});

export const setupStepsSchema = z
  .array(setupStepSchema)
  .max(16)
  .superRefine((steps, ctx) => {
    const ids = steps.map((step) => step.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each setup step id is unique." });
    }
    if (ids.includes(ENGINE_SETUP_STEP_ID)) {
      ctx.addIssue({
        code: "custom",
        message: "P2-1: seals-and-skulls is an engine setup step, not a pack step.",
      });
    }
  });

export const gameEntrySchema = z.strictObject({
  start: entryPointSchema.optional(),
  end: entryPointSchema.optional(),
});

/** A story's name and spoken line for one seal, in the order they break (DEC-303, Q-C4-10). */
export const sealSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(80),
  /** The voice asset played at that seal's break; checked against the pack's assets. */
  voice: assetIdSchema.optional(),
});

export const sealsSchema = z
  .array(sealSchema)
  .max(8)
  .superRefine((seals, ctx) => {
    if (new Set(seals.map((seal) => seal.id)).size !== seals.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each seal id is unique." });
    }
  });

/** The campaign fields a story pack (and the runtime pack compiled from it) may carry. */
export const campaignFields = {
  playable: z.boolean().optional(),
  tagline: z.string().min(1).max(200).optional(),
  engine_min: semverSchema.optional(),
  players: playersSchema.optional(),
  day: daySchema.optional(),
  start: storyStartSchema.optional(),
  setup: setupStepsSchema.optional(),
  game: gameEntrySchema.optional(),
  chapters: chaptersSchema.optional(),
  seals: sealsSchema.optional(),
};

export type EntryPoint = z.infer<typeof entryPointSchema>;
export type Chapter = z.infer<typeof chapterSchema>;
export type ChapterQuest = z.infer<typeof chapterQuestSchema>;
export type Seal = z.infer<typeof sealSchema>;
export type SetupStep = z.infer<typeof setupStepSchema>;
export type StoryStart = z.infer<typeof storyStartSchema>;

/** The parts of a pack-v3 story the campaign Tower unlock lint reads. */
export interface CampaignTowerStory {
  playable?: boolean | undefined;
  tower?: PackTower | undefined;
  chapters?: Array<{ index: number; quests: Array<{ id: string }> }> | undefined;
  /** Top-level pack-v3 quests, by id. */
  quests?: Record<string, unknown> | undefined;
  items?: Array<{ id: string }> | undefined;
}

/**
 * DEC-645 for a pack-v3 story: the Tower unlock names a declared chapter, quest or item. A quest
 * is declared in a chapter or in the pack's top-level `quests`. A story is playable unless it
 * says `playable: false`.
 */
export function campaignTowerUnlockIssues(story: CampaignTowerStory): PackIssue[] {
  const chapters = story.chapters ?? [];
  const topLevel = Object.keys(story.quests ?? {}).map((id) => ({ id }));
  return towerUnlockIssues({
    playable: story.playable ?? true,
    tower: story.tower,
    // Index 0 is never a real chapter (they start at 1), so it only carries the top-level quests.
    chapters: [...chapters, { index: 0, quests: topLevel }],
    items: story.items,
  });
}
