import { createRng } from "@dark-tower/rng";
import { describe, expect, it } from "vitest";
import { initPlayState } from "../loops/chapter/playState.ts";
import { PROVING_GROUNDS_PLAY } from "../loops/session/playContent.ts";
import { initialShellState } from "../loops/session/state.ts";
import { pickPress } from "./autoplay.ts";
import { formatSimReport } from "./report.ts";
import { simulateBatch, simulateGame } from "./runner.ts";

describe("Proving Grounds day slice", () => {
  it("gives every group 3 moves on every day, and rolls nothing for them (#1220)", () => {
    const game = simulateGame("moves-test", 3, createRng("moves-test"));
    expect(game.days.length).toBeGreaterThanOrEqual(1);
    for (const day of game.days) {
      expect(Object.values(day.moves).length).toBeGreaterThan(0);
      for (const moves of Object.values(day.moves)) expect(moves).toBe(3);
    }
  });

  it("never reports a fallen building, which it has no Board to see (#1222)", () => {
    const state = initialShellState({ sessionId: "sim", seed: "fell", stories: [] });
    const offer = (promptId: string, actionId: string) => ({ promptId, actionId, open: true });
    state.offered = [
      offer("skull-fell--1--N-dayside", "record"),
      offer("skull-fell--1--E-duwani", "record"),
      offer("skull-put-day-1", "continue"),
    ];
    const rng = createRng("fell");
    for (let at = 0; at < 20; at += 1) {
      expect(pickPress(state, rng)?.promptId).toBe("skull-put-day-1");
    }
  });

  it("starts one hero per kingdom at its citadel", () => {
    const play = initPlayState("start-test", PROVING_GROUNDS_PLAY);
    expect(play.groups).toHaveLength(4);
    for (const group of play.groups) {
      const space = play.content.board.spaceById.get(group.spaceId);
      expect(space?.building).toBe("citadel");
    }
  });

  it("simulates days headlessly with a stable report for the same seed", () => {
    const a = formatSimReport(simulateBatch(2, 2, "stable"), 1);
    const b = formatSimReport(simulateBatch(2, 2, "stable"), 1);
    expect(a).toBe(b);
    expect(a).toContain("games=2");
    expect(a).toContain("Day 1");
  });

  it("plays at least one group action per day in a short run", () => {
    const game = simulateGame("action-test", 1, createRng("action-test"));
    expect(game.days.length).toBeGreaterThanOrEqual(1);
    const day = game.days[0];
    const actionCount = Object.values(day?.groups ?? {}).reduce((n, acts) => n + acts.length, 0);
    expect(actionCount).toBeGreaterThan(0);
  });
});
