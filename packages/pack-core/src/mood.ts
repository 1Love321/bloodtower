import { z } from "zod";

/** DEC-971: the Tower's public danger mood, from the skull reserve alone. */
export const TOWER_MOODS = ["watching", "hungry", "furious"] as const;
export type TowerMood = (typeof TOWER_MOODS)[number];

/**
 * Provisional cut points for playtesting (DEC-971). A reserve at or above
 * `watching_min` is Watching; at or above `hungry_min` is Hungry; otherwise Furious.
 * Zero stays Furious; the existing loss rule still applies.
 */
export const DEFAULT_MOOD_CUTS = {
  watching_min: 16,
  hungry_min: 8,
} as const;

export type MoodCuts = {
  watching_min: number;
  hungry_min: number;
};

const positiveIntSchema = z.number().int().positive();

export const moodCutsSchema = z
  .strictObject({
    watching_min: positiveIntSchema,
    hungry_min: positiveIntSchema,
  })
  .superRefine((cuts, ctx) => {
    if (cuts.watching_min <= cuts.hungry_min) {
      ctx.addIssue({
        code: "custom",
        path: ["watching_min"],
        message: "P2-1: watching_min must be above hungry_min.",
      });
    }
  });

export const moodCutsFrom = (source?: unknown): MoodCuts => {
  if (source === undefined || source === null) return { ...DEFAULT_MOOD_CUTS };
  const parsed = moodCutsSchema.safeParse(source);
  if (!parsed.success) return { ...DEFAULT_MOOD_CUTS };
  return parsed.data;
};

/**
 * Maps a known reserve to a public mood. Unknown, negative or non-integer
 * reserves return null — never a guessed mood and never zero-as-mood.
 */
export const moodFromReserve = (
  reserve: number | null | undefined,
  cuts: MoodCuts = DEFAULT_MOOD_CUTS,
): TowerMood | null => {
  if (reserve === null || reserve === undefined) return null;
  if (!Number.isInteger(reserve) || reserve < 0) return null;
  if (reserve >= cuts.watching_min) return "watching";
  if (reserve >= cuts.hungry_min) return "hungry";
  return "furious";
};
