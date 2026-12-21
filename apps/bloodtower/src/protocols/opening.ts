/**
 * The opening on the TV, after the last setup step and before the first move. It plays by itself.
 * Prompt and wait ids stay free of dots so they fit `promptIdSchema`.
 */
export const OPENING_MOMENTS = [
  "grey-stair.01",
  "grey-stair.02",
  "grey-stair.03",
  "grey-stair.04",
] as const;

export type OpeningMomentId = (typeof OPENING_MOMENTS)[number];

/** A line with no final copy. The Keeper plate may replace this with its own caption. */
export const OPENING_PLACEHOLDER = "The grey stair.";

/** The one press the opening takes: any iPad ends it, first press wins (DEC-962). */
export const OPENING_SKIP_PROMPT = "skip-opening";
export const OPENING_SKIP_ACTION = "skip";

/**
 * How long each moment stays, in ms. The opening moves on by this clock alone, so a muted board or
 * a file that does not load never holds the table. A caption gets time to be read aloud; the
 * Keeper's line runs 6 s and gets time to start and to settle.
 */
export const OPENING_HOLD_MS: Record<OpeningMomentId, number> = {
  "grey-stair.01": 8000,
  "grey-stair.02": 8000,
  "grey-stair.03": 9000,
  "grey-stair.04": 8000,
};

export const openingWaitId = (momentId: string): string =>
  `opening-${momentId.replaceAll(".", "-")}`;

export const isOpeningMomentId = (id: string): id is OpeningMomentId =>
  (OPENING_MOMENTS as readonly string[]).includes(id);

/** `openingIndex` while a moment is up. `-1` has not started. */
export const openingActiveIndex = (index: number): boolean =>
  index >= 0 && index < OPENING_MOMENTS.length;

export const openingFinishedIndex = (index: number): boolean => index >= OPENING_MOMENTS.length;
