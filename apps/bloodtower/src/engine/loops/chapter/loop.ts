import { AUTO_ADVANCE_MS } from "../../../protocols/v2/views.ts";
import type { LoopDefinition } from "../../loop/types.ts";
import { type DayLoss, ensureClock, isGameLost, noteNode } from "../day/clock.ts";
import type { DayResult } from "../day/loop.ts";
import {
  applyFellPress,
  applySkullRecord,
  offerFallen,
  offerSkullPlacement,
  parseFellPrompt,
  parseSkullRecordPrompt,
  recordsLandings,
  skullsMayBeInside,
  stopRecording,
} from "../day/skull.ts";
import { ensureQuests } from "../quest/store.ts";
import { recordOffer, requestCheckpoint, shellState } from "../session/shellRef.ts";
import { towerTriggerFired } from "../tower/unlock.ts";
import {
  type ChapterEvent,
  type ChapterStage,
  type ChapterStore,
  chapterDef,
  ensureChapters,
  isFinale,
  type SealDef,
  tryChapters,
} from "./chapters.ts";
import {
  markerBody,
  nextPlayRng,
  type PlayState,
  playState,
  TEST_CHAPTER_LINE,
  TEST_SEALS,
} from "./playState.ts";
import { chapterGoalDone } from "./route.ts";

export type ChapterPhase = ChapterStage | "done";

export type ChapterLocal = {
  awaitingDayResult: boolean;
  lastFinishedDay: number;
  /** The chapter this frame runs; 0 for a game with no chapter plan. */
  chapter: number;
  phase: ChapterPhase;
  /** Continue resumed this chapter: enter and start were skipped (DEC-675). */
  resumed: boolean;
  outcome: ChapterOutcome | null;
  awaitingPress: boolean;
};

export type ChapterOutcome = {
  kind: "won" | "lost";
  reason?: Extract<DayLoss, { lost: true }>["reason"];
};

export type ChapterResult = {
  chapterId: string;
  chapter?: number;
  outcome?: "won" | "lost";
  reason?: Extract<DayLoss, { lost: true }>["reason"];
  /** Won and last: the game ends (C3 chapter 1, or the finale). */
  last?: boolean;
  /** Set when the C4 switch ended the game at chapter 3 (Q-C4-01): the record's `end`. */
  end?: "chapter_3";
};

/**
 * Set the table's one Done (PT-21, DEC-929): `table-done--<chapter>`, action `done`. It is never
 * gated on a row (EV-24).
 */
export const tableDonePromptId = (chapter: number): string => `table-done--${chapter}`;
export const TABLE_DONE_ACTION = "done";

/**
 * The seal row's tick, `table-seal--<chapter>`, action `tick`. Unlike the other rows it is kept by
 * the host, so it survives a restart (C4/13 EV-23); Done then records the tower's seal (EV-05).
 */
export const tableSealPromptId = (chapter: number): string => `table-seal--${chapter}`;
/**
 * The ticked row's own press, which takes the tick off. Ticking and unticking are two prompts, so
 * two iPads sending the same one never cancel each other.
 */
export const tableSealUntickPromptId = (chapter: number): string =>
  `${tableSealPromptId(chapter)}--untick`;
export const TABLE_SEAL_ACTION = "tick";

/** The seal row's open press: the tick while it is clear, the untick once ticked. */
export const tableSealOpenPromptId = (chapter: number, ticked: boolean): string =>
  ticked ? tableSealUntickPromptId(chapter) : tableSealPromptId(chapter);

/**
 * The one Continue of a game's last seal break, `seal-continue--<chapter>` (C4/08 EV-07). The break
 * waits for it, never on a timer; the press records the tower's seal itself.
 */
export const sealContinuePromptId = (chapter: number): string => `seal-continue--${chapter}`;
export const SEAL_CONTINUE_ACTION = "continue";

/** Done, once the skulls a broken seal let out are on the Board (DEC-1003). Action `continue`. */
export const sealSkullsPromptId = (chapter: number): string => `seal-skulls--${chapter}`;

const parseTablePress = (
  promptId: string,
): { chapter: number; seal: boolean; untick: boolean } | null => {
  const match = /^table-(done|seal)--(\d+)(--untick)?$/.exec(promptId);
  if (!match || (match[3] && match[1] !== "seal")) return null;
  return { chapter: Number(match[2]), seal: match[1] === "seal", untick: Boolean(match[3]) };
};

/** TEST ONLY: the three locked seals (`~test-seals`), for a story that declares none. */
const TEST_SEAL_DEFS: SealDef[] = [
  {
    id: "road-seal",
    name: "The Road Seal",
    glyph: "road",
    boon: "+1 move on the next day",
    moves: 1,
  },
  {
    id: "keep-seal",
    name: "The Keep Seal",
    glyph: "keep",
    boon: "+1 move on the next day",
    moves: 1,
  },
  {
    id: "warden-seal",
    name: "The Warden's Seal",
    glyph: "warden",
    boon: "+1 move on the next day",
    moves: 1,
  },
];

const blankLocal = (): ChapterLocal => ({
  awaitingDayResult: false,
  lastFinishedDay: 0,
  chapter: 0,
  phase: "days",
  resumed: false,
  outcome: null,
  awaitingPress: false,
});

const note = (store: ChapterStore, node: string): void => {
  store.nodes.push(node);
};

const logEvent = (store: ChapterStore, event: ChapterEvent["event"], chapter: number): void => {
  if (!store.events) store.events = [];
  store.events.push({ event, chapter });
};

/** The checkpoint after each chapter beat, so a restart resumes the same beat (EV-13, EV-23). */
const checkpoint = (play: PlayState): void => {
  const gameId = shellState().activeGameId;
  if (gameId) requestCheckpoint(gameId, play.dayNumber);
};

/** Opens one auto-advance wait (EV-11, EV-12): the host ends it on audio end, or after 4 s. */
const openWait = (store: ChapterStore, stage: ChapterStage, chapter: number): void => {
  const shell = shellState();
  const marked = markerBody(shell.seed, TEST_CHAPTER_LINE, /^[\w.-]*/);
  // The seal beats speak the seal's line (Q-C4-10). Only a packed clip can end the wait.
  const sealLine = stage === "reveal" || stage === "seal" ? store.pending?.seal?.line : undefined;
  const voiced = sealLine && shell.play?.content.narration?.clips.includes(sealLine);
  store.stage = stage;
  store.wait = {
    id: `chapter-${stage}-${chapter}`,
    maxMs: AUTO_ADVANCE_MS,
    lineId: marked || (voiced ? sealLine : null),
  };
  store.waitDone = false;
};

const goTo = (store: ChapterStore, stage: ChapterStage): void => {
  store.stage = stage;
  store.wait = null;
  store.waitDone = false;
};

/** MEC-033 enter: the challenge step, the board bounds, the quest tokens (DEC-133, 134, 146). */
const enterChapter = (play: PlayState, store: ChapterStore, chapter: number): void => {
  const def = chapterDef(store, chapter);
  note(store, `enter:${chapter}`);
  note(store, "challenge-step");
  store.entered.push(chapter);
  const bounds = new Set<string>();
  for (const c of store.plan.chapters) {
    if (c.index <= chapter) for (const k of c.kingdoms) bounds.add(k);
  }
  store.bounds = [...bounds] as ChapterStore["bounds"];
  // DEC-185: the foe level steps up each chapter.
  store.foeLevel = store.plan.foeLevel.chapter1 + (chapter - 1) * store.plan.foeLevel.perChapter;
  // #675: a foe a retreat or fall left standing belongs to the chapter it was fought in; the board
  // is set again for the next one (Set the table) and its foes start at the new level.
  if (play.standingFoes?.length) play.standingFoes = [];
  const quests = ensureQuests(play);
  for (const quest of def.quests) {
    store.tokens[quest.spaceId] = quest.id;
    quests.bySpace[quest.spaceId] = quest.id;
  }
};

/**
 * MEC-033 start: the cue, the narration hook and the chapter card, once each, in order. CUE-004
 * plays with the card (C3/15 EV-06); the card then waits like any Next-only step (EV-11).
 */
const startChapter = (play: PlayState, store: ChapterStore, chapter: number): void => {
  const def = chapterDef(store, chapter);
  const quests = ensureQuests(play);
  const done = def.quests.filter((q) => quests.done.includes(q.id)).length;
  note(store, `start:${chapter}`);
  store.outputs.push({ kind: "cue", chapter, cue: "CUE-004" });
  note(store, `cue:CUE-004:${chapter}`);
  store.outputs.push({ kind: "narration", chapter, copy: `[COPY: chapter-${chapter}-start]` });
  store.outputs.push({
    kind: "card",
    chapter,
    questsDone: done,
    questsTotal: def.quests.length,
    kingdoms: [...store.bounds],
  });
  openWait(store, "card", chapter);
  note(store, `card:${chapter}`);
  logEvent(store, "chapter.card", chapter);
  checkpoint(play);
};

/** DEC-967: the chapter's required quests are done; a story with a route skips its detours. */
const questsAllDone = (play: PlayState, store: ChapterStore, chapter: number): boolean =>
  chapterGoalDone(play, store, chapter);

/**
 * MEC-033 close, with the tower: the chapter's seal breaks (seal N at chapter N, else the first
 * still whole). With `consequences`, its glyph's boon takes effect and the table places the skulls
 * that fall out (DEC-303, DEC-409, PT-21). They left the reserve when they went in, so it does not
 * change, and nobody says how many there were (DEC-1003). The last break of a game that ends at chapter 3 has
 * neither (C4/08 EV-07).
 */
const breakSeal = (
  play: PlayState,
  store: ChapterStore,
  seed: string,
  chapter: number,
  consequences: boolean,
): SealDef | null => {
  const clock = ensureClock(play);
  const seals =
    store.plan.seals.length === 0 && seed.includes(TEST_SEALS) ? TEST_SEAL_DEFS : store.plan.seals;
  const whole = (row: SealDef | undefined): row is SealDef =>
    row !== undefined && !store.brokenSeals.includes(row.id);
  const own = seals[chapter - 1];
  const found = whole(own) ? own : seals.find(whole);
  if (!found) return null;
  const seal = { ...found, number: seals.indexOf(found) + 1 };
  note(store, "seal-break");
  store.brokenSeals.push(seal.id);
  if (!consequences) return seal;
  store.boons.push(seal.boon);
  store.rollBonus = (store.rollBonus ?? 0) + (seal.moves ?? 0);
  if (!recordsLandings()) {
    store.placing = skullsMayBeInside(play);
    if (store.placing) {
      stopRecording(play);
      // The TV names the buildings this break fells, not last night's.
      clock.nightFallen = [];
    }
    return seal;
  }
  const min = Math.min(store.plan.sealBreakMin, clock.held);
  const freed = nextPlayRng(seed, play).int(min, clock.held);
  // A held skull already left the supply; placing it again must not spend it twice.
  clock.held -= freed;
  clock.supply += freed;
  store.skullsToPlace = freed;
  return seal;
};

type BodyCtx = { offerPrompt: (promptId: string, actionId: string) => void };
type Step = { local: ChapterLocal; passComplete: boolean };

const waiting = (local: ChapterLocal): Step => ({ local, passComplete: false });

/**
 * MEC-033 .25 to .29: the table puts the freed skulls on the Board, then Done (DEC-1003). It reports
 * only a building that fell. A replay from before #1222 records them one at a time (DEC-409).
 */
const placeStep = (
  local: ChapterLocal,
  store: ChapterStore,
  play: PlayState,
  ctx: BodyCtx,
): Step | null => {
  // DEC-905, DEC-933, DEC-938: a freed skull that lost the game ends the game at once. The skulls
  // left are never asked, and the record names the chapter that closed, not this one.
  const loss = ensureClock(play).outcome;
  if (loss?.lost === true) {
    note(store, "lost");
    const closed = store.pending?.from ?? local.chapter;
    store.pending = null;
    return {
      local: {
        ...local,
        chapter: closed,
        phase: "done",
        awaitingPress: false,
        outcome: { kind: "lost", reason: loss.reason },
      },
      passComplete: true,
    };
  }
  if (!store.placing && store.skullsToPlace < 1) {
    if (store.pending?.toTower) store.towerUnlocked = true;
    store.pending = null;
    goTo(store, "days");
    checkpoint(play);
    return null;
  }
  if (local.awaitingPress) return waiting(local);
  note(store, ".25");
  if (store.placing) {
    offerFallen(play.dayNumber, ctx);
    ctx.offerPrompt(sealSkullsPromptId(local.chapter), "continue");
    recordOffer(sealSkullsPromptId(local.chapter), "continue");
  } else {
    offerSkullPlacement(play.dayNumber, ctx, { stayedInside: false });
  }
  return waiting({ ...local, awaitingPress: true });
};

/** Set the table (PT-21, DEC-929): the next chapter's chores as rows, then one Done (EV-17). */
const showTable = (play: PlayState, store: ChapterStore, chapter: number): void => {
  goTo(store, "table");
  store.table = {
    chapter,
    seal: store.pending?.seal ?? null,
    skulls: store.placing === true || store.skullsToPlace,
    quests: chapterDef(store, chapter).quests.map((q) => q.id),
  };
  note(store, `table.shown:${chapter}`);
  logEvent(store, "table.shown", chapter);
  checkpoint(play);
};

/** The won chapter's close is over: the game ends, or the next chapter's frame takes over. */
const closeChapter = (local: ChapterLocal, store: ChapterStore, play: PlayState): Step => {
  const outcome: ChapterOutcome = { kind: "won" };
  store.wait = null;
  store.waitDone = false;
  // Only the finale ends the game: the Tower won is the one win (MEC-032, C5/04).
  if (isFinale(store, local.chapter)) {
    store.stage = "close";
    return { local: { ...local, phase: "done", outcome }, passComplete: true };
  }
  const shell = shellState();
  let seal: SealDef | null = null;
  if (shell.towerLinked) {
    seal = breakSeal(play, store, shell.seed, local.chapter, true);
  } else {
    // DEC-306: no tower, the seals drop out; no boon, no skulls.
    store.sealsDroppedOut = true;
  }
  store.pending = { from: local.chapter, seal };
  store.current = local.chapter + 1;
  // The next frame's enter sets its card; nothing can save between the two (one step).
  store.stage = "card";
  return { local: { ...local, phase: "done", outcome }, passComplete: true };
};

/** The glyph's Reveal comes right after the seal break, as a story beat (EV-02). */
const openReveal = (
  local: ChapterLocal,
  store: ChapterStore,
  play: PlayState,
  chapter: number,
): Step => {
  openWait(store, "reveal", chapter);
  note(store, `reveal:${chapter}`);
  logEvent(store, "seal.broken", chapter);
  logEvent(store, "glyph.revealed", chapter);
  checkpoint(play);
  return waiting({ ...local, phase: "reveal" });
};

/**
 * The story's trigger has fired (DEC-645): the Tower unlocks. With the finale's quests done and a
 * tower, the chapter's seal breaks live first, and Enter the Tower waits for it (DEC-303, C4/07
 * EV-03). Null when the Tower opened at once.
 */
const unlockTower = (local: ChapterLocal, store: ChapterStore, play: PlayState): Step | null => {
  const shell = shellState();
  if (!shell.towerLinked) {
    store.sealsDroppedOut = true;
    store.towerUnlocked = true;
    return null;
  }
  // A trigger that fired before the finale's quests are done breaks no seal.
  const seal = questsAllDone(play, store, local.chapter)
    ? breakSeal(play, store, shell.seed, local.chapter, true)
    : null;
  if (!seal) {
    store.towerUnlocked = true;
    return null;
  }
  store.pending = { from: local.chapter, seal, toTower: true };
  return openReveal(local, store, play, local.chapter);
};

/** One pass of the chapter's beats before and after its days. Null hands over to the days. */
const beatStep = (
  local: ChapterLocal,
  store: ChapterStore,
  play: PlayState,
  ctx: BodyCtx,
): Step | null => {
  // A save from before #1222 put the freed skulls back in the reserve until each was recorded. They
  // left it when they went into the Tower, so they come out again, once, and the table places them.
  if (store.skullsToPlace > 0 && !recordsLandings()) {
    ensureClock(play).supply -= store.skullsToPlace;
    store.skullsToPlace = 0;
    store.placing = true;
    stopRecording(play);
    local = { ...local, awaitingPress: false };
  }
  const stage = store.stage ?? "days";
  const chapter = local.chapter;
  // The finale is won only by the Tower. A finale on a won beat without that win is a save from
  // under the retired chapter 3 end: it goes back to the finale's days (C5/04 EV-05).
  const wonBeat = stage === "stamp" || stage === "close" || stage === "seal";
  if (wonBeat && isFinale(store, chapter) && !store.towerWon) {
    store.pending = null;
    store.wait = null;
    store.waitDone = false;
    goTo(store, "days");
    checkpoint(play);
    return null;
  }
  if (stage === "seal") {
    // The last break of the game stands until Continue is pressed (C4/08 EV-07).
    if (store.waitDone) {
      store.pending = null;
      return closeChapter(local, store, play);
    }
    if (local.awaitingPress) return waiting({ ...local, phase: "seal" });
    ctx.offerPrompt(sealContinuePromptId(chapter), SEAL_CONTINUE_ACTION);
    recordOffer(sealContinuePromptId(chapter), SEAL_CONTINUE_ACTION);
    return waiting({ ...local, phase: "seal", awaitingPress: true });
  }
  if (stage === "card" || stage === "reveal" || stage === "stamp" || stage === "close") {
    // A save from before the wait opened has none: open it, so the beat still ends (EV-13).
    if (!store.wait) openWait(store, stage, chapter);
    if (!store.waitDone) return waiting({ ...local, phase: stage });
    if (stage === "card") {
      if (!store.pending) {
        goTo(store, "days");
        checkpoint(play);
        return null;
      }
      if (store.pending.seal) {
        // The glyph's Reveal comes right after the seal break, as a story beat (EV-02).
        return openReveal(local, store, play, chapter);
      }
      showTable(play, store, chapter);
      return beatStep({ ...local, phase: "table" }, store, play, ctx);
    }
    if (stage === "reveal") {
      if (store.pending?.toTower) {
        // No next chapter to set up: the freed skulls, then the Tower (DEC-303, C4/07 EV-03).
        goTo(store, "place");
        return beatStep({ ...local, phase: "place" }, store, play, ctx);
      }
      showTable(play, store, chapter);
      return beatStep({ ...local, phase: "table" }, store, play, ctx);
    }
    if (stage === "stamp") {
      openWait(store, "close", chapter);
      note(store, `close:${chapter}`);
      logEvent(store, "scroll.shown", chapter);
      checkpoint(play);
      return waiting({ ...local, phase: "close" });
    }
    return closeChapter(local, store, play);
  }
  if (stage === "table") {
    // Set the table waits for Done and never on a timer (EV-19).
    if (local.awaitingPress) return waiting({ ...local, phase: "table" });
    if (store.table?.seal) {
      const tick = tableSealOpenPromptId(chapter, store.table.sealTicked === true);
      ctx.offerPrompt(tick, TABLE_SEAL_ACTION);
      recordOffer(tick, TABLE_SEAL_ACTION);
    }
    // Done last: it is the one a save names as the open prompt.
    ctx.offerPrompt(tableDonePromptId(chapter), TABLE_DONE_ACTION);
    recordOffer(tableDonePromptId(chapter), TABLE_DONE_ACTION);
    return waiting({ ...local, phase: "table", awaitingPress: true });
  }
  if (stage === "place") return placeStep({ ...local, phase: "place" }, store, play, ctx);
  return null;
};

export const chapterLoop: LoopDefinition<ChapterLocal, ChapterResult> = {
  id: "chapter",
  enter: () => {
    const play = playState();
    const store = tryChapters(play);
    if (!store) return blankLocal();
    const local: ChapterLocal = { ...blankLocal(), chapter: store.current };
    // A host restore keeps its frame, so the flag can still be set when the next chapter's frame
    // opens: only a chapter already entered resumes.
    const resumed = store.resumed && store.entered.includes(store.current);
    store.resumed = false;
    if (resumed) {
      // The saved beat resumes; a chapter card already over does not play again (DEC-675).
      const stage = store.stage ?? "days";
      const won = stage === "stamp" || stage === "close" || stage === "seal";
      return {
        ...local,
        phase: stage,
        resumed: true,
        ...(won ? { outcome: { kind: "won" } } : {}),
      };
    }
    enterChapter(play, store, store.current);
    return { ...local, phase: "card" };
  },
  startPoint: (local) => {
    const play = playState();
    const store = tryChapters(play);
    if (!store || local.resumed) return;
    startChapter(play, store, local.chapter);
  },
  body: (local, ctx) => {
    const play = playState();
    const store = tryChapters(play);

    if (store) {
      const beat = beatStep(local, store, play, ctx);
      if (beat) return beat;
      local = { ...local, phase: "days" };
    }

    if (local.awaitingDayResult) {
      const finished = ctx.getParentResult() as Partial<DayResult> | undefined;
      if (!finished?.dayNumber || finished.dayNumber <= local.lastFinishedDay) {
        return { local, passComplete: false };
      }
      local = { ...local, awaitingDayResult: false, lastFinishedDay: finished.dayNumber };

      if (store) {
        // MEC-033 .11: a loss on the day of a finish is a loss (DEC-086).
        if (finished.lost) {
          note(store, "lost");
          return {
            local: {
              ...local,
              phase: "done",
              outcome: { kind: "lost", reason: finished.lost.reason },
            },
            passComplete: true,
          };
        }
        const finale = isFinale(store, local.chapter);
        // Checked at the end of each day of the finale chapter (DEC-645, DEC-656).
        if (finale && !store.towerUnlocked && towerTriggerFired(play, store, local.chapter)) {
          const beat = unlockTower(local, store, play);
          if (beat) return beat;
        }
        const won = finale ? store.towerWon : questsAllDone(play, store, local.chapter);
        if (won) {
          note(store, "won");
          // UI-020 stamped won, with CUE-005 (EV-05, EV-06); then the close Scroll.
          openWait(store, "stamp", local.chapter);
          store.outputs.push({ kind: "cue", chapter: local.chapter, cue: "CUE-005" });
          note(store, `cue:CUE-005:${local.chapter}`);
          note(store, `stamp:${local.chapter}`);
          logEvent(store, "chapter.stamp", local.chapter);
          checkpoint(play);
          return waiting({ ...local, phase: "stamp", outcome: { kind: "won" } });
        }
      }
    }

    play.childInput = null;
    ctx.startChild("day");
    return { local: { ...local, awaitingDayResult: true }, passComplete: false };
  },
  exit: (local) => {
    const store = tryChapters(playState());
    return store ? local.phase === "done" : false;
  },
  resultUp: (local) => {
    const play = playState();
    const store = tryChapters(play);
    if (!store) return { chapterId: "proving-grounds" };
    const def = chapterDef(store, local.chapter);
    const won = local.outcome?.kind === "won";
    const result: ChapterResult = {
      chapterId: def.id,
      chapter: local.chapter,
      outcome: local.outcome?.kind ?? "lost",
      last: won && isFinale(store, local.chapter),
    };
    if (local.outcome?.reason) result.reason = local.outcome.reason;
    return result;
  },
};

/**
 * A chapter press (routed by the press router with the chapter frame's local): Set the table's
 * Done (PT-21), or the freed skulls placed (MEC-033 .25 to .29). Returns the new local.
 */
export const handleChapterPress = (
  local: ChapterLocal,
  promptId: string,
  actionId = "record",
): ChapterLocal => {
  const play = playState();
  const store = ensureChapters(play);
  if (promptId === sealContinuePromptId(local.chapter)) {
    // A late or repeated press changes nothing. `waitDone` marks the break as over.
    if (actionId !== SEAL_CONTINUE_ACTION || store.stage !== "seal" || store.waitDone) return local;
    const number = store.pending?.seal?.number;
    if (number !== undefined) store.sealBroken = [...(store.sealBroken ?? []), number];
    store.waitDone = true;
    return { ...local, awaitingPress: false };
  }
  const tableFor = parseTablePress(promptId);
  if (tableFor !== null) {
    // One Done ends the step; a late or repeated press changes nothing (EV-17, EV-24).
    if (
      actionId !== (tableFor.seal ? TABLE_SEAL_ACTION : TABLE_DONE_ACTION) ||
      store.stage !== "table" ||
      !store.table ||
      tableFor.chapter !== local.chapter
    ) {
      return local;
    }
    if (tableFor.seal) {
      if (!store.table.seal) return local;
      store.table.sealTicked = !tableFor.untick;
      checkpoint(play);
      return { ...local, awaitingPress: false };
    }
    note(store, `table.done:${local.chapter}`);
    logEvent(store, "table.done", local.chapter);
    const number = store.table.seal?.number;
    if (store.table.sealTicked && number !== undefined) {
      store.sealBroken = [...(store.sealBroken ?? []), number];
    }
    store.table = null;
    if (store.placing || store.skullsToPlace > 0) {
      goTo(store, "place");
    } else {
      store.pending = null;
      goTo(store, "days");
    }
    checkpoint(play);
    return { ...local, awaitingPress: false };
  }
  if (store.stage === "place" && store.placing) {
    if (actionId === "continue" && promptId === sealSkullsPromptId(local.chapter)) {
      store.placing = false;
      logEvent(store, "skulls.placed", local.chapter);
      noteNode(play, ".29");
      note(store, ".29");
      return { ...local, awaitingPress: false };
    }
    if (actionId === "record" && parseFellPrompt(promptId) && applyFellPress(promptId)) {
      checkpoint(play);
      return { ...local, awaitingPress: false };
    }
    return local;
  }
  const record = parseSkullRecordPrompt(promptId);
  if (local.phase !== "place" || !record) return local;
  // A freed skull after the loss is never asked for; a late press changes nothing (DEC-905).
  if (isGameLost(play)) return local;
  if (!applySkullRecord(record.day, record.target)) return local;
  store.skullsToPlace -= 1;
  if (store.skullsToPlace === 0) logEvent(store, "skulls.placed", local.chapter);
  noteNode(play, ".29");
  note(store, ".29");
  return { ...local, awaitingPress: false };
};
