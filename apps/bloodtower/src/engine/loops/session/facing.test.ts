import { describe, expect, it } from "vitest";
import type { PressEvent } from "../../events.ts";
import { enterConnectEvents } from "./enterKit.ts";
import type { ShellEvent } from "./events.ts";
import { facingLine, sideLights, towerSideFacing } from "./facing.ts";
import { TEST_STORY } from "./pack.ts";
import { initialShellState, type ShellState } from "./state.ts";
import { stepShell } from "./stepShell.ts";
import { TOWER_DISCONNECTED, TOWER_READY } from "./tower.ts";
import { projectShellView } from "./view.ts";

const press = (promptId: string, actionId: string, deviceId = "ipad-0"): PressEvent => ({
  kind: "press",
  v: 1,
  deviceId,
  promptId,
  actionId,
});
const result = (
  capabilityId: "tower.connect" | "tower.calibrate" | "lighting.set",
  ok = true,
): ShellEvent => ({
  kind: "tower-result",
  v: 1,
  capabilityId,
  ok,
  ...(capabilityId === "tower.calibrate" && ok ? { askFacing: true as const } : {}),
});
const tower = (snapshot: typeof TOWER_READY): ShellEvent => ({
  kind: "tower-snapshot",
  v: 1,
  tower: snapshot,
});
const LIGHT = press("tower-facing-light", "tower-light-side");
const pick = (kingdom: string) => press(`tower-facing-${kingdom}`, "tower-facing");
const SAME = press("tower-facing-same", "tower-facing-same");

/** Runs events, and keeps the lights the Tower was asked for. */
const run = (state: ShellState, ...events: ShellEvent[]) => {
  const lights: Record<string, unknown>[] = [];
  const commands: string[] = [];
  let cursor = state;
  for (const event of events) {
    const stepped = stepShell(cursor, event);
    cursor = stepped.state;
    for (const effect of stepped.effects) {
      if (effect.kind !== "tower-command") continue;
      commands.push(effect.capabilityId);
      if (effect.capabilityId === "lighting.set") lights.push(effect.params);
    }
  }
  return { state: cursor, lights, commands };
};

const start = () =>
  stepShell(initialShellState({ sessionId: "s", seed: "seed", stories: [TEST_STORY] }), {
    kind: "start-session",
    v: 1,
    seed: "seed",
    sessionId: "sess-1",
  }).state;

/** The Enter up to the question: connected, calibrated, and asked. */
const asked = () =>
  run(
    start(),
    { kind: "device-join", v: 1, deviceId: "ipad-0" },
    press("base-board-done", "board-set-up"),
    press("tower-connect", "tower-connect"),
    result("tower.connect"),
    press("tower-calibrate", "tower-calibrate"),
    tower(TOWER_READY),
    result("tower.calibrate"),
  ).state;

const offers = (state: ShellState) =>
  projectShellView(state)
    .actions.filter((action) => action.open && action.promptId.startsWith("tower-"))
    .map((action) => action.label);

/** A night that answered East, lost its Tower on Pick story, and calibrated it again. */
const askedAgain = () => {
  const lost = run(
    asked(),
    LIGHT,
    result("lighting.set"),
    pick("E"),
    tower(TOWER_DISCONNECTED),
  ).state;
  return run(
    lost,
    press(`pause-${lost.pauseSerial}-reconnect`, "reconnect"),
    result("tower.connect"),
    press("tower-calibrate", "tower-calibrate"),
    tower(TOWER_READY),
    result("tower.calibrate"),
  ).state;
};

describe("which way the Tower stands (#1184, MEC-017)", () => {
  it("asks after calibration, and lights a side only on a press", () => {
    const state = asked();
    expect(state.screen).toBe("tower-wake");
    expect(state.enter?.step).toBe("facing");
    expect(state.facing).toEqual({ kingdom: null, confirmed: false });
    expect(offers(state)).toEqual(["Light one side"]);

    const lit = run(state, LIGHT);
    expect(lit.lights).toEqual([sideLights("on")]);
    expect(lit.state.enter?.step).toBe("lighting");
    expect(offers(lit.state)).toEqual([]);
  });

  it.each([
    ["N", { N: "north", E: "east", S: "south", W: "west" }],
    ["E", { N: "west", E: "north", S: "east", W: "south" }],
    ["S", { N: "south", E: "west", S: "north", W: "east" }],
    ["W", { N: "east", E: "south", S: "west", W: "north" }],
  ] as const)("a lit side that faces %s gives every kingdom its side", (kingdom, sides) => {
    const done = run(asked(), LIGHT, result("lighting.set"), pick(kingdom));
    expect(done.state.enter).toBeNull();
    expect(done.state.towerChoice).toBe("connect");
    expect(done.state.facing).toEqual({ kingdom, confirmed: true });
    expect(done.lights).toEqual([sideLights("on"), sideLights("off")]);
    for (const [asks, side] of Object.entries(sides)) {
      expect(towerSideFacing(done.state.facing, asks as keyof typeof sides)).toBe(side);
    }
  });

  it("is unavailable, never guessed, until a player answers", () => {
    expect(towerSideFacing({ kingdom: null, confirmed: false }, "N")).toBeNull();
    expect(towerSideFacing({ kingdom: "E", confirmed: false }, "N")).toBeNull();
  });

  it("takes the first answer once: a second tap changes nothing and sends nothing", () => {
    const twice = run(asked(), LIGHT, LIGHT, result("lighting.set"), pick("S"), pick("W"));
    expect(twice.state.facing).toEqual({ kingdom: "S", confirmed: true });
    expect(twice.lights).toHaveLength(2);
  });

  it("takes no kingdom before the side is lit", () => {
    const early = run(asked(), pick("N"), SAME);
    expect(early.state.facing.confirmed).toBe(false);
    expect(early.state.enter?.step).toBe("facing");
  });

  it("a light that fails is asked again, with nothing retried", () => {
    const failed = run(asked(), LIGHT, result("lighting.set", false));
    expect(failed.lights).toHaveLength(1);
    expect(failed.state.enter).toMatchObject({ step: "facing", failed: true });
    expect(facingLine(failed.state)).toContain("The Tower did not light.");
    expect(offers(failed.state)).toEqual(["Light one side"]);
  });

  it("Play without Tower leaves the question, and puts a lit side out", () => {
    const without = press("play-without-tower", "play-without-tower");
    const done = run(asked(), LIGHT, result("lighting.set"), without);
    expect(done.state.enter).toBeNull();
    expect(done.state.towerChoice).toBe("without");
    expect(done.state.facing.confirmed).toBe(false);
    expect(done.lights.at(-1)).toEqual(sideLights("off"));
  });

  it("each light is a change the Tower answers: Light it again lights it the other way", () => {
    const lit = result("lighting.set");
    const thrice = run(asked(), LIGHT, lit, LIGHT, result("lighting.set", false), LIGHT, lit);
    expect(thrice.lights).toEqual([sideLights("on"), sideLights("breathe"), sideLights("on")]);
    expect(sideLights("breathe")).not.toEqual(sideLights("on"));
    expect(thrice.state.enter?.step).toBe("facing-pick");
  });

  it("every way out after a light that failed turns the Tower dark, whatever it did", () => {
    const failed = [LIGHT, result("lighting.set", false)];
    const relit = [LIGHT, result("lighting.set"), ...failed];
    const without = press("play-without-tower", "play-without-tower");
    const cancel = press("reconnect-cancel", "reconnect-cancel");
    const { reconnect, ...rest } = askedAgain();
    if (!reconnect) throw new Error("no reconnect");
    const menu: ShellState = { ...rest, reconnect: { ...reconnect, origin: "menu" } };
    for (const lights of [failed, relit]) {
      for (const [state, leave] of [
        [asked(), without],
        [askedAgain(), SAME],
        [askedAgain(), without],
        [menu, cancel],
      ] as const) {
        const { commands } = run(state, ...lights, leave);
        expect(commands.at(-1)).toBe("lighting.all-off");
        expect(commands.filter((id) => id === "lighting.all-off")).toHaveLength(1);
      }
    }
  });

  it("a question that lit nothing puts nothing out", () => {
    expect(run(asked(), press("play-without-tower", "play-without-tower")).commands).toEqual([]);
    expect(run(askedAgain(), SAME).commands).toEqual([]);
  });

  it("a link lost while it asks goes back to the tower choice", () => {
    for (const events of [[], [LIGHT], [LIGHT, result("lighting.set")]]) {
      const lost = run(asked(), ...events, tower(TOWER_DISCONNECTED)).state;
      expect(lost.enter).toEqual({ step: "choice", failed: true });
      expect(lost.screen).toBe("tower-choice");
      expect(lost.facing.confirmed).toBe(false);
    }
  });

  it("a lost Tower makes it unavailable, and a Reconnect offers the last answer for one tap", () => {
    const state = askedAgain();
    expect(state.reconnect?.step).toBe("facing");
    expect(state.facing).toEqual({ kingdom: "E", confirmed: false });
    expect(offers(state)).toEqual(["Still Brynthia (East)", "Light one side"]);

    const same = run(state, SAME);
    expect(same.commands).toEqual([]);
    expect(same.state.facing).toEqual({ kingdom: "E", confirmed: true });
    expect(same.state.reconnect).toBeNull();
    expect(same.state.pause).toBeNull();

    const moved = run(state, LIGHT, result("lighting.set"), pick("W"));
    expect(moved.state.facing).toEqual({ kingdom: "W", confirmed: true });
    expect(moved.state.pause).toBeNull();
  });

  it("a Reconnect whose light fails can be tried again, then answered", () => {
    const failed = run(askedAgain(), LIGHT, result("lighting.set", false)).state;
    expect(offers(failed)).toContain("Light one side");
    const done = run(failed, LIGHT, result("lighting.set"), pick("N"));
    expect(done.lights).toHaveLength(2);
    expect(done.state.facing).toEqual({ kingdom: "N", confirmed: true });
  });

  it("a Reconnect whose link goes while it asks is back at the pause", () => {
    const lost = run(askedAgain(), LIGHT, tower(TOWER_DISCONNECTED)).state;
    expect(lost.reconnect).toBeNull();
    expect(lost.screen).toBe("pause");
    expect(lost.pause?.cause).toBe("tower-lost");
  });

  it("the Menu's Cancel ends the question, unanswered, and puts a lit side out", () => {
    const state = askedAgain();
    if (!state.reconnect) throw new Error("no reconnect");
    const menu: ShellState = { ...state, reconnect: { ...state.reconnect, origin: "menu" } };
    const lit = run(menu, LIGHT, result("lighting.set"));
    const cancelled = run(lit.state, press("reconnect-cancel", "reconnect-cancel"));
    expect(cancelled.lights).toEqual([sideLights("off")]);
    expect(cancelled.state.reconnect).toBeNull();
    expect(cancelled.state.facing.confirmed).toBe(false);
  });

  it("a log from before the question replays without it", () => {
    const old = run(start(), ...enterConnectEvents()).state;
    expect(old.enter).toBeNull();
    expect(old.towerChoice).toBe("connect");
    expect(old.facing).toEqual({ kingdom: null, confirmed: false });
  });
});
