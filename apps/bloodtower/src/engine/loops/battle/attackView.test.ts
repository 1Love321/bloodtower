import { describe, expect, it } from "vitest";
import { ordinaryDeck } from "../../rules/battle/boss.ts";
import { config, hero, tuning } from "./fixtures.ts";
import { wardenInput } from "./foes.ts";
import {
  type BattleConfig,
  type BattleState,
  choose,
  continueBattle,
  pick,
  saveBattle,
  startBattle,
} from "./index.ts";
import { attackOf, firstStrikeOf } from "./play.ts";

/**
 * #1151, DEC-979: the attack the screens show before anyone picks is the card that lands, a Continue
 * between the two draws nothing, and what it says about who is at risk is what happens.
 */

const battle = (over: Partial<BattleConfig> = {}): BattleConfig =>
  config({
    seed: "attack-view",
    foe: { id: "foe-level-2", level: 2, wounds: 100, cards: ordinaryDeck(["Humanoid", "Undead"]) },
    heroes: [hero("a", { hp: 100, max: 100, canGuard: true }), hero("b", { hp: 100, max: 100 })],
    script: { rolls: Array(40).fill(false), targets: Array(40).fill("b") },
    ...over,
  });

const warden = (wounds?: number): BattleConfig => {
  const foe = wardenInput(3, 3, tuning());
  return battle({ foe: { ...foe, ...(wounds === undefined ? {} : { wounds }) } });
};

/** The face-up card's kind, with the state as the picks are asked. */
const reach = (start: BattleConfig, cardId: string): BattleState => {
  const s = startBattle({ ...start, script: { ...start.script, cardOrder: [cardId] } });
  return choose(s, "pad-a", "fight");
};

const land = (s: BattleState, guard = false) => {
  const wounds = s.foe.wounds;
  const hp = Object.fromEntries(s.heroes.map((h) => [h.id, h.hp]));
  let next = pick(s, "a", { kind: guard ? "guard" : "attack" });
  next = pick(next, "b", { kind: "attack" });
  return {
    next,
    struck: next.heroes.filter((h) => h.hp < (hp[h.id] ?? 0)).map((h) => h.id),
    regrown: next.foe.wounds - wounds,
    card: next.log.find((row) => row.kind === "round.card")?.data.card,
  };
};

describe("the attack shown is the attack that lands (#1151)", () => {
  it.each([
    ["claw-1", "claw", ["b"], null],
    ["rend-1", "rend", ["b"], null],
    ["sweep", "sweep", ["a", "b"], null],
    ["falter", "falter", [], null],
    ["trait-humanoid", "trait", ["b"], "building-skull"],
    ["trait-undead", "trait", ["b"], "gold"],
  ])("%s", (card, kind, struck, consequence) => {
    const s = reach(battle(), card);
    const { attack } = attackOf(s);
    expect(attack).toMatchObject({ kind, consequence, regrows: false });
    expect(attack?.strikes).toBe(struck.length === 0 ? "none" : struck.length > 1 ? "all" : "one");
    // No number reaches the screen.
    expect(JSON.stringify(attack)).not.toMatch(/"hit"|\d+(?!")/);
    // Continue between the reveal and the picks: the same card, and no draw.
    const back = continueBattle(saveBattle(s));
    expect(attackOf(back)).toEqual({ attack });
    expect(back.deckPos).toBe(s.deckPos);
    const round = land(back);
    expect(round.card).toBe(card);
    expect(round.struck).toEqual(struck);
  });

  it.each(["Melee", "Stealth", "Magic", "Beast"])("a %s trait card strikes one hero", (trait) => {
    const start = battle({
      foe: { id: "foe-level-2", level: 2, wounds: 100, cards: ordinaryDeck([trait, "Undead"]) },
    });
    const card = `trait-${trait.toLowerCase()}`;
    const s = reach(start, card);
    expect(attackOf(s).attack).toMatchObject({ kind: "trait", strikes: "one", regrows: false });
    expect(land(s)).toMatchObject({ card, struck: ["b"] });
  });

  it("Sweep with a guard leaves only the guard facing it", () => {
    expect(land(reach(battle(), "sweep"), true).struck).toEqual(["a"]);
  });

  it("the Warden's Howl gives strength back when wounded, and none at full strength", () => {
    const wounded = reach(warden(10), "howl");
    expect(attackOf(wounded).attack).toMatchObject({
      kind: "howl",
      strikes: "none",
      regrows: true,
    });
    const hurt = land(wounded);
    expect(hurt.regrown).toBeGreaterThan(0);
    expect(hurt.struck).toEqual([]);

    const full = reach(warden(), "howl");
    expect(attackOf(full).attack).toMatchObject({ kind: "howl", regrows: false });
    expect(land(full)).toMatchObject({ regrown: 0, struck: [] });
  });

  it.each(["rend-1", "sweep"])("the Warden's %s", (card) => {
    const s = reach(warden(), card);
    expect(attackOf(s).attack?.strikes).toBe(card === "sweep" ? "all" : "one");
    expect(land(s)).toMatchObject({ card, struck: card === "sweep" ? ["a", "b"] : ["b"] });
  });

  it("the Warden's Sweep with a guard leaves only the guard facing it", () => {
    const s = reach(warden(), "sweep");
    expect(attackOf(s).attack?.strikes).toBe("all");
    expect(land(s, true)).toMatchObject({ card: "sweep", struck: ["a"] });
  });

  it("nothing is shown before Fight is pressed, or once the round has landed", () => {
    expect(attackOf(startBattle(battle()))).toEqual({});
    expect(attackOf(land(reach(battle(), "claw-1")).next)).toEqual({});
  });
});

describe("the first strike of a room (#1192)", () => {
  it("On guard names who was hit, survives Continue and goes once a round lands", () => {
    const s = startBattle(battle({ stance: "on-guard" }));
    const strike = firstStrikeOf(s).firstStrike;
    expect(strike?.by).toBe("foe");
    const lost = s.heroes.flatMap((h) => (h.hp < 100 ? [{ heroId: h.id, hit: 100 - h.hp }] : []));
    expect(strike).toEqual({ by: "foe", hits: lost });
    expect(firstStrikeOf(continueBattle(saveBattle(s)))).toEqual({ firstStrike: strike });
    expect(firstStrikeOf(land(choose(s, "pad-a", "fight")).next)).toEqual({});
  });

  it("Bold names the cut, and an ordinary battle has neither", () => {
    expect(firstStrikeOf(startBattle(battle({ stance: "bold" })))).toEqual({
      firstStrike: { by: "party", cut: 1 },
    });
    expect(firstStrikeOf(startBattle(battle()))).toEqual({});
  });
});
