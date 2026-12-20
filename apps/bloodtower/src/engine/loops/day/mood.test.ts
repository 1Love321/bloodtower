import { DEFAULT_MOOD_CUTS } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { initPlayState } from "../chapter/playState.ts";
import { TEST_STORY } from "../session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { bindShellState, clearShellState, takePendingTowerCommands } from "../session/shellRef.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { projectShellView } from "../session/view.ts";
import {
  captureClock,
  checkChapter,
  configureDayClock,
  ensureClock,
  peekClock,
  restoreClock,
} from "./clock.ts";
import { lastMoveRollMood, MOVE_ROLL_CUE_SOUND_INDEX, requestMoveRollCue } from "./cues.ts";
import { publicMood } from "./mood.ts";

const seated = (supply: number) => {
  const play = initPlayState("mood", PROVING_GROUNDS_PLAY);
  configureDayClock(play, { supply });
  const state: ShellState = {
    ...initialShellState({ sessionId: "s", seed: "mood", stories: [TEST_STORY] }),
    screen: "play",
    play,
    towerLinked: true,
  };
  return { play, state };
};

describe("public reserve mood (#1139)", () => {
  it("covers each provisional boundary from the live reserve", () => {
    expect(publicMood(seated(DEFAULT_MOOD_CUTS.watching_min).play)).toBe("watching");
    expect(publicMood(seated(DEFAULT_MOOD_CUTS.watching_min - 1).play)).toBe("hungry");
    expect(publicMood(seated(DEFAULT_MOOD_CUTS.hungry_min).play)).toBe("hungry");
    expect(publicMood(seated(DEFAULT_MOOD_CUTS.hungry_min - 1).play)).toBe("furious");
  });

  it("recovers after Cleanse returns a skull to the reserve", () => {
    const { play } = seated(DEFAULT_MOOD_CUTS.hungry_min - 1);
    expect(publicMood(play)).toBe("furious");
    ensureClock(play).supply += 1;
    expect(publicMood(play)).toBe("hungry");
  });

  it("keeps zero as Furious and still applies the existing loss rule", () => {
    const { play } = seated(0);
    expect(publicMood(play)).toBe("furious");
    expect(checkChapter(ensureClock(play))).toEqual({ lost: true, reason: "skulls" });
  });

  it("shows unknown reserve as null, never a guessed mood", () => {
    const { play, state } = seated(12);
    const unknown = { ...play };
    const unknownState = { ...state, play: unknown };
    expect(publicMood(unknown)).toBeNull();
    expect(publicMood(null)).toBeNull();
    const first = projectShellView(unknownState);
    const second = projectShellView(unknownState);
    expect(first.table?.mood ?? null).toBeNull();
    expect(second.table?.mood ?? null).toBeNull();
    expect(first.gear?.party.length).toBeGreaterThan(0);
    expect(peekClock(unknown)).toBeNull();
    bindShellState({ ...unknownState, towerLinked: true });
    try {
      requestMoveRollCue();
      expect(lastMoveRollMood()).toBeNull();
      expect(peekClock(unknown)).toBeNull();
    } finally {
      clearShellState();
      takePendingTowerCommands();
    }
  });

  it("restores mood from an old save that has no mood field", () => {
    const { play } = seated(20);
    const saved = captureClock(play);
    if (!saved) throw new Error("expected a clock");
    const { moodCuts: _dropped, ...tuningWithoutMood } = saved.tuning;
    const oldSave = { ...saved, supply: 7, tuning: tuningWithoutMood as typeof saved.tuning };
    const next = initPlayState("mood-old", PROVING_GROUNDS_PLAY);
    restoreClock(next, oldSave);
    expect(publicMood(next)).toBe("furious");
    expect(captureClock(next)?.supply).toBe(7);
  });

  it("resolves mood for a pack with no mood art", () => {
    const { play, state } = seated(18);
    expect(play.content.tuning).toBeUndefined();
    expect(publicMood(play)).toBe("watching");
    const view = projectShellView(state);
    expect(view.table?.mood).toBe("watching");
    expect(view.table?.mood).not.toMatch(/kingdom|space|building|target/);
  });

  it("sends the existing move-roll cue with no target and no extra RNG", () => {
    const { play, state } = seated(9);
    const beforeSeq = play.rngSeq;
    bindShellState(state);
    try {
      requestMoveRollCue();
      const commands = takePendingTowerCommands();
      expect(commands).toEqual([
        {
          capabilityId: "sound.play-stateful",
          params: { soundIndex: MOVE_ROLL_CUE_SOUND_INDEX, volume: 2 },
        },
      ]);
      expect(JSON.stringify(commands)).not.toMatch(/kingdom|space|building|target/);
      expect(play.rngSeq).toBe(beforeSeq);
      expect(publicMood(play)).toBe("hungry");
      expect(lastMoveRollMood()).toBe("hungry");
    } finally {
      clearShellState();
      takePendingTowerCommands();
    }
  });
});
