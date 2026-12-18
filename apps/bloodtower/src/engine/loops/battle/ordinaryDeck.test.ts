import { describe, expect, it } from "vitest";
import { bossDeck, ordinaryDeck } from "../../rules/battle/boss.ts";
import { config, hero, tuning } from "./fixtures.ts";
import { wardenInput } from "./foes.ts";
import {
  type BattleConfig,
  type BattlePorts,
  type BattleState,
  choose,
  continueBattle,
  deckPiles,
  pick,
  revealedCard,
  saveBattle,
  startBattle,
} from "./index.ts";

/*
 * Ruined Keep #1150 (DEC-557, DEC-559, DEC-649, DEC-980): an ordinary foe's eight cards, drawn
 * without replacement from a seeded shuffle, with a landed trait card's effect on top of its hit.
 * The foe is level 2, so a Claw hits 2, a Rend 4, a Sweep 1 to everyone, and the traits' extras are
 * read from the tuning's `traitExtraHitPoints` (1).
 */

const LEVEL = 2;

const ordinary = (
  traits: [string, string],
  over: Partial<BattleConfig> = {},
  deckOptions: { steppedUp?: boolean } = {},
): BattleConfig =>
  config({
    seed: "ordinary-seed",
    foe: {
      id: "foe-level-2",
      level: LEVEL,
      wounds: 1000,
      cards: ordinaryDeck(traits, deckOptions),
    },
    heroes: [hero("a", { hp: 100, max: 100 }), hero("b", { hp: 100, max: 100 })],
    script: { rolls: Array(40).fill(false), targets: Array(40).fill("a") },
    ...over,
  });

/** One round: the group fights and every standing hero attacks (or the given action). */
const round = (
  s: BattleState,
  picks: Record<string, "attack" | "guard"> = {},
  ports: BattlePorts = {},
): BattleState => {
  let next = choose(s, "pad-a", "fight", ports);
  for (const h of next.heroes) {
    if (h.out) continue;
    next = pick(next, h.id, { kind: picks[h.id] ?? "attack" }, ports);
  }
  return next;
};

/** Ports that record what the game was asked to do for a landed trait card. */
const recording = (answer: { spaceId?: string; lost?: boolean } = {}) => {
  const calls: string[] = [];
  const gold: number[] = [];
  const ports: BattlePorts = {
    dropSkull: (kind) => {
      calls.push(kind);
      return { spaceId: answer.spaceId ?? null, lost: answer.lost ?? false };
    },
    loseGold: (amount) => {
      calls.push("gold");
      gold.push(amount);
      return amount;
    },
  };
  return { calls, gold, ports };
};

const reveals = (s: BattleState) =>
  s.log.filter((row) => row.kind === "round.reveal").map((row) => row.data.card as string);
const hp = (s: BattleState, id: string) => s.heroes.find((h) => h.id === id)?.hp ?? -1;

/** The battle with `card` forced to be the first one revealed, then one round of it played. */
const landing = (
  card: string,
  traits: [string, string],
  ports: BattlePorts = {},
  over: Partial<BattleConfig> = {},
) => {
  const base = ordinary(traits, over);
  const script = { ...base.script, cardOrder: [card] };
  return round(startBattle({ ...base, script }, ports), {}, ports);
};

describe("the ordinary eight-card deck (DEC-557, DEC-980)", () => {
  it("is two Claws, Sweep, Howl, one card for each trait, a Rend and a Falter", () => {
    expect(ordinaryDeck(["Humanoid", "Melee"]).map((c) => c.id)).toEqual([
      "claw-1",
      "claw-2",
      "sweep",
      "howl",
      "trait-humanoid",
      "trait-melee",
      "rend-1",
      "falter",
    ]);
  });

  it("a status step takes Falter out for a second Rend", () => {
    const ids = ordinaryDeck(["Humanoid", "Melee"], { steppedUp: true }).map((c) => c.id);
    expect(ids).not.toContain("falter");
    expect(ids.filter((id) => id.startsWith("rend"))).toEqual(["rend-1", "rend-2"]);
    expect(ids).toHaveLength(8);
  });

  it("leaves the Warden's own deck as it was", () => {
    const warden = wardenInput(5, 5, tuning());
    expect(warden.cards).toEqual(bossDeck(5, ["Melee", "Humanoid"], tuning().traitExtraHitPoints));
    expect(warden.cards.map((c) => c.id)).not.toContain("falter");
    expect(warden.cards.every((c) => c.trait === undefined)).toBe(true);
  });
});

describe("drawing without replacement, exhaustion and reshuffle (DEC-649)", () => {
  it("reveals all eight cards once, then reshuffles for the ninth", () => {
    let s = startBattle(ordinary(["Humanoid", "Melee"]));
    for (let i = 0; i < 9; i++) s = round(s);
    const seen = reveals(s);
    expect(seen).toHaveLength(9);
    expect([...seen.slice(0, 8)].sort()).toEqual(
      [
        "claw-1",
        "claw-2",
        "sweep",
        "howl",
        "trait-humanoid",
        "trait-melee",
        "rend-1",
        "falter",
      ].sort(),
    );
    expect(s.cycle).toBe(1);
    expect(s.log.filter((row) => row.kind === "round.reshuffle")).toHaveLength(1);
  });

  it("deals the same order for the same seed, and another for another seed", () => {
    const order = (seed: string) => {
      let s = startBattle(ordinary(["Humanoid", "Melee"], { seed }));
      for (let i = 0; i < 8; i++) s = round(s);
      return reveals(s);
    };
    expect(order("one")).toEqual(order("one"));
    expect(order("one")).not.toEqual(order("two"));
  });

  it("a saved mid-round battle continues to the same cards and hit points", () => {
    let live = startBattle(ordinary(["Humanoid", "Melee"]));
    live = choose(live, "pad-a", "fight");
    live = pick(live, "a", { kind: "attack" });
    let restored = continueBattle(saveBattle(live));
    expect(deckPiles(restored)).toEqual(deckPiles(live));
    live = pick(live, "b", { kind: "attack" });
    restored = pick(restored, "b", { kind: "attack" });
    for (let i = 0; i < 4; i++) {
      live = round(live);
      restored = round(restored);
    }
    expect(reveals(restored)).toEqual(reveals(live));
    expect(restored.heroes.map((h) => h.hp)).toEqual(live.heroes.map((h) => h.hp));
  });

  it("shows the revealed card's data without drawing again", () => {
    const base = ordinary(["Humanoid", "Melee"]);
    const s = choose(
      startBattle({ ...base, script: { ...base.script, cardOrder: ["trait-melee"] } }),
      "pad-a",
      "fight",
    );
    const before = deckPiles(s);
    expect(revealedCard(s)).toMatchObject({
      id: "trait-melee",
      kind: "trait",
      trait: "Melee",
      hit: 3,
      strikes: "one",
      consequence: null,
    });
    expect(deckPiles(s)).toEqual(before);
    expect(revealedCard(startBattle(ordinary(["Humanoid", "Melee"])))).toBeNull();
  });
});

describe("each card's landing", () => {
  const t: [string, string] = ["Humanoid", "Melee"];

  it("Claw hits the foe's level, one hero", () => {
    const s = landing("claw-1", t);
    expect([hp(s, "a"), hp(s, "b")]).toEqual([100 - LEVEL, 100]);
  });

  it("Rend hits twice the level", () => {
    expect(hp(landing("rend-1", t), "a")).toBe(100 - 2 * LEVEL);
  });

  it("Sweep hits everyone for half the level, rounded up", () => {
    const s = landing("sweep", t);
    expect([hp(s, "a"), hp(s, "b")]).toEqual([99, 99]);
  });

  it("Sweep with a Guard: the guard takes one guarded hit for the party", () => {
    const base = ordinary(t, {
      heroes: [hero("a", { hp: 100, max: 100, canGuard: true }), hero("b", { hp: 100, max: 100 })],
    });
    const s = round(startBattle({ ...base, script: { ...base.script, cardOrder: ["sweep"] } }), {
      a: "guard",
    });
    expect(hp(s, "b")).toBe(100);
    expect(hp(s, "a")).toBeLessThan(100);
    expect(hp(s, "a")).toBeGreaterThanOrEqual(99);
  });

  it("Howl hits nobody and regrows the foe", () => {
    const s = landing("howl", t);
    expect([hp(s, "a"), hp(s, "b")]).toEqual([100, 100]);
    expect(s.log.some((row) => row.kind === "foe.regrow")).toBe(true);
  });

  it("Falter does nothing at all", () => {
    const { calls, ports } = recording();
    const s = landing("falter", t, ports);
    expect([hp(s, "a"), hp(s, "b")]).toEqual([100, 100]);
    expect(calls).toEqual([]);
    expect(s.log.find((row) => row.kind === "round.result")?.data).toMatchObject({
      won: false,
      hits: [],
    });
  });

  it("a harmless Falter still ends the round and the next one is offered", () => {
    const s = landing("falter", t);
    expect(s.node).toBe("choice");
    expect(s.round).toBe(1);
  });
});

describe("a landed trait card's effect (DEC-559)", () => {
  it("Melee and Stealth take one more hit point", () => {
    expect(hp(landing("trait-melee", ["Humanoid", "Melee"]), "a")).toBe(100 - (LEVEL + 1));
    expect(hp(landing("trait-stealth", ["Humanoid", "Stealth"]), "a")).toBe(100 - (LEVEL + 1));
  });

  it("Beast hits half again as hard, rounded up", () => {
    expect(hp(landing("trait-beast", ["Beast", "Melee"]), "a")).toBe(100 - 3);
  });

  it("Humanoid puts a skull on a building the game picks", () => {
    const { calls, ports } = recording({ spaceId: "N-building" });
    const s = landing("trait-humanoid", ["Humanoid", "Melee"], ports);
    expect(calls).toEqual(["humanoid"]);
    expect(hp(s, "a")).toBe(100 - LEVEL);
    expect(s.log.find((row) => row.kind === "round.trait")?.data).toMatchObject({
      trait: "Humanoid",
      effect: "building-skull",
      spaceId: "N-building",
    });
  });

  it("Magic drops one extra skull at once, and the last skull loses the game", () => {
    const { calls, ports } = recording({ lost: true });
    const s = landing("trait-magic", ["Magic", "Melee"], ports);
    expect(calls).toEqual(["magic"]);
    expect(s.result?.kind).toBe("game-lost");
  });

  it("Undead takes gold equal to the foe's level", () => {
    const { gold, ports } = recording();
    const s = landing("trait-undead", ["Undead", "Melee"], ports);
    expect(gold).toEqual([LEVEL]);
    expect(s.log.find((row) => row.kind === "round.trait")?.data).toMatchObject({
      trait: "Undead",
      effect: "gold",
      amount: LEVEL,
    });
  });

  it("winning the round prevents every landing effect", () => {
    const { calls, ports } = recording();
    for (const [card, traits] of [
      ["trait-humanoid", ["Humanoid", "Melee"]],
      ["trait-undead", ["Undead", "Melee"]],
      ["trait-magic", ["Magic", "Melee"]],
    ] as const) {
      const base = ordinary([...traits] as [string, string]);
      const s = round(
        startBattle(
          { ...base, script: { rolls: [true], targets: ["a"], cardOrder: [card] } },
          ports,
        ),
        {},
        ports,
      );
      expect([hp(s, "a"), hp(s, "b")]).toEqual([100, 100]);
    }
    expect(calls).toEqual([]);
  });

  it("with a guard, the effect lands on the guard's guarded hit", () => {
    const base = ordinary(["Humanoid", "Melee"], {
      heroes: [hero("a", { hp: 100, max: 100, canGuard: true }), hero("b", { hp: 100, max: 100 })],
    });
    const s = round(
      startBattle({ ...base, script: { ...base.script, cardOrder: ["trait-melee"] } }),
      { a: "guard" },
    );
    expect(hp(s, "b")).toBe(100);
    expect(hp(s, "a")).toBeLessThan(100);
  });

  it("a solo hero meets the same deck", () => {
    let s = startBattle(
      ordinary(["Humanoid", "Melee"], {
        heroes: [hero("a", { hp: 100, max: 100 })],
      }),
    );
    for (let i = 0; i < 8; i++) s = round(s);
    expect([...reveals(s)].sort()).toEqual(
      [
        "claw-1",
        "claw-2",
        "falter",
        "howl",
        "rend-1",
        "sweep",
        "trait-humanoid",
        "trait-melee",
      ].sort(),
    );
  });
});
