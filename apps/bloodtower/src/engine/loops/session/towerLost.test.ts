import { afterEach, describe, expect, it, vi } from "vitest";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../../protocols/opening.ts";
import type { PressEvent } from "../../events.ts";
import { project } from "../../views/project.ts";
import { recordBuildingDrop } from "../day/clock.ts";
import type { DayLocal } from "../day/loop.ts";
import { openDayWait, openMovesWait } from "../day/wait.ts";
import { enterConnectEvents, enterWithoutEvents } from "./enterKit.ts";
import { TEST_STORY } from "./pack.ts";
import { initialShellState, type ShellState } from "./state.ts";
import { stepShell } from "./stepShell.ts";
import { TOWER_DISCONNECTED } from "./tower.ts";
import { projectShellView } from "./view.ts";

afterEach(() => vi.restoreAllMocks());

type Event = Parameters<typeof stepShell>[1];

const press = (promptId: string, actionId: string, deviceId = "ipad-0"): PressEvent => ({
  kind: "press",
  v: 1,
  deviceId,
  promptId,
  actionId,
});

/** The iPad that holds a hero of the event's group: only it may pick (DEC-019, C3/12). */
const pickerOf = (state: ShellState, promptId: string): string => {
  const groupId = promptId.startsWith("event-choice--") ? promptId.split("--")[1] : undefined;
  const hero = state.play?.groups.find((row) => row.id === groupId)?.heroIds[0];
  return (hero && state.holdings[hero]) || "ipad-0";
};

const step = (state: ShellState, ...events: Event[]) => {
  let cursor = state;
  for (const event of events) cursor = stepShell(cursor, event).state;
  return cursor;
};

const start = (seed: string) =>
  stepShell(initialShellState({ sessionId: "s", seed, stories: [TEST_STORY] }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sess-1",
  }).state;

const claimAll = (state: ShellState) => {
  let cursor = state;
  for (const [index, hero] of TEST_STORY.heroes.slice(0, 4).entries()) {
    const deviceId = `ipad-${index}`;
    cursor = step(
      cursor,
      { kind: "device-join", v: 1, deviceId },
      { kind: "hero-hold", v: 1, deviceId, heroId: hero.id, action: "take" },
    );
  }
  return cursor;
};

/** Pick story to Claim heroes done, ready for the first setup step. */
const toSetup = (seed: string, track: "connect" | "without") => {
  let state = start(seed);
  state = step(state, ...(track === "connect" ? enterConnectEvents() : enterWithoutEvents()));
  state = step(
    state,
    press("continue-pick-story-test", "continue"),
    press("continue-game-settings", "continue"),
  );
  state = claimAll(state);
  return step(state, press("continue-claim-heroes", "continue"));
};

const toPlay = (seed: string, track: "connect" | "without") => {
  let state = toSetup(seed, track);
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = step(state, press(`spin-setup-${setup.id}`, "spin"));
    state = step(state, press(`continue-setup-${setup.id}`, "continue"));
  }
  state = step(state, press(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION));
  return state;
};

const open = (state: ShellState) => state.offered.filter((offer) => offer.open);
const labels = (state: ShellState) =>
  projectShellView(state)
    .actions.filter((action) => action.open)
    .map((action) => action.label);

/** Plays by the first sensible press and notes where each simulated skull landed. */
const landings = (seed: string, drops: number): string[] => {
  let state = toPlay(seed, "without");
  const landed: string[] = [];
  for (let guard = 0; guard < 2000 && landed.length < drops; guard += 1) {
    const wait = openDayWait(state.loops.stack);
    if (wait) {
      state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
      continue;
    }
    const pick = ["continue", "choose", "record", "done", "leave", "end-turn"]
      .map((actionId) => open(state).find((offer) => offer.actionId === actionId))
      .find((offer) => offer !== undefined);
    if (!pick) break;
    if (pick.promptId.startsWith("skull-sim-day-")) {
      const spot = state.play?.lastSkull?.spaceId;
      if (spot) landed.push(spot);
    }
    state = step(state, press(pick.promptId, pick.actionId, pickerOf(state, pick.promptId)));
  }
  return landed;
};

describe("C2/08 the simulated skull drop (DEC-305)", () => {
  it("EV-04 simulated skull drop is seeded", { timeout: 15_000 }, () => {
    // A drop that reached for ambient randomness would throw here (the engine check bans the
    // literal name in engine files, so the global is reached through globalThis).
    vi.spyOn(globalThis.Math, "random").mockImplementation(() => {
      throw new Error("Ambient randomness is not the seeded stream.");
    });
    const a = landings("seed-a", 20);
    const again = landings("seed-a", 20);
    const other = landings("seed-b", 20);
    expect(a.length).toBeGreaterThanOrEqual(10);
    expect(again).toEqual(a);
    expect(other.length).toBeGreaterThanOrEqual(10);
    // The game ends before day 20, so compare every day both seeds reached.
    const days = Math.min(a.length, other.length);
    expect(a.slice(0, days).some((spot, day) => spot !== other[day])).toBe(true);
  });

  it("EV-05 a game without the tower never pauses, asks nothing and sends no command", () => {
    let state = toPlay("seed-c", "without");
    const commands: string[] = [];
    let skullDays = 0;
    for (let guard = 0; guard < 2000 && skullDays < 2; guard += 1) {
      const wait = openDayWait(state.loops.stack);
      if (wait) {
        state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
        expect(state.pause).toBeNull();
        continue;
      }
      const pick = ["continue", "choose", "record", "done", "leave", "end-turn"]
        .map((actionId) => open(state).find((offer) => offer.actionId === actionId))
        .find((offer) => offer !== undefined);
      if (!pick) break;
      expect(pick.actionId).not.toBe("record");
      if (pick.promptId.startsWith("skull-sim-day-")) {
        skullDays += 1;
        const view = projectShellView(state);
        expect(view.table?.skull?.lines?.length).toBeGreaterThanOrEqual(1);
        for (const line of view.table?.skull?.lines ?? []) {
          expect(line).toMatch(/^A skull falls on [^,]+\.$/);
        }
      }
      const result = stepShell(
        state,
        press(pick.promptId, pick.actionId, pickerOf(state, pick.promptId)),
      );
      for (const effect of result.effects) {
        if (effect.kind === "tower-command") commands.push(effect.capabilityId);
      }
      state = result.state;
      expect(state.pause).toBeNull();
    }
    expect(skullDays).toBe(2);
    expect(commands).toEqual([]);
  });
});

describe("CU/03 the board's skull lines (PT-07)", () => {
  const linesAfter = (spaceIds: string[]): string[] | undefined => {
    const state = toPlay("seed-lines", "without");
    const play = state.play;
    const day = state.loops.stack.find((frame) => frame.loopId === "day");
    if (!play || !day) throw new Error("The test needs a day in play.");
    (day.local as DayLocal).phase = "skull-sim";
    for (const spaceId of spaceIds) {
      const space = play.content.board.spaceById.get(spaceId);
      if (!space) throw new Error(`No space ${spaceId}.`);
      recordBuildingDrop(play, spaceId, space.kingdom);
    }
    return projectShellView(state).table?.skull?.lines;
  };

  it("EV-06 one line per skull, stacked, none cut, none merged", () => {
    const lines = linesAfter(["N-upper-ice-fangs", "N-upper-ice-fangs", "E-greater-tombstones"]);
    expect(lines).toEqual([
      "A skull falls on Sanctuary.",
      "A skull falls on Sanctuary.",
      "A skull falls on Sanctuary.",
    ]);
    // Past the old 120-character cut: five long-titled skulls all stay whole.
    const five = linesAfter([...Array(3).fill("W-akartus"), ...Array(2).fill("N-upper-ice-fangs")]);
    expect(five).toHaveLength(5);
    expect(five?.join(" ").length).toBeGreaterThan(120);
    expect(five?.every((line) => line === "A skull falls on Sanctuary.")).toBe(true);
    // Four lines of the longest real title (Sanctuary, 27 characters a line): 108 in all, 111
    // joined by spaces. This story's titles cannot take four lines past 120 (see the PR report).
    const longest = linesAfter(Array(4).fill("W-akartus"));
    expect(longest).toEqual(Array(4).fill("A skull falls on Sanctuary."));
    expect(longest?.every((line) => line.length === 27)).toBe(true);
    expect(longest?.reduce((sum, line) => sum + line.length, 0)).toBe(108);
    const four = linesAfter(["N-egans-end", "N-dayside", "S-howling-desert", "W-anza"]);
    expect(four).toEqual([
      "A skull falls on Village.",
      "A skull falls on Bazaar.",
      "A skull falls on Citadel.",
      "A skull falls on Village.",
    ]);
  });
});

describe("C2/08 the pause (DEC-301, DEC-711)", () => {
  it("EV-02 a drop during piece setup pauses, and Reconnect returns to the same step", () => {
    let state = toSetup("seed-d", "connect");
    expect(state.screen).toBe("setup");
    const stepBefore = state.setupAt;
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    expect(state.screen).toBe("pause");
    expect(state.pause?.cause).toBe("tower-lost");
    expect(labels(state)).toEqual(["Reconnect", "Go on without", "Quit"]);
    const reconnect = open(state).find((offer) => offer.actionId === "reconnect");
    state = step(
      state,
      press(reconnect?.promptId ?? "", "reconnect"),
      { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: true },
      press("tower-calibrate", "tower-calibrate"),
      { kind: "tower-result", v: 1, capabilityId: "tower.calibrate", ok: true },
    );
    expect(state.screen).toBe("setup");
    expect(state.setupAt).toBe(stepBefore);
    expect(state.stage).toBe("lobby");
    expect(labels(state)).toContain("Done");
  });

  it("EV-13 the pause names the lost tower and the reconnect shows no button", () => {
    let state = toPlay("seed-e", "connect");
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    const view = projectShellView(state);
    expect(view.levels.at(-1)?.shows).toBe("Tower lost");
    const board = project(view, { kind: "board" });
    expect(board.screen).toBe("pause");
    const reconnect = open(state).find((offer) => offer.actionId === "reconnect");
    state = step(state, press(reconnect?.promptId ?? "", "reconnect"));
    const during = projectShellView(state);
    expect(during.screen).toBe("tower-wake");
    expect(during.levels.at(-1)?.shows).toBe("Calling the tower back...");
    expect(during.actions.filter((action) => action.open)).toEqual([]);
  });

  it("EV-08 Quit from the pause lands on the session screen with Tower lost", () => {
    let state = toPlay("seed-f", "connect");
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    const quit = open(state).find((offer) => offer.actionId === "quit-story");
    state = step(state, press(quit?.promptId ?? "", "quit-story"));
    expect(state.screen).toBe("session");
    expect(state.autosave).not.toBeNull();
    const view = projectShellView(state);
    expect(view.levels.at(-1)?.shows).toBe("Tower lost");
  });

  it("EV-08 after Go on without a quit reads without the tower", () => {
    let state = toPlay("seed-g", "connect");
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    const without = open(state).find((offer) => offer.actionId === "go-on-without");
    state = step(state, press(without?.promptId ?? "", "go-on-without"));
    state = step(state, press("menu-quit", "quit-story"));
    expect(projectShellView(state).levels.at(-1)?.shows).toBe("without the tower");
  });
});

describe("C2/08 review round 1", () => {
  it("a stale play press during the tower-lost pause is rejected and play resumes at the same node", () => {
    let state = toPlay("seed-p", "connect");
    const stale = open(state).find((offer) => !offer.promptId.startsWith("pause-"));
    expect(stale).toBeDefined();
    const before = open(state).map((offer) => offer.actionId);
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    expect(state.pause?.cause).toBe("tower-lost");
    expect(state.loops.prompt).toBeNull();
    const playBefore = JSON.stringify(state.play);
    const stackBefore = JSON.stringify(state.loops.stack);
    const result = stepShell(state, press(stale?.promptId ?? "", stale?.actionId ?? ""));
    expect(result.effects.filter((effect) => effect.kind !== "view-refresh")).toEqual([]);
    expect(JSON.stringify(result.state.play)).toBe(playBefore);
    expect(JSON.stringify(result.state.loops.stack)).toBe(stackBefore);
    expect(result.state.pause?.cause).toBe("tower-lost");
    const without = open(result.state).find((offer) => offer.actionId === "go-on-without");
    const resumed = step(result.state, press(without?.promptId ?? "", "go-on-without"));
    expect(resumed.screen).toBe("play");
    expect(open(resumed).map((offer) => offer.actionId)).toEqual(expect.arrayContaining(before));
  });

  it("the Tower panel's Go on without is refused before the Enter", () => {
    const state = start("seed-g");
    const result = stepShell(state, {
      kind: "gear",
      v: 1,
      deviceId: "ipad-0",
      action: "done",
      item: "tower",
      pick: "Go on without",
    });
    expect(result.state.towerWithout).toBe(false);
    expect(result.effects).toContainEqual(
      expect.objectContaining({ kind: "press-error", code: "invalid-state" }),
    );
  });
});

describe("C2/08 the Menu's Tower item (DEC-229, UI-033)", () => {
  const goneWithout = () => {
    let state = toPlay("seed-h", "connect");
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    const without = open(state).find((offer) => offer.actionId === "go-on-without");
    return step(state, press(without?.promptId ?? "", "go-on-without"));
  };

  it("EV-07 the Tower panel offers Reconnect and Go on without, then reconnects on Yes", () => {
    let state = goneWithout();
    const gear = projectShellView(state).gear;
    expect(gear?.towerConnected).toBe(false);
    state = step(state, { kind: "gear", v: 1, deviceId: "ipad-0", action: "open", item: "tower" });
    expect(projectShellView(state).gear?.panel).toBe("tower");
    state = step(state, {
      kind: "gear",
      v: 1,
      deviceId: "ipad-0",
      action: "pick",
      pick: "Reconnect",
    });
    expect(projectShellView(state).gear?.picked).toBe("Reconnect");
    const done = stepShell(state, {
      kind: "gear",
      v: 1,
      deviceId: "ipad-0",
      action: "done",
      item: "tower",
      pick: "Reconnect",
    });
    expect(done.effects).toContainEqual({
      kind: "tower-command",
      v: 1,
      capabilityId: "tower.connect",
      params: {},
    });
    state = done.state;
    expect(state.screen).toBe("tower-wake");
    state = step(
      state,
      { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: true },
      press("tower-calibrate", "tower-calibrate"),
      { kind: "tower-result", v: 1, capabilityId: "tower.calibrate", ok: true },
    );
    expect(state.screen).toBe("play");
    expect(state.towerWithout).toBe(false);
    expect(state.towerLinked).toBe(true);
    expect(state.towerChoice).toBe("connect");
  });

  it("Go on without from the Menu keeps the day's moves on the TV, and does not end them", () => {
    let state = toPlay("seed-h", "connect");
    expect(openMovesWait(state.loops.stack)?.id).toBe("moves-day-1");
    const wanted = open(state)
      .map((offer) => offer.promptId)
      .filter((id) => !id.startsWith("menu-"));
    const day = () => state.loops.stack.find((frame) => frame.loopId === "day")?.local;
    const before = structuredClone(day());
    state = step(
      state,
      { kind: "gear", v: 1, deviceId: "ipad-0", action: "open", item: "tower" },
      {
        kind: "gear",
        v: 1,
        deviceId: "ipad-0",
        action: "done",
        item: "tower",
        pick: "Go on without",
      },
    );
    expect(state.towerWithout).toBe(true);
    expect(
      open(state)
        .map((offer) => offer.promptId)
        .filter((id) => !id.startsWith("menu-")),
    ).toEqual(wanted);
    expect(day()).toEqual(before);
  });

  it("EV-07 Cancel on the Menu's Reconnect returns to the Tower panel, playing without", () => {
    let state = goneWithout();
    state = step(
      state,
      { kind: "gear", v: 1, deviceId: "ipad-0", action: "open", item: "tower" },
      { kind: "gear", v: 1, deviceId: "ipad-0", action: "done", item: "tower", pick: "Reconnect" },
    );
    expect(state.screen).toBe("tower-wake");
    expect(labels(state)).toEqual(["Cancel"]);
    state = step(state, press("reconnect-cancel", "reconnect-cancel"));
    expect(state.screen).toBe("play");
    expect(state.stage).toBe("playing");
    expect(state.pause).toBeNull();
    expect(state.reconnect).toBeNull();
    expect(state.towerLinked).toBe(false);
    expect(state.towerWithout).toBe(true);
    expect(projectShellView(state).gear?.panel).toBe("tower");
    // A late connect result after Cancel changes nothing.
    state = step(state, { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: true });
    expect(state.screen).toBe("play");
    expect(state.towerWithout).toBe(true);
  });

  it("EV-13 the pause's Reconnect has no Cancel", () => {
    let state = toPlay("seed-i", "connect");
    state = step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
    const reconnect = open(state).find((offer) => offer.actionId === "reconnect");
    state = step(state, press(reconnect?.promptId ?? "", "reconnect"));
    expect(state.reconnect?.origin).toBe("pause");
    expect(open(state).map((offer) => offer.actionId)).not.toContain("reconnect-cancel");
  });

  it("EV-07 a failed menu Reconnect leaves the game playing without the tower", () => {
    let state = goneWithout();
    state = step(
      state,
      { kind: "gear", v: 1, deviceId: "ipad-0", action: "open", item: "tower" },
      { kind: "gear", v: 1, deviceId: "ipad-0", action: "done", item: "tower", pick: "Reconnect" },
      { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: false },
    );
    expect(state.screen).toBe("play");
    expect(state.pause).toBeNull();
    expect(state.towerLinked).toBe(false);
    expect(state.towerWithout).toBe(true);
  });
});

describe("a tower lost while the game is being chosen (#1195)", () => {
  const atSettings = (seed: string) =>
    step(start(seed), ...enterConnectEvents(), press("continue-pick-story-test", "continue"));
  const screens: Array<[string, () => ShellState]> = [
    ["pick-story", () => step(start("cs1"), ...enterConnectEvents())],
    ["game-settings", () => atSettings("cs2")],
    ["claim-heroes", () => step(atSettings("cs3"), press("continue-game-settings", "continue"))],
  ];
  const lose = (state: ShellState) =>
    step(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });
  const open = (state: ShellState) =>
    state.offered.filter((row) => row.open).map((row) => row.actionId);

  it.each(screens)("%s asks, and Go on without comes back to it", (screen, at) => {
    const before = at();
    expect(before.screen).toBe(screen);
    const lost = lose(before);
    expect(lost.screen).toBe("pause");
    expect(lost.pause?.cause).toBe("tower-lost");
    // No game has begun, so there is nothing to quit.
    expect(open(lost)).toEqual(["reconnect", "go-on-without"]);
    expect(projectShellView(lost).gear?.inGame).toBe(false);

    const on = step(lost, press(`pause-${lost.pauseSerial}-go-without`, "go-on-without"));
    expect(on.screen).toBe(screen);
    expect(on.stage).toBe("lobby");
    expect(on.towerChoice).toBe("without");
    expect(open(on)).toEqual(open(at()));
    // It is not asked again tonight.
    expect(lose(on).screen).toBe(screen);
  });

  it.each(screens)("%s comes back after Reconnect and the tower check", (screen, at) => {
    const ready = at();
    const lost = lose(ready);
    const calling = stepShell(lost, press(`pause-${lost.pauseSerial}-reconnect`, "reconnect"));
    expect(calling.effects).toContainEqual(
      expect.objectContaining({ kind: "tower-command", capabilityId: "tower.connect" }),
    );
    const back = step(
      calling.state,
      { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: true },
      press("tower-calibrate", "tower-calibrate"),
      { kind: "tower-snapshot", v: 1, tower: ready.tower },
      { kind: "tower-result", v: 1, capabilityId: "tower.calibrate", ok: true },
    );
    expect(back.screen).toBe(screen);
    expect(back.pause).toBeNull();
    expect(back.towerLinked).toBe(true);
    expect(open(back)).toEqual(open(ready));
  });

  it("an iPad leaving while the pause waits does not turn it into a missing player", () => {
    const lost = lose(step(atSettings("cs4"), press("continue-game-settings", "continue")));
    const dropped = step(lost, { kind: "device-drop", v: 1, deviceId: "ipad-0" });
    expect(dropped.pause?.cause).toBe("tower-lost");
  });
});
