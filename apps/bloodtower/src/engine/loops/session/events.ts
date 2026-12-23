import { z } from "zod";
import { pressEventV1 } from "../../events.ts";
import { towerSnapshotSchema } from "./towerSnapshot.ts";

export const startSessionEventV1 = z.object({
  kind: z.literal("start-session"),
  v: z.literal(1),
  seed: z.string(),
  sessionId: z.string(),
});

export const towerSnapshotEventV1 = z.object({
  kind: z.literal("tower-snapshot"),
  v: z.literal(1),
  tower: towerSnapshotSchema,
});

export const deviceJoinEventV1 = z.object({
  kind: z.literal("device-join"),
  v: z.literal(1),
  deviceId: z.string().min(1),
});

export const deviceDropEventV1 = z.object({
  kind: z.literal("device-drop"),
  v: z.literal(1),
  deviceId: z.string().min(1),
});

/** The Story board opened on the TV, or the last one closed. Only the join waits on it (#1195). */
export const storyBoardEventV1 = z.object({
  kind: z.literal("story-board"),
  v: z.literal(1),
  open: z.boolean(),
});

export const heroHoldEventV1 = z.object({
  kind: z.literal("hero-hold"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  heroId: z.string().min(1),
  action: z.enum(["take", "release", "swap"]),
});

export const focusStoryEventV1 = z.object({
  kind: z.literal("focus-story"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  storyId: z.string().min(1),
});

/** An iPad touched a Game settings row: the TV brings it forward (#1180). Never logged. */
export const focusSettingEventV1 = z.object({
  kind: z.literal("focus-setting"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  settingId: z.string().min(1).max(64),
});

/** An iPad put Help on the TV, or took it down (#1180). Never logged. */
export const sharedHelpEventV1 = z.object({
  kind: z.literal("shared-help"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  screen: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/)
    .nullable(),
});

/**
 * Stop for tonight's skull count (#1223). Only `done` is logged, with every count, so a replay needs
 * none of the taps before it.
 */
export const skullCountEventV1 = z.object({
  kind: z.literal("skull-count"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  action: z.enum(["open", "set", "rest", "close", "done"]),
  spaceId: z.string().min(1).max(80).optional(),
  count: z.number().int().min(0).max(3).optional(),
  counts: z.record(z.string().min(1).max(80), z.number().int().min(0).max(3)).optional(),
});
export type SkullCountEvent = z.infer<typeof skullCountEventV1>;

/**
 * The Tower sensed skulls (#1188). The host sends it, and logs only the ones that count: see
 * `skullDropRefusal`. No raw reading is in it, only how many more there are than before.
 */
export const skullSensedEventV1 = z.object({
  kind: z.literal("skull-sensed"),
  v: z.literal(1),
  count: z.number().int().min(1).max(255),
});

export const setSettingEventV1 = z.object({
  kind: z.literal("set-setting"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  settingId: z.string().min(1),
  optionId: z.string().min(1),
});

/**
 * How a tower command the Enter sent ended. The host appends it after the command settles,
 * so a failed connect or calibrate loops back to the tower choice (MEC-039 .11).
 */
export const towerResultEventV1 = z.object({
  kind: z.literal("tower-result"),
  v: z.literal(1),
  capabilityId: z.enum(["tower.connect", "tower.calibrate", "lighting.set"]),
  /**
   * The host asks for the Tower's facing after this calibration (#1184). A log from before it has
   * no such mark, so its replay goes straight on, as that night did.
   */
  askFacing: z.literal(true).optional(),
  ok: z.boolean(),
});

// Retired (DEC-903): no iPad plays sound, so nothing sends this now. It stays parseable so an old
// saved event log still loads; stepShell ignores it in its own branch with one debug line.
export const soundUnlockEventV1 = z.object({
  kind: z.literal("sound-unlock"),
  v: z.literal(1),
  deviceId: z.string().min(1),
});

// An iPad pressed one volume. The tower plays Dungeon Complete at it only on this press (SCR-006).
export const volumePlayEventV1 = z.object({
  kind: z.literal("volume-play"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  level: z.number().int().min(0).max(2),
});

// How the tower's Dungeon Complete at that volume ended. The host appends it.
export const volumeResultEventV1 = z.object({
  kind: z.literal("volume-result"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  level: z.number().int().min(0).max(2),
  ok: z.boolean(),
});

// Keep the volume last played, or Try another.
export const volumeAnswerEventV1 = z.object({
  kind: z.literal("volume-answer"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  answer: z.enum(["keep", "again"]),
});

export const gearEventV1 = z.object({
  kind: z.literal("gear"),
  v: z.literal(1),
  deviceId: z.string().min(1),
  action: z.enum(["open", "pick", "done", "keep-volume", "try-another", "step-back"]),
  item: z.string().min(1).max(64).optional(),
  pick: z.string().min(1).max(80).optional(),
  heroId: z.string().min(1).max(80).optional(),
  otherHeroId: z.string().min(1).max(80).optional(),
  volume: z.number().int().min(0).max(2).optional(),
});

/** The hint on the board has been up for `AUTO_ADVANCE_MS`. The host appends it from its timer. */
export const hintEndEventV1 = z.object({
  kind: z.literal("hint-end"),
  v: z.literal(1),
  hintId: z.string().min(1).max(64),
});

/**
 * The day loop's effects wait is over (C3/20). The host appends it from the narration's audio-end
 * event, or from its 4 s timer when the panel has no audio. It is logged, so a replay applies it once.
 */
export const waitEndEventV1 = z.object({
  kind: z.literal("wait-end"),
  v: z.literal(1),
  waitId: z.string().min(1).max(80),
  cause: z.enum(["audio-end", "timeout"]),
});

/**
 * PT-20 (C4/02): the open battle action step has been silent for the tuned seconds, so "Pick for
 * <hero>" is offered; the last choice's vote round does the same with "Vote for <hero>" (DEC-954).
 * The host sends it from its timer and does not log it: the clock restarts at 0
 * on Continue (Bob, 2026-11-14), so a replay must never see it. It carries no seconds: the engine
 * holds the value in the tuning (EV-15).
 */
export const battleSilentEventV1 = z.object({
  kind: z.literal("battle-silent"),
  v: z.literal(1),
  key: z.string().min(1).max(120),
});

/**
 * TEST ONLY (C3/20). The test-seed markers set on a running game. Only a host built for tests
 * writes it, so a replay of a test game sees the same seed once; a real game's log never holds it.
 */
export const testSeedEventV1 = z.object({
  kind: z.literal("test-seed"),
  v: z.literal(1),
  markers: z.string().min(1).max(600),
});

/**
 * Continue started the piece check (C2-11). Logged so a host restart mid-check rebuilds the exact
 * step and confirmed/skipped progress from the event log (EV-12, EV-24).
 */
export const pieceCheckStartEventV1 = z.object({
  kind: z.literal("piece-check-start"),
  v: z.literal(1),
  towerInPlay: z.boolean(),
  /**
   * The skulls inside the Tower as this Continue asked for them (#1223): a replay must show the same
   * steps. Absent in a log from before it, which asked only for a number it had recorded.
   */
  trapped: z.union([z.number().int().min(0).max(99), z.literal("unknown")]).optional(),
});

/**
 * How one `mechanics.rotate-drum` command during step 5 ended (DEC-716, EV-06, EV-15).
 * Appended by the host after the rotate settles so replay rebuilds exact drum positions.
 */
export const pieceCheckDrumResultEventV1 = z.object({
  kind: z.literal("piece-check-drum-result"),
  v: z.literal(1),
  drumIndex: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  position: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  ok: z.boolean(),
  deviceId: z.string().min(1).optional(),
});

export const shellEventSchema = z.discriminatedUnion("kind", [
  startSessionEventV1,
  pressEventV1,
  towerSnapshotEventV1,
  deviceJoinEventV1,
  deviceDropEventV1,
  storyBoardEventV1,
  heroHoldEventV1,
  focusStoryEventV1,
  setSettingEventV1,
  focusSettingEventV1,
  sharedHelpEventV1,
  skullCountEventV1,
  skullSensedEventV1,
  towerResultEventV1,
  soundUnlockEventV1,
  volumePlayEventV1,
  volumeResultEventV1,
  volumeAnswerEventV1,
  gearEventV1,
  hintEndEventV1,
  waitEndEventV1,
  battleSilentEventV1,
  testSeedEventV1,
  pieceCheckStartEventV1,
  pieceCheckDrumResultEventV1,
]);

export type ShellEvent = z.infer<typeof shellEventSchema>;
