import { AUTO_ADVANCE_MS } from "../../protocols/v2/views.ts";
import type { KingdomId } from "../loops/chapter/board.ts";
import { isFinale, tryChapters } from "../loops/chapter/chapters.ts";
import { tableDonePromptId, tableSealOpenPromptId } from "../loops/chapter/loop.ts";
import type { PlayState } from "../loops/chapter/playState.ts";
import { parseFellPrompt } from "../loops/day/skull.ts";

/*
 * C3/15 (UI-020, UI-044, PT-21): the chapter card, the stamped won card, the close Scroll, the
 * seal's Reveal and Set the table. The words are the brief's Copy table (Loremaster 2026-11-12,
 * rows 19-24 2026-11-18). The board and the iPad get the same words from here.
 */

/** Copy `chapter.N.name` and `chapter.N.goal`, by the story pack's chapter id. */
export const CHAPTER_COPY: Record<string, { name: string; goal: string }> = {
  "the-roads": {
    name: "The Roads",
    goal: "Hear the herald in Greyford. Then open the forest road.",
  },
  "the-keep": {
    name: "The Keep",
    goal: "Go down into the barrow under the old keep. Find the shrine on the road beside it.",
  },
  "the-tower": {
    name: "The Tower",
    goal: "Open the sealed gate on the Tower road. Break his guard on the Grass Sea. Then climb.",
  },
};

/** The close line Bob approved 2026-10-31 (`chapter.close-scroll`); only chapter 1 has one. */
export const CLOSE_COPY: Record<string, string> = {
  "the-roads": "The roads are quiet again.",
};

/** Quest token names for `table.row.tokens` (EV-07, EV-17). */
export const QUEST_TOKEN_NAMES: Record<string, string> = {
  barrow: "The Barrow",
  shrine: "The Shrine",
};

export const CHAPTER_COPY_LINES = {
  label: (n: number) => `Chapter ${n}`,
  tickAuto: "Moves on by itself.",
  stampWon: "Cleared",
  sealBoon: (boon: string) => `Its glyph lends you strength: ${boon}.`,
  tableTitle: "Set the table",
  tableTokens: (quests: string[]) => `Quest tokens: ${quests.join(", ")}`,
  tableSkulls: "Freed skulls",
  tableDone: "Done",
  /** The iPad's card on a game's last seal break (C4/08 EV-07). */
  finalSeal: (name: string) => `${name} breaks`,
  /** C4/13 Copy `board.won` and `board.skulls`: the board's lines around a live seal break. */
  sealBreaks: "The chapter is won. A seal breaks.",
  skullsFreed:
    "Put each skull that fell out of the Tower on a building in the kingdom where it landed.",
} as const;

/** The help screen of the live seal break (C4/13 Copy `help.seal-break-live`). */
export const SEAL_BREAK_HELP_SCREEN = "seal-break-live";

export type ChapterBeatStage = "card" | "stamp" | "close" | "reveal" | "table" | "seal";

export type ChapterTableRowView = { id: "seal" | "skulls" | "tokens"; label: string };

export type ChapterBeatView = {
  stage: ChapterBeatStage;
  chapter: number;
  chapterId: string;
  label: string;
  /** Null when the story's Copy table has no name for this chapter. */
  name: string | null;
  goal: string | null;
  /** The stamp on the won card, on the stamp and close beats. */
  stamp: string | null;
  /** The close Scroll's line, on the close beat only. */
  close: string | null;
  /** The cue that plays with this beat: CUE-004 with the card, CUE-005 with the stamp. */
  cue: "CUE-004" | "CUE-005" | null;
  /** The auto-advance line on a beat with no Next; null on Set the table and the last seal break. */
  tick: string | null;
  holdMs: number;
  /**
   * The line the board plays. Its audio end ends an auto-advance beat; on the last seal break it
   * ends nothing. Null with no line to play (the 4 s timer).
   */
  lineId: string | null;
  /**
   * The lit seal, on the Reveal and on a game's last seal break. `boon` is null on the last break,
   * which reveals no glyph (C4/08 EV-07), and `heading` (the iPad's card) is set only there. `line`
   * is the seal line's words; `clip` says the board has its audio.
   */
  seal: {
    name: string;
    glyph: string;
    boon: string | null;
    heading: string | null;
    line: string | null;
    clip: boolean;
  } | null;
  /** C4/13 `board.won`, on the close Scroll when a seal breaks next. */
  note: string | null;
  table: {
    title: string;
    rows: ChapterTableRowView[];
    done: string;
    promptId: string;
    /** The seal row's host-kept tick; null with no seal row (C4/13 EV-05, EV-23). */
    sealTick: { promptId: string; ticked: boolean } | null;
  } | null;
};

/** True while the beat is part of a live seal break, whose help it shows (C4/13 EV-08). */
export const isSealBreakBeat = (beat: ChapterBeatView): boolean =>
  beat.note !== null || beat.seal !== null || Boolean(beat.table?.sealTick);

/** The board's line while freed skulls wait to be placed, else null (C4/13 `board.skulls`). */
export const freedSkullsLine = (
  play: PlayState | null | undefined,
  topLoopId: string | undefined,
): string | null => {
  if (!play || topLoopId !== "chapter") return null;
  const store = tryChapters(play);
  return store?.stage === "place" && store.placing ? CHAPTER_COPY_LINES.skullsFreed : null;
};

/** The iPad's "A building fell" list: a kingdom, then its buildings (DEC-1003). */
export type FallenPick = {
  kingdoms: Array<{
    id: KingdomId;
    label: string;
    /** `promptId` null: the building has already fallen, so it cannot fall again. */
    buildings: Array<{ name: string; promptId: string | null }>;
  }>;
};

export const buildingTitle = (building: string): string =>
  building.charAt(0).toUpperCase() + building.slice(1);

/** "Bazaar in Brynthia (E)". A space without a building keeps its own name. */
export const buildingInKingdom = (
  board: PlayState["content"]["board"],
  spaceId: string,
): string => {
  const space = board.spaceById.get(spaceId);
  if (!space?.building) return space?.name ?? spaceId;
  const kingdom = board.kingdoms.find((row) => row.id === space.kingdom)?.label;
  const building = buildingTitle(space.building);
  return kingdom ? `${building} in ${kingdom}` : building;
};

/** The list while the table can report a fallen building. `offered` holds the open `record` prompts. */
export const fallenPick = (
  play: PlayState | null | undefined,
  offered: readonly string[],
): FallenPick | null => {
  const open = new Map(
    offered.flatMap((id) => {
      const press = parseFellPrompt(id);
      return press ? [[press.spaceId, id] as const] : [];
    }),
  );
  if (!play || open.size === 0) return null;
  const { board } = play.content;
  return {
    kingdoms: board.kingdoms.map((kingdom) => ({
      id: kingdom.id,
      label: kingdom.label,
      buildings: board.spaces
        .filter((space) => space.kingdom === kingdom.id && space.building)
        .map((space) => ({
          name: space.building ? buildingTitle(space.building) : space.name,
          promptId: open.get(space.id) ?? null,
        })),
    })),
  };
};

const questName = (id: string): string => QUEST_TOKEN_NAMES[id] ?? id;

/** The chapter beat on screen now, or null on the days (or with no chapter plan). */
export const buildChapterBeat = (
  play: PlayState | null | undefined,
  topLoopId: string | undefined,
  towerLinked: boolean,
): ChapterBeatView | null => {
  if (!play || topLoopId !== "chapter") return null;
  const store = tryChapters(play);
  const stage = store?.stage;
  if (!store || stage === undefined || stage === "place" || stage === "days") return null;
  const chapter = store.current;
  const def = store.plan.chapters.find((row) => row.index === chapter);
  if (!def) return null;
  const copy = CHAPTER_COPY[def.id];
  const auto = stage !== "table" && stage !== "seal";
  const seal = stage === "reveal" || stage === "seal" ? (store.pending?.seal ?? null) : null;
  // The last seal break has no wait: the board plays the seal's packed clip, if it has one.
  const spoken =
    seal?.line !== undefined && play.content.narration?.clips.includes(seal.line)
      ? seal.line
      : null;
  const lineId = auto ? (store.wait?.lineId ?? null) : stage === "seal" ? spoken : null;
  // A seal breaks after this Scroll: the chapter closes with the tower, and a seal is still whole.
  const breaksNext =
    stage === "close" &&
    towerLinked &&
    !isFinale(store, chapter) &&
    store.plan.seals.some((row) => !store.brokenSeals.includes(row.id));
  const rows = store.table
    ? ([
        ...(store.table.seal ? [{ id: "seal", label: store.table.seal.name }] : []),
        ...(store.table.skulls ? [{ id: "skulls", label: CHAPTER_COPY_LINES.tableSkulls }] : []),
        {
          id: "tokens",
          label: CHAPTER_COPY_LINES.tableTokens(store.table.quests.map(questName)),
        },
      ] as ChapterTableRowView[])
    : [];
  return {
    stage,
    chapter,
    chapterId: def.id,
    label: CHAPTER_COPY_LINES.label(chapter),
    name: copy?.name ?? null,
    goal: copy?.goal ?? null,
    stamp: stage === "stamp" || stage === "close" ? CHAPTER_COPY_LINES.stampWon : null,
    close: stage === "close" ? (CLOSE_COPY[def.id] ?? null) : null,
    cue: stage === "card" ? "CUE-004" : stage === "stamp" ? "CUE-005" : null,
    tick: auto ? CHAPTER_COPY_LINES.tickAuto : null,
    holdMs: AUTO_ADVANCE_MS,
    lineId,
    seal: seal
      ? {
          name: seal.name,
          glyph: seal.glyph,
          boon: stage === "reveal" ? CHAPTER_COPY_LINES.sealBoon(seal.boon) : null,
          heading: stage === "seal" ? CHAPTER_COPY_LINES.finalSeal(seal.name) : null,
          line: seal.caption ?? null,
          clip: seal.line !== undefined && lineId === seal.line,
        }
      : null,
    note: breaksNext ? CHAPTER_COPY_LINES.sealBreaks : null,
    table:
      stage === "table" && store.table
        ? {
            title: CHAPTER_COPY_LINES.tableTitle,
            rows,
            done: CHAPTER_COPY_LINES.tableDone,
            promptId: tableDonePromptId(chapter),
            sealTick: store.table.seal
              ? {
                  promptId: tableSealOpenPromptId(chapter, store.table.sealTicked === true),
                  ticked: store.table.sealTicked === true,
                }
              : null,
          }
        : null,
  };
};
