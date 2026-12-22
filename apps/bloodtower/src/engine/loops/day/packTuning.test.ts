import { describe, expect, it } from "vitest";
import { initPlayState } from "../chapter/playState.ts";
import { reachOpening, skipOpening } from "../event/fightKit.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { checkChapter, ensureClock, recordHeldSkull } from "./clock.ts";

/** Every number differs from the built-in one, so a game that ignores the pack fails. */
const PACK = {
  gold: { won_quest: 10 },
  day: { move_roll: { dice: "1d1", floor: 5 } },
  skulls: {
    supply: 9,
    drops_a_night: { heroes_1_to_2: 1, heroes_3_to_4: { each_night: 3, every_other_night: 4 } },
  },
};

describe("a new game plays on its pack's numbers (#1219)", () => {
  it("takes the supply, the drops and the moves from the story's tuning", () => {
    const { play } = skipOpening(reachOpening(PACK));
    if (!play) throw new Error("No play state.");
    const clock = ensureClock(play);
    expect(clock.supply).toBe(9);
    expect(clock.tuning.dropThreeOrFourEach).toBe(3);
    expect(clock.tuning.dropThreeOrFourOther).toBe(4);
    expect(Object.values(play.dayRolls)).toEqual([5]);
    // The heroes' sheets are kept: the numbers are there before the heroes are.
    expect(clock.heroes["hero-a"]?.hp).toEqual({ hp: 9, max: 9 });
  });

  it("DEC-1008: starts with 22 in reserve and none on the Board when the pack says nothing", () => {
    const { play } = skipOpening(reachOpening());
    if (!play) throw new Error("No play state.");
    const clock = ensureClock(play);
    expect(clock.supply).toBe(22);
    expect(clock.held).toBe(0);
    expect(Object.values(clock.skulls).every((count) => count === 0)).toBe(true);
  });

  it("DEC-905: the pack's last skull still loses the game", () => {
    const { play } = skipOpening(reachOpening({ ...PACK, skulls: { supply: 1 } }));
    if (!play) throw new Error("No play state.");
    const clock = ensureClock(play);
    expect(checkChapter(clock)).toEqual({ lost: false });
    expect(recordHeldSkull(play)).toBe(true);
    expect(clock.outcome).toEqual({ lost: true, reason: "skulls" });
    expect(checkChapter(clock)).toEqual({ lost: true, reason: "skulls" });
  });

  it("a test seed's supply wins over the pack's", () => {
    const play = initPlayState("s~test-supply:3", { ...PROVING_GROUNDS_PLAY, tuning: PACK });
    expect(ensureClock(play).supply).toBe(3);
  });
});
