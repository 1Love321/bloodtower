import { describe, expect, it } from "vitest";
import { type BattleLocal, battleSceneOf } from "../../engine/loops/battle/play.ts";
import { openChapterWait } from "../../engine/loops/chapter/chapters.ts";
import { ensureClock } from "../../engine/loops/day/clock.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { activeOutcome, isOnOutcome, openOutcomeWait } from "../../engine/loops/game/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { enterWithoutEvents } from "../../engine/loops/session/enterKit.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../../engine/loops/session/stepShell.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { project } from "../../engine/views/project.ts";
import { OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { deserializeShellState, serializeShellState } from "./serialize.ts";

/**
 * C5 / 02 EV-09 (moved from C4 / 04): the Ward and the boss deck end to end through the session step
 * shell, on the real packs. Every change after the start is a press or an ended wait.
 */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);

type Event = Parameters<typeof stepShell>[1];

/** Every tower command the steps asked for, so the show a test plays can be read after (C5/08). */
const towerSent: { capabilityId: string; params: Record<string, unknown> }[] = [];

const step = (state: ShellState, ...events: Event[]) => {
  let cursor = state;
  for (const event of events) {
    const stepped = stepShell(cursor, event);
    for (const effect of stepped.effects) {
      if (effect.kind === "tower-command") {
        towerSent.push({ capabilityId: effect.capabilityId, params: effect.params });
      }
    }
    cursor = stepped.state;
  }
  return cursor;
};

const open = (state: ShellState) => state.offered.filter((offer) => offer.open);

const press = (state: ShellState, suffix: string, deviceId = "ipad-0"): ShellState => {
  const offer = open(state).find((row) => row.promptId.endsWith(suffix));
  if (!offer) {
    throw new Error(`No offer ends with ${suffix}: ${open(state).map((row) => row.promptId)}`);
  }
  const { promptId, actionId } = offer;
  return step(state, { kind: "press", v: 1, deviceId, promptId, actionId });
};

const endWaits = (start: ShellState): ShellState => {
  let state = start;
  for (let turns = 0; turns < 40; turns += 1) {
    const wait = openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack);
    if (!wait) return state;
    state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
  }
  throw new Error("The waits never ended.");
};

const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

/** Pick story to the first group turn: four heroes in one group, one iPad each. */
const toDayOne = (markers: string): ShellState => {
  const hp = `~test-hp:${HEROES.map((id) => `${id}=60/60`).join(",")}`;
  const seed = `c502-ev09${hp}${markers}~test-seat-together`;
  let state = stepShell(initialShellState({ sessionId: "s", seed, stories: catalog.stories }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sess-1",
  }).state;
  state = step(state, ...enterWithoutEvents());
  state = press(press(state, "continue-pick-story-test"), "continue-game-settings");
  for (const [at, heroId] of HEROES.entries()) {
    const deviceId = `ipad-${at}`;
    state = step(
      state,
      { kind: "device-join", v: 1, deviceId },
      { kind: "hero-hold", v: 1, deviceId, heroId, action: "take" },
    );
  }
  state = press(state, "continue-claim-heroes");
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = press(state, `spin-setup-${setup.id}`);
    state = press(state, `continue-setup-${setup.id}`);
  }
  state = press(state, OPENING_SKIP_PROMPT);
  return endWaits(press(endWaits(state), "day-1-roll-done"));
};

const battle = (state: ShellState): BattleLocal => {
  const found = state.loops.stack.find((row) => row.loopId === "battle")?.local;
  if (!found) {
    throw new Error(`There is no battle: ${open(state).map((row) => row.promptId)}`);
  }
  return found as BattleLocal;
};

const sceneFoe = (state: ShellState) => {
  if (!state.play) throw new Error("There is no running game.");
  const scene = battleSceneOf(state.play, state.loops.stack, (id) => id);
  if (!scene) throw new Error("There is no battle scene.");
  return scene.foe;
};

/** The pick of one hero on their own iPad, by the action's name. */
const act = (state: ShellState, heroId: string, action: string): ShellState =>
  press(
    state,
    `${heroId}--r${battle(state).battle.round}--${action}`,
    `ipad-${HEROES.indexOf(heroId)}`,
  );

const standing = (state: ShellState): string[] =>
  battle(state)
    .battle.heroes.filter((hero) => !hero.out)
    .map((hero) => hero.id);

/** Into the Tower, open The Warden's door and press the room panel's Fight (C5/07 EV-14). */
const meetTheWarden = (state: ShellState): ShellState =>
  press(press(press(state, "--enter"), "--open"), "--fight");

const allAttack = (state: ShellState): ShellState => {
  let next = press(state, "--fight");
  for (const heroId of standing(next)) next = act(next, heroId, "attack");
  return endWaits(next);
};

describe("C5/02 EV-09 the Ward and the boss deck through the session", () => {
  it("(a) The Warden's Ward cancels the Missile: Lightning and Missile in round 1 cut 4", () => {
    let state = toDayOne(
      "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:rolls=l+cards=claw-1",
    );
    state = meetTheWarden(state);
    expect(sceneFoe(state)).toMatchObject({ id: "warden", wounds: 23 });
    expect(battle(state).battle.foe.ward).toBe(true);
    state = press(state, "--fight");
    state = act(state, "hero-a", "attack");
    state = act(state, "hero-b", "spell-lightning");
    state = act(state, "hero-c", "spell-magic_missile");
    state = act(state, "hero-d", "attack");
    expect(sceneFoe(state).wounds).toBe(23 - 4);
    const spells = battle(state).battle.log.find((row) => row.kind === "round.spells");
    expect(spells?.data).toMatchObject({
      total: 4,
      cancelled: { heroId: "hero-c", spell: "magic_missile" },
    });
  });

  it("(b) a won round crosses The Warden's line with 3 cards in the draw pile", () => {
    // Four heroes start at 23, so the first line is 15. Rounds 1 to 4 lost; round 5 won cuts 4 from 19.
    let state = toDayOne(
      // The cards named come first, so no Howl lifts the count before the line.
      "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=19+rolls=llllw+cards=claw-1.claw-2.sweep.trait-melee.trait-humanoid",
    );
    state = meetTheWarden(state);
    expect(sceneFoe(state)).toMatchObject({ id: "warden", name: "The Warden", level: 5 });
    for (let lost = 0; lost < 4; lost += 1) state = allAttack(state);
    expect([sceneFoe(state).wounds, sceneFoe(state).boss?.phase]).toEqual([19, 1]);

    state = press(state, "--fight");
    const atReveal = sceneFoe(state).boss;
    expect(atReveal?.cardsLeft).toBe(3);
    const faceUp = battle(state).battle.deck[battle(state).battle.deckPos - 1];
    for (const heroId of standing(state)) state = act(state, heroId, "attack");
    state = endWaits(state);

    expect([sceneFoe(state).wounds, sceneFoe(state).level]).toEqual([15, 5]);
    expect(sceneFoe(state).boss).toEqual({
      phase: 2,
      cardsLeft: 3 + 1,
      rendsLeft: (atReveal?.rendsLeft ?? 0) + 1,
      abilities: ["Crushing blow", "Ward"],
      openingLine: "boss.opening~vo-01",
    });
    // The face-up card was resolved as the round's card, and the phase left it where it lay.
    const after = battle(state).battle;
    expect(after.deck[after.deckPos - 1]).toBe(faceUp);
    expect(after.log.findLast((row) => row.kind === "round.card")?.data).toEqual({
      round: 5,
      card: faceUp,
      lands: false,
    });
    expect(after.log.filter((row) => row.kind === "boss.phase")).toHaveLength(1);
  });
});

/** The Warden at 2 wounds with a won round next, then that round fought: he falls. */
const toFall = (): ShellState =>
  allAttack(
    meetTheWarden(
      toDayOne(
        "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w",
      ),
    ),
  );

const SHATTER = "break-the-seal";
const SWEAR = "swear-the-oath";

const votes = (state: ShellState) => open(state).filter((row) => row.actionId === "last-choice");

/** One hero's vote, pressed on their own iPad. */
const vote = (state: ShellState, heroId: string, option: string): ShellState =>
  press(state, `--${heroId}--${option}`, `ipad-${HEROES.indexOf(heroId)}`);

/** Every hero's vote in turn, then the day's and the chapter's own beats. */
const voteAll = (state: ShellState, options: readonly string[]): ShellState =>
  endWaits(HEROES.reduce((next, heroId, at) => vote(next, heroId, options[at] ?? SHATTER), state));

const flags = (state: ShellState): string[] => {
  if (!state.play) throw new Error("There is no running game.");
  return ensureQuests(state.play).flags;
};

const restart = (state: ShellState): ShellState => {
  const restored = deserializeShellState(serializeShellState(state));
  refreshOffersAfterRestore(restored);
  return restored;
};

const iPad = (state: ShellState, at: number) =>
  project(projectShellView(state), { kind: "device", deviceId: `ipad-${at}` })
    .actions.filter((row) => row.actionId === "last-choice")
    .map((row) => row.label);

describe("C5/03 the last choice runs in the Tower's end hook", () => {
  it("EV-01: The Warden's fall asks every hero for a vote before the game ends", () => {
    const state = toFall();
    expect(votes(state)).toHaveLength(HEROES.length * 2);
    expect(isOnOutcome(state.loops.stack)).toBe(false);
    expect(state.loops.stack.at(-1)?.loopId).toBe("tower");
    // The first battle's hint holds the iPads for its beat; then each is offered its own hero's two
    // options, and nobody else's.
    const hint = state.hint ? step(state, { kind: "hint-end", v: 1, hintId: state.hint }) : state;
    for (const at of HEROES.keys()) {
      expect(iPad(hint, at)).toEqual(["Shatter the shard", "Swear the oath"]);
    }
  });

  for (const [option, set, unset, closing] of [
    [SHATTER, "seal-broken", "oath-sworn", "win-break"],
    [SWEAR, "oath-sworn", "seal-broken", "win-oath"],
  ] as const) {
    it(`EV-02: ${option} sets ${set} and the game ends on its own line`, () => {
      const state = voteAll(
        toFall(),
        HEROES.map(() => option),
      );
      expect(flags(state)).toContain(set);
      expect(flags(state)).not.toContain(unset);
      expect(activeOutcome(state.loops.stack)?.closing?.id).toBe(closing);
      expect(votes(state)).toEqual([]);
    });
  }

  it("EV-03: a split vote is asked once more, and a second split is drawn", () => {
    const split = [SHATTER, SHATTER, SWEAR, SWEAR];
    const again = voteAll(toFall(), split);
    expect(votes(again)).toHaveLength(HEROES.length * 2);
    expect(isOnOutcome(again.loops.stack)).toBe(false);
    expect(flags(again)).not.toContain("seal-broken");
    expect(flags(again)).not.toContain("oath-sworn");

    const decided = voteAll(again, split);
    expect(isOnOutcome(decided.loops.stack)).toBe(true);
    expect(
      ["seal-broken", "oath-sworn"].filter((flag) => flags(decided).includes(flag)),
    ).toHaveLength(1);
    if (!decided.play) throw new Error("There is no running game.");
    expect(ensureQuests(decided.play).log.filter((row) => row.startsWith("last-choice:"))).toEqual([
      "last-choice:revote",
      "last-choice:drawn",
    ]);
  });

  it("refuses a vote pressed on another hero's iPad and counts nothing", () => {
    const state = press(toFall(), `--hero-a--${SHATTER}`, "ipad-1");
    expect(votes(state)).toHaveLength(HEROES.length * 2);
  });

  it("EV-04: a vote cast before a restart is kept", () => {
    const state = restart(vote(toFall(), "hero-a", SWEAR));
    expect(votes(state).map((row) => row.promptId)).not.toContain(`vote--1--hero-a--${SWEAR}`);
    expect(votes(state)).toHaveLength((HEROES.length - 1) * 2);
  });

  it("EV-04: the resolved flag survives a restart and no new vote is asked", () => {
    const state = restart(
      voteAll(
        toFall(),
        HEROES.map(() => SHATTER),
      ),
    );
    expect(flags(state)).toContain("seal-broken");
    expect(flags(state)).not.toContain("oath-sworn");
    expect(votes(state)).toEqual([]);
    expect(activeOutcome(state.loops.stack)?.closing?.id).toBe("win-break");
  });
});

describe("C5/04 EV-06 the Tower's end hook, then the flag, then the outcome (DEC-689)", () => {
  const order = (state: ShellState): string[] => {
    if (!state.play) throw new Error("There is no running game.");
    return ensureQuests(state.play).log.filter(
      (row) => row === "tower-end:hook" || row.startsWith("flag:") || row.startsWith("game-end:"),
    );
  };

  it("logs the hook, the finale flag and the won outcome, each once, in that order", () => {
    const state = voteAll(
      toFall(),
      HEROES.map(() => SHATTER),
    );
    expect(order(state)).toEqual(["tower-end:hook", "flag:seal-broken", "game-end:won"]);
  });

  it("the outcome is not logged while the last choice is still asking", () => {
    const asking = toFall();
    expect(order(asking)).toEqual(["tower-end:hook"]);
  });

  it("the oath's flag takes the same place in the order", () => {
    const state = voteAll(
      toFall(),
      HEROES.map(() => SWEAR),
    );
    expect(order(state)).toEqual(["tower-end:hook", "flag:oath-sworn", "game-end:won"]);
  });
});

describe("C5/02 EV-15 The Warden's fall wins the game", () => {
  it("plays the ending's line, the win scene and then the end, once the last choice is made", () => {
    let state = voteAll(
      toFall(),
      HEROES.map(() => SHATTER),
    );

    const seen: string[] = [];
    for (let turns = 0; turns < 40 && state.loops.stack.length > 0; turns += 1) {
      const outcome = openOutcomeWait(state.loops.stack);
      const wait =
        outcome ?? openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack);
      if (!wait) break;
      seen.push(outcome ? `outcome:${outcome.id}` : `other:${wait.id}`);
      state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
    }
    // The chosen line, the win scene (C5/09), then the summary, with nothing more asked.
    expect(seen).toEqual([
      "outcome:outcome-closing",
      "outcome:outcome-scene",
      "outcome:outcome-summary",
    ]);
    // The game is over: no Tower, turn or day is left, only the table's next-game presses.
    expect(state.loops.stack.map((row) => row.loopId)).toEqual(["session"]);
    expect(open(state).map((row) => row.actionId)).toEqual(["play-again", "back"]);
  });
});

/** The battle scene the board is sent, or null once the battle has left the stack. */
const sceneNow = (state: ShellState) => {
  if (!state.play || !state.loops.stack.some((row) => row.loopId === "battle")) return null;
  return battleSceneOf(state.play, state.loops.stack, (id) => id);
};

const endOne = (state: ShellState): ShellState => {
  const wait =
    openChapterWait(state.loops.stack, state.play) ?? openDayWait(state.loops.stack) ?? null;
  if (!wait) throw new Error("No wait is open.");
  return step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
};

/** Every beat the battle shows from here, each ended on its own wait: its kind and the painting's phase. */
const walkBeats = (start: ShellState): { state: ShellState; seen: string[] } => {
  let state = start;
  const seen: string[] = [];
  for (let turns = 0; turns < 12; turns += 1) {
    const scene = sceneNow(state);
    if (!scene?.beat) break;
    seen.push(`${scene.beat.kind}:${scene.foe.boss?.phase}`);
    state = endOne(state);
  }
  return { state, seen };
};

/** One fought round: Fight, then every standing hero attacks. The result beat waits. */
const fightRound = (state: ShellState): ShellState => {
  let next = press(state, "--fight");
  for (const heroId of standing(next)) next = act(next, heroId, "attack");
  return next;
};

const bossEvents = (state: ShellState, kind: string): number =>
  state.play ? ensureClock(state.play).events.filter((row) => row.kind === kind).length : 0;

const WARDEN_AT_16 =
  "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=16+rolls=w+cards=claw-1";

/** The Warden at 16 wounds with a won round next (cut 4): 12 left, past the line at 15 only. */
const towardPhaseTwo = (): ShellState => meetTheWarden(toDayOne(WARDEN_AT_16));

/** The Warden at 2 wounds with a won round next: that blow crosses both lines to 0. */
const towardTheFall = (): ShellState =>
  meetTheWarden(
    toDayOne(
      "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w",
    ),
  );

/** What the tower was asked to play, in order: a light sequence or a sound, by its number. */
const cues = (): string[] =>
  towerSent.map(({ capabilityId, params }) =>
    capabilityId === "lighting.sequence"
      ? [params.sequence, params.soundIndex].filter((part) => part !== undefined).join(" ")
      : `sound ${params.soundIndex}`,
  );

const tower = (state: ShellState): ShellState => {
  state.towerLinked = true;
  state.towerWithout = false;
  state.keptVolume = 1;
  return state;
};

describe("C5/08 The Warden on screen", () => {
  it("EV-01, EV-08: a won round that crosses his line shows the result, then The Warden changes, then goes on by itself", () => {
    const fought = fightRound(towardPhaseTwo());
    const beat = sceneNow(fought)?.beat;
    expect(beat).toMatchObject({ kind: "round-won", round: 1 });
    expect(sceneNow(fought)?.foe.boss?.phase).toBe(1);
    const changed = endOne(fought);
    const scene = sceneNow(changed);
    expect(scene?.beat).toMatchObject({ kind: "boss-phase", phase: 2, holdMs: 4000 });
    expect(scene?.foe.boss?.phase).toBe(2);
    // No Next and no press: the beat only waits (Q-C4-17).
    expect(open(changed).filter((row) => row.actionId === "battle")).toEqual([]);
    const after = endOne(changed);
    expect(sceneNow(after)?.beat).toBeNull();
    expect(sceneNow(after)?.stage).toBe("choice");
    expect(sceneNow(after)?.foe.boss?.phase).toBe(2);
  });

  it("EV-02: with no tower the phase beat is the board's own show", () => {
    const changed = endOne(fightRound(towardPhaseTwo()));
    expect(sceneNow(changed)?.beat).toMatchObject({ kind: "boss-phase", show: "board" });
    expect(towerSent.filter((row) => row.capabilityId === "lighting.sequence")).toEqual([]);
  });

  it("EV-03: with a tower he arrives with a light show and each phase plays another", () => {
    towerSent.length = 0;
    const arrived = meetTheWarden(
      tower(
        toDayOne(
          "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w",
        ),
      ),
    );
    const horn = "sound 37";
    const arrival = [horn, "wholeTowerBreathing"];
    const phaseShow = "flareThenFlicker 65";
    expect(cues()).toEqual(arrival);
    // One blow over both lines. Nothing more is sent while the round result still shows him unchanged.
    let state = fightRound(arrived);
    expect(sceneNow(state)?.beat?.kind).toBe("round-won");
    expect(cues()).toEqual(arrival);
    // Each show goes out with its own beat, and the win's sound only once he falls.
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 2, show: "tower" });
    expect(cues()).toEqual([...arrival, phaseShow]);
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 3, show: "tower" });
    expect(cues()).toEqual([...arrival, phaseShow, phaseShow]);
    state = endOne(state);
    expect(sceneNow(state)?.beat?.kind).toBe("victory");
    expect(cues()).toEqual([...arrival, phaseShow, phaseShow, "sound 38"]);
    walkBeats(state);
    expect(cues()).toEqual([...arrival, phaseShow, phaseShow, "sound 38"]);
    towerSent.length = 0;
  });

  it("EV-13: a restart during the round result keeps the show for the phase beat, sent once", () => {
    let state = fightRound(
      meetTheWarden(
        tower(
          toDayOne(
            "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=16+rolls=w+cards=claw-1",
          ),
        ),
      ),
    );
    expect(sceneNow(state)?.beat?.kind).toBe("round-won");
    towerSent.length = 0;
    state = tower(restart(state));
    expect(sceneNow(state)?.beat?.kind).toBe("round-won");
    expect(cues()).toEqual([]);
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 2, show: "tower" });
    expect(cues()).toEqual(["flareThenFlicker 65"]);
    expect(sceneNow(state)?.foe.wounds).toBe(12);
    towerSent.length = 0;
  });

  it("EV-04, EV-15: one blow over both lines plays phases 2 and 3 in order, then The Warden falls, and the win is written once", () => {
    const fought = fightRound(towardTheFall());
    const walked = walkBeats(fought);
    expect(walked.seen[0]).toBe("round-won:1");
    expect(walked.seen.slice(1, 3)).toEqual(["boss-phase:2", "boss-phase:3"]);
    expect(walked.seen[3]).toBe("victory:3");
    expect(bossEvents(walked.state, "boss.defeated")).toBe(1);
  });

  it("EV-13, EV-15: a restart during the falls beat shows it again and writes the win once", () => {
    let state = fightRound(towardTheFall());
    // Walk to the victory beat, then restart on it.
    for (let turns = 0; turns < 6 && sceneNow(state)?.beat?.kind !== "victory"; turns += 1) {
      state = endOne(state);
    }
    expect(sceneNow(state)?.beat?.kind).toBe("victory");
    expect(bossEvents(state, "boss.defeated")).toBe(1);
    const again = restart(state);
    expect(sceneNow(again)?.beat?.kind).toBe("victory");
    expect(bossEvents(again, "boss.defeated")).toBe(1);
    const walked = walkBeats(again);
    expect(bossEvents(walked.state, "boss.defeated")).toBe(1);
  });

  it("EV-13: a restart during a phase beat shows it again and plays no second show", () => {
    towerSent.length = 0;
    let state = endOne(
      fightRound(
        meetTheWarden(
          tower(
            toDayOne(
              "~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=16+rolls=w+cards=claw-1",
            ),
          ),
        ),
      ),
    );
    expect(sceneNow(state)?.beat?.kind).toBe("boss-phase");
    // A restore with a tower still linked: its own effects must ask the tower for nothing.
    const restored = tower(deserializeShellState(serializeShellState(state)));
    const effects = refreshOffersAfterRestore(restored);
    expect(effects.filter((effect) => effect.kind === "tower-command")).toEqual([]);
    state = restored;
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "boss-phase", phase: 2 });
    expect(sceneNow(state)?.foe.boss?.phase).toBe(2);
    expect(sceneNow(endOne(state))?.beat).toBeNull();
    towerSent.length = 0;
  });
});

/** A save from before #463: its play data carries none of the board's new clips. */
const unvoiced = (state: ShellState): ShellState => {
  if (!state.play) throw new Error("There is no running game.");
  const narration = state.play.content.narration;
  if (narration) {
    const old = (id: string) => !id.startsWith("board.") && !id.startsWith("boss.");
    state.play.content = {
      ...state.play.content,
      narration: { lines: narration.lines.filter(old), clips: narration.clips.filter(old) },
    };
  }
  return state;
};

describe("#463 The Warden's voiced lines (C5/08 EV-09, EV-11)", () => {
  it("boss.opening: his scene carries the packed opening line for the board to speak", () => {
    const met = meetTheWarden(toDayOne(WARDEN_AT_16));
    expect(sceneNow(met)).toMatchObject({ stage: "choice", round: 0, beat: null });
    expect(sceneNow(met)?.foe.boss?.openingLine).toBe("boss.opening~vo-01");
    // A save from before the line was packed: the caption shows, with no voice.
    expect(sceneNow(unvoiced(met))?.foe.boss?.openingLine).toBeUndefined();
  });

  it("board.phase: the phase beat waits for its packed line's end, and the round result does not speak", () => {
    const fought = fightRound(towardPhaseTwo());
    expect(sceneNow(fought)?.beat).toMatchObject({ kind: "round-won", lineId: null });
    expect(sceneNow(fought)?.beat?.clip).toBeUndefined();
    const changed = endOne(fought);
    expect(sceneNow(changed)?.beat).toMatchObject({
      kind: "boss-phase",
      lineId: "board.phase~vo-01",
      clip: true,
    });
    // The host runs no 4 s timer for a wait with a line: only its audio end ends it.
    expect(openDayWait(changed.loops.stack)?.lineId).toBe("board.phase~vo-01");
    const other = step(changed, {
      kind: "wait-end",
      v: 1,
      waitId: "not-this-one",
      cause: "audio-end",
    });
    expect(sceneNow(other)?.beat?.kind).toBe("boss-phase");
    expect(sceneNow(endOne(changed))?.beat).toBeNull();
  });

  it("board.phase: a restart on the phase beat keeps its line", () => {
    const changed = endOne(fightRound(towardPhaseTwo()));
    expect(sceneNow(restart(changed))?.beat).toMatchObject({
      kind: "boss-phase",
      lineId: "board.phase~vo-01",
      clip: true,
    });
  });

  it("board.falls: the victory beat speaks his fall, and the reward after it does not", () => {
    let state = fightRound(towardTheFall());
    for (let turns = 0; turns < 6 && sceneNow(state)?.beat?.kind !== "victory"; turns += 1) {
      expect(sceneNow(state)?.beat?.lineId).toBe(
        sceneNow(state)?.beat?.kind === "boss-phase" ? "board.phase~vo-01" : null,
      );
      state = endOne(state);
    }
    expect(sceneNow(state)?.beat).toMatchObject({
      kind: "victory",
      lineId: "board.falls~vo-01",
      clip: true,
    });
    state = endOne(state);
    expect(sceneNow(state)?.beat).toMatchObject({ kind: "reward", lineId: null });
  });

  it("a save from before the lines were packed keeps the 4 s beats and shows the captions only", () => {
    const changed = endOne(fightRound(unvoiced(towardPhaseTwo())));
    expect(sceneNow(changed)?.beat).toMatchObject({ kind: "boss-phase", lineId: null });
    expect(sceneNow(changed)?.beat?.clip).toBeUndefined();
    expect(openDayWait(changed.loops.stack)?.lineId).toBeNull();
  });
});

describe("#463 the last choice's voiced lines (C5/09 last-choice.line, tie.line)", () => {
  const lastChoice = (state: ShellState) => {
    const ready = state.hint ? step(state, { kind: "hint-end", v: 1, hintId: state.hint }) : state;
    return projectShellView(ready).table?.lastChoice ?? null;
  };
  it("the first vote carries last-choice.line, and the re-vote after a tie carries tie.line", () => {
    const asked = toFall();
    expect(lastChoice(asked)).toMatchObject({ round: 1, line: "last-choice.line~vo-01" });
    const again = voteAll(asked, [SHATTER, SHATTER, SWEAR, SWEAR]);
    expect(lastChoice(again)).toMatchObject({ round: 2, line: "tie.line~vo-01" });
  });
  it("a vote cast keeps the round's line: the step goes on until every hero has voted", () => {
    expect(lastChoice(vote(toFall(), "hero-a", SWEAR))?.line).toBe("last-choice.line~vo-01");
  });
  it("names no line when the pack has no file for it", () => {
    const state = toFall();
    if (!state.play?.content.narration) throw new Error("No narration.");
    state.play.content = {
      ...state.play.content,
      narration: { lines: state.play.content.narration.lines, clips: [] },
    };
    expect(lastChoice(state)?.line).toBeUndefined();
  });
});
