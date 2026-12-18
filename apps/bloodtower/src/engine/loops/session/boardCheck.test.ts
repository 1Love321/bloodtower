import { RUINED_KEEP_ROUTE } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { type ChapterPlan, configureChapters } from "../chapter/chapters.ts";
import { initPlayState } from "../chapter/playState.ts";
import { closeDetours } from "../chapter/route.ts";
import { ensureClock, setBuildingSkulls } from "../day/clock.ts";
import { configureQuests, ensureQuests } from "../quest/store.ts";
import { checkTheBoard, WARDEN_ABSENT_LINE } from "./boardCheck.ts";
import { applyGear, fixPositionRefusal } from "./gear.ts";
import { PROVING_GROUNDS_PLAY } from "./playContent.ts";
import { takePendingTowerCommands } from "./shellRef.ts";
import { initialShellState, type ShellState } from "./state.ts";

/*
 * Ruined Keep #1149 (DEC-978): Check the Board is a read-only list built from the game's own state.
 * It moves nothing, draws nothing, sends no command, and a close returns to the same decision.
 */

const name = (id: string) => `Name of ${id}`;

const building = (play: ReturnType<typeof initPlayState>, n: number) => {
  const row = play.content.board.spaces.filter((s) => s.building)[n];
  if (!row) throw new Error(`no building ${n}`);
  return row;
};

const seated = () => {
  const play = initPlayState("board-check", PROVING_GROUNDS_PLAY);
  const state: ShellState = {
    ...initialShellState({ sessionId: "s", seed: "board-check" }),
    screen: "play",
    play,
  };
  return { play, state };
};

/** A Ruined Keep style game: a route, with the quests of chapters 1 to 3 placed on real spaces. */
const withRoute = () => {
  const { play, state } = seated();
  const at = (n: number) => building(play, n).id;
  const plan: ChapterPlan = {
    sealBreakMin: 0,
    foeLevel: { chapter1: 1, perChapter: 1 },
    seals: [],
    route: RUINED_KEEP_ROUTE,
    chapters: [
      { id: "c1", index: 1, kingdoms: ["N"], quests: [{ id: "herald", spaceId: at(0) }] },
      {
        id: "c2",
        index: 2,
        kingdoms: ["E"],
        quests: [
          { id: "barrow", spaceId: at(1) },
          { id: "shrine", spaceId: at(2) },
        ],
      },
      {
        id: "c3",
        index: 3,
        kingdoms: ["S"],
        quests: [
          { id: "lock", spaceId: at(3) },
          { id: "last-stand", spaceId: at(4) },
        ],
      },
    ],
  };
  const chapters = configureChapters(play, plan, { startChapter: 3 });
  chapters.entered = [1, 2, 3];
  const quests = ensureQuests(play);
  configureQuests(play, {
    bySpace: { [at(2)]: "shrine", [at(3)]: "lock", [at(4)]: "last-stand" },
  });
  quests.done.push("herald", "barrow");
  return { play, state, at, chapters };
};

describe("Check the Board lists the table (DEC-978)", () => {
  it("names each group's heroes and space, split parties included", () => {
    const { play, state } = seated();
    const [first, second] = play.groups;
    expect(play.groups.length).toBeGreaterThan(1);
    const check = checkTheBoard(state, name);
    expect(check?.groups).toHaveLength(play.groups.length);
    expect(check?.groups[0]).toMatchObject({
      id: first?.id,
      inTower: false,
      heroes: (first?.heroIds ?? []).map((id) => ({ id, name: name(id) })),
    });
    expect(check?.groups[1]?.id).toBe(second?.id);
    expect(check?.groups[0]?.place).not.toBe(check?.groups[1]?.place);
  });

  it("puts a group inside the Tower in the Tower, not on a space", () => {
    const { play, state } = seated();
    const group = play.groups[0];
    const inside = {
      ...state,
      loops: { ...state.loops, stack: [{ loopId: "tower", local: { groupId: group?.id } }] },
    } as unknown as ShellState;
    const check = checkTheBoard(inside, name);
    expect(check?.groups[0]).toMatchObject({ place: "In the Tower", inTower: true });
    expect(check?.groups[1]?.inTower).toBe(false);
  });

  it("shows the Warden absent from the Board until roaming exists", () => {
    const check = checkTheBoard(seated().state, name);
    expect(check?.warden).toEqual({ onBoard: false, line: WARDEN_ABSENT_LINE });
  });

  it("reads skulls by building, fallen buildings and the reserve; a Cleanse updates both", () => {
    const { play, state } = seated();
    const a = building(play, 0);
    const b = building(play, 1);
    setBuildingSkulls(play, a.id, 3);
    setBuildingSkulls(play, b.id, 4);
    const clock = ensureClock(play);
    const supply = clock.supply;
    const row = (id: string) => checkTheBoard(state, name)?.buildings.find((x) => x.id === id);
    expect(row(a.id)).toMatchObject({ skulls: 3, fallen: false });
    expect(row(b.id)).toMatchObject({ skulls: 4, fallen: true });
    expect(checkTheBoard(state, name)?.reserve).toBe(supply);
    // Cleanse takes a skull off the building and puts it back in the supply (DEC-377, DEC-686).
    clock.skulls[a.id] = 2;
    clock.supply += 1;
    expect(row(a.id)?.skulls).toBe(2);
    expect(checkTheBoard(state, name)?.reserve).toBe(supply + 1);
  });

  it("shows counts the game does not hold as unavailable, never 0", () => {
    const { play, state } = seated();
    // A copy of the game is not the one the day clock is kept for: nothing is known about skulls.
    const check = checkTheBoard({ ...state, play: { ...play } }, name);
    expect(check?.reserve).toBe("unavailable");
    expect(check?.inside).toBe("unavailable");
    expect(check?.buildings.every((row) => row.skulls === "unavailable" && !row.fallen)).toBe(true);
    expect(checkTheBoard({ ...state, play: null }, name)).toBeNull();
  });
});

describe("quest markers and detours (DEC-967, DEC-968)", () => {
  it("lists required quests and the open detours, marked optional", () => {
    const { state } = withRoute();
    const quests = checkTheBoard(state, name)?.quests ?? [];
    expect(quests.map((q) => [q.id, q.kind, q.status])).toEqual(
      expect.arrayContaining([
        ["shrine", "detour", "open"],
        ["lock", "required", "open"],
        ["last-stand", "detour", "open"],
      ]),
    );
    expect(quests.find((q) => q.id === "lock")?.name).toBe("The Lock");
  });

  it("after the first Tower entry the unfinished detours read removed, not done", () => {
    const { play, state } = withRoute();
    closeDetours(play);
    const quests = checkTheBoard(state, name)?.quests ?? [];
    expect(quests.filter((q) => q.kind === "detour").map((q) => [q.id, q.status])).toEqual([
      ["shrine", "removed"],
      ["last-stand", "removed"],
    ]);
    expect(quests.find((q) => q.id === "lock")?.status).toBe("open");
  });
});

describe("opening and closing it costs nothing (DEC-978)", () => {
  const readOnlyCheck = (stack: { loopId: string; local: unknown }[]) => {
    const { play, state } = seated();
    const inLoop = { ...state, loops: { ...state.loops, stack } } as unknown as ShellState;
    const snap = () => JSON.stringify(play);
    const before = snap();
    const seq = play.rngSeq;
    const opened = applyGear(inLoop, {
      deviceId: "pad-a",
      action: "open",
      item: "check-the-board",
    });
    expect(opened.gearPanel).toBe("check-the-board");
    expect(opened.gearOwner).toBe("pad-a");
    expect(checkTheBoard(opened, name)).not.toBeNull();
    const closed = applyGear(opened, { deviceId: "pad-a", action: "done" });
    expect(closed.gearPanel).toBeNull();
    expect(closed.gearPaused).toBe(false);
    // The same loop is still on top: control returns to the same decision.
    expect(closed.loops.stack).toEqual(inLoop.loops.stack);
    expect(snap()).toBe(before);
    expect(play.rngSeq).toBe(seq);
    expect(takePendingTowerCommands()).toEqual([]);
    return inLoop;
  };

  it("in a battle the panel opens while Fix my position stays refused with its reason", () => {
    const inLoop = readOnlyCheck([{ loopId: "battle", local: {} }]);
    expect(fixPositionRefusal(inLoop)).toBe("Only on the move map or between loops.");
  });

  it("on the move map and in a building menu it is the same", () => {
    readOnlyCheck([{ loopId: "group-turn", local: {} }]);
    readOnlyCheck([{ loopId: "encounter", local: {} }]);
  });

  it("only one iPad has a panel open at a time, and a second open changes nothing", () => {
    const { state } = seated();
    const first = applyGear(state, { deviceId: "pad-a", action: "open", item: "check-the-board" });
    const second = applyGear(first, { deviceId: "pad-b", action: "open", item: "check-the-board" });
    expect(second.gearOwner).toBe("pad-a");
    expect(second.gearOpens).toBe(first.gearOpens);
  });
});
