import { AUTO_ADVANCE_MS } from "../../protocols/v2/views.ts";
import { type GameEnd, type LossWay, pickWinLine, type WinLineRow } from "../loops/game/end.ts";

/*
 * C3/16 (SCR-018, UI-046, DEC-144, DEC-627, DEC-663, DEC-664, PT-02): the outcome scene on the
 * Story board and iPad. Words come verbatim from the brief's locked Copy table (Loremaster
 * 2026-11-12). Beat order:
 * - Loss: scene (Painting + loss narration + CUE-003) -> summary -> Game stats.
 * - Win:  scene (Painting + "Chapter cleared.") -> closing (Loremaster line) -> summary -> Game stats.
 * - Finale (C5/09, Q-C5-09): drawn (only after a second tie) -> closing ("The choice is made." and
 *   the ending's line) -> scene -> summary -> Game stats.
 */

export const OUTCOME_COPY = {
  winScene: "Chapter cleared.",
  winChapter1:
    "The roads are open. On the far hill, a fire burns in the old keep, where no one has lived for forty years.",
  /** The C4 chapter 3 end (Q-C4-01), the words of `chapter-win.03~vo-01` (C4/08 EV-01). */
  winChapter3: "The gate is open and the last stand held. The Warden's door is open, for now.",
  winFinaleShattered: "The shard shatters. The Tower's call goes quiet, and the roads are yours.",
  winFinaleHolds:
    "You swear his oath and take up his watch. The Tower called to him once. It will call to you.",
  lossSkulls:
    "The last skull falls. The Tower's shadow covers the land, and the roads are his for good.",
  lossCorruption:
    "One of you hears the Tower call, and goes to it. Without them, the hunt is over.",
  lossBuildings:
    "Four strongholds have fallen. There is nowhere left to hold, and his raiders own the land.",
  /** A total fall in the Tower (DEC-956). Loremaster's words, accepted by Bob 2026-12-05 (#898). */
  lossTower: "The Tower keeps you. No one comes down the stairs, and the roads are his for good.",
  /** C5/09 Copy `tie.again`: after a second tie, before `board.decided`. It names no result. */
  tieAgain: "Tied again. The draw decides.",
  /** C5/09 Copy `board.decided`. */
  decided: "The choice is made.",
  tickAuto: "Moves on by itself.",
  /** The skulls are left out when the app does not know how many stand on the Board (DEC-1003). */
  summary: (days: number, questsDone: number, skullsOnBoard: number | null) =>
    `${days} days. ${questsDone} quests done.${
      skullsOnBoard === null ? "" : ` ${skullsOnBoard} skulls on the board.`
    }`,
} as const;

/** The two finale closing lines (DEC-663, DEC-664), matched to pack.yaml's `endings.win`. */
export const FINALE_WIN_LINES: readonly WinLineRow[] = [
  { id: "win-break", when: { type: "flag", flag: "seal-broken", value: true } },
  { id: "win-oath", when: { type: "flag", flag: "oath-sworn", value: true } },
];

const FINALE_TEXT_BY_ID: Record<string, string> = {
  "win-break": OUTCOME_COPY.winFinaleShattered,
  "win-oath": OUTCOME_COPY.winFinaleHolds,
};

const LOSS_TEXT_BY_WAY: Record<LossWay, string> = {
  skulls: OUTCOME_COPY.lossSkulls,
  corruption: OUTCOME_COPY.lossCorruption,
  buildings: OUTCOME_COPY.lossBuildings,
  tower: OUTCOME_COPY.lossTower,
};

export type OutcomeStage = "drawn" | "scene" | "closing" | "summary";

export type OutcomeClosing = { id: string; text: string };

/** The closing line of one of the finale's two endings. */
export const isFinaleClosing = (closing: OutcomeClosing | null): boolean =>
  closing !== null && FINALE_WIN_LINES.some((line) => line.id === closing.id);

export type OutcomeSummaryCounts = {
  days: number;
  questsDone: number;
  /** Null: not known, because the table placed them and reported nothing (DEC-1003). */
  skullsOnBoard: number | null;
};

export type OutcomeSnapshot = {
  stage: OutcomeStage;
  end: GameEnd;
  closing: OutcomeClosing | null;
  summary: OutcomeSummaryCounts;
  lineId: string | null;
  /** The line's clip is packed: the board plays it and reports its end. */
  clip: boolean;
};

export type OutcomeView = {
  stage: OutcomeStage;
  outcome: "won" | "lost";
  reason: LossWay | null;
  sceneId: string;
  caption: string | null;
  closingId: string | null;
  summary: string | null;
  /** CUE-003 plays once with the loss scene; null on win and summary (EV-07). */
  cue: "CUE-003" | null;
  tick: string;
  holdMs: number;
  lineId: string | null;
  clip: boolean;
  /** The line above the caption: `board.decided` over a finale ending's line (C5/09). */
  lead?: string | null;
  /** How many of the iPad tick's three dots are filled. */
  dots?: number;
};

/** A finale shows its line before its scene, so its two beats share the second dot. */
const dotsFor = (stage: OutcomeStage, closing: OutcomeClosing | null): number =>
  stage === "summary" ? 3 : stage === "closing" || isFinaleClosing(closing) ? 2 : 1;

/**
 * Picks the win closing line (Q-C3-23, Q-C4-01, DEC-663, DEC-664).
 * A C3 chapter 1 win always plays `win.chapter-1` and never a finale line (EV-05).
 * A finale win picks by flag through `pickWinLine` (DEC-664), returning null when no flag matches.
 */
export const resolveOutcomeClosing = (
  end: GameEnd,
  context: { c3Chapter1: boolean; flags: ReadonlySet<string> },
): OutcomeClosing | null => {
  if (end.outcome !== "won") return null;
  if (end.end === "chapter_3") return { id: "win-chapter-3", text: OUTCOME_COPY.winChapter3 };
  if (context.c3Chapter1) return { id: "win-chapter-1", text: OUTCOME_COPY.winChapter1 };
  const picked = pickWinLine(FINALE_WIN_LINES, context.flags);
  if (!picked) return null;
  const text = FINALE_TEXT_BY_ID[picked];
  return text ? { id: picked, text } : null;
};

/** Builds the board and iPad view for the current outcome beat (SCR-018, UI-046). */
export const buildOutcomeView = (snapshot: OutcomeSnapshot): OutcomeView => {
  const { stage, end, closing, summary, lineId, clip } = snapshot;
  const lost = end.outcome === "lost";
  const reason: LossWay | null = lost ? (end.reason ?? "skulls") : null;
  const caption =
    stage === "summary"
      ? null
      : stage === "drawn"
        ? OUTCOME_COPY.tieAgain
        : stage === "closing"
          ? (closing?.text ?? null)
          : lost
            ? LOSS_TEXT_BY_WAY[reason ?? "skulls"]
            : OUTCOME_COPY.winScene;
  return {
    lead: stage === "closing" && isFinaleClosing(closing) ? OUTCOME_COPY.decided : null,
    dots: dotsFor(stage, closing),
    stage,
    outcome: end.outcome,
    reason,
    sceneId: end.sceneId,
    caption,
    closingId: stage === "closing" ? (closing?.id ?? null) : null,
    summary:
      stage === "summary"
        ? OUTCOME_COPY.summary(summary.days, summary.questsDone, summary.skullsOnBoard)
        : null,
    cue: stage === "scene" && lost ? "CUE-003" : null,
    tick: OUTCOME_COPY.tickAuto,
    holdMs: AUTO_ADVANCE_MS,
    lineId,
    clip,
  };
};
