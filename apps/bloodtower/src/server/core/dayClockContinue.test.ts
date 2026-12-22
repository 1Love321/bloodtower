import { describe, expect, it } from "vitest";
import { initPlayState } from "../../engine/loops/chapter/playState.ts";
import {
  clockLog,
  clockSnapshot,
  ensureClock,
  recordBuildingDrop,
  recordHeldSkull,
  setHeroSheet,
} from "../../engine/loops/day/clock.ts";
import { reachOpening, skipOpening } from "../../engine/loops/event/fightKit.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { parseShellCheckpoint, shellCheckpointFromState } from "./shellCheckpoint.ts";

// C3 EV-19: Continue after a quit must bring back the day clock, not a blank one.
describe("Continue keeps the day clock", () => {
  it("restores supply, skulls per building and the day log from the checkpoint", () => {
    const play = initPlayState("c3-day-1", PROVING_GROUNDS_PLAY);
    const state: ShellState = {
      ...initialShellState({ sessionId: "s1", seed: "c3-day-1" }),
      play,
    };
    const buildings = play.content.board.spaces.filter((space) => Boolean(space.building));
    const first = buildings[0];
    const second = buildings[1];
    if (!first || !second) throw new Error("The test board needs two buildings.");

    setHeroSheet(play, "hero-a", { helpingVirtues: 1, corruptions: 2 });
    expect(recordBuildingDrop(play, first.id, first.kingdom)).toBe(true);
    expect(recordBuildingDrop(play, first.id, first.kingdom)).toBe(true);
    expect(recordBuildingDrop(play, second.id, second.kingdom)).toBe(true);
    expect(recordHeldSkull(play)).toBe(true);
    const before = clockSnapshot(play);
    const log = clockLog(play);
    expect(before.supply).toBe(18);

    const row = JSON.parse(JSON.stringify(shellCheckpointFromState(state))) as unknown;
    const restored = parseShellCheckpoint(row);
    const restoredPlay = restored.play;
    if (!restoredPlay) throw new Error("The checkpoint lost the play state.");
    expect(restoredPlay).not.toBe(play);

    expect(clockSnapshot(restoredPlay)).toEqual(before);
    expect(clockLog(restoredPlay)).toEqual(log);
    const clock = ensureClock(restoredPlay);
    expect(clock.held).toBe(1);
    expect(clock.heroes["hero-a"]).toEqual({ helpingVirtues: 1, corruptions: 2 });
  });

  const supply = (value: number) => ({
    gold: { won_quest: 10 },
    skulls: { supply: value },
  });
  const save = (state: ShellState) =>
    JSON.parse(JSON.stringify(shellCheckpointFromState(state))) as {
      play: { content: { tuning?: unknown } };
      dayClock?: unknown;
    };
  const clockOf = (state: ShellState) => {
    if (!state.play) throw new Error("The checkpoint lost the play state.");
    return ensureClock(state.play);
  };

  it("keeps the supply and numbers the game began with when the pack has changed since (#1219)", () => {
    const row = save(skipOpening(reachOpening(supply(24))));
    row.play.content.tuning = supply(22);
    const clock = clockOf(parseShellCheckpoint(row));
    expect(clock.supply).toBe(24);
    expect(clock.tuning.supply).toBe(24);
  });

  it("replays a log from the opening onto the supply in its own save (#1219)", () => {
    const row = save(reachOpening(supply(24)));
    expect(clockOf(skipOpening(parseShellCheckpoint(row))).supply).toBe(24);
  });

  it("a save from before the day clock was kept has the 24 its game began with (#1219)", () => {
    const row = save(skipOpening(reachOpening()));
    delete row.dayClock;
    const clock = clockOf(parseShellCheckpoint(row));
    expect(clock.supply).toBe(24);
    // The most it can hold is 24 too, so Infused can give back the first skull that fell.
    expect(clock.tuning.supply).toBe(24);
  });

  it("a save from inside the opening, from before its tuning was kept, begins with 24 (#1219)", () => {
    for (const tuning of [supply(24), undefined]) {
      const row = save(reachOpening(tuning)) as ReturnType<typeof save> & { startTuning?: unknown };
      delete row.startTuning;
      const clock = clockOf(skipOpening(parseShellCheckpoint(row)));
      expect(clock.supply).toBe(24);
      expect(clock.tuning.supply).toBe(24);
    }
  });
});
