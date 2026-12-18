import { eventRng } from "@dark-tower/rng";
import {
  bossPhasesDue,
  type CardEffect,
  crushingBlow,
  sweepHit,
  traitHit,
} from "../../rules/battle/boss.ts";
import {
  type BattleTuning,
  fallGoldLoss,
  foeWounds,
  rewardGold,
  roundOdds,
  wonRoundCut,
} from "../../rules/battle/index.ts";
import { stepFoe } from "../../rules/battle/reward.ts";
import { type Advantage, roundStrength } from "../../rules/battle/strength.ts";
import { CORRUPTION_LOSS_LIMIT } from "../day/rules.ts";

/*
 * MEC-038 as one level (C4 / 02-battle-loop). State is plain data: every node is applied once and
 * recorded (`horn`, `stanceApplied`, `abilitiesApplied`, `node`), so a save taken anywhere restores
 * to the next pending node and replays nothing (DEC-675). Each exported call returns a new state;
 * the host owns the clock (`tick`) and the tower (this level sends no command).
 */

export const BATTLE_LOOP_ID = "battle";

export type SpellId = "magic_missile" | "lightning" | "fireball";
/** DEC-122: a spell limited to once a battle (Lightning, Fireball: DEC-801, DEC-545). */
const ONCE_SPELLS: readonly SpellId[] = ["lightning", "fireball"];

export type Action =
  | { kind: "attack" }
  | { kind: "guard" }
  | { kind: "spell"; spell: SpellId }
  /** A one-use held card spent on the round (Tomas's Map, DEC-461). */
  | { kind: "spend"; item: string };

/** A held card the hero may spend once for Wild Advantage that round (DEC-461). */
export type SpendCard = { id: string; wild: number };

export type RoundCard = {
  id: string;
  name: string;
  /**
   * Hit points the card takes off a hero it lands on. Null: the foe's level (tuning lost_round),
   * twice it for a Rend, and half of it rounded up for a Sweep (DEC-557).
   */
  hit: number | null;
  /** DEC-567, DEC-909: a Rend card, counted by the foe panel's "Rends left". */
  rend?: boolean;
  /**
   * DEC-557: Sweep hits everyone standing; Howl hits nobody and regrows the foe's wounds; Falter
   * hits nobody and does nothing.
   */
  effect?: CardEffect;
  /** DEC-559: a trait card. Its trait's effect fires when the card lands, never on a won round. */
  trait?: string;
};

/** The adversary's deck as a retreat left it (DEC-567): the order, the place in it and the cycle. */
export type BossDeckKept = { order: string[]; pos: number; cycle: number };

/** What a retreat keeps of the adversary besides his wounds. */
export type BossKept = { start?: number; phases?: number; deck?: BossDeckKept };

/** DEC-553: an ability that fires once before round 1. Ambush hits one random hero for the foe's level. */
export type FoeAbility = { name: string; kind: "ambush" | "hit-each"; amount?: number };

export type FoeInput = {
  id: string;
  level: number;
  /** Starting count. Absent: the tuning's count for the level and the heroes present. */
  wounds?: number;
  startAbility?: FoeAbility | null;
  /** DEC-553: Spine Fiends' Spines, on a won round. Only the foe's own ability; absent for any other. */
  wonRoundAbility?: "spines" | null;
  /** DEC-553, DEC-908: the Striga's Ward cancels the weakest spell once a battle. */
  ward?: boolean;
  /** DEC-553: the Titan's Colossus halves each surviving spell, rounded down, after the flat cuts. */
  colossus?: boolean;
  /** The foe's 8 round cards (DEC-649). */
  cards: RoundCard[];
  disaster?: boolean;
  /**
   * DEC-567, DEC-688: the Tower's adversary. He changes phase at his lines, Crushing blow adds to
   * every hit he lands, and a retreat never steps him up. `countLevel` sizes his wounds when his
   * level is shifted (DEC-569). The rest is what a retreat kept; absent, a first meeting.
   */
  boss?: BossKept & { countLevel?: number };
};

export type BattleHeroInput = {
  id: string;
  deviceId: string;
  fight: number;
  hp: number;
  max: number;
  canGuard: boolean;
  spells?: SpellId[];
  /** Spells already cast this Tomb visit (DEC-652): not offered again in its next battle. */
  usedSpells?: SpellId[];
  corruptions?: number;
  /** The Advantages the hero brings to an attack; all count unless the hero is Cursed (DEC-466). */
  advantages?: Advantage[];
  /** The hero holds Cursed: at most 4 of their Advantages count in a round (DEC-466). */
  cursed?: boolean;
  /** Cards this battle lets the hero spend: only in a quest or a Tower room (DEC-461). */
  spendable?: SpendCard[];
};

export type Stance = "none" | "bold" | "on-guard";

export type BattleConfig = {
  seed: string;
  tuning: BattleTuning;
  foe: FoeInput;
  heroes: BattleHeroInput[];
  /** DEC-607: a genuine Tomb entry. Continue never passes it again. */
  stance?: Stance;
  /** Retreat needs a move left (DEC-313); in the tomb or at day close it is always allowed. */
  canRetreat?: boolean;
  /** A battle room of a Tomb: only a win clears it. */
  tombRoom?: boolean;
  /** Injected outcomes, consumed in order, for tests and replays. */
  script?: { rolls?: boolean[]; targets?: string[]; cardOrder?: string[]; stepUp?: boolean };
};

export type BattleHero = BattleHeroInput & {
  spells: SpellId[];
  usedSpells: SpellId[];
  corruptions: number;
  out: boolean;
};

export type LogEntry = { kind: string; data: Record<string, unknown> };

export type BattleEffect =
  | { kind: "loop-trace"; v: 1; loopId: string; phase: "enter" }
  | { kind: "cue"; cue: "battle-horn" };

export type ResultKind = "won" | "retreated" | "fallen" | "game-lost";

export type BattleResult = {
  kind: ResultKind;
  foeWounds: number;
  foeLevel: number;
  reward: { gold: number; cardLevel: number } | null;
  goldLoss: number;
  roomCleared: boolean;
  /** DEC-555: a standing foe's seeded chance of one step up. */
  stepUp: boolean;
};

export type BattleNode = "entry" | "choice" | "actions" | "retreat-guard" | "closed";

export type BattleState = {
  v: 1;
  seed: string;
  tuning: BattleTuning;
  foe: {
    id: string;
    level: number;
    wounds: number;
    startAbility: FoeAbility | null;
    wonRoundAbility?: "spines" | null;
    /** The foe holds a Ward (DEC-908). */
    ward: boolean;
    /** The Ward has cancelled a spell this battle. */
    wardUsed: boolean;
    colossus: boolean;
    disaster: boolean;
    /** The Tower's adversary: the starting count their phase lines are read from. */
    boss?: { start: number };
  };
  cards: RoundCard[];
  heroes: BattleHero[];
  stance: Stance;
  canRetreat: boolean;
  tombRoom: boolean;
  script: { rolls: boolean[]; targets: string[]; cardOrder: string[]; stepUp?: boolean };
  node: BattleNode;
  horn: boolean;
  stanceApplied: boolean;
  abilitiesApplied: boolean;
  gameLost: boolean;
  round: number;
  choice: "fight" | "retreat" | null;
  /** The guard asked to cover a retreat's last attack, while the node is `retreat-guard` (DEC-680). */
  retreatGuard?: string | null;
  picks: Record<string, Action>;
  deck: string[];
  deckPos: number;
  cycle: number;
  /** Boss phases fired so far (DEC-909): names each added Rend and seeds each shuffle. */
  phases: number;
  rollSeq: number;
  randSeq: number;
  silence: { elapsed: number; paused: boolean };
  log: LogEntry[];
  effects: BattleEffect[];
  result: BattleResult | null;
};

/** What the host lends the battle. The third corruption and a skull loss belong to the game, not here. */
export type BattlePorts = {
  /** The hero takes a corruption in the game's own record. Absent: counted here, third loses. */
  corrupt?: (heroId: string) => { count: number; lost: boolean };
  /** True once the game is lost for any reason (DEC-676, DEC-905). */
  gameLost?: () => boolean;
  /**
   * DEC-559, DEC-905: a landed Magic card drops one skull at once, a landed Humanoid card puts one on
   * a building. The game picks where and says whether the skull lost the game. Absent: the effect is
   * logged as not applied.
   */
  dropSkull?: (kind: "magic" | "humanoid") => { spaceId: string | null; lost: boolean };
  /** DEC-559: a landed Undead card takes gold from the group. Returns the gold it took. */
  loseGold?: (amount: number) => number;
};

export type PickForOffer = { kind: "pick-for"; heroId: string; shownOn: string[] };

const note = (s: BattleState, kind: string, data: Record<string, unknown> = {}): void => {
  s.log.push({ kind, data });
};

const heroById = (s: BattleState, id: string): BattleHero => {
  const found = s.heroes.find((h) => h.id === id);
  if (!found) throw new Error(`The battle has no hero "${id}".`);
  return found;
};

const standing = (s: BattleState): BattleHero[] => s.heroes.filter((h) => !h.out);

const knownDevice = (s: BattleState, deviceId: string): void => {
  if (!s.heroes.some((h) => h.deviceId === deviceId)) {
    throw new Error(`The device "${deviceId}" is not in the acting group.`);
  }
};

const rand = (s: BattleState) => eventRng(`${s.seed}:rand`, s.randSeq++);

const pickTarget = (s: BattleState, candidates: BattleHero[]): BattleHero => {
  while (s.script.targets.length > 0) {
    const wanted = s.script.targets.shift();
    const found = candidates.find((h) => h.id === wanted);
    if (found) return found;
  }
  const chosen = rand(s).pick(candidates);
  return chosen;
};

const shuffled = (s: BattleState): string[] =>
  eventRng(`${s.seed}:deck:${s.cycle}`, 0).shuffle(s.cards.map((c) => c.id));

/** DEC-649: the next card of the battle's shuffle; after all of them, a fresh shuffle. */
const drawCard = (s: BattleState): RoundCard => {
  if (s.deckPos >= s.deck.length) {
    s.cycle += 1;
    s.deck = shuffled(s);
    s.deckPos = 0;
    note(s, "round.reshuffle", { cycle: s.cycle });
  }
  const id = s.deck[s.deckPos++];
  const card = s.cards.find((c) => c.id === id);
  if (!card) throw new Error(`The deck names a card "${String(id)}" the foe does not have.`);
  return card;
};

/** The three piles of DEC-909: the draw pile, the discards, and the card face-up. */
export type DeckPiles = {
  draw: string[];
  discards: string[];
  faceUp: string | null;
  /** The foe panel's view data: cards left in the draw pile, and the Rends among them. */
  cardsLeft: number;
  rendsLeft: number;
  /** Every card the deck holds, the Rends a phase added included (the cycle). */
  held: number;
};

export const deckPiles = (s: BattleState): DeckPiles => {
  const draw = s.deck.slice(s.deckPos);
  const faceUp = s.deckPos > 0 ? (s.deck[s.deckPos - 1] ?? null) : null;
  const rends = new Set(s.cards.filter((c) => c.rend).map((c) => c.id));
  return {
    draw,
    discards: s.deck.slice(0, Math.max(0, s.deckPos - 1)),
    faceUp,
    cardsLeft: draw.length,
    rendsLeft: draw.filter((id) => rends.has(id)).length,
    held: s.cards.length,
  };
};

const phaseRend = (phase: number, over: Partial<RoundCard> = {}): RoundCard => ({
  name: "Rend",
  hit: null,
  ...over,
  id: `rend-phase-${phase}`,
  rend: true,
});

const pushRend = (s: BattleState, over: Partial<RoundCard> = {}): void => {
  s.phases += 1;
  const card = phaseRend(s.phases, over);
  s.cards.push(card);
  const draw = eventRng(`${s.seed}:phase:${s.phases}`, 0).shuffle([
    ...s.deck.slice(s.deckPos),
    card.id,
  ]);
  s.deck = [...s.deck.slice(0, s.deckPos), ...draw];
  note(s, "boss.phase", { phase: s.phases, card: card.id, cardsLeft: draw.length });
};

/**
 * DEC-909, DEC-658: a boss phase adds one Rend to the draw pile and shuffles that pile, seeded in
 * the battle's stream. The discards and the face-up card stay. A boss's own cuts fire it once per
 * phase line crossed, in order (a test trigger may too). An empty draw pile makes the Rend its only
 * card; a later reveal that empties the pile reshuffles every card, the added Rends included.
 */
export const addBossRend = (state: BattleState, rend: Partial<RoundCard> = {}): BattleState => {
  const s = structuredClone(state);
  if (s.node === "closed") throw new Error("A closed battle takes no boss phase.");
  pushRend(s, rend);
  return s;
};

/**
 * DEC-567, DEC-658: checked after every wound change. The boss fires each line the count is at or
 * below, once and in order, a blow to 0 included. `phases` only ever rises, so no regrowth fires one
 * again.
 */
const firePhases = (s: BattleState): void => {
  if (!s.foe.boss) return;
  const { phaseLines } = s.tuning.warden;
  while (s.phases < bossPhasesDue(phaseLines, s.foe.boss.start, s.foe.wounds)) pushRend(s);
};

/** Every cut to the foe's wounds. */
const cutFoe = (s: BattleState, amount: number): void => {
  if (amount === 0) return;
  s.foe.wounds = Math.max(0, s.foe.wounds - amount);
  firePhases(s);
};

/** DEC-557: Howl. A boss never regrows past the count they started with. */
const regrowFoe = (s: BattleState): number => {
  const most = s.foe.boss?.start ?? Number.POSITIVE_INFINITY;
  const regrown = Math.max(0, Math.min(s.tuning.warden.howlRegrow, most - s.foe.wounds));
  s.foe.wounds += regrown;
  note(s, "foe.regrow", { amount: regrown, wounds: s.foe.wounds });
  firePhases(s);
  return regrown;
};

const cardHit = (s: BattleState, card: RoundCard): number => {
  if (card.hit !== null) return card.hit;
  if (card.effect === "sweep") return sweepHit(s.foe.level);
  const base = card.rend ? 2 * s.foe.level : s.foe.level;
  // DEC-559: a trait card's hit is the Claw's, changed by its trait.
  return traitHit(card.trait, base, s.tuning.traitExtraHitPoints);
};

/** DEC-559: the trait effects that reach past the hit, by trait. */
const TRAIT_EFFECT: Record<string, "skull" | "building-skull" | "gold"> = {
  Magic: "skull",
  Humanoid: "building-skull",
  Undead: "gold",
};

/**
 * DEC-559: once for a landed trait card, never on its own. The hit itself (Melee, Stealth, Beast) is
 * already in `cardHit`. A card that struck nobody (a Guard cannot stop an effect) never gets here.
 */
const landTrait = (s: BattleState, card: RoundCard, ports: BattlePorts): void => {
  const effect = card.trait ? TRAIT_EFFECT[card.trait] : undefined;
  if (!card.trait || !effect) return;
  const base = { card: card.id, trait: card.trait, effect };
  if (effect === "gold") {
    const amount = s.foe.level;
    const took = ports.loseGold?.(amount);
    note(s, "round.trait", { ...base, amount, took: took ?? null, applied: took !== undefined });
    return;
  }
  const dropped = ports.dropSkull?.(effect === "skull" ? "magic" : "humanoid");
  if (dropped?.lost) s.gameLost = true;
  note(s, "round.trait", {
    ...base,
    spaceId: dropped?.spaceId ?? null,
    lost: dropped?.lost ?? false,
    applied: dropped !== undefined,
  });
};

/** What a revealed card is, for the screens before anyone picks (DEC-979). Never draws or rolls. */
export type CardReveal = {
  id: string;
  name: string;
  kind: "claw" | "sweep" | "howl" | "rend" | "falter" | "trait";
  trait: string | null;
  /** Hit points it takes off each hero it strikes, before a guard's cut; 0 when it strikes nobody. */
  hit: number;
  strikes: "one" | "all" | "none";
  /** Wounds the foe regrows when it lands (Howl), else null. */
  regrow: number | null;
  /** What a landed trait card does besides the hit, else null. */
  consequence: { kind: "skull" | "building-skull" | "gold"; amount?: number } | null;
};

const revealKind = (card: RoundCard): CardReveal["kind"] => {
  if (card.trait) return "trait";
  if (card.effect) return card.effect;
  return card.rend ? "rend" : "claw";
};

/** The card face-up this round, as data, or null before any card is revealed (DEC-649, DEC-979). */
export const revealedCard = (s: BattleState): CardReveal | null => {
  if (s.node !== "actions" && s.node !== "closed") return null;
  const id = s.deckPos > 0 ? s.deck[s.deckPos - 1] : undefined;
  const card = s.cards.find((c) => c.id === id);
  if (!card) return null;
  const quiet = card.effect === "howl" || card.effect === "falter";
  const effect = card.trait ? TRAIT_EFFECT[card.trait] : undefined;
  return {
    id: card.id,
    name: card.name,
    kind: revealKind(card),
    trait: card.trait ?? null,
    hit: quiet ? 0 : foeHit(s, card),
    strikes: quiet ? "none" : card.effect === "sweep" ? "all" : "one",
    regrow: card.effect === "howl" ? s.tuning.warden.howlRegrow : null,
    consequence: effect
      ? effect === "gold"
        ? { kind: effect, amount: s.foe.level }
        : { kind: effect }
      : null,
  };
};

/** DEC-688: every hit the foe lands, the boss's Crushing blow included, before any guard's cut. */
const foeHit = (s: BattleState, card: RoundCard): number => {
  if (!s.foe.boss) return cardHit(s, card);
  const { crushingHitPoints, crushingPerPhase } = s.tuning.warden;
  return cardHit(s, card) + crushingBlow(crushingHitPoints, crushingPerPhase, s.phases);
};

type HeroHit = { heroId: string; amount: number };
type Landing = { hits: HeroHit[]; regrown: number | null };

/**
 * One round card landing. Howl regrows and hits nobody. A guard takes one guarded hit for the party
 * (DEC-319, DEC-556). Otherwise Sweep hits everyone standing, and any other card one hero.
 */
const landCard = (
  s: BattleState,
  card: RoundCard,
  guard: BattleHero | null,
  target: () => BattleHero,
): Landing => {
  if (card.effect === "howl") return { hits: [], regrown: regrowFoe(s) };
  // DEC-557: Falter is the foe's weak card. Nobody is struck, a guard included, and nothing follows.
  if (card.effect === "falter") return { hits: [], regrown: null };
  const normal = foeHit(s, card);
  if (guard) return { hits: [{ heroId: guard.id, amount: guardedHit(s, normal) }], regrown: null };
  const struck = card.effect === "sweep" ? standing(s) : [target()];
  return { hits: struck.map((h) => ({ heroId: h.id, amount: normal })), regrown: null };
};

const applyHits = (s: BattleState, hits: HeroHit[], ports: BattlePorts): void => {
  for (const row of hits) hit(s, heroById(s, row.heroId), row.amount, ports);
};

const corrupt = (s: BattleState, hero: BattleHero, ports: BattlePorts): void => {
  if (ports.corrupt) {
    const gained = ports.corrupt(hero.id);
    hero.corruptions = gained.count;
    if (gained.lost) s.gameLost = true;
    return;
  }
  hero.corruptions += 1;
  if (hero.corruptions >= CORRUPTION_LOSS_LIMIT) s.gameLost = true;
};

/** MEC-024 .14, DEC-119: hit points off; at 0 a corruption and the hero sits out the battle. */
const hit = (s: BattleState, hero: BattleHero, amount: number, ports: BattlePorts): void => {
  if (hero.out) return;
  hero.hp = Math.max(0, hero.hp - amount);
  note(s, "hero.hit", { heroId: hero.id, amount, hp: hero.hp });
  if (hero.hp === 0) {
    hero.out = true;
    corrupt(s, hero, ports);
    note(s, "hero.fall", { heroId: hero.id, corruptions: hero.corruptions });
  }
};

type Gate = "game-lost" | "won" | "fallen" | null;

/** DEC-907: game loss, then the foe gone, then every hero fallen. */
const gate = (s: BattleState, ports: BattlePorts): Gate => {
  if (s.gameLost || ports.gameLost?.() === true) {
    s.gameLost = true;
    return "game-lost";
  }
  if (s.foe.wounds <= 0) return "won";
  if (standing(s).length === 0) return "fallen";
  return null;
};

/** MEC-038 .17 to .26, once. A fallen hero returns at 1 hit point (DEC-119). */
const close = (s: BattleState, kind: ResultKind): void => {
  if (s.result) return;
  for (const h of s.heroes) if (h.out) h.hp = 1;
  const t = s.tuning;
  const won = kind === "won";
  const standingFoe = kind === "retreated" || kind === "fallen";
  // DEC-555: 1 in 3, seeded; a lethal foe never steps. A test script may force the roll.
  const rolled =
    s.script.stepUp ?? eventRng(`${s.seed}:step-up`, 0).int(1, t.stepUp.d) <= t.stepUp.n;
  // DEC-567: the Tower's adversary never steps up.
  const stepUp = standingFoe && !s.foe.boss && stepFoe(s.foe.level, rolled).stepped;
  s.result = {
    kind,
    foeWounds: s.foe.wounds,
    foeLevel: s.foe.level,
    reward: won
      ? { gold: rewardGold(t, s.foe.level, s.foe.disaster), cardLevel: s.foe.level }
      : null,
    goldLoss: kind === "fallen" ? fallGoldLoss(t, s.foe.level) : 0,
    roomCleared: won && s.tombRoom,
    stepUp,
  };
  s.node = "closed";
  note(s, "battle.close", { kind });
};

const settle = (s: BattleState, ports: BattlePorts): boolean => {
  const verdict = gate(s, ports);
  if (!verdict) return false;
  close(s, verdict);
  return true;
};

const applyAbility = (s: BattleState, ports: BattlePorts): void => {
  const ability = s.foe.startAbility;
  if (!ability) return;
  const hits: { heroId: string; amount: number }[] = [];
  if (ability.kind === "ambush") {
    const target = pickTarget(s, standing(s));
    hits.push({ heroId: target.id, amount: s.foe.level });
  } else {
    for (const h of standing(s)) hits.push({ heroId: h.id, amount: ability.amount ?? 1 });
  }
  note(s, "battle.abilities", { name: ability.name, hits });
  for (const row of hits) hit(s, heroById(s, row.heroId), row.amount, ports);
};

/** The stance of a genuine Tomb entry, applied here and nowhere else (MEC-038 .37 to .39). */
const applyStance = (s: BattleState, ports: BattlePorts): void => {
  if (s.stance === "bold") {
    cutFoe(s, 1);
    note(s, "battle.stance", { stance: "bold", cut: 1 });
  } else if (s.stance === "on-guard") {
    const card = drawCard(s);
    const { hits } = landCard(s, card, null, () => pickTarget(s, standing(s)));
    note(s, "battle.stance", {
      stance: "on-guard",
      card: card.id,
      heroId: hits[0]?.heroId ?? null,
      amount: hits[0]?.amount ?? 0,
    });
    applyHits(s, hits, ports);
    if (hits.length > 0) landTrait(s, card, ports);
  } else {
    note(s, "battle.stance", { stance: "none" });
  }
  s.stanceApplied = true;
};

/** DEC-680: the standing guard asked to cover a retreat: more hit points first, a tie the first in seat order. */
const retreatGuardOf = (s: BattleState): BattleHero | undefined => {
  let best: BattleHero | undefined;
  for (const h of standing(s)) {
    if (h.canGuard && (!best || h.hp > best.hp)) best = h;
  }
  return best;
};

/** MEC-038's last attack. `coveredBy` is the guard who covers it: a guarded hit on them (DEC-680, DEC-556). */
const retreat = (s: BattleState, ports: BattlePorts, coveredBy: string | null = null): void => {
  const card = drawCard(s);
  const guard = coveredBy ? heroById(s, coveredBy) : null;
  const { hits } = landCard(s, card, guard, () => pickTarget(s, standing(s)));
  // One row for each hero struck; a Howl strikes nobody.
  for (const row of hits) {
    note(s, "battle.last-attack", { card: card.id, ...row, guarded: guard !== null });
  }
  applyHits(s, hits, ports);
  if (hits.length > 0) landTrait(s, card, ports);
  const verdict = gate(s, ports);
  // A retreat that fells everyone is a fall (DEC-671); the foe is never gone here.
  close(s, verdict === "game-lost" ? "game-lost" : verdict === "fallen" ? "fallen" : "retreated");
};

const roll = (s: BattleState, strength: number): boolean => {
  const scripted = s.script.rolls.shift();
  if (scripted !== undefined) return scripted;
  const odds = roundOdds(s.tuning, strength, s.foe.level, standing(s).length);
  return eventRng(`${s.seed}:roll`, s.rollSeq++).chance(odds);
};

/** DEC-553, DEC-941: the standing hero with the highest fight number takes 1; a tie is a seeded pick. */
const spines = (s: BattleState, ports: BattlePorts): void => {
  const alive = standing(s);
  if (alive.length === 0) return;
  const top = Math.max(...alive.map((h) => h.fight));
  const tied = alive.filter((h) => h.fight === top);
  const target = tied.length === 1 ? (tied[0] as BattleHero) : rand(s).pick(tied);
  note(s, "round.spines", { heroId: target.id, amount: 1, tied: tied.length });
  hit(s, target, 1, ports);
};

/** DEC-556: with two guards the one with more hit points takes the hit; a tie is the first in seat order. */
const guardOf = (s: BattleState): BattleHero | undefined => {
  let best: BattleHero | undefined;
  for (const h of standing(s)) {
    if (s.picks[h.id]?.kind !== "guard") continue;
    if (!best || h.hp > best.hp) best = h;
  }
  return best;
};

/** DEC-556: a guarded hit is a seeded quarter to half of the normal hit, rounded up, at least 1. */
const guardedHit = (s: BattleState, normal: number): number => {
  const half = rand(s).int(0, 1) === 1;
  return Math.max(1, Math.ceil(normal / (half ? 2 : 4)));
};

const resolveRound = (s: BattleState, ports: BattlePorts): void => {
  note(s, "round.actions", { round: s.round, picks: structuredClone(s.picks) });
  // .8: spells cut first, flat cuts before any halving (DEC-655).
  let cuts: { heroId: string; spell: SpellId; cut: number }[] = [];
  for (const h of standing(s)) {
    const action = s.picks[h.id];
    if (action?.kind !== "spell") continue;
    h.usedSpells.push(action.spell);
    cuts.push({ heroId: h.id, spell: action.spell, cut: s.tuning.spellCut[action.spell] });
  }
  // DEC-908: (1) the Ward cancels the weakest spell once; the cancelled spell is cast and spent.
  // An equal cut cancels the first in seat order (the heroes' order), never by tap.
  let cancelled: { heroId: string; spell: SpellId; cut: number } | null = null;
  if (s.foe.ward && !s.foe.wardUsed && cuts.length > 0) {
    const weakest = Math.min(...cuts.map((c) => c.cut));
    cancelled = cuts.find((c) => c.cut === weakest) ?? null;
    s.foe.wardUsed = true;
    cuts = cuts.filter((c) => c !== cancelled);
  }
  // (2) the surviving flat cuts, then (3) any halving, rounded down (DEC-655, DEC-553).
  if (s.foe.colossus) cuts = cuts.map((c) => ({ ...c, cut: Math.floor(c.cut / 2) }));
  const total = cuts.reduce((sum, c) => sum + c.cut, 0);
  note(s, "round.spells", { cuts, total, cancelled });
  cutFoe(s, total);
  // DEC-484: a spent card takes effect at once and leaves the hand, whatever the round does next.
  let wild = 0;
  const spent: Record<string, string[]> = {};
  for (const h of standing(s)) {
    const action = s.picks[h.id];
    if (action?.kind !== "spend") continue;
    const card = h.spendable?.find((row) => row.id === action.item);
    if (!card) throw new Error(`${h.id} does not hold ${action.item}.`);
    h.spendable = (h.spendable ?? []).filter((row) => row !== card);
    wild += card.wild;
    spent[h.id] = [card.id];
    note(s, "item.spent", { heroId: h.id, item: card.id, wild: card.wild });
  }
  // .36, DEC-643: a foe the spells felled ends the round: no Strike, roll or card lands.
  if (settle(s, ports)) return;
  const attackers = standing(s).filter((h) => s.picks[h.id]?.kind === "attack");
  // DEC-466: a Cursed hero's strength counts at most 4 Advantages; the record names which ones (EV-06).
  const counted: Record<string, string[]> = { ...spent };
  const ignored: Record<string, string[]> = {};
  // A spender adds no fight number; the card's Wild counts like a Scroll's (DEC-461, DEC-484).
  let strength = wild;
  for (const h of attackers) {
    const one = roundStrength(h);
    strength += one.strength;
    if (one.counted.length > 0) counted[h.id] = one.counted.map((a) => a.id);
    if (one.ignored.length > 0) ignored[h.id] = one.ignored.map((a) => a.id);
  }
  const won = roll(s, strength);
  const card = s.cards.find((c) => c.id === s.deck[s.deckPos - 1]);
  note(s, "round.card", { round: s.round, card: card?.id ?? null, lands: !won });
  if (won) {
    const cut = wonRoundCut(s.tuning, strength);
    note(s, "round.result", { round: s.round, won: true, strength, cut, counted, ignored });
    cutFoe(s, cut);
    // DEC-907: the cut comes first. A foe the cut leaves gone is won at once and Spines never fires.
    if (settle(s, ports)) return;
    if (s.foe.wonRoundAbility === "spines") spines(s, ports);
  } else {
    if (!card) throw new Error(`Round ${s.round} has no revealed card to land.`);
    const guard = guardOf(s) ?? null;
    const { hits, regrown } = landCard(s, card, guard, () => pickTarget(s, standing(s)));
    note(s, "round.result", {
      round: s.round,
      won: false,
      strength,
      counted,
      ignored,
      heroId: hits[0]?.heroId ?? null,
      amount: hits[0]?.amount ?? 0,
      hits,
      regrown,
      guarded: Boolean(guard) && hits.length > 0,
    });
    applyHits(s, hits, ports);
    if (hits.length > 0) landTrait(s, card, ports);
  }
  if (settle(s, ports)) return;
  toChoice(s);
};

/** MEC-038 .28: a round begins: the seeded card is revealed before the picks (rulings 2026-11-28). */
const beginRound = (s: BattleState): void => {
  s.round += 1;
  s.picks = {};
  s.silence = { elapsed: 0, paused: false };
  const card = drawCard(s);
  note(s, "round.reveal", { round: s.round, card: card.id });
  s.node = "actions";
};

/**
 * Fight or Retreat is next. With no Retreat to offer (no move left, DEC-313) the group has nothing
 * to choose, so the round opens on the action picks at once (C4/10 EV-22).
 */
const toChoice = (s: BattleState): void => {
  s.node = "choice";
  s.choice = null;
  if (s.canRetreat) return;
  s.choice = "fight";
  note(s, "round.choice", { round: s.round + 1, choice: "fight", by: "auto" });
  beginRound(s);
};

/** Runs every node that needs no press, stopping at the next prompt or the close. */
const advance = (s: BattleState, ports: BattlePorts): void => {
  if (s.node === "entry") {
    if (!s.horn) {
      s.horn = true;
      s.effects.push({ kind: "cue", cue: "battle-horn" });
      note(s, "battle.horn");
    }
    if (!s.stanceApplied) applyStance(s, ports);
    if (settle(s, ports)) return;
    if (!s.abilitiesApplied) {
      s.abilitiesApplied = true;
      applyAbility(s, ports);
    }
    if (settle(s, ports)) return;
    toChoice(s);
  }
  if (s.node === "actions" && waitingFor(s).length === 0) resolveRound(s, ports);
};

export const waitingFor = (s: BattleState): string[] =>
  s.node === "actions"
    ? standing(s)
        .filter((h) => !s.picks[h.id])
        .map((h) => h.id)
    : [];

export const startBattle = (config: BattleConfig, ports: BattlePorts = {}): BattleState => {
  if (config.heroes.length === 0) throw new Error("A battle needs at least one hero.");
  if (config.foe.cards.length === 0) throw new Error("A foe needs round cards.");
  const heroes: BattleHero[] = config.heroes.map((h) => ({
    ...h,
    spells: [...(h.spells ?? [])],
    usedSpells: [...(h.usedSpells ?? [])],
    spendable: [...(h.spendable ?? [])],
    corruptions: h.corruptions ?? 0,
    out: h.hp <= 0,
  }));
  const boss = config.foe.boss;
  const full = foeWounds(config.tuning, boss?.countLevel ?? config.foe.level, heroes.length);
  // DEC-567: the Rends of the phases a retreat left him in are in the deck from the first shuffle.
  const kept = Array.from({ length: boss?.phases ?? 0 }, (_, i) => phaseRend(i + 1));
  const s: BattleState = {
    v: 1,
    seed: config.seed,
    tuning: structuredClone(config.tuning),
    foe: {
      id: config.foe.id,
      level: config.foe.level,
      wounds: config.foe.wounds ?? full,
      startAbility: config.foe.startAbility ?? null,
      wonRoundAbility: config.foe.wonRoundAbility ?? null,
      ward: config.foe.ward ?? false,
      wardUsed: false,
      colossus: config.foe.colossus ?? false,
      disaster: config.foe.disaster ?? false,
      ...(boss ? { boss: { start: boss.start ?? full } } : {}),
    },
    cards: [...structuredClone(config.foe.cards), ...kept],
    heroes,
    stance: config.stance ?? "none",
    canRetreat: config.canRetreat ?? true,
    tombRoom: config.tombRoom ?? false,
    script: {
      rolls: [...(config.script?.rolls ?? [])],
      targets: [...(config.script?.targets ?? [])],
      cardOrder: [...(config.script?.cardOrder ?? [])],
      ...(config.script?.stepUp === undefined ? {} : { stepUp: config.script.stepUp }),
    },
    node: "entry",
    horn: false,
    stanceApplied: false,
    abilitiesApplied: false,
    gameLost: false,
    round: 0,
    choice: null,
    picks: {},
    deck: [],
    deckPos: 0,
    cycle: 0,
    phases: kept.length,
    rollSeq: 0,
    randSeq: 0,
    silence: { elapsed: 0, paused: false },
    log: [],
    effects: [{ kind: "loop-trace", v: 1, loopId: BATTLE_LOOP_ID, phase: "enter" }],
    result: null,
  };
  if (boss?.deck) {
    // DEC-567: a return meets the deck as the retreat left it, never a fresh shuffle.
    const unknown = boss.deck.order.filter((id) => !s.cards.some((c) => c.id === id));
    if (unknown.length > 0) {
      throw new Error(`The kept deck names cards the foe does not have: ${unknown.join(", ")}.`);
    }
    s.deck = [...boss.deck.order];
    s.deckPos = boss.deck.pos;
    s.cycle = boss.deck.cycle;
  } else {
    const first = shuffled(s);
    const named = s.script.cardOrder.filter((id) => s.cards.some((c) => c.id === id));
    s.deck = [...named, ...first.filter((id) => !named.includes(id))];
  }
  advance(s, ports);
  return s;
};

/** .3 and .4: the group answers together; the first press from any iPad decides (DEC-019). */
export const choose = (
  state: BattleState,
  deviceId: string,
  choice: "fight" | "retreat",
  ports: BattlePorts = {},
): BattleState => {
  const s = structuredClone(state);
  knownDevice(s, deviceId);
  if (s.node !== "choice") return s;
  // DEC-313: with no move left Retreat is never offered, so a stale press for it changes nothing.
  if (choice === "retreat" && !s.canRetreat) return state;
  s.choice = choice;
  note(s, "round.choice", { round: s.round + 1, choice, by: deviceId });
  if (choice === "retreat") {
    // DEC-680: a standing guard is asked whether they cover the last attack, before the result.
    const guard = retreatGuardOf(s);
    if (guard) {
      s.node = "retreat-guard";
      s.retreatGuard = guard.id;
      return s;
    }
    retreat(s, ports);
    return s;
  }
  beginRound(s);
  return s;
};

/** DEC-680: the asked guard covers the last attack or does not; the first answer stands. */
export const coverRetreat = (
  state: BattleState,
  heroId: string,
  cover: boolean,
  ports: BattlePorts = {},
): BattleState => {
  if (state.node !== "retreat-guard" || state.retreatGuard !== heroId) return state;
  const s = structuredClone(state);
  note(s, "round.cover", { heroId, cover });
  s.retreatGuard = null;
  retreat(s, ports, cover ? heroId : null);
  return s;
};

const legal = (hero: BattleHero, action: Action): void => {
  if (action.kind === "spend" && !hero.spendable?.some((row) => row.id === action.item)) {
    throw new Error(`${hero.id} cannot spend ${action.item}.`);
  }
  if (action.kind === "guard" && !hero.canGuard) {
    throw new Error(`${hero.id} has no guard virtue.`);
  }
  if (action.kind === "spell") {
    if (!hero.spells.includes(action.spell))
      throw new Error(`${hero.id} cannot cast ${action.spell}.`);
    if (ONCE_SPELLS.includes(action.spell) && hero.usedSpells.includes(action.spell)) {
      throw new Error(`${action.spell} is once a battle and ${hero.id} has used it.`);
    }
  }
};

/** .6 and .7: a hero's own pick. The first pick stands (a later one, or a "Pick for", changes nothing). */
export const pick = (
  state: BattleState,
  heroId: string,
  action: Action,
  ports: BattlePorts = {},
): BattleState => {
  const s = structuredClone(state);
  const hero = heroById(s, heroId);
  if (s.node !== "actions" || hero.out || s.picks[hero.id]) return s;
  legal(hero, action);
  s.picks[hero.id] = action;
  advance(s, ports);
  return s;
};

/** Q-C4-18: a hero may change a pick until the last present hero has picked (then the round runs). */
export const changePick = (state: BattleState, heroId: string): BattleState => {
  const s = structuredClone(state);
  const hero = heroById(s, heroId);
  if (s.node !== "actions" || hero.out || !s.picks[hero.id]) return state;
  delete s.picks[hero.id];
  note(s, "round.change-pick", { heroId: hero.id });
  return s;
};

/**
 * The iPads of the acting group that show "Pick for <hero>": every one but the silent hero's own
 * (the sat-out heroes' iPads included). When there is no other iPad (a solo hero, or a whole
 * group on the silent hero's one iPad) the list is empty and the offer shows on the Story board
 * instead (DEC-928, DEC-954, Bob 2026-11-27 D1).
 */
const shownOnFor = (s: BattleState, heroId: string): string[] => {
  const own = new Set(s.heroes.filter((h) => h.id === heroId).map((h) => h.deviceId));
  return [...new Set(s.heroes.filter((h) => !own.has(h.deviceId)).map((h) => h.deviceId))];
};

/** PT-20: the iPads that may press "Pick for <hero>" once a seat has been silent long enough. */
export const offers = (s: BattleState): PickForOffer[] => {
  if (s.node !== "actions" || s.silence.elapsed < s.tuning.silentSeatSeconds) return [];
  return waitingFor(s).map((heroId) => ({
    kind: "pick-for",
    heroId,
    shownOn: shownOnFor(s, heroId),
  }));
};

/** Guard if the hero can Guard, otherwise a normal attack (PT-20, DEC-129). First press wins. */
export const pickFor = (
  state: BattleState,
  press: { deviceId: string; heroId: string },
  ports: BattlePorts = {},
): BattleState => {
  const offer = offers(state).find((o) => o.heroId === press.heroId);
  if (!offer?.shownOn.includes(press.deviceId)) return state;
  const s = structuredClone(state);
  const hero = heroById(s, press.heroId);
  const action: Action = hero.canGuard ? { kind: "guard" } : { kind: "attack" };
  s.picks[hero.id] = action;
  note(s, "round.pick-for", { by: press.deviceId, heroId: hero.id, action: action.kind });
  advance(s, ports);
  return s;
};

/** The host's clock: seconds since its last call. Only an open, unpaused action step counts. */
export const tick = (state: BattleState, seconds: number): BattleState => {
  if (!(seconds >= 0)) throw new Error("A tick is zero seconds or more.");
  const s = structuredClone(state);
  if (s.node === "actions" && !s.silence.paused) s.silence.elapsed += seconds;
  return s;
};

/** DEC-154: a dropped iPad or a pause stops the silence clock. */
export const pauseClock = (state: BattleState): BattleState => {
  const s = structuredClone(state);
  s.silence.paused = true;
  return s;
};

export const resumeClock = (state: BattleState): BattleState => {
  const s = structuredClone(state);
  s.silence.paused = false;
  return s;
};

export const saveBattle = (state: BattleState): string => JSON.stringify(state);

/** DEC-675: resume at the saved node. The silence clock restarts at 0 (Bob, 2026-11-14). */
export const continueBattle = (saved: string, ports: BattlePorts = {}): BattleState => {
  let raw: unknown;
  try {
    raw = JSON.parse(saved);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`The saved battle is not usable: ${message}`);
  }
  const s = raw as BattleState;
  if (s?.v !== 1 || !["entry", "choice", "actions", "retreat-guard", "closed"].includes(s.node)) {
    throw new Error("The saved battle is not usable.");
  }
  s.silence = { elapsed: 0, paused: false };
  s.phases ??= 0;
  advance(s, ports);
  return s;
};
