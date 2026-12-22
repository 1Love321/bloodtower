import { bossDeck, ordinaryDeck } from "../../rules/battle/boss.ts";
import type { BattleTuning } from "../../rules/battle/index.ts";
import type { BossKept, FoeInput, RoundCard } from "./loop.ts";

/*
 * The foes of 1.0 until the A1 art run and the pack's foe entries land (Q-C4-15, C5). A pack has no
 * foe entries yet, so one placeholder foe stands for each level: a name, two traits from DEC-068's
 * set (DEC-579) and the eight round cards (DEC-649). Every card hits the foe's level (DEC-703).
 * The painting is the pack's `foe.level-N` still, drawn by the board from `level`; the names and traits follow what
 * those four paintings show (Bob, 2026-12-03, #671).
 */

export const FOE_TRAITS = ["Beast", "Magic", "Humanoid", "Melee", "Undead", "Stealth"] as const;

export type FoeEntry = {
  id: string;
  name: string;
  /** Two traits (DEC-068). */
  traits: [string, string];
};

const ENTRIES: Record<number, FoeEntry> = {
  1: { id: "foe-level-1", name: "Road Raiders", traits: ["Humanoid", "Melee"] },
  2: { id: "foe-level-2", name: "Moor Raiders", traits: ["Humanoid", "Stealth"] },
  3: { id: "foe-level-3", name: "Sworn Guard", traits: ["Humanoid", "Melee"] },
  4: { id: "foe-level-4", name: "Tower Oathsworn", traits: ["Humanoid", "Magic"] },
};

/** A level past the table reuses the last entry's traits and takes the level in its name. */
export const foeEntry = (level: number): FoeEntry => {
  const known = ENTRIES[level];
  if (known) return known;
  const last = ENTRIES[4] as FoeEntry;
  return { ...last, id: `foe-level-${level}`, name: `${last.name} (level ${level})` };
};

/**
 * What the screens call a Tomb's guardian, by quest id (#1192): it has its own painting (DEC-608) and
 * its own part in the story (DEC-989). Its level, traits and cards stay the level's own.
 */
export const GUARDIAN_NAMES: Readonly<Record<string, string>> = { barrow: "The Dead Garrison" };

export const foeCards = (): RoundCard[] =>
  Array.from({ length: 8 }, (_, i) => ({
    id: `round-${i + 1}`,
    name: `Strike ${i + 1}`,
    hit: null,
  }));

export type { BossKept };

/**
 * The Warden (DEC-688), who waits at the top of the Tower: Crushing blow on every hit and a Ward
 * (Bob, 2026-12-05). His level and numbers are the base tuning's `tower.warden`.
 */
export const WARDEN: FoeEntry & { abilities: readonly string[] } = {
  id: "warden",
  name: "The Warden",
  traits: ["Melee", "Humanoid"],
  abilities: ["Crushing blow", "Ward"],
};

/**
 * The Warden as a battle's foe. `level` is the one he fights at (easy and hard shift it, DEC-569);
 * `countLevel` is his own, which sizes his wounds at any difficulty. `kept` is what a retreat left.
 */
export const wardenInput = (
  level: number,
  countLevel: number,
  tuning: BattleTuning,
  kept: BossKept = {},
): FoeInput => ({
  id: WARDEN.id,
  level,
  ward: WARDEN.abilities.includes("Ward"),
  cards: bossDeck(level, WARDEN.traits, tuning.traitExtraHitPoints),
  boss: { ...kept, countLevel },
});

/**
 * DEC-980: where the eight-card ordinary deck is in play (The Ruined Keep 1.0 only, Bob 2026-12-17).
 * `traits` are the foe's two; `steppedUp` swaps Falter for a second Rend (DEC-555). Absent: the
 * placeholder Strike cards every other story still uses.
 */
export type OrdinaryDeck = { traits: readonly string[]; steppedUp: boolean };

export const foeInput = (level: number, disaster: boolean, deck?: OrdinaryDeck): FoeInput => {
  const entry = foeEntry(level);
  return {
    id: entry.id,
    level,
    cards: deck ? ordinaryDeck(deck.traits, { steppedUp: deck.steppedUp }) : foeCards(),
    disaster,
  };
};
