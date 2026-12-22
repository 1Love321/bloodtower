import type { BattleScene } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import { attackWords, firstStrikeWords } from "./battleWords.ts";
import { leadDistance, signOnTheRoad } from "./questLeads.ts";

type Attack = NonNullable<BattleScene["attack"]>;
const attack = (over: Partial<Attack>): Attack => ({
  name: "Claw",
  kind: "claw",
  strikes: "one",
  regrows: false,
  consequence: null,
  ...over,
});

/** DEC-979: Bob's proposed lines, and the ordinary cards in the same voice. */
describe("attackWords", () => {
  it.each<[Partial<Attack>, boolean, string, string]>([
    [
      { name: "Sweep", kind: "sweep" },
      true,
      "Sweep",
      "everyone still standing takes a hit unless someone guards.",
    ],
    [{ name: "Rend", kind: "rend" }, true, "Rend", "one hero takes a heavy hit."],
    [
      { name: "Howl", kind: "howl", regrows: true },
      true,
      "Howl",
      "the Warden can recover strength. Nobody takes a hit.",
    ],
    [
      { name: "Howl", kind: "howl" },
      true,
      "Howl",
      "the Warden only wins back what you cut this round. Nobody takes a hit.",
    ],
    [{ name: "Falter", kind: "falter" }, false, "Falter", "nobody takes a hit."],
    [{}, false, "Claw", "one hero takes a hit."],
    [{ name: "Strike 4" }, false, "Strike", "one hero takes a hit."],
    [{ name: "Melee" }, true, "Melee strike", "one hero takes a harder hit."],
    [
      { name: "Humanoid", kind: "trait", consequence: "building-skull" },
      false,
      "Humanoid strike",
      "one hero takes a hit and a skull falls.",
    ],
    [
      { name: "Undead", kind: "trait", consequence: "gold" },
      false,
      "Undead strike",
      "one hero takes a hit and the party loses gold.",
    ],
  ])("%o", (over, boss, name, line) => {
    expect(attackWords(attack(over), boss)).toEqual({ name, consequence: `If you lose, ${line}` });
  });
});

describe("firstStrikeWords", () => {
  const scene = (firstStrike: BattleScene["firstStrike"]) =>
    ({ firstStrike, heroes: [{ heroId: "hero-a", name: "Halden" }] }) as unknown as BattleScene;
  it("says who struck first, or nothing", () => {
    expect(firstStrikeWords(scene(undefined))).toBeNull();
    expect(firstStrikeWords(scene({ by: "party", cut: 1 }))).toContain("cut 1");
    expect(firstStrikeWords(scene({ by: "foe", hits: [{ heroId: "hero-a", hit: 3 }] }))).toContain(
      "Halden loses 3",
    );
    expect(firstStrikeWords(scene({ by: "foe", hits: [] }))).toContain("touches nobody");
  });
});

describe("the road's words", () => {
  const lead = (questId: string, spaces: number | null) => ({
    questId,
    name: questId,
    spaceId: questId,
    spaceName: questId,
    kingdomLabel: "Arisilon (N)",
    spaces,
    detour: false,
  });
  it("never reads an unknown distance as zero", () => {
    expect([null, 0, 1, 4].map(leadDistance)).toEqual([
      "distance unknown",
      "here",
      "1 space away",
      "4 spaces away",
    ]);
  });
  it("shows the quest here before the one next door, and nothing from further off", () => {
    expect(signOnTheRoad([lead("ambush", 1), lead("herald", 0)])).toMatchObject({
      questId: "herald",
      at: "here",
    });
    expect(signOnTheRoad([lead("ambush", 2), lead("herald", null)])).toBeNull();
    expect(signOnTheRoad(undefined)).toBeNull();
  });
});
