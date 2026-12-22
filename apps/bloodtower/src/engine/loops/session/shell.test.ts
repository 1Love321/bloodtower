import { describe, expect, it } from "vitest";
import {
  OPENING_MOMENTS,
  OPENING_SKIP_ACTION,
  OPENING_SKIP_PROMPT,
  openingWaitId,
} from "../../../protocols/opening.ts";
import type { PressEvent } from "../../events.ts";
import { project } from "../../views/project.ts";
import { configureChapters } from "../chapter/chapters.ts";
import { ensureClock, setHeroSheet } from "../day/clock.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { configureQuests } from "../quest/store.ts";
import { enterConnectEvents, enterWithoutEvents } from "./enterKit.ts";
import type { ShellEvent } from "./events.ts";
import { towerLine } from "./hub.ts";
import { mergeSetupSteps, type ShellStory, TEST_STORY } from "./pack.ts";
import { PLACE_CAPTION } from "./placeCaption.ts";
import { initialShellState } from "./state.ts";
import { refreshOffersAfterRestore, stepShell } from "./stepShell.ts";
import { TOWER_DISCONNECTED, TOWER_READY } from "./tower.ts";
import { projectShellView } from "./view.ts";

const press = (deviceId: string, promptId: string, actionId: string): PressEvent => ({
  kind: "press",
  v: 1,
  deviceId,
  promptId,
  actionId,
});

/** The host's clock ran out on an opening moment. */
const openingEnds = (momentId: string) => ({
  kind: "wait-end" as const,
  v: 1 as const,
  waitId: openingWaitId(momentId),
  cause: "timeout" as const,
});

const takeHero = (deviceId: string, heroId: string) => ({
  kind: "hero-hold" as const,
  v: 1 as const,
  deviceId,
  heroId,
  action: "take" as const,
});

const start = () =>
  stepShell(initialShellState({ sessionId: "s", seed: "seed", stories: [TEST_STORY] }), {
    kind: "start-session",
    v: 1,
    seed: "seed",
    sessionId: "sess-1",
  }).state;

const runPresses = (state: ReturnType<typeof start>, presses: ShellEvent[]) => {
  let cursor = state;
  for (const p of presses) {
    cursor = stepShell(cursor, p).state;
  }
  return cursor;
};

describe("session loop start", () => {
  it("starts on the join and runs the tower block once, in the Enter", () => {
    let state = start();
    expect(state.screen).toBe("table-join");
    state = runPresses(state, enterConnectEvents());
    expect(state.enter).toBeNull();
    expect(state.towerChoice).toBe("connect");
    expect(state.screen).toBe("pick-story");
    expect(state.towerLinked).toBe(true);
  });

  it("Play without Tower reaches pick-story and does not pause a tower that was never connected", () => {
    let state = start();
    expect(state.activeGameId).toBe("game-1");
    state = runPresses(state, enterWithoutEvents());
    expect(state.activeGameId).toBe(`game-${state.eventSeq}`);
    expect(state.screen).toBe("pick-story");
    expect(state.towerLinked).toBe(false);
    expect(state.towerChoice).toBe("without");
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    expect(state.pause).toBeNull();
    expect(state.screen).toBe("pick-story");
  });

  it("stays on the join when a tower snapshot is already ready", () => {
    let state = start();
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_READY }).state;
    expect(state.screen).toBe("table-join");
    expect(state.towerLinked).toBe(false);
    expect(state.offered.filter((offer) => offer.open)).toEqual([]);
  });
});

describe("setup steps include seals and skulls", () => {
  it("prepends the engine core step before pack steps", () => {
    const steps = mergeSetupSteps([
      { id: "lay-out-board", label: "Lay out the board and orient the kingdoms." },
      { id: "place-heroes", label: "Stand each hero on their start building." },
    ]);
    expect(steps[0]?.id).toBe("seals-and-skulls");
    expect(steps.map((step) => step.id)).toEqual([
      "seals-and-skulls",
      "lay-out-board",
      "place-heroes",
    ]);
  });
});

describe("game setup forward and back", () => {
  const throughTower = () => runPresses(start(), [...enterConnectEvents()]);

  const chooseStory = (state: ReturnType<typeof start>) =>
    runPresses(state, [press("ipad-0", `continue-pick-story-${state.focusStoryId}`, "continue")]);

  it("walks pick-story, game-settings, claim-heroes, each setup step, and begin forward", () => {
    let state = chooseStory(throughTower());
    expect(state.screen).toBe("game-settings");
    state = runPresses(state, [press("ipad-0", "continue-game-settings", "continue")]);
    expect(state.screen).toBe("claim-heroes");

    for (const [index, hero] of TEST_STORY.heroes.entries()) {
      const deviceId = `ipad-${index}`;
      state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
      state = stepShell(state, {
        kind: "hero-hold",
        v: 1,
        deviceId,
        heroId: hero.id,
        action: "take",
      }).state;
    }
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    expect(state.screen).toBe("setup");
    expect(state.setupSteps[0]?.id).toBe("seals-and-skulls");

    for (const step of state.setupSteps) {
      expect(state.screen).toBe("setup");
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    expect(state.screen).toBe("play");
    expect(state.autosave).not.toBeNull();
    expect(state.openingIndex).toBe(0);
    expect(state.offered.some((offer) => offer.actionId === "walk")).toBe(false);
    expect(projectShellView(state).narration?.lineId).toBe("grey-stair.01");
    for (const momentId of OPENING_MOMENTS) {
      expect(projectShellView(state).narration?.lineId).toBe(momentId);
      expect(state.offered.some((offer) => offer.promptId === OPENING_SKIP_PROMPT)).toBe(true);
      expect(state.offered.some((offer) => offer.actionId === "walk")).toBe(false);
      state = runPresses(state, [openingEnds(momentId)]);
    }
    expect(state.openingIndex).toBe(OPENING_MOMENTS.length);
    expect(state.offered.some((offer) => offer.promptId.includes("roll-done"))).toBe(true);
    expect(state.offered.some((offer) => offer.actionId === "walk")).toBe(false);
    expect(state.play?.groups.every((group) => group.heroIds.length === 1)).toBe(true);
  });

  it("backs out of claim-heroes and game-settings per D31", () => {
    let state = chooseStory(throughTower());
    state = runPresses(state, [
      press("ipad-0", "continue-game-settings", "continue"),
      press("ipad-0", "back-claim-heroes", "back"),
    ]);
    expect(state.screen).toBe("game-settings");
    state = runPresses(state, [press("ipad-0", "back-game-settings", "back")]);
    expect(state.screen).toBe("pick-story");
    expect(state.chosenStoryId).toBeNull();
  });

  const atClaimHeroes = () => {
    let state = chooseStory(throughTower());
    state = runPresses(state, [press("ipad-0", "continue-game-settings", "continue")]);
    for (const [index, hero] of TEST_STORY.heroes.entries()) {
      const deviceId = `ipad-${index}`;
      state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
      state = stepShell(state, {
        kind: "hero-hold",
        v: 1,
        deviceId,
        heroId: hero.id,
        action: "take",
      }).state;
    }
    return state;
  };

  it("backs through each setup step to the previous step or claim-heroes", () => {
    let state = atClaimHeroes();
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    expect(state.screen).toBe("setup");
    const steps = state.setupSteps;
    expect(steps.length).toBeGreaterThanOrEqual(2);
    const first = steps[0];
    const second = steps[1];
    if (!first || !second) throw new Error("Expected at least two setup steps.");

    if (first.id === "starting-purse")
      state = runPresses(state, [press("ipad-0", `spin-setup-${first.id}`, "spin")]);
    state = runPresses(state, [press("ipad-0", `continue-setup-${first.id}`, "continue")]);
    expect(state.screen).toBe("setup");
    expect(state.setupAt).toBe(1);

    state = runPresses(state, [press("ipad-0", `back-setup-${second.id}`, "back")]);
    expect(state.screen).toBe("setup");
    expect(state.setupAt).toBe(0);

    state = runPresses(state, [press("ipad-0", `back-setup-${first.id}`, "back")]);
    expect(state.screen).toBe("claim-heroes");
  });

  it("names the press that starts the story, and the last setup step goes straight to play", () => {
    let state = atClaimHeroes();
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    const last = state.setupSteps.at(-1);
    if (!last) throw new Error("Expected a setup step.");
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      const done = projectShellView(state).actions.find(
        (action) => action.promptId === `continue-setup-${step.id}`,
      );
      expect(done?.label).toBe(step.id === last.id ? "Begin the story" : "Done");
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    expect(state.screen).toBe("play");
    expect(state.openingIndex).toBe(0);
  });
});

describe("pauses", () => {
  const inPlay = () => {
    let state = start();
    state = runPresses(state, [
      ...enterConnectEvents(),
      press("ipad-0", `continue-pick-story-${state.focusStoryId}`, "continue"),
      press("ipad-0", "continue-game-settings", "continue"),
    ]);
    for (const [index, hero] of TEST_STORY.heroes.entries()) {
      const deviceId = `ipad-${index}`;
      state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
      state = stepShell(state, {
        kind: "hero-hold",
        v: 1,
        deviceId,
        heroId: hero.id,
        action: "take",
      }).state;
    }
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    return state;
  };

  it("pauses when an iPad drops until every hero is claimed again", () => {
    let state = inPlay();
    state = stepShell(state, { kind: "device-drop", v: 1, deviceId: "ipad-0" }).state;
    expect(state.stage).toBe("paused");
    expect(state.pause?.cause).toBe("disconnect");

    state = stepShell(state, { kind: "device-join", v: 1, deviceId: "ipad-0" }).state;
    state = stepShell(state, {
      kind: "hero-hold",
      v: 1,
      deviceId: "ipad-0",
      heroId: "hero-a",
      action: "take",
    }).state;
    expect(state.stage).toBe("playing");
    expect(state.pause).toBeNull();
  });

  it("keeps a tower-lost pause after iPad heroes are reclaimed (DEC-155)", () => {
    let state = inPlay();
    state = stepShell(state, {
      kind: "tower-snapshot",
      v: 1,
      tower: TOWER_DISCONNECTED,
    }).state;
    expect(state.pause?.cause).toBe("tower-lost");

    state = stepShell(state, { kind: "device-drop", v: 1, deviceId: "ipad-0" }).state;
    expect(state.pause?.cause).toBe("disconnect");

    state = stepShell(state, { kind: "device-join", v: 1, deviceId: "ipad-0" }).state;
    state = stepShell(state, {
      kind: "hero-hold",
      v: 1,
      deviceId: "ipad-0",
      heroId: "hero-a",
      action: "take",
    }).state;

    expect(state.stage).toBe("paused");
    expect(state.pause?.cause).toBe("tower-lost");
    expect(state.tower.connection).not.toBe("connected");
    expect(state.offered.some((o) => o.actionId === "reconnect" && o.open)).toBe(true);
  });

  it("does not offer Reconnect on an iPad-drop pause", () => {
    let state = inPlay();
    state = stepShell(state, { kind: "device-drop", v: 1, deviceId: "ipad-0" }).state;
    expect(state.pause?.cause).toBe("disconnect");
    expect(state.offered.some((o) => o.actionId === "reconnect")).toBe(false);
    expect(state.offered.some((o) => o.actionId === "quit-story" && o.open)).toBe(true);
  });

  it("pauses on a lost tower until Reconnect is pressed, then runs the tower check", () => {
    let state = inPlay();
    state = stepShell(state, {
      kind: "tower-snapshot",
      v: 1,
      tower: TOWER_DISCONNECTED,
    }).state;
    expect(state.pause?.cause).toBe("tower-lost");
    const serial = state.pauseSerial;
    // Reconnect, Go on without, Quit, in that order (DEC-301).
    expect(
      projectShellView(state)
        .actions.filter((action) => action.open)
        .map((action) => action.label),
    ).toEqual(["Reconnect", "Go on without", "Quit"]);
    const pressed = stepShell(state, press("ipad-0", `pause-${serial}-reconnect`, "reconnect"));
    state = pressed.state;
    expect(pressed.effects).toContainEqual({
      kind: "tower-command",
      v: 1,
      capabilityId: "tower.connect",
      params: {},
    });
    expect(state.screen).toBe("tower-wake");
    expect(state.pause).not.toBeNull();
    state = stepShell(state, {
      kind: "tower-result",
      v: 1,
      capabilityId: "tower.connect",
      ok: true,
    }).state;
    // The tower check asks for one press before play goes on.
    expect(state.screen).toBe("tower-wake");
    expect(state.offered.map((offer) => offer.actionId)).toEqual(["tower-calibrate"]);
    state = runPresses(state, [press("ipad-0", "tower-calibrate", "tower-calibrate")]);
    state = stepShell(state, {
      kind: "tower-result",
      v: 1,
      capabilityId: "tower.calibrate",
      ok: true,
    }).state;
    expect(state.pause).toBeNull();
    expect(state.reconnect).toBeNull();
    expect(state.screen).toBe("play");
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_READY }).state;
    expect(state.stage).toBe("playing");
  });

  it("a failed Reconnect goes back to the three-button pause", () => {
    let state = inPlay();
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    state = runPresses(state, [
      press("ipad-0", `pause-${state.pauseSerial}-reconnect`, "reconnect"),
    ]);
    state = stepShell(state, {
      kind: "tower-result",
      v: 1,
      capabilityId: "tower.connect",
      ok: false,
    }).state;
    expect(state.screen).toBe("pause");
    expect(state.reconnect).toBeNull();
    expect(
      projectShellView(state)
        .actions.filter((action) => action.open)
        .map((action) => action.actionId),
    ).toEqual(["reconnect", "go-on-without", "quit-story"]);
  });

  it("Go on without keeps the game going with no tower and reads without the tower", () => {
    let state = inPlay();
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    const pressed = stepShell(
      state,
      press("ipad-0", `pause-${state.pauseSerial}-go-without`, "go-on-without"),
    );
    state = pressed.state;
    expect(pressed.effects.some((effect) => effect.kind === "tower-command")).toBe(false);
    expect(state.pause).toBeNull();
    expect(state.screen).toBe("play");
    expect(state.towerWithout).toBe(true);
    expect(state.towerLinked).toBe(false);
    // The paused node offers its press again.
    expect(
      state.offered.some((offer) => offer.open && offer.promptId === OPENING_SKIP_PROMPT),
    ).toBe(true);
    // A later snapshot of the same lost tower does not pause again.
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    expect(state.pause).toBeNull();
    expect(towerLine(state)).toBe("without the tower");
  });
});

describe("quit story and session screen", () => {
  it("ends as quit, keeps autosave, and lands on the session screen", () => {
    let state = start();
    state = runPresses(state, [
      ...enterConnectEvents(),
      press("ipad-0", `continue-pick-story-${state.focusStoryId}`, "continue"),
      press("ipad-0", "continue-game-settings", "continue"),
    ]);
    for (const [index, hero] of TEST_STORY.heroes.entries()) {
      const deviceId = `ipad-${index}`;
      state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
      state = stepShell(state, {
        kind: "hero-hold",
        v: 1,
        deviceId,
        heroId: hero.id,
        action: "take",
      }).state;
    }
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    const autosave = state.autosave;
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    state = runPresses(state, [press("ipad-0", `pause-${state.pauseSerial}-quit`, "quit-story")]);
    expect(state.screen).toBe("session");
    expect(state.autosave).toEqual(autosave);
    expect(state.enter).toBeNull();
  });

  const withAutosave = () => ({
    ...start(),
    autosave: { gameId: "game-1", packId: "test", seed: "seed", day: 2 },
  });

  it("pauses on Continue when the autosave resumes but the tower is not ready (MEC-018)", () => {
    let state = runPresses(withAutosave(), enterConnectEvents());
    // Connected, but its calibration was lost: a tower that is gone pauses before Continue (#1195).
    state = stepShell(state, {
      kind: "tower-snapshot",
      v: 1,
      tower: { ...state.tower, calibrated: { state: "known", calibrated: false } },
    }).state;
    expect(state.offered.some((o) => o.promptId === "continue-saved-game" && o.open)).toBe(true);
    state = runPresses(state, [press("ipad-0", "continue-saved-game", "continue")]);
    expect(state.resumedFromAutosave).toBe(true);
    expect(state.stage).toBe("paused");
    expect(state.pause?.cause).toBe("tower-lost");
  });

  it("offers Continue above the stories on Pick story while an autosave exists", () => {
    const state = runPresses(withAutosave(), enterConnectEvents());
    expect(state.screen).toBe("pick-story");
    expect(state.autosave).not.toBeNull();
    const open = state.offered.filter((o) => o.open).map((o) => o.promptId);
    expect(open[0]).toBe("continue-saved-game");
    expect(open).toContain(`continue-pick-story-${state.focusStoryId}`);
  });

  it("offers no Continue on Pick story without an autosave (EV-02)", () => {
    const state = runPresses(start(), enterConnectEvents());
    expect(state.autosave).toBeNull();
    expect(state.offered.some((o) => o.promptId === "continue-saved-game")).toBe(false);
    const view = projectShellView(state);
    expect(view.actions.some((action) => action.label === "Continue")).toBe(false);
  });
});

describe("done for tonight", () => {
  it("asks, then ends the session", () => {
    let state = start();
    state = runPresses(state, [
      ...enterConnectEvents(),
      press("ipad-0", `continue-pick-story-${state.focusStoryId}`, "continue"),
      press("ipad-0", "continue-game-settings", "continue"),
    ]);
    for (const [index, hero] of TEST_STORY.heroes.entries()) {
      const deviceId = `ipad-${index}`;
      state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
      state = stepShell(state, {
        kind: "hero-hold",
        v: 1,
        deviceId,
        heroId: hero.id,
        action: "take",
      }).state;
    }
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    state = runPresses(state, [
      press("ipad-0", `pause-${state.pauseSerial}-quit`, "quit-story"),
      press("ipad-0", "session-done-tonight", "done-for-tonight"),
    ]);
    expect(state.screen).toBe("session");
    expect(state.confirm).toBe("done");
    expect(state.sessionEnded).toBe(false);
    state = runPresses(state, [press("ipad-0", "session-done-confirm", "done-for-tonight")]);
    expect(state.screen).toBe("session-over");
    expect(state.sessionEnded).toBe(true);
  });
});

/** `momentCount` is how many opening Continues to press. `0` sits on grey-stair.01. */
const throughOpening = (momentCount: number) => {
  let state = runPresses(start(), [
    ...enterWithoutEvents(),
    press("ipad-0", `continue-pick-story-${"test"}`, "continue"),
    press("ipad-0", "continue-game-settings", "continue"),
  ]);
  for (const [index, hero] of TEST_STORY.heroes.entries()) {
    const deviceId = `ipad-${index}`;
    state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
    state = stepShell(state, {
      kind: "hero-hold",
      v: 1,
      deviceId,
      heroId: hero.id,
      action: "take",
    }).state;
  }
  state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
  for (const step of state.setupSteps) {
    if (step.id === "starting-purse")
      state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
    state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
  }
  for (let index = 0; index < momentCount; index += 1) {
    const momentId = OPENING_MOMENTS[index];
    if (!momentId) break;
    state = runPresses(state, [openingEnds(momentId)]);
  }
  return state;
};

const playWithoutTower = () => throughOpening(OPENING_MOMENTS.length);

const reachPlay = (linked: boolean) => {
  if (!linked) return playWithoutTower();
  let state = start();
  const storyId = state.focusStoryId;
  state = runPresses(state, [
    ...enterConnectEvents(),
    press("ipad-0", `continue-pick-story-${storyId}`, "continue"),
    press("ipad-0", "continue-game-settings", "continue"),
  ]);
  for (const [index, hero] of TEST_STORY.heroes.entries()) {
    const deviceId = `ipad-${index}`;
    state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
    state = stepShell(state, {
      kind: "hero-hold",
      v: 1,
      deviceId,
      heroId: hero.id,
      action: "take",
    }).state;
  }
  state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
  for (const step of state.setupSteps) {
    if (step.id === "starting-purse")
      state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
    state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
  }
  state = runPresses(state, [press("ipad-0", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION)]);
  return state;
};

const DONE = ["session-done-tonight", "session-done-confirm"] as const;

const finishTonight = (state: ReturnType<typeof start>) => {
  const first = stepShell(state, press("ipad-0", DONE[0], "done-for-tonight"));
  return stepShell(first.state, press("ipad-0", DONE[1], "done-for-tonight"));
};

describe("C2/06 session screen", () => {
  it("menu quit keeps the autosave, records the game once, and lists it (EV-01)", () => {
    const playing = reachPlay(false);
    const autosave = playing.autosave;
    const quit = stepShell(playing, press("ipad-0", "menu-quit", "quit-story"));
    expect(quit.state.screen).toBe("session");
    expect(quit.state.autosave).toEqual(autosave);
    // The record also carries what DEC-116 asks for: the story, party size, heroes and how it ended.
    expect(quit.effects.filter((effect) => effect.kind === "game-record")).toMatchObject([
      {
        kind: "game-record",
        v: 1,
        gameId: playing.activeGameId,
        outcome: "quit",
        how: "quit",
        sceneId: null,
      },
    ]);
    expect(quit.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    expect(quit.state.games).toEqual([
      expect.objectContaining({ gameId: playing.activeGameId, outcome: "quit" }),
    ]);
    const open = quit.state.offered.filter((offer) => offer.open);
    expect(open.map((offer) => offer.actionId)).toEqual([
      "continue",
      "new-game",
      "open-game",
      "done-for-tonight",
    ]);
    const view = projectShellView(quit.state);
    expect(view.actions.filter((action) => action.open).map((action) => action.label)).toEqual([
      "Continue",
      "New game",
      "Game 1 quit",
      "Done for tonight",
    ]);
    expect(view.levels.map((level) => level.id)).toEqual([
      "session-continue",
      "session-games",
      "table-status",
      "session",
    ]);
    expect(view.levels.find((level) => level.id === "session-games")?.shows).toBe("Game 1 quit");
    expect(view.levels.find((level) => level.id === "session")?.shows).toBe("without the tower");
    expect(view.actions.some((action) => action.label === "Play again")).toBe(false);
    expect(view.actions.some((action) => action.label === "Quit game")).toBe(false);
  });

  it("names the tower's three states exactly (SCR-021, DEC-711)", () => {
    const connected = stepShell(reachPlay(true), press("ipad-0", "menu-quit", "quit-story")).state;
    const line = (state: typeof connected) =>
      projectShellView(state).levels.find((level) => level.id === "session")?.shows;
    expect(line(connected)).toBe("tower: in play");
    const lost = stepShell(connected, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    expect(line(lost.state)).toBe("Tower lost");
    expect(lost.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    expect(lost.state.pause).toBeNull();
    const without = stepShell(reachPlay(false), press("ipad-0", "menu-quit", "quit-story")).state;
    expect(line(without)).toBe("without the tower");
  });

  it("lists tonight's games newest first and shows the empty state (EV-15)", () => {
    const quit = stepShell(reachPlay(false), press("ipad-0", "menu-quit", "quit-story")).state;
    const two = {
      ...quit,
      games: [...quit.games, { ...quit.games[0]!, gameId: "game-2" }],
    };
    // Any event runs the session screen again, which offers one row per game.
    const view = projectShellView(
      stepShell(two, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state,
    );
    expect(view.levels.find((level) => level.id === "session-games")?.shows).toBe(
      "Game 2 quit\nGame 1 quit",
    );
    const rows = view.actions.filter((action) => action.actionId === "open-game");
    expect(rows.map((action) => action.label)).toEqual(["Game 2 quit", "Game 1 quit"]);
    const fresh = { ...quit, games: [], autosave: null };
    const empty = projectShellView(
      stepShell(fresh, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state,
    );
    expect(empty.levels.find((level) => level.id === "session-games")?.shows).toBe(
      "No games yet tonight.",
    );
    expect(empty.actions.some((action) => action.label === "Continue")).toBe(false);
  });

  it("New game asks before replacing the save; Back keeps it (EV-04)", () => {
    const quit = stepShell(reachPlay(true), press("ipad-0", "menu-quit", "quit-story")).state;
    const asked = stepShell(quit, press("ipad-0", "session-new-game", "new-game"));
    expect(asked.state.screen).toBe("session");
    expect(asked.state.confirm).toBe("new-game");
    const view = projectShellView(asked.state);
    expect(view.levels.find((level) => level.id === "session")?.shows).toBe(
      "This replaces the saved game. Are you sure?",
    );
    expect(view.actions.filter((action) => action.open).map((action) => action.label)).toEqual([
      "New game",
      "Back",
    ]);
    const back = stepShell(asked.state, press("ipad-0", "session-confirm-back", "back"));
    expect(back.state.confirm).toBeNull();
    expect(back.state.autosave).toEqual(quit.autosave);
    expect(back.state.screen).toBe("session");
    const yes = stepShell(asked.state, press("ipad-0", "session-new-confirm", "new-game"));
    expect(yes.state.screen).toBe("pick-story");
    expect(yes.state.autosave).toBeNull();
    expect(yes.state.play).toBeNull();
    expect(yes.state.openingIndex).toBe(-1);
    expect(yes.state.games).toEqual(quit.games);
    // The old row stays in the database until Begin, so no effect clears it.
    expect(yes.effects.some((effect) => effect.kind === "autosave-write")).toBe(false);
    expect(yes.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    // Continue is hidden until Begin (EV-02 b).
    const hidden = projectShellView(yes.state);
    expect(hidden.actions.some((action) => action.label === "Continue")).toBe(false);
  });

  it("Done for tonight asks first; Back returns to the session screen (EV-05)", () => {
    const quit = stepShell(reachPlay(true), press("ipad-0", "menu-quit", "quit-story")).state;
    const asked = stepShell(quit, press("ipad-0", DONE[0], "done-for-tonight"));
    expect(asked.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    const view = projectShellView(asked.state);
    expect(view.levels.find((level) => level.id === "session-confirm")).toEqual({
      id: "session-confirm",
      label: "Done for tonight",
      shows: "Are you sure?",
    });
    expect(view.actions.filter((action) => action.open).map((action) => action.label)).toEqual([
      "Done for tonight",
      "Back",
    ]);
    const back = stepShell(asked.state, press("ipad-0", "session-confirm-back", "back"));
    expect(back.state.screen).toBe("session");
    expect(back.state.confirm).toBeNull();
    expect(back.state.sessionEnded).toBe(false);
  });

  it("idles a connected tower once on Done for tonight, and not on a second press (EV-07)", () => {
    const playing = reachPlay(true);
    expect(playing.towerLinked).toBe(true);
    expect(playing.tower.connection).toBe("connected");
    const quit = stepShell(playing, press("ipad-0", "menu-quit", "quit-story"));
    const asked = stepShell(quit.state, press("ipad-0", DONE[0], "done-for-tonight"));
    expect(asked.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    const done = stepShell(asked.state, press("ipad-0", DONE[1], "done-for-tonight"));
    expect(done.state.screen).toBe("session-over");
    expect(done.state.sessionEnded).toBe(true);
    expect(done.state.devices.size).toBe(0);
    expect(done.effects.filter((effect) => effect.kind === "tower-command")).toEqual([
      { kind: "tower-command", v: 1, capabilityId: "lighting.all-off", params: {} },
    ]);
    const again = stepShell(done.state, press("ipad-0", DONE[1], "done-for-tonight"));
    expect(again.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    expect(again.state.screen).toBe("session-over");
  });

  it("sends no idle when the tower was never in play, and the view has no buttons (EV-07, EV-17)", () => {
    const quit = stepShell(reachPlay(false), press("ipad-0", "menu-quit", "quit-story"));
    const done = finishTonight(quit.state);
    expect(done.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    expect(done.state.pause).toBeNull();
    const view = projectShellView(done.state);
    expect(view.screen).toBe("session-over");
    expect(view.levels.find((level) => level.id === "session-over")?.shows).toBe(
      "The session is over",
    );
    expect(view.actions.filter((action) => action.open)).toEqual([]);
    expect(view.gear?.sessionOver).toBe(true);
  });

  it("quit on grey-stair.01 lists the game, not the opening line", () => {
    const playing = throughOpening(0);
    expect(playing.screen).toBe("play");
    expect(playing.openingIndex).toBe(0);
    expect(projectShellView(playing).narration?.lineId).toBe("grey-stair.01");
    const quit = stepShell(playing, press("ipad-0", "menu-quit", "quit-story"));
    expect(quit.state.screen).toBe("session");
    expect(quit.state.openingIndex).toBe(0);
    expect(projectShellView(quit.state).narration).toBeNull();
    expect(projectShellView(quit.state).levels.find((level) => level.id === "session")?.shows).toBe(
      "without the tower",
    );
    const done = finishTonight(quit.state);
    expect(done.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    expect(done.state.screen).toBe("session-over");
    expect(done.state.openingIndex).toBe(0);
    expect(projectShellView(done.state).narration).toBeNull();
  });

  it("sends no idle when the link has dropped (EV-07)", () => {
    let playing = reachPlay(true);
    playing = stepShell(playing, {
      kind: "tower-snapshot",
      v: 1,
      tower: TOWER_DISCONNECTED,
    }).state;
    expect(playing.screen).toBe("pause");
    const quit = stepShell(
      playing,
      press("ipad-0", `pause-${playing.pauseSerial}-quit`, "quit-story"),
    );
    const done = finishTonight(quit.state);
    expect(done.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    expect(done.state.screen).toBe("session-over");
    expect(done.state.pause).toBeNull();
  });

  it("Tower lost: New game runs the tower block first, and no command is sent before it (EV-08)", () => {
    const quit = stepShell(reachPlay(true), press("ipad-0", "menu-quit", "quit-story")).state;
    const lost = stepShell(quit, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    const asked = stepShell(lost, press("ipad-0", "session-new-game", "new-game"));
    expect(asked.state.confirm).toBe("new-game");
    const yes = stepShell(asked.state, press("ipad-0", "session-new-confirm", "new-game"));
    expect(yes.state.screen).toBe("tower-choice");
    expect(yes.state.enter?.step).toBe("choice");
    expect(yes.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    const choices = yes.state.offered.filter((offer) => offer.open).map((offer) => offer.actionId);
    expect(choices).toEqual(["tower-connect", "play-without-tower"]);
    // Playing on without the tower ends the block at Pick story.
    const without = stepShell(
      yes.state,
      press("ipad-0", "play-without-tower", "play-without-tower"),
    );
    expect(without.state.screen).toBe("pick-story");
    expect(without.state.enter).toBeNull();
    // The lost link is cleared, so the session line reads "without the tower", not "Tower lost".
    expect(without.state.towerLinked).toBe(false);
    expect(without.state.towerChoice).toBe("without");
    expect(without.state.pause).toBeNull();
    expect(without.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
  });

  it("Tower lost: Continue runs the tower block first, then loads the saved game (EV-08)", () => {
    const quit = stepShell(reachPlay(true), press("ipad-0", "menu-quit", "quit-story")).state;
    const lost = stepShell(quit, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    const block = stepShell(lost, press("ipad-0", "continue-saved-game", "continue"));
    expect(block.state.screen).toBe("tower-choice");
    expect(block.state.continueRequested).toBe(false);
    expect(block.effects.filter((effect) => effect.kind === "tower-command")).toHaveLength(0);
    const after = runPresses(
      block.state,
      enterConnectEvents()
        .slice(2)
        .filter((event) => event.kind !== "device-join"),
    );
    expect(after.screen).toBe("play");
    expect(after.continueRequested).toBe(true);
    expect(after.resumedFromAutosave).toBe(true);
  });

  it("with the tower in play, New game and Continue skip the tower block", () => {
    const quitOnce = () =>
      stepShell(reachPlay(true), press("ipad-0", "menu-quit", "quit-story")).state;
    const cont = stepShell(quitOnce(), press("ipad-0", "continue-saved-game", "continue"));
    expect(cont.state.screen).toBe("play");
    expect(cont.state.continueRequested).toBe(true);
    const asked = stepShell(quitOnce(), press("ipad-0", "session-new-game", "new-game")).state;
    const yes = stepShell(asked, press("ipad-0", "session-new-confirm", "new-game"));
    expect(yes.state.screen).toBe("pick-story");
  });

  it("every iPad dropped between games asks for the join QR; one drop blocks nothing (EV-09)", () => {
    const playing = reachPlay(false);
    expect(playing.devices.size).toBeGreaterThan(1);
    let state = stepShell(playing, press("ipad-0", "menu-quit", "quit-story")).state;
    const ids = [...state.devices];
    const droppedOne = stepShell(state, { kind: "device-drop", v: 1, deviceId: ids[0] ?? "" });
    state = droppedOne.state;
    expect(state.screen).toBe("session");
    expect(state.pause).toBeNull();
    expect(projectShellView(state).levels.some((level) => level.id === "session-dropped")).toBe(
      false,
    );
    for (const deviceId of ids.slice(1)) {
      state = stepShell(state, { kind: "device-drop", v: 1, deviceId }).state;
    }
    expect(state.screen).toBe("session");
    expect(state.devices.size).toBe(0);
    expect(projectShellView(state).levels.some((level) => level.id === "session-dropped")).toBe(
      true,
    );
    state = stepShell(state, { kind: "device-join", v: 1, deviceId: "ipad-0" }).state;
    const view = projectShellView(state);
    expect(view.levels.some((level) => level.id === "session-dropped")).toBe(false);
    expect(view.actions.some((action) => action.label === "Continue")).toBe(true);
  });

  it("no gear item opens after the session is over (EV-17)", () => {
    const quit = stepShell(reachPlay(false), press("ipad-0", "menu-quit", "quit-story")).state;
    const done = finishTonight(quit).state;
    const opened = stepShell(done, {
      kind: "gear",
      v: 1,
      deviceId: "ipad-0",
      action: "open",
      item: "volume",
    }).state;
    expect(opened.gearPanel).toBeNull();
  });
});

const movesLeft = (state: ReturnType<typeof start>): number | null => {
  const frame = state.loops.stack.find((row) => row.loopId === "group-turn");
  if (!frame) return null;
  return (frame.local as GroupTurnLocal).movesLeft;
};

describe("opening restore", () => {
  it("keeps the current opening moment, offers its skip and does not offer a walk", () => {
    const state = throughOpening(1);
    expect(state.openingIndex).toBe(1);
    expect(projectShellView(state).narration?.lineId).toBe("grey-stair.02");
    refreshOffersAfterRestore(state);
    expect(
      state.offered.some((offer) => offer.promptId === OPENING_SKIP_PROMPT && offer.open),
    ).toBe(true);
    expect(state.offered.some((offer) => offer.actionId === "walk")).toBe(false);
    expect(projectShellView(state).narration?.lineId).toBe("grey-stair.02");
    expect(state.play).toBeNull();
  });
});

describe("the opening plays by itself (#1186)", () => {
  it("a moment's end moves it on once: the same wait again changes nothing", () => {
    const first = throughOpening(0);
    expect(first.openingIndex).toBe(0);
    const second = stepShell(first, openingEnds("grey-stair.01")).state;
    expect(second.openingIndex).toBe(1);
    expect(stepShell(second, openingEnds("grey-stair.01")).state.openingIndex).toBe(1);
  });

  it("Skip ends it, a second Skip and a late clock do nothing, and the day has started once", () => {
    const skip = press("ipad-0", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    const day = stepShell(throughOpening(1), skip).state;
    expect(day.openingIndex).toBe(OPENING_MOMENTS.length);
    expect(day.play?.dayNumber).toBe(1);
    const rolls = day.offered.filter((offer) => offer.promptId.includes("roll-done"));
    expect(rolls).toHaveLength(1);
    const again = stepShell(day, press("ipad-1", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION)).state;
    const late = stepShell(again, openingEnds("grey-stair.02")).state;
    expect(late.play?.dayNumber).toBe(1);
    expect(late.offered.map((offer) => offer.promptId)).toEqual(
      day.offered.map((offer) => offer.promptId),
    );
  });

  it("an iPad that drops pauses it, and it goes on from the same moment", () => {
    let state = stepShell(throughOpening(1), {
      kind: "device-drop",
      v: 1,
      deviceId: "ipad-1",
    }).state;
    expect(state.screen).toBe("pause");
    // The iPads get the party the story started with, and the count, before anyone is seated.
    const paused = projectShellView(state);
    const party = TEST_STORY.heroes.slice(0, 4).map((hero) => hero.id);
    expect(paused.heroes.map((hero) => hero.id)).toEqual(party);
    expect(paused.levels.at(-1)?.shows).toBe("3 of 4 picked");
    // The clock cannot move the story while the table waits for its player.
    expect(stepShell(state, openingEnds("grey-stair.02")).state.openingIndex).toBe(1);
    state = runPresses(state, [
      { kind: "device-join", v: 1, deviceId: "ipad-1" },
      // A hero who is not in the party has no figure on the Board: refused.
      takeHero("ipad-1", "hero-e"),
    ]);
    expect(state.screen).toBe("pause");
    expect(state.holdings["hero-e"] ?? null).toBeNull();
    state = runPresses(state, [takeHero("ipad-1", "hero-b")]);
    expect(state.screen).toBe("play");
    expect(state.openingIndex).toBe(1);
    state = stepShell(state, press("ipad-0", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION)).state;
    expect(state.play?.groups.flatMap((group) => group.heroIds)).toEqual(party);
  });

  it("says one hero's line to a party of one, and the table's to more", () => {
    const line = (heroes: 1 | 2) => {
      const base = throughOpening(3);
      return projectShellView({
        ...base,
        boundStoryId: "ruined-keep",
        chosenStoryId: "ruined-keep",
        stories: base.stories.map((story) => ({
          ...story,
          card: { ...story.card, id: "ruined-keep" },
        })),
        settingValues: { ...base.settingValues, "party-size": `n-${heroes}` },
      }).narration?.text;
    };
    expect(line(1)).toContain("Your hero stands");
    expect(line(2)).toContain("Your heroes stand");
    for (const text of [line(1), line(2)])
      expect([...(text ?? "")].length).toBeLessThanOrEqual(120);
  });
});

describe("the party the setup chose (#1182)", () => {
  const claiming = (size: string, ...pads: string[]) =>
    runPresses(start(), [
      ...enterWithoutEvents(),
      press("ipad-0", "continue-pick-story-test", "continue"),
      { kind: "set-setting", v: 1, deviceId: "ipad-0", settingId: "party-size", optionId: size },
      press("ipad-0", "continue-game-settings", "continue"),
      ...pads.map((deviceId) => ({ kind: "device-join" as const, v: 1 as const, deviceId })),
    ]);
  const held = (state: ReturnType<typeof start>) =>
    Object.entries(state.holdings).filter(([, pad]) => pad != null);
  const swap = (deviceId: string, heroId: string) => ({
    kind: "hero-hold" as const,
    v: 1 as const,
    deviceId,
    heroId,
    action: "swap" as const,
  });

  it("two iPads after the last place: the first press takes it, the second changes nothing", () => {
    const state = runPresses(claiming("n-1", "ipad-0", "ipad-1"), [
      takeHero("ipad-0", "hero-a"),
      takeHero("ipad-1", "hero-b"),
    ]);
    expect(held(state)).toEqual([["hero-a", "ipad-0"]]);
  });

  it("an iPad with one hero changes it in one press, but not for a hero another iPad has", () => {
    let state = runPresses(claiming("n-2", "ipad-0", "ipad-1"), [
      takeHero("ipad-0", "hero-a"),
      takeHero("ipad-1", "hero-b"),
      swap("ipad-0", "hero-c"),
    ]);
    expect(held(state)).toEqual([
      ["hero-b", "ipad-1"],
      ["hero-c", "ipad-0"],
    ]);
    state = runPresses(state, [swap("ipad-0", "hero-b")]);
    expect(state.holdings["hero-b"]).toBe("ipad-1");
    expect(state.holdings["hero-c"]).toBe("ipad-0");
  });

  it("an iPad with no hero cannot swap into a full party", () => {
    const state = runPresses(claiming("n-1", "ipad-0", "ipad-1"), [
      takeHero("ipad-0", "hero-a"),
      swap("ipad-1", "hero-b"),
    ]);
    expect(held(state)).toEqual([["hero-a", "ipad-0"]]);
  });

  it("a late change after the party is settled empties no seat and swaps no hero", () => {
    let state = runPresses(claiming("n-1", "ipad-0"), [
      takeHero("ipad-0", "hero-a"),
      press("ipad-0", "continue-claim-heroes", "continue"),
    ]);
    const late = () =>
      runPresses(state, [
        swap("ipad-0", "hero-b"),
        { kind: "hero-hold", v: 1, deviceId: "ipad-0", heroId: "hero-a", action: "release" },
      ]);
    expect(state.screen).toBe("setup");
    expect(held(late())).toEqual([["hero-a", "ipad-0"]]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    state = stepShell(state, press("ipad-0", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION)).state;
    expect(state.screen).toBe("play");
    expect(held(late())).toEqual([["hero-a", "ipad-0"]]);
    expect(late().screen).toBe("play");
  });

  it("a pick that arrives after Back, or during setup, changes nothing; the table picks again before the story", () => {
    const back = runPresses(claiming("n-2", "ipad-0"), [
      press("ipad-0", "back-claim-heroes", "back"),
      takeHero("ipad-0", "hero-a"),
    ]);
    expect(back.screen).toBe("game-settings");
    expect(held(back)).toEqual([]);

    let state = runPresses(claiming("n-2", "ipad-0", "ipad-1"), [
      takeHero("ipad-0", "hero-a"),
      takeHero("ipad-1", "hero-b"),
      press("ipad-0", "continue-claim-heroes", "continue"),
      { kind: "device-drop", v: 1, deviceId: "ipad-1" },
      takeHero("ipad-0", "hero-c"),
    ]);
    expect(state.screen).toBe("setup");
    expect(held(state)).toEqual([["hero-a", "ipad-0"]]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    // The seat is still empty, so the last Done goes back to the picks, not on to the story.
    expect(state.screen).toBe("claim-heroes");
    expect(state.openingIndex).toBe(-1);
    state = runPresses(state, [
      { kind: "device-join", v: 1, deviceId: "ipad-1" },
      takeHero("ipad-1", "hero-b"),
    ]);
    expect(projectShellView(state).levels.at(-1)?.shows).toBe("2 of 2 picked");
  });

  it("a party made smaller than its picks picks again", () => {
    const state = runPresses(claiming("n-2", "ipad-0"), [
      takeHero("ipad-0", "hero-a"),
      takeHero("ipad-0", "hero-b"),
      press("ipad-0", "back-claim-heroes", "back"),
      { kind: "set-setting", v: 1, deviceId: "ipad-0", settingId: "party-size", optionId: "n-1" },
    ]);
    expect(held(state)).toEqual([]);
  });
});

describe("place stills", () => {
  it("opens a citadel on Enter and returns on Leave without spending a move", () => {
    let state = playWithoutTower();
    expect(state.towerLinked).toBe(false);
    expect(state.pause).toBeNull();
    const roll = state.offered.find((offer) => offer.promptId.includes("roll-done"));
    expect(roll?.open).toBe(true);
    state = stepShell(state, press("ipad-0", roll?.promptId ?? "", "continue")).state;
    const enter = state.offered.find((offer) => offer.actionId === "enter" && offer.open);
    expect(enter).toBeTruthy();
    expect(state.offered.some((offer) => offer.actionId === "walk" && offer.open)).toBe(true);
    const before = movesLeft(state);
    expect(before).toBeGreaterThanOrEqual(2);
    state = stepShell(state, press("ipad-0", enter?.promptId ?? "", "enter")).state;
    expect(movesLeft(state)).toBe(before);
    const view = projectShellView(state);
    expect(view.table?.movesLeft).toBe(before);
    expect(view.place).toEqual({
      building: "citadel",
      stillId: "place.citadel",
      caption: PLACE_CAPTION.citadel,
    });
    const device = project(view, { kind: "device", deviceId: "ipad-0" });
    expect(JSON.stringify(device)).not.toContain(PLACE_CAPTION.citadel);
    expect(device).not.toHaveProperty("place");
    expect(view.table?.health).toBeNull();
    expect(view.table?.purse).toBe(state.startingPurse);
    expect(view.table?.modifier).toBe("none");
    expect(view.table?.chapter).toBe(TEST_STORY.card.title);
    const leave = state.offered.find((offer) => offer.actionId === "leave" && offer.open);
    expect(leave).toBeTruthy();
    expect(state.offered.some((offer) => offer.actionId === "walk")).toBe(false);
    state = stepShell(state, press("ipad-0", leave?.promptId ?? "", "leave")).state;
    expect(movesLeft(state)).toBe(before);
    expect(projectShellView(state).place).toBeNull();
    expect(state.offered.some((offer) => offer.actionId === "walk" && offer.open)).toBe(true);
    expect(state.offered.some((offer) => offer.promptId === "menu-quit")).toBe(true);
    state = stepShell(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED }).state;
    expect(state.pause).toBeNull();
    expect(state.screen).toBe("play");
  });

  it("drops the waiting line when the move choice closes and nobody is choosing", () => {
    let state = playWithoutTower();
    const roll = state.offered.find((offer) => offer.promptId.includes("roll-done"));
    expect(roll?.open).toBe(true);
    state = stepShell(state, press("ipad-0", roll?.promptId ?? "", "continue")).state;
    expect(projectShellView(state).table?.waitingFor).toMatch(/is choosing/);
    const quiet = {
      ...state,
      loops: {
        ...state.loops,
        stack: state.loops.stack.map((frame) => {
          if (frame.loopId !== "group-turn") return frame;
          const local = frame.local as GroupTurnLocal;
          return { ...frame, local: { ...local, awaitingPress: false } };
        }),
      },
    };
    const view = projectShellView(quiet);
    expect(view.screen).toBe("play");
    expect(view.table?.waitingFor).toBeNull();
    expect(view.table?.chapter).toBe(TEST_STORY.card.title);
    expect(view.table?.actingGroup).toBeTruthy();
    expect(view.place).toBeNull();
  });
});

describe("hero claims", () => {
  it("greys out a hero for other devices once claimed", () => {
    let state: ReturnType<typeof start> = { ...chooseStoryForTest(), screen: "claim-heroes" };
    state = stepShell(state, { kind: "device-join", v: 1, deviceId: "ipad-a" }).state;
    state = stepShell(state, {
      kind: "hero-hold",
      v: 1,
      deviceId: "ipad-a",
      heroId: "hero-a",
      action: "take",
    }).state;
    expect(state.holdings["hero-a"]).toBe("ipad-a");
    state = stepShell(state, {
      kind: "hero-hold",
      v: 1,
      deviceId: "ipad-b",
      heroId: "hero-a",
      action: "take",
    }).state;
    expect(state.holdings["hero-a"]).toBe("ipad-a");
  });
});

describe("metadata-only Pick Story door", () => {
  const count: ShellStory = {
    card: {
      id: "dracula",
      title: "The Count of Vellmoor",
      tagline: "The Count has taken Lenka. Bring her home before she's his.",
      playable: false,
      players: null,
      cover: "/packs/dracula/assets/cover.png",
    },
    settings: [],
    setup: [],
    heroes: [],
  };

  const open = () => {
    const state = stepShell(
      initialShellState({ sessionId: "s", seed: "seed", stories: [count, TEST_STORY] }),
      { kind: "start-session", v: 1, seed: "seed", sessionId: "sess-1" },
    ).state;
    return runPresses(state, enterWithoutEvents());
  };

  it("keeps Proving Grounds bound and stops Choose on not-playable", () => {
    let state = open();
    expect(state.screen).toBe("pick-story");
    expect(state.focusStoryId).toBe("test");
    expect(state.boundStoryId).toBe("test");
    expect(state.chosenStoryId).toBeNull();
    expect(state.holdings).toEqual({
      "hero-a": null,
      "hero-b": null,
      "hero-c": null,
      "hero-d": null,
      "hero-e": null,
      "hero-f": null,
    });
    expect(
      state.offered.some((offer) => offer.promptId === "continue-pick-story-test" && offer.open),
    ).toBe(true);

    const focused = stepShell(state, {
      kind: "focus-story",
      v: 1,
      deviceId: "ipad-0",
      storyId: "dracula",
    });
    expect(focused.effects.some((effect) => effect.kind === "tower-command")).toBe(false);
    state = focused.state;
    expect(state.screen).toBe("pick-story");
    expect(state.focusStoryId).toBe("dracula");
    expect(state.boundStoryId).toBe("test");
    expect(
      state.offered.some((offer) => offer.promptId === "continue-pick-story-dracula" && offer.open),
    ).toBe(true);

    const view = projectShellView(state);
    const device = project(view, { kind: "device", deviceId: "ipad-0" });
    expect(device.doors).toEqual([
      { id: "dracula", title: "The Count of Vellmoor", focus: true },
      { id: "test", title: "Proving Grounds", focus: false },
    ]);
    const choose = device.actions.find((action) => action.actionId === "continue");
    expect(choose?.label).toBe("Choose The Count of Vellmoor");
    const door = view.levels.find((level) => level.id === "door-dracula");
    expect(door?.shows.split("\n")[2]).toBe("");
    expect(door?.shows).toContain("/packs/dracula/assets/cover.png");

    const chosen = stepShell(state, press("ipad-0", "continue-pick-story-dracula", "continue"));
    expect(
      chosen.effects.some(
        (effect) => effect.kind === "tower-command" || effect.kind === "autosave-write",
      ),
    ).toBe(false);
    state = chosen.state;
    expect(state.screen).toBe("not-playable");
    expect(state.boundStoryId).toBe("test");
    expect(state.chosenStoryId).toBeNull();
    expect(state.focusStoryId).toBe("dracula");
    expect(state.offered.filter((offer) => offer.open).map((offer) => offer.promptId)).toEqual([
      "back-not-playable",
    ]);
    expect(projectShellView(state).levels.at(-1)?.shows).toBe("The Count of Vellmoor");

    state = stepShell(state, press("ipad-0", "back-not-playable", "back")).state;
    expect(state.screen).toBe("pick-story");
    expect(state.focusStoryId).toBe("dracula");
    expect(state.boundStoryId).toBe("test");

    state = stepShell(state, {
      kind: "focus-story",
      v: 1,
      deviceId: "ipad-0",
      storyId: "test",
    }).state;
    state = stepShell(state, press("ipad-0", "continue-pick-story-test", "continue")).state;
    expect(state.screen).toBe("game-settings");
    expect(state.chosenStoryId).toBe("test");
    expect(state.boundStoryId).toBe("test");
  });

  it("does not move focus for an unknown story", () => {
    const state = open();
    const next = stepShell(state, {
      kind: "focus-story",
      v: 1,
      deviceId: "ipad-0",
      storyId: "missing",
    }).state;
    expect(next.focusStoryId).toBe("test");
    expect(
      next.offered.some((offer) => offer.promptId === "continue-pick-story-test" && offer.open),
    ).toBe(true);
  });
});

const chooseStoryForTest = () => {
  let state = runPresses(start(), [...enterConnectEvents()]);
  state = runPresses(state, [
    press("ipad-0", `continue-pick-story-${state.focusStoryId}`, "continue"),
  ]);
  return state;
};

describe("CU/16 the disconnect pause has the Pick rows (DEC-953)", () => {
  /** A game of party size 2 in play: device-1 holds hero A, device-2 holds hero B. */
  const twoInPlay = () => {
    let state = runPresses(start(), [
      ...enterWithoutEvents(),
      press("device-1", "continue-pick-story-test", "continue"),
      {
        kind: "set-setting",
        v: 1,
        deviceId: "device-1",
        settingId: "party-size",
        optionId: "n-2",
      },
      press("device-1", "continue-game-settings", "continue"),
      { kind: "device-join", v: 1, deviceId: "device-1" },
      { kind: "device-join", v: 1, deviceId: "device-2" },
      takeHero("device-1", "hero-a"),
      takeHero("device-2", "hero-b"),
      press("device-1", "continue-claim-heroes", "continue"),
    ]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("device-1", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("device-1", `continue-setup-${step.id}`, "continue")]);
    }
    return runPresses(state, [press("device-1", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION)]);
  };

  const deviceOf = (state: ReturnType<typeof start>, deviceId: string) =>
    project(projectShellView(state), { kind: "device", deviceId });

  it("CU/16 EV-06 the iPad lists the seated heroes with their claim, and a count", () => {
    let state = twoInPlay();
    state = runPresses(state, [
      { kind: "device-join", v: 1, deviceId: "device-3" },
      { kind: "device-drop", v: 1, deviceId: "device-2" },
    ]);
    expect(state.pause?.cause).toBe("disconnect");
    const third = deviceOf(state, "device-3");
    expect(third.screen).toBe("pause");
    expect(third.shows).toBe("1 of 2 picked");
    expect(third.heroes.map((hero) => [hero.id, hero.claim])).toEqual([
      ["hero-a", "taken"],
      ["hero-b", "open"],
    ]);
    const first = deviceOf(state, "device-1");
    expect(first.heroes.map((hero) => [hero.id, hero.claim])).toEqual([
      ["hero-a", "yours"],
      ["hero-b", "open"],
    ]);
    expect(projectShellView(state).levels.at(-1)?.label).toBe("Paused");
  });

  it("CU/16 EV-06 a lost tower's pause shows no Pick rows", () => {
    let state = twoInPlay();
    state = { ...state, towerLinked: true, towerWithout: false };
    state = runPresses(state, [
      { kind: "device-join", v: 1, deviceId: "device-3" },
      { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED },
    ]);
    expect(state.pause?.cause).toBe("tower-lost");
    const third = deviceOf(state, "device-3");
    expect(third.shows).toBe("Tower lost");
    expect(third.heroes.every((hero) => hero.claim === undefined)).toBe(true);
  });

  it("CU/16 EV-07 a mid-game drop pauses with the same rows, and the pick goes on", () => {
    let state = twoInPlay();
    state = runPresses(state, [
      { kind: "device-join", v: 1, deviceId: "device-3" },
      { kind: "device-drop", v: 1, deviceId: "device-2" },
    ]);
    expect(state.stage).toBe("paused");
    expect(state.pause?.cause).toBe("disconnect");
    expect(state.holdings["hero-b"] ?? null).toBeNull();
    expect(deviceOf(state, "device-3").shows).toBe("1 of 2 picked");
    expect(deviceOf(state, "device-3").heroes[1]?.claim).toBe("open");

    state = runPresses(state, [takeHero("device-3", "hero-b")]);
    expect(state.holdings["hero-b"]).toBe("device-3");
    expect(state.stage).toBe("playing");
    expect(state.pause).toBeNull();
    expect(state.screen).toBe("play");
  });
});

describe("R08 Quit from a nested loop (LC-06, DEC-218, MEC-071)", () => {
  /** The play state with a quest half done and a group inside its building, as a battle-time quit sees it. */
  const nestedPlay = () => {
    const state = reachPlay(false);
    const play = state.play;
    if (!play) throw new Error("no play state");
    const group = play.groups[0];
    if (!group) throw new Error("no group");
    const turn: GroupTurnLocal = {
      groupId: group.id,
      movesLeft: 2,
      awaitingPress: false,
      encounterPending: true,
      landedOnBuildingWithNoMoves: false,
    };
    state.loops = {
      ...state.loops,
      stack: [
        ...state.loops.stack,
        { loopId: "group-turn", phase: "body", local: turn, finishing: false },
        {
          loopId: "encounter",
          phase: "body",
          local: { groupId: group.id, movesLeft: 2, serial: 0, step: { kind: "menu" } },
          finishing: false,
        },
      ],
    } as typeof state.loops;
    return state;
  };

  it("one quit record, the autosave kept, no defeat and no outcome scene", () => {
    const playing = nestedPlay();
    const dayBefore = playing.play?.dayNumber;
    const quit = stepShell(playing, press("ipad-0", "menu-quit", "quit-story"));
    // The game returns to the session screen: the nested loops are gone, the game frame remains.
    expect(quit.state.screen).toBe("session");
    expect(quit.state.stage).not.toBe("playing");
    expect(
      quit.state.loops.stack.some((f) => f.loopId === "group-turn" || f.loopId === "encounter"),
    ).toBe(false);
    // One record, and it says quit: never lost, never an outcome scene.
    const records = quit.effects.filter((effect) => effect.kind === "game-record");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ outcome: "quit" });
    expect(quit.state.games.map((game) => game.outcome)).toEqual(["quit"]);
    // The save stays: the autosave is written, the play state is kept for Continue.
    expect(quit.effects.some((effect) => effect.kind === "autosave-write")).toBe(true);
    expect(quit.state.autosave).not.toBeNull();
    expect(quit.state.play?.dayNumber).toBe(dayBefore);
  });

  it("a second quit press writes no second record", () => {
    const first = stepShell(nestedPlay(), press("ipad-0", "menu-quit", "quit-story"));
    const second = stepShell(first.state, press("ipad-0", "menu-quit", "quit-story"));
    expect(second.effects.filter((effect) => effect.kind === "game-record")).toHaveLength(0);
    expect(second.state.games.map((game) => game.outcome)).toEqual(["quit"]);
  });
});

describe("BoardView table live ledger (#1054)", () => {
  const reachPlayWithFourHeroes = () => {
    const fourHeroStory: ShellStory = {
      ...TEST_STORY,
      heroes: [
        { id: "hero-a", name: "Hero A" },
        { id: "hero-b", name: "Hero B" },
        { id: "hero-c", name: "Hero C" },
        { id: "hero-d", name: "Hero D" },
      ],
    };
    let state = stepShell(
      initialShellState({ sessionId: "s", seed: "seed-1054", stories: [fourHeroStory] }),
      { kind: "start-session", v: 1, seed: "seed-1054", sessionId: "sess-1054" },
    ).state;
    state = runPresses(state, [
      ...enterWithoutEvents(),
      press("ipad-0", `continue-pick-story-${state.focusStoryId}`, "continue"),
      press("ipad-0", "continue-game-settings", "continue"),
    ]);
    for (const [index, hero] of fourHeroStory.heroes.entries()) {
      const deviceId = `ipad-${index}`;
      state = stepShell(state, { kind: "device-join", v: 1, deviceId }).state;
      state = stepShell(state, {
        kind: "hero-hold",
        v: 1,
        deviceId,
        heroId: hero.id,
        action: "take",
      }).state;
    }
    state = runPresses(state, [press("ipad-0", "continue-claim-heroes", "continue")]);
    for (const step of state.setupSteps) {
      if (step.id === "starting-purse")
        state = runPresses(state, [press("ipad-0", `spin-setup-${step.id}`, "spin")]);
      state = runPresses(state, [press("ipad-0", `continue-setup-${step.id}`, "continue")]);
    }
    state = runPresses(state, [press("ipad-0", OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION)]);
    return state;
  };

  it("projects per-hero HP, out flag, corruptions, shared purse, chapter title, phase, seals, and quest progress", () => {
    let state = reachPlayWithFourHeroes();
    const play = state.play;
    if (!play) throw new Error("expected play state");

    setHeroSheet(play, "hero-a", {
      helpingVirtues: 0,
      corruptions: 1,
      hp: { hp: 8, max: 10 },
      gold: 12,
    });
    setHeroSheet(play, "hero-b", {
      helpingVirtues: 0,
      corruptions: 2,
      hp: { hp: 0, max: 10 },
      gold: 8,
    });
    setHeroSheet(play, "hero-c", {
      helpingVirtues: 0,
      corruptions: 0,
      hp: { hp: 7, max: 9 },
      gold: 5,
    });
    setHeroSheet(play, "hero-d", {
      helpingVirtues: 0,
      corruptions: 0,
      hp: { hp: 6, max: 8 },
      gold: 10,
    });

    const chapters = configureChapters(play, {
      chapters: [
        {
          id: "the-roads",
          index: 1,
          kingdoms: ["N"],
          quests: [
            { id: "herald", spaceId: "n-citadel" },
            { id: "forest-road", spaceId: "n-village" },
          ],
        },
      ],
      seals: [
        { id: "seal-1", name: "First Seal", glyph: "ash", boon: "+1 move" },
        { id: "seal-2", name: "Second Seal", glyph: "iron", boon: "+1 fight" },
      ],
      sealBreakMin: 1,
      foeLevel: { chapter1: 1, perChapter: 1 },
    });
    chapters.brokenSeals.push("seal-1");
    const quests = configureQuests(play, {
      bySpace: { "n-citadel": "herald", "n-village": "forest-road" },
    });
    quests.done.push("herald");

    // Before roll-done: phase is "roll".
    const rollBoard = project(projectShellView(state), { kind: "board" });
    expect(rollBoard.table?.phase).toBe("roll");
    expect(rollBoard.table?.chapterTitle).toBe("Chapter 1: The Roads");
    expect(rollBoard.table?.seals).toEqual({ broken: 1, total: 2 });
    expect(rollBoard.table?.quests).toEqual({ completed: 1, total: 2 });
    expect(rollBoard.table?.health).toEqual({ hp: 21, max: 37 });
    expect(rollBoard.table?.purse).toBe(35);

    // Advance to turn phase.
    const roll = state.offered.find((offer) => offer.promptId.includes("roll-done"));
    state = stepShell(state, press("ipad-0", roll?.promptId ?? "", "continue")).state;
    const turnBoard = project(projectShellView(state), { kind: "board" });
    expect(turnBoard.table?.phase).toBe("turn");
    expect(turnBoard.table?.purse).toBe(35);

    const allHeroes = turnBoard.table?.groups.flatMap((g) => g.heroes ?? []) ?? [];
    expect(allHeroes).toEqual([
      { heroId: "hero-a", heroName: "Hero A", hp: { hp: 8, max: 10 }, out: false, corruptions: 1 },
      { heroId: "hero-b", heroName: "Hero B", hp: { hp: 0, max: 10 }, out: true, corruptions: 2 },
      { heroId: "hero-c", heroName: "Hero C", hp: { hp: 7, max: 9 }, out: false, corruptions: 0 },
      { heroId: "hero-d", heroName: "Hero D", hp: { hp: 6, max: 8 }, out: false, corruptions: 0 },
    ]);
  });

  it("keeps unknown HP, gold, seals, chapterTitle, and quests as null (never 0) and out=false when HP is null", () => {
    const state = reachPlayWithFourHeroes();
    const play = state.play;
    if (!play) throw new Error("expected play state");

    // Clear gold on one hero and leave HP unset on hero-b.
    const clock = ensureClock(play);
    clock.heroes = {
      "hero-a": { helpingVirtues: 0, corruptions: 1, hp: { hp: 9, max: 10 }, gold: 10 },
      "hero-b": { helpingVirtues: 0, corruptions: 0 },
      "hero-c": { helpingVirtues: 0, corruptions: 0, hp: { hp: 0, max: 8 }, gold: 5 },
      "hero-d": { helpingVirtues: 0, corruptions: 0, hp: { hp: 6, max: 8 }, gold: 5 },
    };

    const board = project(projectShellView(state), { kind: "board" });
    expect(board.table?.health).toBeNull();
    expect(board.table?.purse).toBeNull();
    expect(board.table?.chapterTitle).toBeNull();
    expect(board.table?.seals).toBeNull();
    expect(board.table?.quests).toBeNull();

    const heroes = board.table?.groups.flatMap((g) => g.heroes ?? []) ?? [];
    expect(heroes.find((h) => h.heroId === "hero-b")).toEqual({
      heroId: "hero-b",
      heroName: "Hero B",
      hp: null,
      out: false,
      corruptions: 0,
    });
    expect(heroes.find((h) => h.heroId === "hero-c")).toEqual({
      heroId: "hero-c",
      heroName: "Hero C",
      hp: { hp: 0, max: 8 },
      out: true,
      corruptions: 0,
    });
  });

  it("projects per-group hero ledgers and pooled party purse across 1, 2, 3, and 4 split groups", () => {
    const state = reachPlayWithFourHeroes();
    const play = state.play;
    if (!play) throw new Error("expected play state");

    setHeroSheet(play, "hero-a", {
      helpingVirtues: 0,
      corruptions: 1,
      hp: { hp: 10, max: 10 },
      gold: 5,
    });
    setHeroSheet(play, "hero-b", {
      helpingVirtues: 0,
      corruptions: 0,
      hp: { hp: 0, max: 10 },
      gold: 10,
    });
    setHeroSheet(play, "hero-c", {
      helpingVirtues: 0,
      corruptions: 2,
      hp: { hp: 4, max: 8 },
      gold: 15,
    });
    setHeroSheet(play, "hero-d", {
      helpingVirtues: 0,
      corruptions: 0,
      hp: { hp: 8, max: 8 },
      gold: 20,
    });

    const spaceId = play.groups[0]?.spaceId ?? "n-citadel";
    const splits: string[][][] = [
      [["hero-a", "hero-b", "hero-c", "hero-d"]],
      [
        ["hero-a", "hero-b"],
        ["hero-c", "hero-d"],
      ],
      [["hero-a", "hero-b"], ["hero-c"], ["hero-d"]],
      [["hero-a"], ["hero-b"], ["hero-c"], ["hero-d"]],
    ];

    for (const partition of splits) {
      play.groups = partition.map((heroIds, index) => ({
        id: heroIds[0] ?? "hero-a",
        heroIds,
        spaceId,
        insideBuilding: false,
        order: index,
      }));
      play.turnOrder = play.groups.map((g) => g.id);

      const board = project(projectShellView(state), { kind: "board" });
      expect(board.table?.groups).toHaveLength(partition.length);
      expect(board.table?.purse).toBe(50);
      expect(board.table?.health).toEqual({ hp: 22, max: 36 });
      expect(board.table?.groups.map((g) => g.heroes?.map((h) => h.heroId))).toEqual(partition);
      const heroB = board.table?.groups
        .flatMap((g) => g.heroes ?? [])
        .find((h) => h.heroId === "hero-b");
      expect(heroB?.out).toBe(true);
    }
  });
});
