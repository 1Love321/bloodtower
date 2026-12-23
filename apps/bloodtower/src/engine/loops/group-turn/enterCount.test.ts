import { describe, expect, it } from "vitest";
import { initPlayState } from "../chapter/playState.ts";
import { ensureClock, recordVisit, setBuildingSkulls, visitedSkulls } from "../day/clock.ts";
import { applyPick, setMoves, setPurse } from "../encounter/picks.ts";
import {
  buildingOf,
  endMoves,
  eventOf,
  offer,
  offers,
  pressOn,
  reachMoves,
  step,
} from "../event/fightKit.ts";
import { eventEligible } from "../event/state.ts";
import { applyQuestTestSeed } from "../quest/testSeed.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import type { ShellState } from "../session/state.ts";
import { projectShellView } from "../session/view.ts";

// #1221 (DEC-1003, DEC-1012): Enter is "How many skulls are here?", and a building draws an event
// only for a group that entered it that day and left at least one skull there.

const VILLAGE = "N-egans-end";
const CITADEL = "N-radiant-mountains";
const SANCTUARY = "N-upper-ice-fangs";
const HP = "~test-hp:hero-a=9/9,hero-b=9/9,hero-c=9/9,hero-d=9/9";

const playOf = (state: ShellState) => {
  if (!state.play) throw new Error("No play state.");
  return state.play;
};
const clockOf = (state: ShellState) => ensureClock(playOf(state));

/** One group of four on day 1's first turn, standing at `at`, with a road event waiting. */
const turnAt = (at: string, extra = ""): ShellState => {
  const state = step(reachMoves(), {
    kind: "test-seed",
    v: 1,
    markers: `~test-at:${at}~test-event:foes~test-supply:15${HP}${extra}`,
  });
  applyQuestTestSeed(playOf(state), extra);
  return endMoves(state);
};
const enterWith = (state: ShellState, skulls: number): ShellState =>
  pressOn(state, `enter--hero-a--${playOf(state).groups[0]?.spaceId}--${skulls}`);
const leave = (state: ShellState) => pressOn(state, "leave--hero-a");
const endTurn = (state: ShellState) => pressOn(state, "end-turn--hero-a");
const menu = (state: ShellState) =>
  (buildingOf(state)?.options ?? []).map((row) => `${row.label}${row.enabled ? "" : " (off)"}`);

describe("Enter asks how many skulls are here (#1221)", () => {
  it("offers 0, 1, 2 and 3 at a building, and one of them is the whole press", () => {
    const state = turnAt(CITADEL);
    expect(
      projectShellView(state)
        .actions.filter((row) => row.actionId === "enter")
        .map((row) => row.label),
    ).toEqual([
      "Enter Citadel, 0 skulls",
      "Enter Citadel, 1 skull",
      "Enter Citadel, 2 skulls",
      "Enter Citadel, 3 skulls",
    ]);
    const inside = enterWith(state, 1);
    expect(playOf(inside).groups[0]?.insideBuilding).toBe(true);
    expect(buildingOf(inside)?.step).toBe("menu");
    expect(buildingOf(inside)?.skulls).toBe(1);
    expect(clockOf(inside).supply).toBe(15);
  });

  it.each([
    { skulls: 0, rows: ["Rally", "Virtue", "Cleanse (off)"] },
    { skulls: 1, rows: ["Rally", "Cleanse"] },
    { skulls: 2, rows: ["Cleanse"] },
    { skulls: 3, rows: ["Cleanse"] },
  ])("$skulls skulls set the citadel's menu and Cleanse", ({ skulls, rows }) => {
    // What the app had counted from the drops says otherwise: the Board is right.
    const state = turnAt(
      CITADEL,
      `~test-skulls:${CITADEL}=${skulls === 0 ? 2 : 0}~test-gold:hero-a=30`,
    );
    expect(menu(enterWith(state, skulls)).filter((row) => rows.includes(row))).toEqual(rows);
    expect(menu(enterWith(state, skulls))).toHaveLength(rows.length);
  });

  it("refuses a press with no count, a count past 3 and a second answer", () => {
    const state = turnAt(CITADEL);
    const press = (from: ShellState, promptId: string) =>
      step(from, { kind: "press", v: 1, deviceId: "ipad-0", promptId, actionId: "enter" });
    for (const id of [`enter--hero-a--${CITADEL}`, `enter--hero-a--${CITADEL}--4`]) {
      expect(playOf(press(state, id)).groups[0]?.insideBuilding).toBe(false);
    }
    const late = press(enterWith(state, 1), `enter--hero-a--${CITADEL}--3`);
    expect(buildingOf(late)?.skulls).toBe(1);
  });

  it("Cleanse lowers the count by 1 and puts 1 skull in the reserve; at 0 no event is drawn", () => {
    let state = enterWith(turnAt(CITADEL, "~test-gold:hero-a=30"), 1);
    state = pressOn(state, "--pick--cleanse");
    expect(clockOf(state).supply).toBe(16);
    expect(buildingOf(state)?.skulls).toBe(0);
    const wait = buildingOf(state)?.result ? state.loops.stack.at(-1)?.local : null;
    const waitId = (wait as { step?: { result?: { wait?: { id: string } } } } | null)?.step?.result
      ?.wait?.id;
    if (!waitId) throw new Error("Cleanse shows a result that waits.");
    state = step(state, { kind: "wait-end", v: 1, waitId, cause: "timeout" });
    expect(menu(state)).toContain("Cleanse (off)");
    expect(eventOf(endTurn(leave(state)))).toBeNull();
  });

  it("an event is drawn at a building entered with a skull left, and not at one passed by", () => {
    expect(eventOf(endTurn(leave(enterWith(turnAt(VILLAGE), 1))))).not.toBeNull();
    expect(eventOf(endTurn(leave(enterWith(turnAt(VILLAGE), 0))))).toBeNull();
    // Skulled by the app's own count, but nobody went in: no count, no event, no question.
    const outside = endTurn(turnAt(VILLAGE, `~test-skulls:${VILLAGE}=3`));
    expect(eventOf(outside)).toBeNull();
    expect(eventOf(endTurn(turnAt("N-the-tundra")))).not.toBeNull();
  });

  it("a second visit the same day asks again, and the newer answer stands", () => {
    let state = leave(enterWith(turnAt(VILLAGE), 2));
    expect(offers(state).filter((row) => row.actionId === "enter")).toHaveLength(4);
    state = leave(enterWith(state, 0));
    expect(clockOf(state).supply).toBe(15);
    expect(eventOf(endTurn(state))).toBeNull();
  });

  it("a wild quest and a fallen building with a quest keep one plain Enter", () => {
    const wild = turnAt("N-the-tundra", "~test-quest:N-the-tundra=ambush");
    expect(offer(wild, "enter--hero-a--N-the-tundra").promptId).toBe("enter--hero-a--N-the-tundra");
    const ruin = turnAt(VILLAGE, `~test-skulls:${VILLAGE}=4~test-quest:${VILLAGE}=ambush`);
    const enters = offers(ruin).filter((row) => row.actionId === "enter");
    expect(enters.map((row) => row.promptId)).toEqual([`enter--hero-a--${VILLAGE}`]);
    expect(clockOf(pressOn(ruin, `enter--hero-a--${VILLAGE}`)).visits).toEqual({});
  });
});

describe("the count is that group's and that day's (#1221)", () => {
  const setup = () => {
    const play = initPlayState("visits", PROVING_GROUNDS_PLAY);
    play.dayNumber = 1;
    const [a, b] = play.groups;
    if (!a || !b) throw new Error("Two groups are needed.");
    return { play, a, b };
  };

  it("two groups at two buildings keep two counts", () => {
    const { play, a, b } = setup();
    a.spaceId = VILLAGE;
    b.spaceId = SANCTUARY;
    recordVisit(play, a.id, VILLAGE, 0);
    recordVisit(play, b.id, SANCTUARY, 3);
    expect([visitedSkulls(play, a.id, VILLAGE), visitedSkulls(play, b.id, SANCTUARY)]).toEqual([
      0, 3,
    ]);
    expect([eventEligible(play, a.id), eventEligible(play, b.id)]).toEqual([false, true]);
  });

  it("a group outside a building another group entered has no count and draws nothing", () => {
    const { play, a, b } = setup();
    a.spaceId = VILLAGE;
    b.spaceId = VILLAGE;
    recordVisit(play, a.id, VILLAGE, 2);
    expect(visitedSkulls(play, b.id, VILLAGE)).toBeNull();
    expect([eventEligible(play, a.id), eventEligible(play, b.id)]).toEqual([true, false]);
  });

  it("one group's Cleanse lowers the count of the other that was there", () => {
    const { play, a, b } = setup();
    a.spaceId = CITADEL;
    b.spaceId = CITADEL;
    ensureClock(play).supply -= 1;
    recordVisit(play, a.id, CITADEL, 1);
    recordVisit(play, b.id, CITADEL, 1);
    b.insideBuilding = true;
    setMoves(play, b.id, 3);
    setPurse(play, b.id, 30);
    expect(applyPick(play, "visits", b.id, "cleanse").ok).toBe(true);
    expect(eventEligible(play, a.id)).toBe(false);
  });

  it("the next day the building has no count again", () => {
    const { play, a } = setup();
    a.spaceId = VILLAGE;
    recordVisit(play, a.id, VILLAGE, 3);
    play.dayNumber = 2;
    expect(visitedSkulls(play, a.id, VILLAGE)).toBeNull();
    expect(eventEligible(play, a.id)).toBe(false);
  });

  it("a wrong count can never put more skulls in the reserve than the game began with", () => {
    const { play, a } = setup();
    a.spaceId = CITADEL;
    a.insideBuilding = true;
    recordVisit(play, a.id, CITADEL, 3);
    setMoves(play, a.id, 3);
    setPurse(play, a.id, 30);
    const { supply } = ensureClock(play);
    expect(applyPick(play, "visits", a.id, "cleanse").ok).toBe(true);
    expect(ensureClock(play).supply).toBe(supply);
    expect(() => recordVisit(play, a.id, CITADEL, 4)).toThrow("0 to 3");
  });

  it("the count kept from the drops does not stand in for an answer", () => {
    const { play, a } = setup();
    a.spaceId = VILLAGE;
    setBuildingSkulls(play, VILLAGE, 3);
    expect(visitedSkulls(play, a.id, VILLAGE)).toBeNull();
  });
});
