import { afterEach, describe, expect, it } from "vitest";
import type { EngineEffect } from "../../effects.ts";
import {
  advanceLoops,
  emptyLoopRuntime,
  type LoopRuntimeState,
  startRootLoop,
} from "../../loop/runtime.ts";
import type { LoopDefinition, LoopRegistry } from "../../loop/types.ts";
import { checkChapter, ensureClock, markQuestWon, setBuildingSkulls } from "../day/clock.ts";
import type { DayResult } from "../day/loop.ts";
import { type SplitMoveShift, setDayMoves, splitShiftOf } from "../day/roll.ts";
import { skullRecordPromptId } from "../day/skull.ts";
import { openMenu } from "../encounter/picks.ts";
import { groupTurnLoop } from "../group-turn/loop.ts";
import { openQuestAt } from "../quest/quest.ts";
import { ensureQuests } from "../quest/store.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { bindShellState, clearShellState } from "../session/shellRef.ts";
import { initialShellState } from "../session/state.ts";
import { towerOpenAt } from "../tower/unlock.ts";
import {
  type ChapterPlan,
  configureChapters,
  ensureChapters,
  restoreChapters,
  snapshotChapters,
} from "./chapters.ts";
import {
  type ChapterLocal,
  type ChapterResult,
  chapterLoop,
  handleChapterPress,
  TABLE_DONE_ACTION,
  TABLE_SEAL_ACTION,
  tableDonePromptId,
  tableSealPromptId,
  tableSealUntickPromptId,
} from "./loop.ts";
import { initPlayState, type PlayState } from "./playState.ts";
import { passChapterBeats } from "./testBeats.ts";

const spaceIn = (kingdom: string, n: number): string => {
  const rows = PROVING_GROUNDS_PLAY.board.spaces.filter((s) => s.kingdom === kingdom && s.building);
  const row = rows[n];
  if (!row) throw new Error(`no building ${n} in ${kingdom}`);
  return row.id;
};

const PLAN: ChapterPlan = {
  sealBreakMin: 2,
  foeLevel: { chapter1: 1, perChapter: 1 },
  seals: [
    { id: "seal-a", name: "Seal A", glyph: "glyph-a", boon: "boon-a" },
    { id: "seal-b", name: "Seal B", glyph: "glyph-b", boon: "boon-b" },
    { id: "seal-c", name: "Seal C", glyph: "glyph-c", boon: "boon-c" },
  ],
  chapters: [
    {
      id: "ch-1",
      index: 1,
      kingdoms: ["N"],
      quests: [
        { id: "herald", spaceId: spaceIn("N", 0) },
        { id: "ambush", spaceId: spaceIn("N", 1) },
      ],
    },
    { id: "ch-2", index: 2, kingdoms: ["E"], quests: [{ id: "c2-a", spaceId: spaceIn("E", 0) }] },
    {
      id: "ch-3",
      index: 3,
      kingdoms: ["S", "W"],
      quests: [
        { id: "lock", spaceId: spaceIn("S", 0) },
        { id: "last-stand", spaceId: spaceIn("W", 0) },
      ],
    },
  ],
};

/** Quests the stand-in day finishes, per day number. Past the script the day waits on a prompt. */
type DayScript = { done?: string[]; supply?: number };
let script: Record<number, DayScript> = {};

/*
 * A stand-in for the day loop: it marks quests and sets the supply from the script, then asks the
 * real clock check for the result, as the real day does at MEC-033 .11.
 */
const standInDay: LoopDefinition<{ n: number }, DayResult> = {
  id: "day",
  enter: () => {
    const play = playHolder.current;
    play.dayNumber += 1;
    return { n: play.dayNumber };
  },
  body: (local, ctx) => {
    const play = playHolder.current;
    const step = script[local.n];
    if (!step) {
      ctx.offerPrompt(`day-${local.n}-wait`, "continue");
      return { local, passComplete: false };
    }
    for (const id of step.done ?? []) {
      ensureQuests(play).done.push(id);
      markQuestWon(play);
    }
    const clock = ensureClock(play);
    if (step.supply !== undefined) clock.supply = step.supply;
    clock.outcome = checkChapter(clock);
    return { local, passComplete: true };
  },
  exit: () => true,
  resultUp: () => {
    const play = playHolder.current;
    const outcome = ensureClock(play).outcome;
    return {
      dayNumber: play.dayNumber,
      lost: outcome?.lost ? { reason: outcome.reason } : null,
    };
  },
};

const playHolder: { current: PlayState } = { current: undefined as unknown as PlayState };

const registry: LoopRegistry = {
  chapter: chapterLoop as LoopRegistry[string],
  day: standInDay as LoopRegistry[string],
};

type Run = {
  play: PlayState;
  runtime: LoopRuntimeState;
  effects: EngineEffect[];
  seed: string;
};

/**
 * `towerWon` plays a one-chapter game whose Tower is already won: chapter 1 is then the finale
 * and ends the game won (C5/04). Without it the plan has three chapters and chapter 3 is the finale.
 */
const setup = (options: { tower: boolean; startChapter?: number; towerWon?: boolean }): Run => {
  script = {};
  const seed = "chapter-test";
  const shell = initialShellState({ sessionId: "t", seed });
  shell.towerLinked = options.tower;
  const play = initPlayState(seed, PROVING_GROUNDS_PLAY);
  shell.play = play;
  playHolder.current = play;
  bindShellState(shell);
  const store = configureChapters(
    play,
    options.towerWon ? { ...PLAN, chapters: PLAN.chapters.slice(0, 1) } : PLAN,
    { startChapter: options.startChapter ?? 1 },
  );
  if (options.towerWon) {
    store.towerUnlocked = true;
    store.towerWon = true;
  }
  expect(store.current).toBe(options.startChapter ?? 1);
  return { play, runtime: emptyLoopRuntime(), effects: [], seed };
};

const advance = (run: Run): void => advanceLoops(registry, run.seed, 0, run.runtime, run.effects);

/** Runs the loops on, ending each chapter beat as the host does (C3/15). */
const resume = (run: Run, options: { stopAtTable?: boolean } = {}): void => {
  advance(run);
  passChapterBeats(run.runtime, run.play, () => advance(run), options);
};

const start = (run: Run, options: { stopAtTable?: boolean } = {}): void => {
  startRootLoop(registry, run.seed, 0, run.runtime, run.effects, "chapter");
  passChapterBeats(run.runtime, run.play, () => advance(run), options);
};

/** The next chapter's frame on the same game, as the game loop opens it after a won chapter. */
const nextChapter = (run: Run, options: { stopAtTable?: boolean } = {}): Run => {
  const next: Run = { ...run, runtime: emptyLoopRuntime(), effects: [] };
  start(next, options);
  return next;
};

/** Set the table's Done, pressed on the chapter frame (PT-21). */
const pressTableDone = (run: Run): void => {
  const frame = chapterFrame(run);
  if (!frame) throw new Error("no chapter frame");
  const local = frame.local as ChapterLocal;
  frame.local = handleChapterPress(local, tableDonePromptId(local.chapter), TABLE_DONE_ACTION);
  resume(run);
};

const chapterResult = (run: Run): ChapterResult | undefined => {
  const end = run.effects.find((e) => e.kind === "loop-end" && e.loopId === "chapter");
  return end && "result" in end ? (end.result as ChapterResult) : undefined;
};

const chapterFrame = (run: Run) => run.runtime.stack.find((f) => f.loopId === "chapter");

afterEach(() => {
  clearShellState();
});

describe("chapter loop (MEC-033)", () => {
  it("EV-01: won at the .11 of the day the last quest is done", () => {
    const run = setup({ tower: false });
    script = { 1: { done: ["herald"] }, 2: { done: ["ambush"] } };
    start(run);
    expect(chapterResult(run)).toMatchObject({ outcome: "won", chapter: 1, last: false });
    expect(run.play.dayNumber).toBe(2);
  });

  it("EV-01: not won after one quest", () => {
    const run = setup({ tower: false });
    script = { 1: { done: ["herald"] } };
    start(run);
    expect(chapterResult(run)).toBeUndefined();
    expect(ensureChapters(run.play).nodes).not.toContain("won");
    expect(run.play.dayNumber).toBe(2);
  });

  it("EV-02: a loss on the day of the last finish is a loss", () => {
    const run = setup({ tower: false });
    script = { 1: { done: ["herald", "ambush"], supply: 0 } };
    start(run);
    expect(chapterResult(run)).toMatchObject({ outcome: "lost", reason: "skulls" });
    expect(chapterResult(run)?.last).toBe(false);
  });

  it("EV-03: board bounds and foe level step per chapter", () => {
    const seen: Record<number, { bounds: string[]; foe: number }> = {};
    for (const chapter of [2, 3]) {
      const run = setup({ tower: false, startChapter: chapter });
      start(run);
      const store = ensureChapters(run.play);
      seen[chapter] = { bounds: store.bounds, foe: store.foeLevel };
    }
    // Brynthia (E) opens in chapter 2, and not before.
    expect(seen[2]?.bounds).toEqual(["N", "E"]);
    // The whole board in chapter 3.
    expect(seen[3]?.bounds).toEqual(["N", "E", "S", "W"]);
    expect(seen[2]?.foe).toBe(2);
    expect(seen[3]?.foe).toBe(3);
  });

  it("#675: a foe a retreat left standing does not outlive its chapter (DEC-185 steps the level up)", () => {
    const run = setup({ tower: false, startChapter: 2 });
    run.play.standingFoes = [{ id: "foe-1", level: 2, wounds: 1, spaceId: "somewhere" }];
    start(run);
    expect(run.play.standingFoes).toEqual([]);
  });

  it("EV-04: with the tower a won chapter breaks a seal; its skulls go back after Set the table", () => {
    const run = setup({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const store = ensureChapters(run.play);
    expect(store.brokenSeals).toHaveLength(1);
    // Seal N breaks at chapter N.
    const sealed = { ...PLAN.seals[0], number: 1 };
    expect(store.brokenSeals).toEqual(["seal-a"]);
    expect(store.boons).toEqual([sealed.boon]);
    expect(store.skullsToPlace).toBe(2);
    // C3/15 (PT-21): the story first. Chapter 1 closes won, and no skull prompt shows yet.
    expect(chapterResult(run)).toMatchObject({ outcome: "won", chapter: 1, last: false });
    expect(store.entered).toEqual([1]);
    const order = ["stamp:1", "close:1"].map((n) => store.nodes.indexOf(n));
    expect(order.every((at, k) => at >= 0 && (k === 0 || at > (order[k - 1] ?? 0)))).toBe(true);

    // Chapter 2's card, the seal's Reveal, then Set the table, which waits for Done.
    const two = nextChapter(run, { stopAtTable: true });
    expect(store.entered).toEqual([1, 2]);
    const beats = ["card:2", "reveal:2", "table.shown:2"].map((n) => store.nodes.indexOf(n));
    expect(beats.every((at, k) => at >= 0 && (k === 0 || at > (beats[k - 1] ?? 0)))).toBe(true);
    expect(store.table).toEqual({ chapter: 2, seal: sealed, skulls: 2, quests: ["c2-a"] });
    expect(two.runtime.prompt?.promptId).toBe("table-done--2");

    // Only after Done: the two freed-skull prompts (DEC-409).
    pressTableDone(two);
    expect(store.table).toBeNull();
    expect(two.runtime.prompt?.promptId).toContain("skull-record--");
    const supplyBefore = ensureClock(run.play).supply;
    const building = spaceIn("N", 0);
    for (let i = 0; i < 2; i++) {
      const frame = chapterFrame(two);
      if (!frame) throw new Error("no chapter frame");
      const prompt = skullRecordPromptId(run.play.dayNumber, building);
      frame.local = handleChapterPress(frame.local as ChapterLocal, prompt);
      resume(two);
    }
    expect(store.skullsToPlace).toBe(0);
    expect(ensureClock(run.play).skulls[building]).toBe(2);
    // The freed skulls came back from the tower; the supply is spent once, not twice.
    expect(ensureClock(run.play).supply).toBe(supplyBefore - 2);
    // Then chapter 2's first day.
    expect(two.runtime.stack.map((f) => f.loopId)).toEqual(["chapter", "day"]);
    expect(store.pending).toBeNull();
  });

  it("EV-04b: a freed skull that stayed inside is consumed like a placement", () => {
    const run = setup({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const store = ensureChapters(run.play);
    expect(store.skullsToPlace).toBe(2);
    const two = nextChapter(run);
    for (let i = 0; i < 2; i++) {
      const frame = chapterFrame(two);
      if (!frame) throw new Error("no chapter frame");
      const inside = skullRecordPromptId(run.play.dayNumber, "inside");
      const next = handleChapterPress(frame.local as ChapterLocal, inside);
      expect(next.awaitingPress).toBe(false);
      expect(store.skullsToPlace).toBe(1 - i);
      frame.local = next;
      resume(two);
    }
    expect(store.skullsToPlace).toBe(0);
    expect(two.runtime.stack.map((f) => f.loopId)).toEqual(["chapter", "day"]);
  });

  it("EV-05: without the tower the seals drop out", () => {
    const run = setup({ tower: false });
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const store = ensureChapters(run.play);
    expect(chapterResult(run)).toMatchObject({ outcome: "won", last: false });
    expect(store.brokenSeals).toEqual([]);
    expect(store.boons).toEqual([]);
    expect(store.skullsToPlace).toBe(0);
    expect(store.sealsDroppedOut).toBe(true);
    expect(store.nodes).not.toContain("seal-break");
    expect(run.runtime.prompt).toBeNull();
  });

  it("EV-06: the finale chapter does not win on its quests", () => {
    const run = setup({ tower: true, startChapter: 3 });
    script = { 1: { done: ["lock", "last-stand"] } };
    start(run);
    const store = ensureChapters(run.play);
    expect(chapterResult(run)).toBeUndefined();
    expect(store.towerUnlocked).toBe(true);
    expect(store.nodes).not.toContain("won");
    // The chapter keeps running days.
    expect(run.runtime.stack.map((f) => f.loopId)).toEqual(["chapter", "day"]);
    expect(run.play.dayNumber).toBe(2);
  });

  for (const tower of [true, false]) {
    it(`C5/04 EV-07: the finale with the Tower won is the win, and breaks no seal (tower ${tower})`, () => {
      const run = setup({ tower, towerWon: true });
      ensureClock(run.play).held = 2;
      script = { 1: {} };
      start(run);
      const store = ensureChapters(run.play);
      expect(chapterResult(run)).toMatchObject({ outcome: "won", chapter: 1, last: true });
      expect(chapterResult(run)).not.toHaveProperty("end");
      expect(store.nodes).not.toContain("seal-break");
      expect(store.brokenSeals).toEqual([]);
      expect(store.skullsToPlace).toBe(0);
      expect(store.entered).toEqual([1]);
      expect(store.current).toBe(1);
      expect(run.runtime.stack).toEqual([]);
      expect(run.play.dayNumber).toBe(1);
    });
  }

  it("EV-08: the enter runs the challenge step and places chapter 1's tokens only", () => {
    const run = setup({ tower: false });
    start(run);
    const store = ensureChapters(run.play);
    expect(store.nodes.filter((n) => n === "challenge-step")).toHaveLength(1);
    expect(store.tokens).toEqual({
      [spaceIn("N", 0)]: "herald",
      [spaceIn("N", 1)]: "ambush",
    });
    expect(ensureQuests(run.play).bySpace).toEqual(store.tokens);
    expect(store.bounds).toEqual(["N"]);
    expect(store.entered).toEqual([1]);
  });

  it("EV-09: the start emits cue, narration and card, once each and in order", () => {
    const run = setup({ tower: false });
    start(run);
    const store = ensureChapters(run.play);
    expect(store.outputs.map((o) => o.kind)).toEqual(["cue", "narration", "card"]);
    const narration = store.outputs[1];
    expect(narration?.kind === "narration" && narration.copy).toMatch(/^\[COPY: .+\]$/);
    // All of it happens before day 1's Regroup, which is the first day to run.
    expect(store.nodes.indexOf("start:1")).toBeGreaterThan(store.nodes.indexOf("enter:1"));
    expect(run.play.dayNumber).toBe(1);
    const trace = run.effects.filter((e) => e.kind === "loop-trace").map((e) => e.loopId);
    expect(trace.indexOf("day")).toBeGreaterThan(-1);
  });

  it("EV-10: Continue skips the enter and start, and the saved day resumes", () => {
    const first = setup({ tower: false, startChapter: 2 });
    start(first);
    const saved = snapshotChapters(first.play);
    const savedDay = first.play.dayNumber;
    expect(ensureChapters(first.play).outputs).toHaveLength(3);

    // A new process: fresh store from the save, then the loop starts again.
    const again = setup({ tower: false, startChapter: 2 });
    again.play.dayNumber = savedDay - 1;
    const store = restoreChapters(again.play, saved);
    store.outputs = [];
    store.nodes = [];
    store.entered = [...store.entered];
    script = { [savedDay]: { done: ["c2-a"] } };
    start(again);
    // The start is not replayed; the only output is the win's stamp cue (C3/15).
    expect(store.outputs).toEqual([{ kind: "cue", chapter: 2, cue: "CUE-005" }]);
    expect(store.nodes).not.toContain("challenge-step");
    expect(store.nodes).not.toContain("enter:2");
    expect(store.entered).toEqual([2]);
    // The saved day ran, and the chapter closed on it.
    expect(again.play.dayNumber).toBe(savedDay);
    expect(chapterResult(again)).toMatchObject({ outcome: "won", chapter: 2 });
  });

  it("EV-11: a broken seal and its boon survive Continue", () => {
    const run = setup({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const before = ensureChapters(run.play);
    const broken = [...before.brokenSeals];
    const boons = [...before.boons];
    expect(broken).toHaveLength(1);
    const saved = snapshotChapters(run.play);

    const again = setup({ tower: true });
    const restored = restoreChapters(again.play, saved);
    expect(restored.brokenSeals).toEqual(broken);
    expect(restored.boons).toEqual(boons);
    expect(restored.resumed).toBe(true);
  });

  it("EV-12: Continue mid-placement resumes the placement, then chapter 2's days play", () => {
    const run = setup({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const two = nextChapter(run);
    const building = spaceIn("N", 0);
    const frame = chapterFrame(two);
    if (!frame) throw new Error("no chapter frame");
    frame.local = handleChapterPress(
      frame.local as ChapterLocal,
      skullRecordPromptId(run.play.dayNumber, building),
    );
    resume(two);
    const saved = snapshotChapters(run.play);
    const savedDay = run.play.dayNumber;
    expect(ensureChapters(run.play).skullsToPlace).toBe(1);

    // A new process: the store comes from the save, then the loop starts again.
    const again = setup({ tower: true });
    again.play.dayNumber = savedDay;
    const store = restoreChapters(again.play, saved);
    script = { 2: { done: ["c2-a"] } };
    start(again);
    // Still placing the last freed skull: no day ran, no card or table again, no second enter.
    expect(again.play.dayNumber).toBe(savedDay);
    expect(store.entered).toEqual([1, 2]);
    expect(store.nodes.filter((n) => n === "table.done:2")).toHaveLength(1);
    expect(again.runtime.prompt?.promptId).toContain("skull-record--");
    expect(chapterResult(again)).toBeUndefined();

    const resumedFrame = chapterFrame(again);
    if (!resumedFrame) throw new Error("no chapter frame");
    resumedFrame.local = handleChapterPress(
      resumedFrame.local as ChapterLocal,
      skullRecordPromptId(again.play.dayNumber, building),
    );
    resume(again);
    expect(store.skullsToPlace).toBe(0);
    // Chapter 2 entered once, and its day plays on to a win.
    expect(store.nodes.filter((n) => n === "enter:2")).toHaveLength(1);
    expect(again.play.dayNumber).toBe(savedDay + 1);
    expect(store.bounds).toEqual(["N", "E"]);
    expect(chapterResult(again)).toMatchObject({ outcome: "won", chapter: 2 });
  });
});

/*
 * D1 / 01-skull-loss-dispatch: a freed skull that fells the fourth building loses the game at once
 * (DEC-905 as amended by DEC-933, DEC-938). The C3/09 EV-04 fixture: tower, held 2, the break frees 2.
 */
describe("D1 a freed skull that loses the game", () => {
  /** Three buildings fallen (south and west) and one at 3, then the won chapter breaks a seal. */
  const toBreak = (): { run: Run; fatal: string } => {
    const run = setup({ tower: true });
    ensureClock(run.play).held = 2;
    for (const id of [spaceIn("S", 0), spaceIn("S", 1), spaceIn("W", 0)]) {
      setBuildingSkulls(run.play, id, 4);
    }
    const fatal = spaceIn("W", 1);
    setBuildingSkulls(run.play, fatal, 3);
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    // C3/15 (PT-21): the freed skulls are asked after chapter 2's card and Set the table's Done.
    return { run: nextChapter(run), fatal };
  };

  const pressFreed = (run: Run, target: string): void => {
    const frame = chapterFrame(run);
    if (!frame) throw new Error("no chapter frame");
    frame.local = handleChapterPress(
      frame.local as ChapterLocal,
      skullRecordPromptId(run.play.dayNumber, target),
    );
    // Clear the open prompt, so a prompt offered after this press is the only one left to see.
    run.runtime.prompt = null;
    resume(run);
  };

  const expectLostAtFirstFreedSkull = (run: Run, dayBefore: number): void => {
    const store = ensureChapters(run.play);
    expect(ensureClock(run.play).outcome).toEqual({ lost: true, reason: "buildings" });
    // The second freed skull is never asked and never counted.
    expect(store.skullsToPlace).toBe(1);
    expect(run.runtime.prompt).toBeNull();
    // The record names the chapter that closed (DEC-938), not the one whose card showed.
    expect(chapterResult(run)).toMatchObject({
      outcome: "lost",
      reason: "buildings",
      chapter: 1,
      last: false,
    });
    // PT-21 put chapter 2's card (its enter) before the freed skulls; its days never start.
    expect(store.entered).toEqual([1, 2]);
    expect(store.pending).toBeNull();
    expect(run.play.dayNumber).toBe(dayBefore);
    expect(run.runtime.stack).toEqual([]);
  };

  it("EV-05: the first freed skull fells the fourth building; the rest are never asked", () => {
    const { run, fatal } = toBreak();
    const store = ensureChapters(run.play);
    const day = run.play.dayNumber;
    expect(store.skullsToPlace).toBe(2);
    expect(run.runtime.prompt?.promptId).toContain("skull-record--");
    pressFreed(run, fatal);
    expectLostAtFirstFreedSkull(run, day);
    // A second press on any standing building changes nothing.
    const before = { ...ensureClock(run.play).skulls };
    const frame = chapterFrame(run);
    const other = spaceIn("N", 2);
    if (frame) {
      handleChapterPress(
        frame.local as ChapterLocal,
        skullRecordPromptId(run.play.dayNumber, other),
      );
    }
    expect(ensureClock(run.play).skulls).toEqual(before);
    expect(store.skullsToPlace).toBe(1);
  });

  it("EV-11: Continue mid freed-skull placement, then the fatal skull loses the same way", () => {
    const first = toBreak();
    const saved = snapshotChapters(first.run.play);
    const savedDay = first.run.play.dayNumber;
    expect(ensureChapters(first.run.play).skullsToPlace).toBe(2);

    // A new process: the store comes from the save; the board's skulls come back too.
    const again = setup({ tower: true });
    again.play.dayNumber = savedDay;
    for (const id of [spaceIn("S", 0), spaceIn("S", 1), spaceIn("W", 0)]) {
      setBuildingSkulls(again.play, id, 4);
    }
    setBuildingSkulls(again.play, first.fatal, 3);
    const store = restoreChapters(again.play, saved);
    script = { 2: { done: ["c2-a"] } };
    start(again);
    // Still placing: no seal broke again, no skulls freed again, chapter 2 not entered twice.
    expect(store.brokenSeals).toHaveLength(1);
    expect(store.skullsToPlace).toBe(2);
    expect(store.entered).toEqual([1, 2]);
    expect(again.runtime.prompt?.promptId).toContain("skull-record--");

    pressFreed(again, first.fatal);
    expectLostAtFirstFreedSkull(again, savedDay);
  });
});

describe("C4 chapters 2 and 3: seals, boons and the log (C4/07, C4/13)", () => {
  const BOONED: ChapterPlan = {
    ...PLAN,
    seals: PLAN.seals.map((seal) => ({ ...seal, moves: 1 })),
  };

  const booned = (options: { tower: boolean; startChapter?: number }): Run => {
    const run = setup({ tower: options.tower });
    configureChapters(run.play, BOONED, { startChapter: options.startChapter ?? 1 });
    return run;
  };

  const events = (run: Run): string[] =>
    (ensureChapters(run.play).events ?? []).map((row) => `${row.event}:${row.chapter}`);

  const placeFreed = (run: Run, times: number): void => {
    for (let i = 0; i < times; i++) {
      const frame = chapterFrame(run);
      if (!frame) throw new Error("no chapter frame");
      frame.local = handleChapterPress(
        frame.local as ChapterLocal,
        skullRecordPromptId(run.play.dayNumber, spaceIn("N", 0)),
      );
      resume(run);
    }
  };

  const confirmSeal = (run: Run, ticked: boolean): void => {
    const press = (promptId: (chapter: number) => string, actionId: string) => {
      const frame = chapterFrame(run);
      if (!frame) throw new Error("no chapter frame");
      const local = frame.local as ChapterLocal;
      frame.local = handleChapterPress(local, promptId(local.chapter), actionId);
      resume(run);
    };
    if (ticked) press(tableSealPromptId, TABLE_SEAL_ACTION);
    press(tableDonePromptId, TABLE_DONE_ACTION);
  };

  it("C4/13 EV-01: each beat is logged once, in order, through the freed skulls", () => {
    const run = booned({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const two = nextChapter(run, { stopAtTable: true });
    confirmSeal(two, true);
    placeFreed(two, 2);
    expect(events(two)).toEqual([
      "chapter.card:1",
      "chapter.stamp:1",
      "scroll.shown:1",
      "chapter.card:2",
      "seal.broken:2",
      "glyph.revealed:2",
      "table.shown:2",
      "table.done:2",
      "skulls.placed:2",
    ]);
  });

  it("C4/13 EV-05: Done with the seal row ticked records seal_broken", () => {
    const run = booned({ tower: true, startChapter: 2 });
    script = { 1: { done: ["c2-a"] } };
    start(run);
    const three = nextChapter(run, { stopAtTable: true });
    confirmSeal(three, true);
    expect(ensureChapters(run.play).sealBroken).toEqual([2]);
  });

  it("C4/13 EV-24: Done with the seal row unticked goes on and records no seal", () => {
    const run = booned({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const two = nextChapter(run, { stopAtTable: true });
    confirmSeal(two, false);
    expect(ensureChapters(run.play).sealBroken).toBeUndefined();
    expect(two.runtime.prompt?.promptId).toContain("skull-record--");
  });

  it("two iPads ticking the seal row leave it ticked, and Done records the seal", () => {
    const run = booned({ tower: true, startChapter: 2 });
    script = { 1: { done: ["c2-a"] } };
    start(run);
    const three = nextChapter(run, { stopAtTable: true });
    const press = (promptId: string, actionId: string) => {
      const frame = chapterFrame(three);
      if (!frame) throw new Error("no chapter frame");
      frame.local = handleChapterPress(frame.local as ChapterLocal, promptId, actionId);
      resume(three, { stopAtTable: true });
    };
    // The second iPad's press was drawn before the first one landed.
    press(tableSealPromptId(3), TABLE_SEAL_ACTION);
    press(tableSealPromptId(3), TABLE_SEAL_ACTION);
    expect(ensureChapters(run.play).table?.sealTicked).toBe(true);
    // A press on the ticked row takes the tick off, once however many iPads send it.
    press(tableSealUntickPromptId(3), TABLE_SEAL_ACTION);
    press(tableSealUntickPromptId(3), TABLE_SEAL_ACTION);
    expect(ensureChapters(run.play).table?.sealTicked).toBe(false);
    press(tableSealPromptId(3), TABLE_SEAL_ACTION);
    press(tableDonePromptId(3), TABLE_DONE_ACTION);
    expect(ensureChapters(run.play).sealBroken).toEqual([2]);
  });

  it("C4/07 EV-02: winning chapters 1 and 2 with the tower breaks two seals", () => {
    const run = booned({ tower: true });
    script = { 1: { done: ["herald", "ambush"] }, 2: { done: ["c2-a"] } };
    start(run);
    expect(ensureChapters(run.play).brokenSeals).toEqual(["seal-a"]);
    nextChapter(run);
    expect(ensureChapters(run.play).brokenSeals).toEqual(["seal-a", "seal-b"]);
  });

  it("C4/07 EV-08: the boon is waiting before the first freed skull and is on one day's moves", () => {
    const run = booned({ tower: true });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    const store = ensureChapters(run.play);
    expect(store.rollBonus).toBe(1);
    expect(store.skullsToPlace).toBe(2);

    setDayMoves(run.play, run.seed);
    const first = Object.values(ensureClock(run.play).shifts);
    expect(first.length).toBeGreaterThan(0);
    // The total is 3, the other shifts, then the boon.
    const floor = ensureClock(run.play).tuning.moveFloor;
    const total = (shift: SplitMoveShift, boon: number): number =>
      Math.max(floor, shift.raw + boon + shift.virtue + shift.corruption + splitShiftOf(shift));
    for (const shift of first)
      expect(shift).toMatchObject({ raw: 3, boon: 1, total: total(shift, 1) });
    expect(store.rollBonus).toBe(0);

    setDayMoves(run.play, run.seed);
    for (const shift of Object.values(ensureClock(run.play).shifts)) {
      expect(shift).not.toHaveProperty("boon");
      expect(shift.total).toBe(total(shift, 0));
    }
  });

  it("C4/07 EV-03: with the C4 rule off, chapter 3's quests break its seal before the Tower unlocks", () => {
    const run = booned({ tower: true, startChapter: 3 });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["lock", "last-stand"] } };
    startRootLoop(registry, run.seed, 0, run.runtime, run.effects, "chapter");
    // The card first, then the day that finishes both quests, up to the seal's Reveal.
    const store = ensureChapters(run.play);
    passChapterBeats(run.runtime, run.play, () => advance(run), { stopAtReveal: true });
    expect(store.stage).toBe("reveal");
    expect(store.brokenSeals).toEqual(["seal-c"]);
    expect(store.towerUnlocked).toBe(false);
    passChapterBeats(run.runtime, run.play, () => advance(run));
    expect(run.runtime.prompt?.promptId).toContain("skull-record--");
    expect(store.towerUnlocked).toBe(false);
    placeFreed(run, 2);
    expect(store.towerUnlocked).toBe(true);
    expect(store.table).toBeNull();
    expect(run.runtime.stack.map((f) => f.loopId)).toEqual(["chapter", "day"]);
  });

  it("C5/01 EV-01, C4/07 EV-03: Enter the Tower waits for The Last Stand, then for the seal break", () => {
    const run = booned({ tower: true, startChapter: 3 });
    const store = ensureChapters(run.play);
    store.plan.towerUnlock = { chapter_quests_done: 3 };
    const gate = run.play.content.board.spaces.find((s) => s.tower_adjacent)?.id ?? "";
    // The Lock alone opens nothing (Bob, 2026-12-04).
    script = { 1: { done: ["lock"] } };
    start(run);
    expect(towerOpenAt(run.play, gate)).toBe(false);

    // Day 2, which was waiting, now finishes The Last Stand.
    script = { 2: { done: ["last-stand"] } };
    advance(run);
    passChapterBeats(run.runtime, run.play, () => advance(run), { stopAtReveal: true });
    expect(store.stage).toBe("reveal");
    expect(towerOpenAt(run.play, gate)).toBe(false);
    passChapterBeats(run.runtime, run.play, () => advance(run));
    expect(towerOpenAt(run.play, gate)).toBe(true);
  });

  it("C5/01 EV-01: The Last Stand alone opens nothing; The Lock then does", () => {
    const run = booned({ tower: false, startChapter: 3 });
    const store = ensureChapters(run.play);
    store.plan.towerUnlock = { chapter_quests_done: 3 };
    const gate = run.play.content.board.spaces.find((s) => s.tower_adjacent)?.id ?? "";
    script = { 1: { done: ["last-stand"] } };
    start(run);
    expect(towerOpenAt(run.play, gate)).toBe(false);

    script = { 2: { done: ["lock"] } };
    advance(run);
    passChapterBeats(run.runtime, run.play, () => advance(run));
    expect(towerOpenAt(run.play, gate)).toBe(true);
  });

  it("DEC-645: the story's other triggers open the Tower at the end of a finale day", () => {
    for (const [trigger, done] of [
      [{ quest_done: "lock" }, "lock"],
      [{ chapter_opens: 3 }, "lock"],
    ] as const) {
      const run = booned({ tower: false, startChapter: 3 });
      ensureChapters(run.play).plan.towerUnlock = trigger;
      script = { 1: { done: [done] } };
      start(run);
      expect(ensureChapters(run.play).towerUnlocked).toBe(true);
    }
  });

  it("C5/04 EV-01: chapter 3's quests done open the finale and do not end the game", () => {
    // C4/08 EV-07 retired: the game-ending seal beat belonged to the temporary chapter 3 end. The
    // seal now breaks as the Tower unlocks (C4/07 EV-03), and the game goes on to the Tower.
    const run = booned({ tower: true, startChapter: 3 });
    ensureClock(run.play).held = 2;
    script = { 1: { done: ["lock", "last-stand"] } };
    start(run);
    const store = ensureChapters(run.play);
    expect(chapterResult(run)).toBeUndefined();
    expect(store.stage).not.toBe("seal");
    expect(store.towerWon).toBe(false);
    expect(store.nodes).not.toContain("won");
    // The seal broke live as the Tower unlocked; its freed skulls are placed before the Tower opens.
    expect(store.pending).toMatchObject({ from: 3, toTower: true });
    expect(store.skullsToPlace).toBe(2);
  });
});

describe("C5/04 EV-05 a chapter 3 save from under the C4 end resumes into the finale", () => {
  for (const stage of ["stamp", "close", "seal"] as const) {
    it(`saved at the ${stage} beat, it plays the finale's days and does not end`, () => {
      const first = setup({ tower: true, startChapter: 3 });
      start(first);
      ensureQuests(first.play).done.push("lock", "last-stand");
      // The save as C4 wrote it: the retired switch in the plan, the chapter won and closing.
      const saved = JSON.parse(snapshotChapters(first.play)) as Record<string, unknown>;
      saved.plan = { ...(saved.plan as object), c4EndAfterChapter3: true };
      saved.stage = stage;

      const again = setup({ tower: true, startChapter: 3 });
      ensureQuests(again.play).done.push("lock", "last-stand");
      restoreChapters(again.play, JSON.stringify(saved));
      script = {};
      start(again);

      expect(chapterResult(again)).toBeUndefined();
      expect(again.runtime.stack.map((f) => f.loopId)).toEqual(["chapter", "day"]);
      const store = ensureChapters(again.play);
      expect(store.stage).toBe("days");
      expect(store.towerWon).toBe(false);
    });
  }
});

describe("D4 a later chapter's quest on a fallen building", () => {
  it("EV-08: chapter 2's quest is placed on the fallen building and works the same (DEC-942)", () => {
    const run = setup({ tower: false });
    const fallen = spaceIn("E", 0);
    setBuildingSkulls(run.play, fallen, 4);
    script = { 1: { done: ["herald", "ambush"] } };
    start(run);
    expect(chapterResult(run)).toMatchObject({ outcome: "won", chapter: 1, last: false });
    // Chapter 2 enters on the next run of the chapter loop.
    startRootLoop(registry, run.seed, 0, emptyLoopRuntime(), [], "chapter");
    expect(ensureChapters(run.play).entered).toEqual([1, 2]);
    expect(openQuestAt(run.play, fallen)).toBe("c2-a");
    const holders = Object.entries(ensureQuests(run.play).bySpace).filter(
      ([, id]) => id === "c2-a",
    );
    expect(holders).toEqual([[fallen, "c2-a"]]);

    const group = run.play.groups[0];
    if (!group) throw new Error("no group");
    group.spaceId = fallen;
    group.insideBuilding = false;
    const offers: string[] = [];
    groupTurnLoop.body(
      {
        groupId: group.id,
        movesLeft: 2,
        awaitingPress: false,
        encounterPending: false,
        landedOnBuildingWithNoMoves: false,
      },
      {
        loopId: "group-turn",
        seed: run.seed,
        eventSeq: 1,
        effects: [],
        tracePhase: () => {},
        recordEnd: () => {},
        offerPrompt: (promptId) => offers.push(promptId),
        startChild: () => {},
        setParentResult: () => {},
        getParentResult: () => undefined,
      },
    );
    expect(offers).toContain(`enter--${group.id}--${fallen}`);
    const opened = openMenu(run.play, group.id);
    expect(opened.ok && opened.entries.map((entry) => entry.label)).toEqual(["Quest", "Leave"]);
  });
});
