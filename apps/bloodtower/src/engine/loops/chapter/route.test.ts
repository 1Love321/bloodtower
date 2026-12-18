import { RUINED_KEEP_ROUTE } from "@dark-tower/pack-core";
import { afterEach, describe, expect, it } from "vitest";
import type { EngineEffect } from "../../effects.ts";
import {
  advanceLoops,
  emptyLoopRuntime,
  type LoopRuntimeState,
  startRootLoop,
} from "../../loop/runtime.ts";
import type { LoopDefinition, LoopRegistry } from "../../loop/types.ts";
import { checkChapter, ensureClock, markQuestWon } from "../day/clock.ts";
import type { DayResult } from "../day/loop.ts";
import { ensureQuests, restoreQuests, snapshotQuests } from "../quest/store.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { bindShellState, clearShellState } from "../session/shellRef.ts";
import { initialShellState } from "../session/state.ts";
import { TOWER_TUNING } from "../tower/fixtures.ts";
import { openTower } from "../tower/record.ts";
import { towerOpenAt } from "../tower/unlock.ts";
import {
  type ChapterPlan,
  configureChapters,
  ensureChapters,
  restoreChapters,
  snapshotChapters,
} from "./chapters.ts";
import { chapterLoop } from "./loop.ts";
import { initPlayState, type PlayState } from "./playState.ts";
import {
  availableDetours,
  chapterGoalDone,
  closeDetours,
  detourRows,
  requiredQuestIds,
} from "./route.ts";
import { passChapterBeats } from "./testBeats.ts";

/*
 * Ruined Keep #1145 (DEC-967, DEC-968, DEC-976): four required quests carry the story, the Shrine and
 * the Last Stand are detours, and the first Tower entry closes whatever is left of them.
 */

const spaceIn = (kingdom: string, n: number): string => {
  const row = PROVING_GROUNDS_PLAY.board.spaces.filter((s) => s.kingdom === kingdom && s.building)[
    n
  ];
  if (!row) throw new Error(`no building ${n} in ${kingdom}`);
  return row.id;
};

const PLAN: ChapterPlan = {
  sealBreakMin: 0,
  foeLevel: { chapter1: 1, perChapter: 1 },
  seals: [
    { id: "seal-a", name: "Seal A", glyph: "glyph-a", boon: "boon-a" },
    { id: "seal-b", name: "Seal B", glyph: "glyph-b", boon: "boon-b" },
    { id: "seal-c", name: "Seal C", glyph: "glyph-c", boon: "boon-c" },
  ],
  route: RUINED_KEEP_ROUTE,
  // The pack names The Last Stand's chapter as the trigger; the route overrides it (ruling 2).
  towerUnlock: { chapter_quests_done: 3 },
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
    {
      id: "ch-2",
      index: 2,
      kingdoms: ["E"],
      quests: [
        { id: "barrow", spaceId: spaceIn("E", 0) },
        { id: "shrine", spaceId: spaceIn("E", 1) },
      ],
    },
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

type DayScript = { done?: string[] };
let script: Record<number, DayScript> = {};
const playHolder: { current: PlayState } = { current: undefined as unknown as PlayState };

const standInDay: LoopDefinition<{ n: number }, DayResult> = {
  id: "day",
  enter: () => {
    playHolder.current.dayNumber += 1;
    return { n: playHolder.current.dayNumber };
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
    clock.outcome = checkChapter(clock);
    return { local, passComplete: true };
  },
  exit: () => true,
  resultUp: () => {
    const play = playHolder.current;
    const outcome = ensureClock(play).outcome;
    return { dayNumber: play.dayNumber, lost: outcome?.lost ? { reason: outcome.reason } : null };
  },
};

const registry: LoopRegistry = {
  chapter: chapterLoop as LoopRegistry[string],
  day: standInDay as LoopRegistry[string],
};

type Run = { play: PlayState; runtime: LoopRuntimeState; effects: EngineEffect[]; seed: string };

const setup = (plan: ChapterPlan = PLAN): Run => {
  script = {};
  const seed = "route-test";
  const shell = initialShellState({ sessionId: "t", seed });
  shell.towerLinked = false;
  const play = initPlayState(seed, PROVING_GROUNDS_PLAY);
  // The Tower deals itself from the story's base tuning on the first entry.
  play.content = { ...play.content, tuning: { tower: TOWER_TUNING } };
  shell.play = play;
  playHolder.current = play;
  bindShellState(shell);
  configureChapters(play, plan, { startChapter: 1 });
  return { play, runtime: emptyLoopRuntime(), effects: [], seed };
};

const advance = (run: Run): void => advanceLoops(registry, run.seed, 0, run.runtime, run.effects);

const start = (run: Run): void => {
  startRootLoop(registry, run.seed, 0, run.runtime, run.effects, "chapter");
  passChapterBeats(run.runtime, run.play, () => advance(run));
};

const nextChapter = (run: Run): Run => {
  const next: Run = { ...run, runtime: emptyLoopRuntime(), effects: [] };
  start(next);
  return next;
};

const chapterResult = (run: Run) => {
  const end = run.effects.find((e) => e.kind === "loop-end" && e.loopId === "chapter");
  return end && "result" in end ? (end.result as { outcome: string; chapter: number }) : undefined;
};

/** Plays chapters 1 and 2 to their close and opens chapter 3, with `detours` done on the way. */
const toChapterThree = (options: { shrine: boolean }): Run => {
  const run = setup();
  script = {
    1: { done: ["herald", "ambush"] },
    2: { done: options.shrine ? ["barrow", "shrine"] : ["barrow"] },
  };
  start(run);
  expect(chapterResult(run)).toMatchObject({ outcome: "won", chapter: 1 });
  const two = nextChapter(run);
  expect(chapterResult(two)).toMatchObject({ outcome: "won", chapter: 2 });
  return nextChapter(two);
};

afterEach(() => {
  clearShellState();
});

describe("a chapter waits for its required quests (DEC-967)", () => {
  it("names The Barrow alone for chapter 2 and The Lock alone for chapter 3", () => {
    const run = setup();
    const store = ensureChapters(run.play);
    expect(requiredQuestIds(store, 1)).toEqual(["herald", "ambush"]);
    expect(requiredQuestIds(store, 2)).toEqual(["barrow"]);
    expect(requiredQuestIds(store, 3)).toEqual(["lock"]);
  });

  it("a story with no route still waits for every quest of the chapter", () => {
    const { route: _route, towerUnlock: _unlock, ...plain } = PLAN;
    const run = setup(plain);
    const store = ensureChapters(run.play);
    expect(requiredQuestIds(store, 2)).toEqual(["barrow", "shrine"]);
    expect(detourRows(run.play)).toEqual([]);
    expect(availableDetours(run.play)).toEqual([]);
    ensureQuests(run.play).done.push("barrow");
    expect(chapterGoalDone(run.play, store, 2)).toBe(false);
  });

  it("chapter 2 does not exit on The Shrine without The Barrow", () => {
    const run = setup();
    script = { 1: { done: ["herald", "ambush"] }, 2: { done: ["shrine"] } };
    start(run);
    const two = nextChapter(run);
    expect(chapterResult(two)).toBeUndefined();
    expect(ensureChapters(two.play).stage).toBe("days");
  });

  it("chapter 1 still needs The Herald and The Ambush", () => {
    const run = setup();
    script = { 1: { done: ["herald"] } };
    start(run);
    expect(chapterResult(run)).toBeUndefined();
  });
});

describe("neither, each and both detours (DEC-967)", () => {
  const finish = (done: string[]) => {
    const three = toChapterThree({ shrine: false });
    script = { 3: { done } };
    advance(three);
    passChapterBeats(three.runtime, three.play, () => advance(three));
    return three;
  };

  it("neither: The Lock alone unlocks the Tower with no forced Last Stand", () => {
    const three = finish(["lock"]);
    const store = ensureChapters(three.play);
    expect(store.towerUnlocked).toBe(true);
    expect(store.towerWon).toBe(false);
    expect(ensureQuests(three.play).done).not.toContain("last-stand");
    expect(ensureQuests(three.play).done).not.toContain("shrine");
    const gate = three.play.content.board.spaces.find((s) => s.tower_adjacent)?.id ?? "";
    expect(towerOpenAt(three.play, gate)).toBe(true);
  });

  it("The Last Stand alone opens nothing; The Lock then does", () => {
    const three = finish(["last-stand"]);
    expect(ensureChapters(three.play).towerUnlocked).toBe(false);
    script = { 4: { done: ["lock"] } };
    advance(three);
    passChapterBeats(three.runtime, three.play, () => advance(three));
    expect(ensureChapters(three.play).towerUnlocked).toBe(true);
  });

  it("each and both detours done still unlock on The Lock", () => {
    expect(ensureChapters(finish(["lock", "last-stand"]).play).towerUnlocked).toBe(true);
    const withShrine = toChapterThree({ shrine: true });
    script = { 3: { done: ["lock"] } };
    advance(withShrine);
    passChapterBeats(withShrine.runtime, withShrine.play, () => advance(withShrine));
    expect(ensureChapters(withShrine.play).towerUnlocked).toBe(true);
    expect(ensureQuests(withShrine.play).done).toContain("shrine");
  });

  it("completing The Lock early leaves both detours open and playable", () => {
    const three = finish(["lock"]);
    expect(availableDetours(three.play).map((row) => row.id)).toEqual(["shrine", "last-stand"]);
    expect(Object.values(ensureQuests(three.play).bySpace)).toEqual(
      expect.arrayContaining(["shrine", "last-stand"]),
    );
  });
});

describe("an unfinished Shrine carries into chapter 3 (DEC-968)", () => {
  it("stays on the Board and is offered as an available detour", () => {
    const three = toChapterThree({ shrine: false });
    expect(ensureQuests(three.play).bySpace[spaceIn("E", 1)]).toBe("shrine");
    expect(availableDetours(three.play)).toEqual([
      { id: "shrine", chapter: 2, spaceId: spaceIn("E", 1), state: "open" },
      { id: "last-stand", chapter: 3, spaceId: spaceIn("W", 0), state: "open" },
    ]);
  });

  it("a finished Shrine is not offered again", () => {
    const three = toChapterThree({ shrine: true });
    expect(availableDetours(three.play).map((row) => row.id)).toEqual(["last-stand"]);
    expect(detourRows(three.play).find((row) => row.id === "shrine")?.state).toBe("done");
  });

  it("a detour whose chapter has not opened is not available", () => {
    const run = setup();
    script = { 1: {} };
    start(run);
    expect(detourRows(run.play).map((row) => row.state)).toEqual(["unopened", "unopened"]);
    expect(availableDetours(run.play)).toEqual([]);
  });
});

describe("the first Tower entry closes the detours (DEC-968)", () => {
  it("closes both unfinished detours for the whole party, with no reward", () => {
    const three = toChapterThree({ shrine: false });
    const doneBefore = [...ensureQuests(three.play).done];
    const goldBefore = ensureClock(three.play).questsWon;
    openTower(three.play, "route-test");
    const store = ensureChapters(three.play);
    expect(store.detoursClosed).toEqual(["shrine", "last-stand"]);
    expect(detourRows(three.play).map((row) => row.state)).toEqual(["closed", "closed"]);
    expect(availableDetours(three.play)).toEqual([]);
    expect(ensureQuests(three.play).done).toEqual(doneBefore);
    expect(ensureClock(three.play).questsWon).toBe(goldBefore);
    expect(Object.values(ensureQuests(three.play).bySpace)).not.toContain("shrine");
    expect(Object.values(ensureQuests(three.play).bySpace)).not.toContain("last-stand");
  });

  it("a finished detour is left as done, and a retreat never reopens the closed ones", () => {
    const three = toChapterThree({ shrine: true });
    openTower(three.play, "route-test");
    const store = ensureChapters(three.play);
    expect(store.detoursClosed).toEqual(["last-stand"]);
    // A second group, or the same one after a retreat, enters again: nothing changes.
    expect(closeDetours(three.play)).toEqual([]);
    openTower(three.play, "route-test");
    expect(store.detoursClosed).toEqual(["last-stand"]);
    expect(availableDetours(three.play)).toEqual([]);
    expect(detourRows(three.play).find((row) => row.id === "shrine")?.state).toBe("done");
  });

  it("Continue keeps the closed detours closed and the Tower record", () => {
    const three = toChapterThree({ shrine: false });
    openTower(three.play, "route-test");
    const chapters = snapshotChapters(three.play);
    const quests = snapshotQuests(three.play);
    restoreChapters(three.play, chapters);
    restoreQuests(three.play, quests);
    const store = ensureChapters(three.play);
    expect(store.detoursClosed).toEqual(["shrine", "last-stand"]);
    expect(store.tower).toBeDefined();
    expect(availableDetours(three.play)).toEqual([]);
    expect(Object.values(ensureQuests(three.play).bySpace)).not.toContain("shrine");
  });

  it("a story with no route closes nothing on a Tower entry", () => {
    const { route: _route, ...plain } = PLAN;
    const run = setup(plain);
    expect(closeDetours(run.play)).toEqual([]);
    openTower(run.play, "route-test");
    expect(ensureChapters(run.play).detoursClosed).toBeUndefined();
  });
});
