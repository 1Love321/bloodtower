import { RUINED_KEEP_ROUTE } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
// By path, not by package name: the engine has no tower dependency, only this test reads the catalog.
import { validateCommand } from "../../../../../../packages/tower/src/protocols/command.ts";
import { OPENING_MOMENTS, openingPromptId } from "../../../protocols/opening.ts";
import { deserializeShellState, serializeShellState } from "../../../server/core/serialize.ts";
import type { PressEvent } from "../../events.ts";
import { removeCorruption } from "../../rules/corruption/index.ts";
import { project } from "../../views/project.ts";
import { configureChapters } from "../chapter/chapters.ts";
import { type PlayState, TEST_SEAT_TOGETHER } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import { enterWithoutEvents } from "../session/enterKit.ts";
import type { ShellEvent } from "../session/events.ts";
import { endStats } from "../session/hub.ts";
import { TEST_STORY } from "../session/pack.ts";
import { DEFAULT_TOWER_VOLUME } from "../session/sound.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../session/stepShell.ts";
import { projectShellView } from "../session/view.ts";
import { tuningRoot } from "./fixtures.ts";
import * as battlePlay from "./play.ts";
import { type BattleContext, type BattleLocal, openBattleSilence, towerCueParams } from "./play.ts";

/**
 * C4/02, C4/09, C4/10 through the shell, as the host drives it: a foes event, Fight, the battle
 * loop on the stack, its presses from the iPads that hold the heroes, its result beats and waits.
 */

/**
 * A press from `ipad-0`, or from the iPad named as the third argument. A named iPad that does not
 * exist (a hero nobody holds) is an error here, never a quiet press from `ipad-0`.
 */
const press = (
  promptId: string,
  actionId: string,
  ...from: [deviceId?: string | null | undefined]
): PressEvent => {
  const deviceId = from.length === 0 ? "ipad-0" : from[0];
  if (!deviceId) throw new Error(`No iPad holds the hero who presses ${promptId}.`);
  return { kind: "press", v: 1, deviceId, promptId, actionId };
};

const step = (state: ShellState, ...events: ShellEvent[]): ShellState =>
  events.reduce((cursor, event) => stepShell(cursor, event).state, state);

/** The test story with a fight number, spells and hit points on every hero card. */
const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning, Fireball", fight: 2, hitPoints: 9 },
  })),
};

const reachPlay = (together = true): ShellState => {
  // The four heroes sit in one group, so a battle has several picks to wait for (C4/10).
  const seed = `battle${together ? TEST_SEAT_TOGETHER : ""}`;
  let state = stepShell(initialShellState({ sessionId: "s", seed, stories: [STORY] }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sess-1",
  }).state;
  state = step(state, ...enterWithoutEvents());
  state = step(
    state,
    press("continue-pick-story-test", "continue"),
    press("continue-game-settings", "continue"),
  );
  for (const [index, hero] of STORY.heroes.slice(0, 4).entries()) {
    const deviceId = `ipad-${index}`;
    state = step(
      state,
      { kind: "device-join", v: 1, deviceId },
      { kind: "hero-hold", v: 1, deviceId, heroId: hero.id, action: "take" },
    );
  }
  state = step(state, press("continue-claim-heroes", "continue"));
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = step(state, press(`spin-setup-${setup.id}`, "spin"));
    state = step(state, press(`continue-setup-${setup.id}`, "continue"));
  }
  state = step(state, press("continue-begin", "continue"));
  for (const momentId of OPENING_MOMENTS)
    state = step(state, press(openingPromptId(momentId), "continue"));
  return state;
};

const ALL = ["hero-a", "hero-b", "hero-c", "hero-d"];
const all = (marker: string, value: string) =>
  `${marker}${ALL.map((id) => `${id}=${value}`).join(",")}`;
const open = (state: ShellState) => state.offered.filter((offer) => offer.open);
/** The buttons of the screen: the Menu's own Quit story is not one of them. */
const bodyActions = (state: ShellState) => {
  // While the first-battle hint is on the board the view offers nothing (CU/09): read it after.
  const shown = state.hint
    ? step(state, { kind: "hint-end", v: 1, hintId: state.hint } as ShellEvent)
    : state;
  return projectShellView(shown).actions.filter((a) => a.open && !a.promptId.startsWith("menu-"));
};

/** The base tuning with Fight on, as the pack gives it to a real game. */
const packTuning = (silentSeatSeconds = 30) => ({
  ...tuningRoot(silentSeatSeconds),
  fight_enabled: true,
});

/** Rolls the day, seeds the markers, ends the first group's turn and presses Fight at the event. */
const toBattle = (markers = "", tuning: unknown = packTuning()): ShellState =>
  fightAtEvent(atEvent(markers, tuning)).state;

/** The Fight press at the foes event, with the effects the step asked for. */
const fightAtEvent = (state: ShellState) => {
  const fight = open(state).find((offer) => offer.promptId.endsWith("--fight"));
  if (!fight) throw new Error("The event offers no Fight.");
  return stepShell(state, press(fight.promptId, fight.actionId, holderOf(state)));
};

/** A game at the foes event, Fight on offer. */
const atEvent = (markers = "", tuning: unknown = packTuning(), together = true): ShellState => {
  let state = reachPlay(together);
  if (!state.play) throw new Error("No play state.");
  state.play.content = { ...state.play.content, tuning };
  const roll = open(state).find((offer) => offer.promptId.endsWith("-roll-done"));
  if (!roll) throw new Error("No move roll to take.");
  state = step(state, press(roll.promptId, roll.actionId));
  const play = state.play;
  if (!play) throw new Error("No play state.");
  const skulls = play.content.board.spaces
    .filter((space) => space.building)
    .map((space) => `${space.id}=1`)
    .join(",");
  state = step(state, {
    kind: "test-seed",
    v: 1,
    // A seed marker is read once, so a test that sets hit points names every hero's own.
    markers: `~test-event:foes~test-skulls:${skulls}${markers.includes("~test-hp:") ? "" : all("~test-hp:", "9/9")}${markers}`,
  });
  const end = open(state).find((offer) => offer.actionId === "end-turn");
  if (!end) throw new Error("The first group cannot end its turn.");
  return step(state, press(end.promptId, end.actionId));
};

const battleOf = (state: ShellState) => projectShellView(state).table?.battle ?? null;

const holderOf = (state: ShellState): string => {
  const scene = projectShellView(state).table?.event ?? projectShellView(state).table?.battle;
  const lead = scene && "heroIds" in scene ? scene.heroIds[0] : scene?.heroes[0]?.heroId;
  const holder = lead ? state.holdings[lead] : null;
  if (!holder) throw new Error("No iPad holds the group's heroes.");
  return holder;
};

const offer = (state: ShellState, suffix: string) => {
  const found = open(state).find((row) => row.promptId.endsWith(suffix));
  if (!found)
    throw new Error(`No offer ends with ${suffix}: ${open(state).map((o) => o.promptId)}`);
  return found;
};

const sheetOf = (state: ShellState, heroId: string) => {
  if (!state.play) throw new Error("No play state.");
  return heroSheet(ensureClock(state.play), heroId);
};

const endWait = (state: ShellState): ShellState => {
  const wait = openDayWait(state.loops.stack);
  if (!wait) throw new Error("No wait is open.");
  return step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
};

describe("C4/09 EV-06 the tower cues carry the volume the table kept (CUE-010)", () => {
  const towerCommands = (effects: ReturnType<typeof stepShell>["effects"]) =>
    effects.filter((effect) => effect.kind === "tower-command");

  it("the horn is sound 37 at the kept volume", () => {
    const state = atEvent();
    state.towerLinked = true;
    state.towerWithout = false;
    state.keptVolume = 1;
    expect(towerCommands(fightAtEvent(state).effects)).toEqual([
      {
        kind: "tower-command",
        v: 1,
        capabilityId: "sound.play-stateful",
        params: { soundIndex: 37, volume: 1 },
      },
    ]);
  });

  it("with no volume kept the default is sent, never none", () => {
    expect(towerCueParams("sound.play-stateful", { soundIndex: 38 }, null)).toEqual({
      soundIndex: 38,
      volume: DEFAULT_TOWER_VOLUME,
    });
  });

  it("a light sequence has no sound to give a volume to", () => {
    expect(towerCueParams("lighting.sequence", { sequence: "angryStrobe01" }, 1)).toEqual({
      sequence: "angryStrobe01",
    });
  });

  it("with no tower linked nothing is sent", () => {
    const state = atEvent();
    expect(towerCommands(fightAtEvent(state).effects)).toEqual([]);
  });
});

describe("the battle's light cues are sequences the tower has (#911)", () => {
  it("a lost round sends Angry Strobe 01 with no sound, and the tower accepts it (DEC-616)", () => {
    const start = atEvent("~test-battle:level=3+rolls=l+step=no");
    start.towerLinked = true;
    start.towerWithout = false;
    let state = fightAtEvent(start).state;
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    const picks = (battleOf(state)?.heroes ?? []).map((hero) =>
      open(state).find((o) => o.promptId.startsWith(`battle-act--${hero.heroId}--`)),
    );
    const effects = picks.flatMap((pick) => {
      if (!pick) throw new Error("A standing hero has no Attack to press.");
      const heroId = pick.promptId.split("--")[1] ?? "";
      const next = stepShell(state, press(pick.promptId, "battle", state.holdings[heroId]));
      state = next.state;
      return next.effects;
    });
    expect(battleOf(state)?.beat?.kind).toBe("round-lost");
    const lights = effects.filter(
      (effect) => effect.kind === "tower-command" && effect.capabilityId === "lighting.sequence",
    );
    expect(lights).toEqual([
      {
        kind: "tower-command",
        v: 1,
        capabilityId: "lighting.sequence",
        params: { sequence: "angryStrobe01" },
      },
    ]);
    for (const light of lights) {
      if (light.kind !== "tower-command") continue;
      expect(validateCommand(light.capabilityId, light.params).ok).toBe(true);
    }
  });

  it("every light sequence the battle names is in the tower's catalog", () => {
    const named = Object.entries(battlePlay).filter(([name]) => name.endsWith("_LIGHT_SEQUENCE"));
    expect(named.map(([name]) => name)).toContain("BATTLE_HIT_LIGHT_SEQUENCE");
    const refused = named.filter(
      ([, sequence]) => !validateCommand("lighting.sequence", { sequence }).ok,
    );
    expect(refused).toEqual([]);
  });
});

describe("C4/10 DEC-928 a solo hero's Pick for is a board offer, on no iPad", () => {
  it("shows on the board's scene and sends no Pick for prompt to any iPad", () => {
    // Not seated together: the first group is one hero, and no other iPad is in the battle.
    let state = step(
      atEvent("", packTuning(), false),
      // The test pack's first group acts; its Fight is pressed below.
    );
    state = fightAtEvent(state).state;
    const scene0 = battleOf(state);
    expect(scene0?.heroes).toHaveLength(1);
    const heroId = scene0?.heroes[0]?.heroId ?? "";
    state = step(state, press(offer(state, "--fight").promptId, "battle", state.holdings[heroId]));
    state = step(state, {
      kind: "battle-silent",
      v: 1,
      key: openBattleSilence(state.loops.stack)?.key ?? "",
    });
    const scene = battleOf(state);
    expect(scene?.pickFor).toEqual([expect.objectContaining({ heroId, shownTo: [] })]);
    expect(open(state).some((o) => o.promptId.startsWith("battle-pickfor"))).toBe(false);
    // Nothing is picked without a press (Q-C4-11).
    expect(scene?.heroes[0]?.picked).toBe(false);
  });
});

describe("C4/09 EV-21 the board only displays: state is untouched by drawing the warning", () => {
  it("projecting the warning and the mark for every audience changes nothing in the saved state", () => {
    const state = toBattle("~test-corruption:hero-a=2");
    const before = JSON.stringify(serializeShellState(state));
    const view = projectShellView(state);
    expect(view.table?.battle?.warn).toEqual(["hero-a"]);
    project(view, { kind: "board" });
    for (const deviceId of ["ipad-0", "ipad-1", "ipad-2", "ipad-3"]) {
      project(view, { kind: "device", deviceId });
    }
    expect(JSON.stringify(serializeShellState(state))).toBe(before);
  });

  it("the warning blocks no pick, and a third corruption still loses the game at once (DEC-676)", () => {
    const state = toBattle(`${all("~test-corruption:", "2")}${all("~test-hp:", "1/9")}`);
    const heroes = battleOf(state)?.heroes.map((h) => h.heroId) ?? [];
    expect(battleOf(state)?.warn.length).toBe(heroes.length);
    // The warning is only a line: Retreat is still pressable, and its last attack fells a hero at 1
    // HP, who takes the third corruption: the game is lost at once.
    const after = stepShell(
      state,
      press(offer(state, "--retreat").promptId, "battle", holderOf(state)),
    );
    // The day ends with a loss for corruption, and no group turn, skull or second day follows it.
    const ended = after.effects.find((e) => e.kind === "loop-end" && e.loopId === "day");
    expect(ended).toMatchObject({ result: { lost: { reason: "corruption" } } });
    expect(after.state.loops.stack.some((f) => f.loopId === "battle")).toBe(false);
  });
});

describe("C4/09 EV-25 a sat-out hero at 0 HP is not named or marked (PT-17)", () => {
  it("names only the standing hero at 2 corruptions", () => {
    const state = toBattle(
      "~test-corruption:hero-a=2,hero-b=2~test-hp:hero-a=9/9,hero-b=0/9,hero-c=9/9,hero-d=9/9",
    );
    const scene = battleOf(state);
    const byId = (id: string) => scene?.heroes.find((h) => h.heroId === id);
    expect(byId("hero-b")?.out).toBe(true);
    expect(byId("hero-b")?.corruptions).toBe(2);
    expect(scene?.warn).toEqual(["hero-a"]);
    expect(byId("hero-a")?.marked).toBe(true);
    expect(byId("hero-b")?.marked).toBe(false);
    expect(byId("hero-c")?.marked).toBe(false);
  });
  it("with every marked hero sat out there is no warning at all", () => {
    const state = toBattle(
      "~test-corruption:hero-a=2,hero-b=2~test-hp:hero-a=0/9,hero-b=0/9,hero-c=9/9,hero-d=9/9",
    );
    expect(battleOf(state)?.warn).toEqual([]);
    expect(battleOf(state)?.heroes.some((h) => h.marked)).toBe(false);
  });
});

describe("C4/09 EV-18 no warning once the marked hero is cleansed (PT-17)", () => {
  it("the next battle after a cure from 2 corruptions to 1 warns of no one", () => {
    const state = atEvent("~test-corruption:hero-a=2");
    if (!state.play) throw new Error("No play state.");
    // The rule a Cure pick runs.
    removeCorruption(state.play, "hero-a", 1);
    expect(sheetOf(state, "hero-a").corruptions).toBe(1);
    const scene = battleOf(fightAtEvent(state).state);
    expect(scene?.warn).toEqual([]);
    expect(scene?.heroes.some((hero) => hero.marked)).toBe(false);
  });
});

describe("C4/09 EV-11 a beat with narration waits for its audio end, not the 4 s", () => {
  it("carries the line, so the host never starts the 4 s timer for it", () => {
    let state = toBattle("~test-battle-line:battle.beat.01");
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    for (const hero of battleOf(state)?.heroes ?? []) {
      state = step(
        state,
        press(
          offer(state, `${hero.heroId}--r1--attack`).promptId,
          "battle",
          state.holdings[hero.heroId],
        ),
      );
    }
    expect(battleOf(state)?.beat?.lineId).toBe("battle.beat.01");
    const wait = openDayWait(state.loops.stack);
    expect(wait?.lineId).toBe("battle.beat.01");
    // The beat holds until its own wait ends; another wait's end does not move it.
    const other = step(state, { kind: "wait-end", v: 1, waitId: "not-this-one", cause: "timeout" });
    expect(battleOf(other)?.stage).toBe("beat");
    const done = step(state, {
      kind: "wait-end",
      v: 1,
      waitId: wait?.id ?? "",
      cause: "audio-end",
    });
    expect(battleOf(done)?.beat?.round).not.toBe(battleOf(state)?.beat?.round ?? -1);
  });
});

describe("C4/02 hint.first-battle (CU/09 registry)", () => {
  it("the battle's first view earns the hint once, and its end clears it", () => {
    let state = toBattle();
    expect(state.hint).toBe("hint.first-battle");
    expect(projectShellView(state).hint?.id).toBe("hint.first-battle");
    state = step(state, { kind: "hint-end", v: 1, hintId: "hint.first-battle" });
    expect(state.hint).toBeNull();
    expect(state.hintsShown).toContain("hint.first-battle");
  });
});

describe("C4/02 the battle loop is reachable from an event's Fight", () => {
  it("Fight opens the battle: a level-1 foe, the group's heroes, Fight or Retreat", () => {
    const state = toBattle();
    expect(state.loops.stack.at(-1)?.loopId).toBe("battle");
    const scene = battleOf(state);
    expect(scene?.stage).toBe("choice");
    expect(scene?.foe.level).toBe(1);
    expect(scene?.foe.traits).toHaveLength(2);
    expect(scene?.horn).toBe(true);
    expect(scene?.heroes.length).toBeGreaterThan(0);
    expect(bodyActions(state).map((a) => a.label)).toEqual(["Fight", "Retreat"]);
  });

  it("a press from an iPad that holds no hero of the group is refused and nothing changes", () => {
    const state = toBattle();
    const fight = offer(state, "--fight");
    const after = stepShell(state, press(fight.promptId, fight.actionId, "ipad-stranger"));
    expect(battleOf(after.state)?.stage).toBe("choice");
    expect(after.effects.some((e) => e.kind === "press-error")).toBe(true);
  });

  it("Fight, then every hero picks at once; the last pick runs the round and a result beat waits", () => {
    let state = toBattle();
    const holder = holderOf(state);
    state = step(state, press(offer(state, "--fight").promptId, "battle", holder));
    expect(battleOf(state)?.stage).toBe("actions");
    expect(battleOf(state)?.waiting.length).toBeGreaterThan(0);
    const heroes = battleOf(state)?.heroes.map((h) => h.heroId) ?? [];
    for (const heroId of heroes) {
      state = step(
        state,
        press(offer(state, `${heroId}--r1--attack`).promptId, "battle", state.holdings[heroId]),
      );
    }
    const scene = battleOf(state);
    expect(scene?.stage).toBe("beat");
    expect(scene?.beat?.kind === "round-won" || scene?.beat?.kind === "round-lost").toBe(true);
    // No Next: the beat holds until the host's wait ends it (Q-C4-17).
    expect(bodyActions(state)).toEqual([]);
    expect(openDayWait(state.loops.stack)).not.toBeNull();
    state = endWait(state);
    expect(["choice", "closed", "beat"]).toContain(battleOf(state)?.stage ?? "closed");
  });

  it("a pick can change until the last hero has picked", () => {
    let state = toBattle();
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    const first = battleOf(state)?.heroes[0]?.heroId ?? "";
    state = step(
      state,
      press(offer(state, `${first}--r1--attack`).promptId, "battle", state.holdings[first]),
    );
    expect(battleOf(state)?.heroes[0]?.picked).toBe(true);
    state = step(
      state,
      press(offer(state, `battle-change--${first}--r1`).promptId, "battle", state.holdings[first]),
    );
    expect(battleOf(state)?.heroes[0]?.picked).toBe(false);
  });

  it("the foe's wounds and hit points reach the sheets (Continue sees them)", () => {
    let state = toBattle();
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    for (const hero of battleOf(state)?.heroes ?? []) {
      state = step(
        state,
        press(
          offer(state, `${hero.heroId}--r1--attack`).promptId,
          "battle",
          state.holdings[hero.heroId],
        ),
      );
    }
    for (const hero of battleOf(state)?.heroes ?? []) {
      expect(sheetOf(state, hero.heroId).hp?.hp).toBe(hero.hp.hp);
    }
  });
});

describe("C4 the wire: every battle step projects through the board and iPad schemas", () => {
  it("nine foes left standing still validate: the view is never rejected for their number (#829)", () => {
    const state = atEvent();
    if (!state.play) throw new Error("No play state.");
    state.play.standingFoes = state.play.content.board.spaces.slice(0, 9).map((space) => ({
      id: "foe-level-1",
      level: 1,
      wounds: 7,
      spaceId: space.id,
    }));
    const view = projectShellView(state);
    expect(view.table?.standingFoes).toHaveLength(9);
    expect(() => project(view, { kind: "board" })).not.toThrow();
    expect(() => project(view, { kind: "device", deviceId: "ipad-0" })).not.toThrow();
  });

  it("Fight or Retreat, the picks, a Pick for offer and a result beat all validate", () => {
    const projectAll = (state: ShellState) => {
      const view = projectShellView(state);
      project(view, { kind: "board" });
      for (const deviceId of ["ipad-0", "ipad-1", "ipad-2", "ipad-3"]) {
        project(view, { kind: "device", deviceId });
      }
    };
    let state = toBattle();
    projectAll(state);
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    projectAll(state);
    const heroes = battleOf(state)?.heroes.map((h) => h.heroId) ?? [];
    state = step(
      state,
      press(
        offer(state, `${heroes[0]}--r1--attack`).promptId,
        "battle",
        state.holdings[heroes[0] ?? ""],
      ),
    );
    projectAll(state);
    const key = openBattleSilence(state.loops.stack)?.key ?? "";
    state = step(state, { kind: "battle-silent", v: 1, key });
    projectAll(state);
    for (const heroId of heroes.slice(1)) {
      state = step(
        state,
        press(offer(state, `${heroId}--r1--attack`).promptId, "battle", state.holdings[heroId]),
      );
    }
    projectAll(state);
  });

  it("Pick for sends nothing to the tower (EV-18)", () => {
    let state = toBattle();
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    const heroes = battleOf(state)?.heroes.map((h) => h.heroId) ?? [];
    for (const heroId of heroes.slice(0, -1)) {
      state = step(
        state,
        press(offer(state, `${heroId}--r1--attack`).promptId, "battle", state.holdings[heroId]),
      );
    }
    state = step(state, {
      kind: "battle-silent",
      v: 1,
      key: openBattleSilence(state.loops.stack)?.key ?? "",
    });
    const last = heroes[heroes.length - 1] ?? "";
    const pressed = stepShell(
      state,
      press(
        offer(state, `battle-pickfor--${last}--r1`).promptId,
        "battle",
        state.holdings[heroes[0] ?? ""],
      ),
    );
    expect(pressed.effects.filter((e) => e.kind === "tower-command")).toEqual([]);
  });
});

describe("C4/10 Retreat, the guard's question and the way back to the day", () => {
  it("Retreat with no guard retreats at once; its beat ends and the day goes on (EV-23 skipped)", () => {
    let state = toBattle();
    state = step(state, press(offer(state, "--retreat").promptId, "battle", holderOf(state)));
    expect(battleOf(state)?.stage).toBe("beat");
    expect(battleOf(state)?.beat?.kind).toBe("retreat");
    state = endWait(state);
    expect(state.loops.stack.some((frame) => frame.loopId === "battle")).toBe(false);
    expect(battleOf(state)).toBeNull();
  });

  it("Retreat with a guard asks that hero first; the answer is the retreat's result (EV-23)", () => {
    let state = toBattle(all("~test-virtue-ids:", "guard"));
    state = step(state, press(offer(state, "--retreat").promptId, "battle", holderOf(state)));
    const scene = battleOf(state);
    expect(scene?.stage).toBe("retreat-guard");
    const guard = scene?.guard ?? "";
    expect(guard).not.toBe("");
    expect(bodyActions(state).map((a) => a.label)).toEqual(["Cover the retreat", "No cover"]);
    // Only the asked hero's iPad may answer.
    const stranger = scene?.heroes.find((h) => h.heroId !== guard)?.heroId ?? "";
    const refused = stepShell(
      state,
      press(offer(state, "--yes").promptId, "battle", state.holdings[stranger]),
    );
    expect(battleOf(refused.state)?.stage).toBe("retreat-guard");
    state = step(state, press(offer(state, "--yes").promptId, "battle", state.holdings[guard]));
    expect(battleOf(state)?.beat?.kind).toBe("retreat");
  });

  it("a battle that is won pays its gold to the group once and the day moves on", () => {
    let state = toBattle(all("~test-gold:", "0"));
    const heroes = battleOf(state)?.heroes.map((h) => h.heroId) ?? [];
    const before = heroes.map((id) => sheetOf(state, id).gold ?? 0);
    // Fight rounds until the battle closes; every roll is the engine's own seeded one.
    for (
      let guard = 0;
      guard < 60 && state.loops.stack.some((f) => f.loopId === "battle");
      guard++
    ) {
      const wait = openDayWait(state.loops.stack);
      if (wait) {
        state = endWait(state);
        continue;
      }
      // C4/11: a won battle's card waits for its taker.
      const give = open(state).find((o) => o.promptId.startsWith("battle-give--"));
      if (give) {
        state = step(state, press(give.promptId, "battle", holderOf(state)));
        continue;
      }
      const fight = open(state).find((o) => o.promptId.endsWith("--fight"));
      if (fight) {
        state = step(state, press(fight.promptId, "battle", holderOf(state)));
        continue;
      }
      for (const heroId of heroes) {
        const attack = open(state).find(
          (o) => o.promptId.includes(`--${heroId}--`) && o.promptId.endsWith("--attack"),
        );
        if (attack) state = step(state, press(attack.promptId, "battle", state.holdings[heroId]));
      }
    }
    expect(state.loops.stack.some((f) => f.loopId === "battle")).toBe(false);
    const after = heroes.map((id) => sheetOf(state, id).gold ?? 0);
    const gained = after.reduce((a, b) => a + b, 0) - before.reduce((a, b) => a + b, 0);
    // Won: 2 gold a level, once. Fallen: nothing to lose at 0 gold. Retreated: nothing.
    expect([0, 2]).toContain(gained);
  });
});

describe("C4/02 PT-20 the silent seat", () => {
  const toActions = (markers = "", seconds = 30) => {
    let state = toBattle(markers, packTuning(seconds));
    state = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    const heroes = battleOf(state)?.heroes.map((h) => h.heroId) ?? [];
    return { state, heroes };
  };
  const silence = (state: ShellState): ShellState => {
    const open = openBattleSilence(state.loops.stack);
    if (!open) throw new Error("No silence clock is running.");
    return step(state, { kind: "battle-silent", v: 1, key: open.key });
  };

  it("no Pick for before the silent seconds; after them the other heroes' iPads are offered it", () => {
    const { state: start, heroes } = toActions();
    const silent = heroes[heroes.length - 1] ?? "";
    let state = start;
    for (const heroId of heroes.slice(0, -1)) {
      state = step(
        state,
        press(offer(state, `${heroId}--r1--attack`).promptId, "battle", state.holdings[heroId]),
      );
    }
    expect(battleOf(state)?.pickFor).toEqual([]);
    expect(open(state).some((o) => o.promptId.startsWith("battle-pickfor"))).toBe(false);
    state = silence(state);
    const scene = battleOf(state);
    expect(scene?.pickFor.map((p) => p.heroId)).toEqual([silent]);
    expect(scene?.pickFor[0]?.shownTo).not.toContain(silent);
    expect(scene?.waiting).toEqual([silent]);
    // Nothing is picked without a press (Q-C4-11).
    expect(scene?.heroes.find((h) => h.heroId === silent)?.picked).toBe(false);
  });

  /** Everyone but the last hero picks Attack; the clock runs out; another iPad presses Pick for. */
  const pickForLast = (markers: string) => {
    const { state: start, heroes } = toActions(markers);
    const silent = heroes[heroes.length - 1] ?? "";
    const presser = heroes[0] ?? "";
    let state = start;
    for (const heroId of heroes.slice(0, -1)) {
      state = step(
        state,
        press(offer(state, `${heroId}--r1--attack`).promptId, "battle", state.holdings[heroId]),
      );
    }
    state = silence(state);
    const pressFor = offer(state, `battle-pickfor--${silent}--r1`);
    state = step(state, press(pressFor.promptId, "battle", state.holdings[presser]));
    return { state, silent, presser, pressFor };
  };

  it("pressing it picks Guard when the hero can Guard (EV-13)", () => {
    const { state, silent } = pickForLast(all("~test-virtue-ids:", "guard"));
    expect(battleOf(state)?.heroes.find((h) => h.heroId === silent)?.pickLabel).toBe("Guard");
    expect(battleOf(state)?.stage).toBe("beat");
  });

  it("pressing it picks a normal attack when the hero cannot Guard (EV-20)", () => {
    const { state, silent } = pickForLast("");
    expect(battleOf(state)?.heroes.find((h) => h.heroId === silent)?.pickLabel).toBe("Attack");
  });

  it("a second press on the same offer changes nothing: the first press won (EV-13)", () => {
    const { state, pressFor } = pickForLast(all("~test-virtue-ids:", "guard"));
    const late = stepShell(state, press(pressFor.promptId, "battle", "ipad-1"));
    expect(battleOf(late.state)).toEqual(battleOf(state));
  });

  it("a hero's own pick withdraws the offer, and a late press on it does nothing (EV-17)", () => {
    const { state: start, heroes } = toActions();
    const silent = heroes[heroes.length - 1] ?? "";
    let state = start;
    for (const heroId of heroes.slice(0, -2)) {
      state = step(
        state,
        press(offer(state, `${heroId}--r1--attack`).promptId, "battle", state.holdings[heroId]),
      );
    }
    state = silence(state);
    const stale = offer(state, `battle-pickfor--${silent}--r1`);
    expect(
      battleOf(state)
        ?.pickFor.map((p) => p.heroId)
        .sort(),
    ).toEqual([heroes[heroes.length - 2] ?? "", silent].sort());
    state = step(
      state,
      press(offer(state, `${silent}--r1--attack`).promptId, "battle", state.holdings[silent]),
    );
    expect(battleOf(state)?.pickFor.map((p) => p.heroId)).toEqual([heroes[heroes.length - 2]]);
    const late = stepShell(state, press(stale.promptId, "battle", state.holdings[heroes[0] ?? ""]));
    expect(battleOf(late.state)?.heroes.find((h) => h.heroId === silent)?.pickLabel).toBe("Attack");
  });

  it("Fight or Retreat never draws a Pick for, however long no one presses (EV-21)", () => {
    const state = toBattle();
    expect(openBattleSilence(state.loops.stack)).toBeNull();
    expect(battleOf(state)?.pickFor).toEqual([]);
  });

  it("the clock is the tuning's seconds, not a constant (EV-15)", () => {
    const { state } = toActions("", 10);
    expect(openBattleSilence(state.loops.stack)?.seconds).toBe(10);
  });

  it("a Continue restarts the clock: the picks stay and no offer shows (EV-19)", () => {
    const { state: start, heroes } = toActions();
    const first = heroes[0] ?? "";
    let state = start;
    state = step(
      state,
      press(offer(state, `${first}--r1--attack`).promptId, "battle", state.holdings[first]),
    );
    state = silence(state);
    expect(battleOf(state)?.pickFor.length).toBeGreaterThan(0);
    const back = deserializeShellState(JSON.parse(JSON.stringify(serializeShellState(state))));
    refreshOffersAfterRestore(back);
    expect(battleOf(back)?.heroes.find((h) => h.heroId === first)?.picked).toBe(true);
    expect(battleOf(back)?.pickFor).toEqual([]);
    expect(openBattleSilence(back.loops.stack)?.seconds).toBe(30);
  });
});

/** C4/03 and C4/11 through the shell: the close written once, its beats, the card's taker. */
describe("C4/03, C4/11 the battle's end in a game", () => {
  const restore = (state: ShellState): ShellState => {
    const back = deserializeShellState(JSON.parse(JSON.stringify(serializeShellState(state))));
    refreshOffersAfterRestore(back);
    return back;
  };
  const events = (state: ShellState, kind: string) =>
    state.play ? ensureClock(state.play).events.filter((e) => e.kind === kind).length : 0;
  const inBattle = (state: ShellState) => state.loops.stack.some((f) => f.loopId === "battle");
  /** Fight one round: every standing hero attacks. */
  const fightRound = (state: ShellState): ShellState => {
    let next = step(state, press(offer(state, "--fight").promptId, "battle", holderOf(state)));
    for (const hero of battleOf(next)?.heroes ?? []) {
      if (hero.out) continue;
      const attack = open(next).find((o) => o.promptId.startsWith(`battle-act--${hero.heroId}--`));
      if (attack) next = step(next, press(attack.promptId, "battle", next.holdings[hero.heroId]));
    }
    return next;
  };
  /** Ends timed beats until one waits for a press, or the battle is over. */
  const endBeats = (state: ShellState): ShellState => {
    let next = state;
    for (let guard = 0; guard < 10 && openDayWait(next.loops.stack) && inBattle(next); guard++) {
      next = endWait(next);
    }
    return next;
  };
  const gold0 = all("~test-gold:", "0");

  it("a level-3 win pays 6 gold, split with the remainder to one hero, and draws no card (EV-01)", () => {
    let state = toBattle(`${gold0}~test-battle:level=3+wounds=1+rolls=w`);
    state = fightRound(state);
    expect(battleOf(state)?.beat?.kind).toBe("round-won");
    state = endWait(state);
    expect(battleOf(state)?.beat?.kind).toBe("victory");
    state = endWait(state);
    const scene = battleOf(state);
    expect(scene?.beat).toMatchObject({ kind: "reward", waitsForPick: false });
    expect(scene?.end).toMatchObject({ kind: "won", gold: 6, card: null, give: [] });
    const golds = ALL.map((id) => sheetOf(state, id).gold ?? 0);
    // Shares of 1, and the 2 left to the first poorest in seat order (DEC-646).
    expect(golds.reduce((a, b) => a + b, 0)).toBe(6);
    expect([...golds].sort()).toEqual([1, 1, 1, 3]);
    expect(open(state).some((o) => o.promptId.startsWith("battle-give--"))).toBe(false);
    state = endWait(state);
    expect(inBattle(state)).toBe(false);
    expect(events(state, "battle.reward")).toBe(1);
    expect(ALL.some((id) => (sheetOf(state, id).items ?? []).length > 0)).toBe(false);
  });

  it("a close that changes no gold writes no gold figure on a hero who had none (#829)", () => {
    const start = atEvent("~test-hp:hero-a=9/9,hero-b=9/9,hero-c=9/9,hero-d=9/9");
    if (!start.play) throw new Error("No play state.");
    const clock = ensureClock(start.play);
    for (const id of ALL) {
      const { gold: _none, ...bare } = heroSheet(clock, id);
      setHeroSheet(start.play, id, bare);
    }
    let state = fightAtEvent(start).state;
    state = step(state, press(offer(state, "--retreat").promptId, "battle", holderOf(state)));
    state = endBeats(state);
    expect(inBattle(state)).toBe(false);
    for (const id of ALL) expect(sheetOf(state, id)).not.toHaveProperty("gold");
  });

  it("a level-1, 2 or 4 win draws no card either: gold only at every 1.0 level (DEC-120)", () => {
    for (const level of [1, 2, 4]) {
      let state = toBattle(`${gold0}~test-battle:level=${level}+wounds=1+rolls=w`);
      // The round's beat, then the victory: the reward Reveal is next.
      state = endWait(endWait(fightRound(state)));
      const scene = battleOf(state);
      expect(scene?.beat).toMatchObject({ kind: "reward", waitsForPick: false });
      expect(scene?.end).toMatchObject({ kind: "won", card: null, give: [] });
      expect(open(state).some((o) => o.promptId.startsWith("battle-give--"))).toBe(false);
    }
  });

  /**
   * A level-2 win with the four heroes together and a test card (1.0 draws none, DEC-120): the
   * reward Reveal waits for Give to. The pick stays for 1.1's reward decks.
   */
  const atPick = () => {
    let state = toBattle(`${gold0}~test-battle:level=2+wounds=1+rolls=w+card=potion`);
    state = endBeats(fightRound(state));
    return state;
  };

  it("with two or more heroes the Reveal waits for Give to, with no timer (EV-02, EV-12)", () => {
    const state = atPick();
    const scene = battleOf(state);
    expect(scene?.beat).toMatchObject({ kind: "reward", waitsForPick: true });
    expect(scene?.end?.card).toMatchObject({ id: "potion", name: "Healing potion" });
    // One Give to per present hero, in the group's order.
    const heroes = scene?.heroes ?? [];
    expect(scene?.end?.give.map((g) => g.heroId)).toEqual(heroes.map((h) => h.heroId));
    expect(openDayWait(state.loops.stack)).toBeNull();
    expect(bodyActions(state).map((a) => a.label)).toEqual(heroes.map((h) => `Give to ${h.name}`));
  });

  it("the first Give to wins: the card goes to that hero once, a late press is refused (EV-06, EV-16)", () => {
    let state = atPick();
    state = step(
      state,
      press(offer(state, "battle-give--hero-b--r1").promptId, "battle", holderOf(state)),
    );
    expect(sheetOf(state, "hero-b").items).toEqual(["potion"]);
    expect(battleOf(state)?.beat).toMatchObject({ kind: "taken", heroId: "hero-b" });
    expect(battleOf(state)?.end?.takenBy).toBe("hero-b");
    // The pick is closed: no Give to is offered, and a late press gives nothing.
    expect(open(state).some((o) => o.promptId.startsWith("battle-give--"))).toBe(false);
    const late = stepShell(state, press("battle-give--hero-c--r1", "battle", holderOf(state)));
    expect(sheetOf(late.state, "hero-c").items ?? []).toEqual([]);
    expect(battleOf(late.state)?.end?.takenBy).toBe("hero-b");
    // A restart during "Card taken" shows it again and gives nothing twice (EV-16).
    const back = restore(late.state);
    expect(battleOf(back)?.beat?.kind).toBe("taken");
    expect(sheetOf(back, "hero-b").items).toEqual(["potion"]);
    expect(events(back, "card.taken")).toBe(1);
    const done = endWait(back);
    expect(inBattle(done)).toBe(false);
    expect(events(done, "card.taken")).toBe(1);
  });

  it("an untaken card survives Continue: the same pick is offered again (EV-13)", () => {
    const back = restore(atPick());
    expect(battleOf(back)?.beat).toMatchObject({ kind: "reward", waitsForPick: true });
    expect(battleOf(back)?.end?.card?.id).toBe("potion");
    expect(open(back).filter((o) => o.promptId.startsWith("battle-give--"))).toHaveLength(4);
  });

  it("a lone hero's card is theirs, with no pick (UI-040)", () => {
    let state = fightAtEvent(
      atEvent(`${gold0}~test-battle:level=2+wounds=1+rolls=w+card=potion`, packTuning(), false),
    ).state;
    // The round's beat, then the victory: the reward Reveal is next.
    state = endWait(endWait(fightRound(state)));
    const scene = battleOf(state);
    const solo = scene?.heroes[0]?.heroId ?? "";
    expect(scene?.heroes).toHaveLength(1);
    expect(scene?.beat).toMatchObject({ kind: "reward", waitsForPick: false });
    expect(scene?.end?.takenBy).toBe(solo);
    expect(sheetOf(state, solo).items).toEqual(["potion"]);
    expect(open(state).some((o) => o.promptId.startsWith("battle-give--"))).toBe(false);
  });

  it("a fall costs 2 × the foe's level, split and capped on the group only, once (EV-03, EV-14)", () => {
    // Four lost rounds against a level-3 foe fell four heroes at 3 hit points.
    let state = toBattle(
      `${all("~test-hp:", "3/9")}~test-gold:hero-a=25,hero-b=2,hero-c=0,hero-d=0~test-battle:level=3+rolls=llll+step=no`,
    );
    for (let round = 0; round < 4 && battleOf(state)?.beat?.kind !== "fall"; round++) {
      state = fightRound(state);
      if (battleOf(state)?.beat?.kind === "round-lost") state = endWait(state);
    }
    const scene = battleOf(state);
    expect(scene?.beat?.kind).toBe("fall");
    // 6 owed: shares of 1 (b pays 1, c and d nothing), the 2 left from the richest, a.
    expect(scene?.end).toMatchObject({
      kind: "fallen",
      lost: 4,
      foeLevel: { from: 3, to: 3 },
    });
    expect([...(scene?.end?.fallen ?? [])].sort()).toEqual(ALL);
    expect(sheetOf(state, "hero-a").gold).toBe(22);
    expect(sheetOf(state, "hero-b").gold).toBe(1);
    for (const id of ALL) {
      expect(sheetOf(state, id).hp?.hp).toBe(1);
      expect(sheetOf(state, id).corruptions).toBe(1);
    }
    // C4/08 EV-03: the record counts the fall, once.
    expect(endStats(state.play as PlayState)).toMatchObject({
      battles_won: 0,
      retreats: 0,
      falls: 1,
    });
    // A restart during the fall beat applies nothing twice (C4/11 EV-14).
    const back = restore(state);
    expect(battleOf(back)?.beat?.kind).toBe("fall");
    expect(sheetOf(back, "hero-a").gold).toBe(22);
    const done = endWait(back);
    expect(inBattle(done)).toBe(false);
    expect(events(done, "battle.fall-penalty")).toBe(1);
    expect(events(done, "battle.end")).toBe(1);
    expect(events(done, "battle.reward")).toBe(0);
  });

  it("a retreat that steps the foe up leaves it standing at its new level, kept on Continue (EV-02, EV-11)", () => {
    let state = toBattle("~test-battle:level=2+step=up");
    state = step(state, press(offer(state, "--retreat").promptId, "battle", holderOf(state)));
    const scene = battleOf(state);
    expect(scene?.beat?.kind).toBe("retreat");
    expect(scene?.end).toMatchObject({ kind: "retreated", foeLevel: { from: 2, to: 3 }, lost: 0 });
    expect(scene?.end?.lastHit).toBe(2);
    const back = restore(endWait(state));
    expect(endStats(back.play as PlayState)).toMatchObject({
      battles_won: 0,
      retreats: 1,
      falls: 0,
    });
    expect(back.play?.standingFoes).toEqual([
      expect.objectContaining({ level: 3, spaceId: back.play?.groups[0]?.spaceId }),
    ]);
    expect(events(back, "foe.step-up")).toBe(1);
    // C4/03 EV-11: the board still shows the foe, at its new level, once the retreat beat is over.
    expect(projectShellView(back).table?.standingFoes).toEqual([
      expect.objectContaining({ level: 3, name: "Sworn Guard" }),
    ]);
  });

  it("a hero with no gold figure still shares the reward, starting from 0 (#675)", () => {
    const base = toBattle(`${gold0}~test-battle:level=3+wounds=1+rolls=w`);
    if (!base.play) throw new Error("No play state.");
    const sheet = sheetOf(base, "hero-a");
    setHeroSheet(base.play, "hero-a", { ...sheet, gold: undefined });
    let state = endWait(endWait(fightRound(base)));
    expect(
      battleOf(state)
        ?.end?.purse.map((row) => row.heroId)
        .sort(),
    ).toEqual(ALL);
    expect(sheetOf(state, "hero-a").gold).toBeGreaterThan(0);
    expect(ALL.reduce((sum, id) => sum + (sheetOf(state, id).gold ?? 0), 0)).toBe(6);
    expect(endStats(state.play as PlayState)).toMatchObject({
      battles_won: 1,
      retreats: 0,
      falls: 0,
    });
    state = endWait(state);
    expect(inBattle(state)).toBe(false);
  });

  /** The battle frame's context, as a battle in a group's turn or a Tomb would have set it on entry. */
  const withContext = (state: ShellState, context: BattleContext): ShellState => {
    const frame = state.loops.stack.find((row) => row.loopId === "battle");
    if (!frame) throw new Error("No battle on the stack.");
    frame.local = { ...(frame.local as BattleLocal), context };
    return state;
  };
  const anotherSpace = (state: ShellState): string => {
    const here = state.play?.groups[0]?.spaceId;
    const other = state.play?.content.board.spaces.find(
      (space) => space.id !== here && !space.building,
    );
    if (!other) throw new Error("No other space on the board.");
    return other.id;
  };

  it("a retreat in a group's turn spends a move and falls back to where the group came from (DEC-313)", () => {
    const base = toBattle("~test-battle:level=2+step=no");
    // A retreat from a building stays there (DEC-313), so the group stands on an open space.
    const from = base.play?.groups[0]?.spaceId ?? "";
    const stood = anotherSpace(base);
    const group = base.play?.groups[0];
    if (!group) throw new Error("No group.");
    group.spaceId = stood;
    const state = step(
      withContext(base, { when: "group-turn", movesLeft: 2, cameFrom: from }),
      press(offer(base, "--retreat").promptId, "battle", holderOf(base)),
    );
    expect(battleOf(state)?.end).toMatchObject({ kind: "retreated", moveSpent: true });
    expect(state.play?.groups[0]?.spaceId).toBe(from);
    // The foe stays on the space the group left (DEC-016).
    expect(state.play?.standingFoes).toEqual([expect.objectContaining({ spaceId: stood })]);
  });

  it("a retreat in a Tomb is free and the group stays put (DEC-497)", () => {
    const base = toBattle("~test-battle:level=2+step=no");
    const stood = base.play?.groups[0]?.spaceId;
    const state = step(
      withContext(base, { when: "tomb", movesLeft: 0, cameFrom: anotherSpace(base) }),
      press(offer(base, "--retreat").promptId, "battle", holderOf(base)),
    );
    expect(battleOf(state)?.end).toMatchObject({ kind: "retreated", moveSpent: false });
    expect(state.play?.groups[0]?.spaceId).toBe(stood);
  });

  it("the battle's context and its test card both survive a restart, and the card is still drawn", () => {
    const context: BattleContext = { when: "group-turn", movesLeft: 2, cameFrom: "somewhere" };
    const base = withContext(
      toBattle(`${gold0}~test-battle:level=2+wounds=1+rolls=w+card=potion`),
      context,
    );
    const back = restore(base);
    const local = back.loops.stack.find((row) => row.loopId === "battle")?.local as BattleLocal;
    expect(local.context).toEqual(context);
    expect(local.testCard).toBe("potion");
    const state = endBeats(fightRound(back));
    expect(battleOf(state)?.beat).toMatchObject({ kind: "reward", waitsForPick: true });
    expect(battleOf(state)?.end?.card).toMatchObject({ id: "potion" });
  });

  it("a game lost in the battle writes no reward and no penalty (EV-14)", () => {
    const state = toBattle(`${all("~test-corruption:", "2")}${all("~test-hp:", "1/9")}`);
    const after = step(state, press(offer(state, "--retreat").promptId, "battle", holderOf(state)));
    expect(inBattle(after)).toBe(false);
    expect(events(after, "battle.reward")).toBe(0);
    expect(events(after, "battle.fall-penalty")).toBe(0);
  });
});

describe("Ruined Keep #1150 the ordinary foe's deck is the Ruined Keep's alone (DEC-980)", () => {
  const cardsOf = (state: ShellState) => {
    const row = state.loops.stack.find((frame) => frame.loopId === "battle");
    if (!row) throw new Error("No battle frame.");
    return (row.local as BattleLocal).battle.cards;
  };

  const withRoute = (state: ShellState, route: boolean): ShellState => {
    if (!state.play) throw new Error("No play state.");
    configureChapters(
      state.play,
      {
        sealBreakMin: 0,
        foeLevel: { chapter1: 1, perChapter: 1 },
        seals: [],
        ...(route ? { route: RUINED_KEEP_ROUTE } : {}),
        chapters: [{ id: "c1", index: 1, kingdoms: ["N"], quests: [] }],
      },
      { startChapter: 1 },
    );
    return state;
  };

  it("a story with the route fights its first battle with the eight-card deck", () => {
    const state = fightAtEvent(withRoute(atEvent(), true)).state;
    const cards = cardsOf(state);
    expect(cards.map((card) => card.id)).toEqual([
      "claw-1",
      "claw-2",
      "sweep",
      "howl",
      "trait-humanoid",
      "trait-melee",
      "rend-1",
      "falter",
    ]);
    expect(cards.filter((card) => card.trait).map((card) => card.trait)).toEqual([
      "Humanoid",
      "Melee",
    ]);
  });

  it("any other story keeps its Strike cards", () => {
    const state = fightAtEvent(withRoute(atEvent(), false)).state;
    expect(cardsOf(state).map((card) => card.name)).toEqual(
      Array.from({ length: 8 }, (_, i) => `Strike ${i + 1}`),
    );
  });
});
