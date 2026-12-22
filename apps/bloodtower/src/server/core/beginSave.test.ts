import { afterEach, describe, expect, it } from "vitest";
import type { ShellEvent } from "../../engine/loops/session/events.ts";
import { TEST_STORY } from "../../engine/loops/session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { stepShell } from "../../engine/loops/session/stepShell.ts";
import { openDatabase } from "../db/client.ts";
import { createEventStore } from "../events/store.ts";
import { shellCheckpointFromState } from "./shellCheckpoint.ts";
import { continueShellFromCheckpoint } from "./shellContinue.ts";

// #1186: a save from when Begin was a screen of its own goes back to the last setup step, and the
// story starts from there once, whether the Begin press was already logged or is still to come.

const GAME = "game-begin";
const PAD = "ipad-0";
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const press = (promptId: string, actionId = "continue"): ShellEvent => ({
  kind: "press",
  v: 1,
  deviceId: PAD,
  promptId,
  actionId,
});

/** The table on its last setup step, with the purse spun: the state Begin used to follow. */
const lastSetupStep = (): ShellState => {
  let state: ShellState = {
    ...initialShellState({ sessionId: "s1", seed: "begin-save", stories: [TEST_STORY] }),
    playContent: PROVING_GROUNDS_PLAY,
  };
  const step = (event: ShellEvent) => {
    state = stepShell(state, event).state;
  };
  step({ kind: "start-session", v: 1, sessionId: "s1", seed: "begin-save" });
  step({ kind: "device-join", v: 1, deviceId: PAD });
  step(press("base-board-done", "board-set-up"));
  step(press("play-without-tower", "play-without-tower"));
  step(press("continue-pick-story-test"));
  step(press("continue-game-settings"));
  for (const hero of TEST_STORY.heroes)
    step({ kind: "hero-hold", v: 1, deviceId: PAD, heroId: hero.id, action: "take" });
  step(press("continue-claim-heroes"));
  for (const [index, row] of state.setupSteps.entries()) {
    if (row.id === "starting-purse") step(press(`spin-setup-${row.id}`, "spin"));
    if (index < state.setupSteps.length - 1) step(press(`continue-setup-${row.id}`));
  }
  expect(state.screen).toBe("setup");
  expect(state.setupAt).toBe(state.setupSteps.length - 1);
  return state;
};

/** The same table as a save written before #1186, and the events logged after it. */
const restore = (later: ShellEvent[]) => {
  const opened = openDatabase(":memory:");
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
  const row = JSON.parse(JSON.stringify(shellCheckpointFromState(lastSetupStep())));
  row.screen = "begin";
  row.setupAt = row.setupSteps.length;
  row.offered = [{ promptId: "continue-begin", actionId: "continue", open: true }];
  for (const frame of row.loops.stack)
    if (frame.loopId === "game") frame.local = { ...frame.local, phase: "begin" };
  const stamp = {
    gameId: GAME,
    atMonoMs: 0,
    atWall: "2026-12-20T00:00:00.000Z",
    seed: "begin-save",
    packVersion: "0.1.0",
    engineVersion: "0.0.0",
  };
  store.writeCheckpoint({ ...stamp, day: 1, afterEventSeq: 0, stateJson: JSON.stringify(row) });
  for (const event of later)
    store.append({ ...stamp, kind: "shell", payload: { v: 1, event }, deviceId: PAD });
  return continueShellFromCheckpoint(store, {
    gameId: GAME,
    packVersion: stamp.packVersion,
    engineVersion: stamp.engineVersion,
    meta: { seed: stamp.seed },
    atMonoMs: 0,
    atWall: stamp.atWall,
  } as Parameters<typeof continueShellFromCheckpoint>[1]).state;
};

describe("a save on the old Begin screen (#1186)", () => {
  it("waits on the last setup step, and its Done starts the story once", () => {
    const state = restore([]);
    const last = state.setupSteps.at(-1)?.id;
    expect(state.screen).toBe("setup");
    expect(state.openingIndex).not.toBe(0);
    expect(state.offered.filter((row) => row.open).map((row) => row.promptId)).toContain(
      `continue-setup-${last}`,
    );
    const begun = stepShell(state, press(`continue-setup-${last}`)).state;
    expect(begun.screen).toBe("play");
    expect(begun.openingIndex).toBe(0);
    expect(stepShell(begun, press("continue-begin")).state.openingIndex).toBe(0);
  });

  it("replays the Begin press and the opening presses logged after it", () => {
    const state = restore([press("continue-begin"), press("continue-opening-grey-stair-01")]);
    expect(state.screen).toBe("play");
    expect(state.openingIndex).toBe(1);
  });

  it("replays the Begin press when something else was logged between it and the save", () => {
    const state = restore([
      { kind: "device-join", v: 1, deviceId: "ipad-1" },
      { kind: "device-drop", v: 1, deviceId: "ipad-1" },
      press("continue-begin"),
    ]);
    expect(state.screen).toBe("play");
    expect(state.openingIndex).toBe(0);
  });
});
