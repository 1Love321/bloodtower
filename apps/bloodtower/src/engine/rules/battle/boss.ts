/*
 * C5 / 02 (DEC-567, DEC-688): what makes the Tower's adversary a boss. Rules only: his name and
 * traits are his foe entry, his level and numbers come from the base tuning's `tower.warden`.
 */

/** DEC-557: what a card does besides hit one hero. Falter hits nobody and does nothing. */
export type CardEffect = "sweep" | "howl" | "falter";

export type BossCard = {
  id: string;
  name: string;
  /** Hit points the card takes. Null: sized from the foe's level (DEC-557). */
  hit: number | null;
  rend?: boolean;
  effect?: CardEffect;
  /**
   * DEC-557, DEC-559: the foe trait a trait card carries. Its effect fires only when the card lands
   * (a lost round). The Warden's own trait cards leave this out.
   */
  trait?: string;
};

/** A phase line: this share of the starting wound count, rounded down (DEC-567). */
export type PhaseLine = { n: number; d: number };

const claw = (n: number): BossCard => ({ id: `claw-${n}`, name: "Claw", hit: null });
const rend = (n: number): BossCard => ({ id: `rend-${n}`, name: "Rend", hit: null, rend: true });

/**
 * DEC-567: built like a foe's 8 cards (DEC-557) with a second Rend in place of Falter: Claw twice,
 * Sweep, Howl, a Claw `traitExtra` bigger for each trait (DEC-688), and two Rends.
 */
export const bossDeck = (
  level: number,
  traits: readonly string[],
  traitExtra: number,
): BossCard[] => [
  claw(1),
  claw(2),
  { id: "sweep", name: "Sweep", hit: null, effect: "sweep" },
  { id: "howl", name: "Howl", hit: null, effect: "howl" },
  ...traits.map((trait) => ({
    id: `trait-${trait.toLowerCase()}`,
    name: trait,
    hit: level + traitExtra,
  })),
  rend(1),
  rend(2),
];

/**
 * DEC-557, DEC-980: an ordinary foe's eight cards. Claw twice, Sweep, Howl, one trait card for each
 * of its two traits, one Rend and one Falter. A status step (DEC-555) takes Falter out and puts a
 * second Rend in. Sizes come from the foe's level when the card is built, not here.
 */
export const ordinaryDeck = (
  traits: readonly string[],
  options: { steppedUp?: boolean } = {},
): BossCard[] => [
  claw(1),
  claw(2),
  { id: "sweep", name: "Sweep", hit: null, effect: "sweep" },
  { id: "howl", name: "Howl", hit: null, effect: "howl" },
  ...traits.map((trait) => ({
    id: `trait-${trait.toLowerCase()}`,
    name: trait,
    hit: null,
    trait,
  })),
  rend(1),
  options.steppedUp ? rend(2) : { id: "falter", name: "Falter", hit: 0, effect: "falter" as const },
];

/**
 * DEC-559: a landed trait card's hit. Melee and Stealth take `extra` more hit points in 1.0 (no gear
 * or potion cards yet), Beast is half again as big, rounded up. The other traits change no hit.
 */
export const traitHit = (trait: string | undefined, hit: number, extra: number): number => {
  if (trait === "Melee" || trait === "Stealth") return hit + extra;
  if (trait === "Beast") return hit + Math.ceil(hit / 2);
  return hit;
};

/** DEC-557: Sweep takes half the level, rounded up, from everyone. */
export const sweepHit = (level: number): number => Math.ceil(level / 2);

/**
 * DEC-567: how many phase changes are due with `left` wounds of `start`: one for each line the count
 * is at or below.
 */
export const bossPhasesDue = (lines: readonly PhaseLine[], start: number, left: number): number =>
  lines.filter((line) => left <= Math.floor((start * line.n) / line.d)).length;

/** DEC-688: what Crushing blow adds to a hit: its number, and more at each phase. */
export const crushingBlow = (hitPoints: number, perPhase: number, phases: number): number =>
  hitPoints + perPhase * phases;
