import type { BattleBeatKind, BattleScene } from "../../../protocols/v2/views.ts";
import { AUTO_ADVANCE_MS } from "../../../protocols/v2/views.ts";
import type { LoopDefinition, LoopFrame } from "../../loop/types.ts";
import { battleTuningFrom, foeWounds } from "../../rules/battle/index.ts";
import type { GoldMap, RewardCard } from "../../rules/battle/reward.ts";
import { type Advantage, roundStrength } from "../../rules/battle/strength.ts";
import { CURSED_ADVANTAGE_LIMIT, countedAdvantages } from "../../rules/corruption/cursed.ts";
import { itemName } from "../../rules/items/index.ts";
import { poolSides, seatOrder } from "../../rules/purse/index.ts";
import { GUARD_VIRTUE } from "../../rules/virtues/index.ts";
import { questItemName } from "../../views/questItems.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, peekClock, setHeroSheet } from "../day/clock.ts";
import { CORRUPTION_LOSS_LIMIT } from "../day/rules.ts";
import { BOSS_LINES, bossBeatLine, packedLine } from "../game/boardLines.ts";
import { ensureQuests, tallyBattle, tryQuests } from "../quest/store.ts";
import { recordOffer, requestTowerCommand, shellState } from "../session/shellRef.ts";
import { DEFAULT_TOWER_VOLUME } from "../session/sound.ts";
import { type BattleClose, type BattleContext, closeBattle, DAY_CLOSE_CONTEXT } from "./close.ts";
import { foeEntry, foeInput, GUARDIAN_NAMES, WARDEN, wardenInput } from "./foes.ts";
import {
  type Action,
  BATTLE_LOOP_ID,
  type BattleHero,
  type BattleHeroInput,
  type BattleState,
  type BossKept,
  changePick,
  choose,
  coverRetreat,
  deckPiles,
  offers,
  pauseClock,
  pick,
  pickFor,
  resumeClock,
  revealedCard,
  type SpellId,
  type SpendCard,
  startBattle,
  tick,
  waitingFor,
} from "./loop.ts";
import { playPorts } from "./ports.ts";

/*
 * The battle as a play loop (C4 / 02, 09, 10): the standalone engine level of `loop.ts` run inside a
 * game. One frame holds the plain `BattleState`, so a Continue restores the same round, wounds, deck
 * position and picks (DEC-675). The loop offers one press per button; the shell's press goes to
 * `handleBattlePress`. Result beats (a round's, the victory) have no Next: each is a wait the host
 * runs (4 s, or the narration's end) and ends with `wait-end`, the same door the building result uses.
 * The engine holds no clock: the silent seat's 30 s is a host timer that sends `battle-silent`.
 */

export const BATTLE_ACTION = "battle";

export type { BattleContext };

/**
 * SND-037 Battle Start, the horn; SND-038 Battle Victory (CUE-010). The hit is a light sequence with
 * no sound: LSQ-005 Angry Strobe 01 (DEC-616), by its name in `TOWER_LIGHT_SEQUENCES`.
 */
export const BATTLE_HORN_SOUND_INDEX = 37;
export const BATTLE_VICTORY_SOUND_INDEX = 38;
export const BATTLE_HIT_LIGHT_SEQUENCE = "angryStrobe01";
/**
 * C5/08, DEC-567, DEC-616: the Tower's adversary's shows. Arrival is the horn, then LSQ-020 Whole
 * Tower Breathing; each phase change is the foe event sound (SND-065) with a flare, one command.
 */
export const BOSS_ARRIVAL_LIGHT_SEQUENCE = "wholeTowerBreathing";
export const BOSS_PHASE_LIGHT_SEQUENCE = "flareThenFlicker";
export const BOSS_PHASE_SOUND_INDEX = 65;

export type BattleBeat = {
  kind: BattleBeatKind;
  round: number;
  heroId: string | null;
  cut: number | null;
  hit: number | null;
  /** A Sweep that struck more than one hero: each one's hit. */
  swept?: { heroId: string; hit: number }[];
  /** A Howl landed: the wounds the foe regrew, in place of a hit. */
  regrown?: number;
  /** The Tower's adversary: the phase his painting shows on this beat (C5/08). */
  phase?: number;
  /**
   * A "boss-phase" beat on screen: the tower plays the show when one is linked, else the board does.
   * Unset while the beat is still queued.
   */
  show?: "tower" | "board";
  /** The adversary's tower cue for this beat has had its turn: a restart never plays it again. */
  cued?: boolean;
  wait: BattleWait;
  waitDone: boolean;
  /** The reward Reveal with a card to give: it waits for the Give to press, not its wait (C4/11 EV-12). */
  waitsForPick?: boolean;
};

/** What the close gave and took (C4/03), kept on the frame so a Continue shows it and applies nothing. */
export type BattleEnd = {
  kind: "won" | "retreated" | "fallen";
  gold: number;
  card: RewardCard | null;
  takenBy: string | null;
  lost: number;
  lastHit: number | null;
  moveSpent: boolean;
  fallen: string[];
  foeLevel: { from: number; to: number } | null;
  /** The present heroes who share the reward and the loss, seat order, and their gold after. */
  heroes: string[];
  purse: GoldMap;
};

export type BattleWait = { id: string; maxMs: number; lineId: string | null };

export type BattleLocal = {
  groupId: string;
  battle: BattleState;
  /** The battle's foe, for the board (DEC-579). */
  foeName: string;
  /** The foe's wounds at the start, for the strength bar (DEC-563). */
  foeStart: number;
  traits: string[];
  /** Where the battle was entered. Absent (an event, or an older save): the free day-close retreat. */
  context?: BattleContext;
  /** A plain scene's battle: its standing foe stays with the quest (DEC-685). */
  quest?: boolean;
  /** The foe already stepped up before this battle (DEC-555): it stays stepped when left again. */
  steppedUp?: boolean;
  /** The level whose foe this is: a Tomb's guardian is its quest's foe one level up (DEC-608). */
  foeAs?: number;
  /** The Tomb quest whose guardian this is, so the board can show the pack's painting of it. */
  guardianOf?: string;
  /** A Tower room's battle: it hands the spells cast back to the visit (DEC-657). */
  tower?: boolean;
  /** Log rows already turned into beats. */
  seen: number;
  /** The result beats still to show, the first one now. No press moves one on. */
  beats: BattleBeat[];
  serial: number;
  /** The close's reward and loss were written, once, when the battle closed (C4/03 EV-14). */
  applied: boolean;
  /** The close's summary for the board, set with `applied`. Absent on a save from before C4/03. */
  end?: BattleEnd | null;
  done: boolean;
  /** The round whose picks the board last showed counted, for Cursed's dimmed row (Q-C4-05). */
  last: { round: number; heroes: { heroId: string; counted: string[]; dimmed: string[] }[] } | null;
  refusal?: string | null;
  /** TEST ONLY: the item id a win draws as its card (`~test-battle:` `card=`); 1.0 draws none. */
  testCard?: string | null;
};

export type BattleDone = {
  groupId: string;
  kind: "won" | "retreated" | "fallen" | "game-lost";
  /**
   * The foe a retreat or a fall left, step-up included, with its count; for a quest or a Tower room
   * to keep. The Tower's adversary also leaves their starting count, phases and deck (DEC-567).
   */
  foe?: { level: number; wounds: number; boss?: Required<BossKept> };
  /** A Tomb or Tower room's battle: the spells each hero has now cast this visit (DEC-652). */
  usedSpells?: Record<string, SpellId[]>;
  /** A retreat spent one of the caller's moves (DEC-313, DEC-687): the caller takes it. */
  moveSpent?: boolean;
};

/** Words for a press the battle could not take; the shell logs them and tells the iPad. */
const REFUSED = "That press does not fit what the battle is asking.";

const SPELL_LABEL: Record<SpellId, string> = {
  magic_missile: "Magic Missile",
  lightning: "Lightning",
  fireball: "Fireball",
};

const ALL_SPELLS: SpellId[] = ["lightning", "fireball", "magic_missile"];

/** The hero's spells, read from the ability names on the card (Lightning, Fireball, Magic Missile). */
const spellsOf = (ability: string | undefined): SpellId[] =>
  ALL_SPELLS.filter((id) => (ability ?? "").toLowerCase().includes(SPELL_LABEL[id].toLowerCase()));

const heroCardOf = (heroId: string) => {
  for (const story of shellState().stories) {
    const hero = story.heroes.find((row) => row.id === heroId);
    if (hero) return hero;
  }
  return null;
};

export const battleHeroName = (heroId: string): string => heroCardOf(heroId)?.name ?? heroId;

/** The base tuning the story gave the game, or an error that names the missing piece. */
const battleTuning = (play: PlayState) => battleTuningFrom(play.content.tuning);

const hpOf = (play: PlayState, heroId: string): { hp: number; max: number } => {
  const hp = heroSheet(ensureClock(play), heroId).hp;
  if (!hp) {
    throw new Error(
      `The battle needs ${battleHeroName(heroId)}'s hit points, which the game does not know.`,
    );
  }
  return hp;
};

/** What the held story items add to this battle: a card to spend, or a standing bonus. */
const itemBonusesOf = (
  play: PlayState,
  heroId: string,
  fight: { foeId: string; allowSpend: boolean },
): { spendable: SpendCard[]; passive: Advantage[] } => {
  const spendable: SpendCard[] = [];
  const passive: Advantage[] = [];
  const store = tryQuests(play);
  for (const id of store?.items[heroId] ?? []) {
    const bonus = store?.itemBonuses?.[id];
    if (!bonus) continue;
    // DEC-461: a one-use card is spent only in a quest or a Tower room.
    if (bonus.use === "spend") {
      if (fight.allowSpend) spendable.push({ id, wild: bonus.wild });
    } else if (bonus.against === fight.foeId) {
      passive.push({ id, value: bonus.wild });
    }
  }
  return { spendable, passive };
};

const heroInput = (
  play: PlayState,
  heroId: string,
  against: { foeId: string; allowSpend: boolean },
): BattleHeroInput => {
  const sheet = heroSheet(ensureClock(play), heroId);
  const card = heroCardOf(heroId)?.card;
  const fight = card?.fight ?? null;
  if (fight === null) {
    throw new Error(
      `The battle needs ${battleHeroName(heroId)}'s fight number, which the card lacks.`,
    );
  }
  const hp = hpOf(play, heroId);
  const items = itemBonusesOf(play, heroId, against);
  return {
    spendable: items.spendable,
    id: heroId,
    deviceId: shellState().holdings[heroId] ?? "",
    fight,
    hp: hp.hp,
    max: hp.max,
    canGuard: (sheet.virtues ?? []).includes(GUARD_VIRTUE),
    spells: spellsOf(card?.ability),
    corruptions: sheet.corruptions,
    advantages: [...(sheet.advantages ?? []), ...items.passive],
    cursed: (sheet.named ?? []).includes("cursed"),
  };
};

const foeLevelOf = (play: PlayState): number => tryChapters(play)?.foeLevel ?? 1;

/**
 * The battle's seed is the game's, the day and the group, so a replay deals the same cards. A Tomb
 * holds several battles in one day, so its seed also names the battle.
 */
const battleSeed = (play: PlayState, groupId: string, tombFight?: string): string =>
  `${shellState().seed}:battle:${play.dayNumber}:${groupId}${tombFight ? `:tomb:${tombFight}` : ""}`;

/**
 * A battle cue to the tower. A sound goes out at the volume the table kept on Pick story, like the
 * start-of-day cue: the host refuses a `sound.play-stateful` with no volume.
 */
export const towerCueParams = (
  capabilityId: string,
  params: Record<string, unknown>,
  keptVolume: number | null,
): Record<string, unknown> =>
  capabilityId === "sound.play-stateful"
    ? { ...params, volume: keptVolume ?? DEFAULT_TOWER_VOLUME }
    : params;

/** A tower is linked and the table has not gone on without it. */
const towerPlays = (): boolean => {
  const shell = shellState();
  return shell.towerLinked && !shell.towerWithout;
};

const towerCue = (capabilityId: string, params: Record<string, unknown>): void => {
  const shell = shellState();
  if (!towerPlays()) return;
  requestTowerCommand(capabilityId, towerCueParams(capabilityId, params, shell.keptVolume));
};

/** Writes each hero's hit points back to the sheet, so the party panel and a Continue agree. */
const syncHeroes = (play: PlayState, battle: BattleState): void => {
  const clock = ensureClock(play);
  for (const hero of battle.heroes) {
    const sheet = heroSheet(clock, hero.id);
    setHeroSheet(play, hero.id, { ...sheet, hp: { hp: hero.hp, max: sheet.hp?.max ?? hero.max } });
  }
};

const beatWait = (local: BattleLocal, kind: BattleBeatKind): BattleWait => {
  const play = playState();
  return {
    id: `battle-${local.groupId}-${local.serial}`,
    maxMs: AUTO_ADVANCE_MS,
    // A beat with narration waits for its audio end, never for the 4 s (Q-C4-17, C4/09 EV-11,
    // C5/08 EV-09, EV-11). The Warden's phase beat and his fall speak his packed lines (#463); a
    // test seed's line stands in for any beat's.
    lineId:
      ensureClock(play).battleLine ??
      (local.battle.foe.boss ? bossBeatLine(play.content.narration, kind) : null),
  };
};

/** C4/11: the card goes into the hero's hand once, and the state log says so (EV-16). */
const giveCard = (play: PlayState, heroId: string, card: RewardCard): void => {
  const clock = ensureClock(play);
  const sheet = heroSheet(clock, heroId);
  setHeroSheet(play, heroId, { ...sheet, items: [...(sheet.items ?? []), card.id] });
  clock.events.push({ kind: "card.taken" });
};

/**
 * C4/03: the close written to the game, once (EV-14): the reward or the fall's loss on the present
 * heroes' sheets, a lone hero's card, and the foe a retreat or fall leaves standing. A game lost in
 * the battle writes nothing here: the game's own loss path owns it (DEC-676).
 */
const applyClose = (play: PlayState, local: BattleLocal): BattleLocal => {
  if (local.applied) return local;
  const s = local.battle;
  const result = s.result;
  if (!result || result.kind === "game-lost") return { ...local, applied: true, end: null };
  const clock = ensureClock(play);
  const group = groupById(play, local.groupId);
  // A hero with no gold figure shares from 0, never left out of the split (#675).
  const heroes = poolSides(play, local.groupId).present;
  const gold: GoldMap = Object.fromEntries(
    heroes.map((id) => [id, heroSheet(clock, id).gold ?? 0]),
  );
  const spaceId = group?.spaceId ?? "";
  const close: BattleClose = closeBattle(s, {
    // A battle from the event after a group's turn has no context: its moves are spent, so the
    // retreat is the free kind (DEC-670). A quest battle in a group's turn, a Tomb room and a
    // Tower room carry their real one (#675, #830, #459).
    ...(local.context ?? DAY_CLOSE_CONTEXT),
    spaceId,
    atBuilding: Boolean(play.content.board.spaceById.get(spaceId)?.building),
    heroes,
    gold,
    testCard: local.testCard
      ? { id: local.testCard, name: itemName(local.testCard) ?? local.testCard, placeholder: true }
      : null,
  });
  for (const id of heroes) {
    const sheet = heroSheet(clock, id);
    const after = close.gold[id];
    // No figure is a 0 here, as it was in the split above: only a change writes one (#829).
    if (after !== undefined && after !== (sheet.gold ?? 0))
      setHeroSheet(play, id, { ...sheet, gold: after });
  }
  // C4/08 EV-03: the record's battle counts; `applied` keeps a restart from counting twice.
  tallyBattle(play, result.kind);
  // DEC-313: a retreat falls back to the space the group came from.
  if (group && close.spaceId !== group.spaceId) {
    group.cameFrom = group.spaceId;
    group.spaceId = close.spaceId;
  }
  for (const row of close.log) clock.events.push({ kind: row.kind });
  // C5/08 EV-15: The Warden's fall is written once; `applied` keeps a restart from writing it twice.
  if (s.foe.boss && result.kind === "won") clock.events.push({ kind: "boss.defeated" });
  // UI-040 (Bob, 2026-11-27): with one hero present the card is that hero's, and no one picks.
  const solo = s.heroes.length === 1 ? (s.heroes[0]?.id ?? null) : null;
  if (close.card && solo) giveCard(play, solo, close.card);
  if (close.foe && close.boardFoe && !local.quest && group) {
    const left = {
      id: close.foe.id,
      level: close.foe.to,
      wounds: close.foe.wounds,
      spaceId,
      ...(local.steppedUp || close.foe.stepped ? { stepped: true } : {}),
    };
    // A disaster's foe may be left beside one already standing there; only its own level is replaced.
    play.standingFoes = [
      ...(play.standingFoes ?? []).filter((f) => f.spaceId !== spaceId || f.level !== left.level),
      left,
    ];
  }
  return {
    ...local,
    applied: true,
    end: {
      kind: result.kind,
      gold: close.gained,
      card: close.card,
      takenBy: close.card ? solo : null,
      lost: close.lost,
      lastHit: close.lastHit?.amount ?? null,
      moveSpent: close.log.some((row) => row.kind === "move.spent"),
      fallen: close.fallen,
      foeLevel: close.foe ? { from: close.foe.from, to: close.foe.to } : null,
      heroes,
      purse: close.gold,
    },
  };
};

/** Turns the log rows added since the last look into result beats and the cues that go with them. */
const takeBeats = (local: BattleLocal): BattleLocal => {
  const rows = local.battle.log.slice(local.seen);
  if (rows.length === 0) return local;
  let next: BattleLocal = { ...local, seen: local.battle.log.length, beats: [...local.beats] };
  // C5/08: the phase his painting shows as these rows play out. A phase row moves it on, so the
  // painting changes with the "boss-phase" beat and not with the round result before it.
  // `battle.phases` rises only with a "boss.phase" log row (`firePhases`), so taking off the rows
  // not yet shown leaves the phase these rows started in. A new way to change phase must log one.
  const boss = local.battle.foe.boss !== undefined;
  let phase = local.battle.phases - rows.filter((row) => row.kind === "boss.phase").length + 1;
  for (const row of rows) {
    // DEC-461: a spent card leaves the hero for the rest of the game.
    if (row.kind === "item.spent") {
      const items = ensureQuests(playState()).items;
      const heroId = String(row.data.heroId);
      items[heroId] = (items[heroId] ?? []).filter((id) => id !== row.data.item);
    }
    let beat: Omit<BattleBeat, "wait" | "waitDone"> | null = null;
    if (row.kind === "round.result") {
      const won = row.data.won === true;
      const round = Number(row.data.round);
      const hits = (row.data.hits ?? []) as { heroId: string; amount: number }[];
      const regrown = typeof row.data.regrown === "number" ? row.data.regrown : null;
      beat = {
        kind: won ? "round-won" : "round-lost",
        round,
        // "{hero} struck for {N}": the first hero in seat order who attacked, else the first standing.
        heroId: won
          ? (local.battle.heroes.find((h) => local.battle.picks[h.id]?.kind === "attack")?.id ??
            local.battle.heroes.find((h) => !h.out)?.id ??
            null)
          : typeof row.data.heroId === "string"
            ? row.data.heroId
            : null,
        cut: won ? Number(row.data.cut) : null,
        hit: won || regrown !== null ? null : Number(row.data.amount),
        ...(hits.length > 1
          ? { swept: hits.map((h) => ({ heroId: h.heroId, hit: h.amount })) }
          : {}),
        ...(regrown === null ? {} : { regrown }),
      };
      const counted = row.data.counted as Record<string, string[]> | undefined;
      const ignored = (row.data.ignored ?? {}) as Record<string, string[]>;
      next = {
        ...next,
        last: {
          round,
          heroes: Object.keys(counted ?? {}).map((heroId) => ({
            heroId,
            counted: counted?.[heroId] ?? [],
            dimmed: ignored[heroId] ?? [],
          })),
        },
      };
      if (!won && regrown === null) {
        towerCue("lighting.sequence", { sequence: BATTLE_HIT_LIGHT_SEQUENCE });
      }
    } else if (row.kind === "boss.phase") {
      // Its show waits for the beat to come on screen (`cueBeat`).
      phase = Number(row.data.phase) + 1;
      beat = {
        kind: "boss-phase",
        round: local.battle.round,
        heroId: null,
        cut: null,
        hit: null,
      };
    } else if (row.kind === "battle.close") {
      const kind = String(row.data.kind);
      beat = {
        kind:
          kind === "won"
            ? "victory"
            : kind === "retreated"
              ? "retreat"
              : kind === "fallen"
                ? "fall"
                : "game-lost",
        round: local.battle.round,
        heroId: null,
        cut: null,
        hit: null,
      };
      // The adversary's waits for the victory beat, so it cannot cut a phase show short.
      if (kind === "won" && !boss)
        towerCue("sound.play-stateful", { soundIndex: BATTLE_VICTORY_SOUND_INDEX });
    }
    if (!beat) continue;
    // A game lost here ends the loop at once: no beat holds it (DEC-676).
    if (beat.kind === "game-lost") continue;
    if (boss) beat = { ...beat, phase: Math.min(3, phase) };
    next = pushBeat(next, beat);
    if (row.kind === "battle.close") {
      // C4/03: the close is written now, once, so its beats show what it gave and took.
      next = applyClose(playState(), next);
      if (beat.kind === "victory") {
        // C4/11 UI-040: the reward Reveal. With a card and two or more heroes it waits for the pick.
        const pending = Boolean(next.end?.card && !next.end.takenBy);
        next = pushBeat(next, { ...beat, kind: "reward" }, pending);
      }
    }
  }
  return next;
};

const pushBeat = (
  local: BattleLocal,
  beat: Omit<BattleBeat, "wait" | "waitDone">,
  waitsForPick = false,
): BattleLocal => {
  const next = { ...local, serial: local.serial + 1, beats: [...local.beats] };
  next.beats.push({
    ...beat,
    wait: beatWait(next, beat.kind),
    waitDone: false,
    ...(waitsForPick ? { waitsForPick } : {}),
  });
  return next;
};

/**
 * C5/08 (DEC-567, Q-C5-08): the adversary's cues go out as their beat comes on screen, not as the
 * round resolves, so each show matches its painting and a blow over both lines plays one after the
 * other. The beat is marked in the same step, so a restart plays nothing again.
 */
const cueBeat = (local: BattleLocal): BattleLocal => {
  const [beat, ...rest] = local.beats;
  if (!beat || beat.cued || !local.battle.foe.boss) return local;
  if (beat.kind === "boss-phase") {
    const show = towerPlays() ? "tower" : "board";
    towerCue("lighting.sequence", {
      sequence: BOSS_PHASE_LIGHT_SEQUENCE,
      soundIndex: BOSS_PHASE_SOUND_INDEX,
    });
    return { ...local, beats: [{ ...beat, show, cued: true }, ...rest] };
  }
  if (beat.kind === "victory") {
    towerCue("sound.play-stateful", { soundIndex: BATTLE_VICTORY_SOUND_INDEX });
    return { ...local, beats: [{ ...beat, cued: true }, ...rest] };
  }
  return local;
};

const change = (local: BattleLocal, battle: BattleState): BattleLocal => {
  syncHeroes(playState(), battle);
  return takeBeats({ ...local, battle, refusal: null });
};

const refused = (local: BattleLocal, text: string = REFUSED): BattleLocal => ({
  ...local,
  refusal: text,
});

/** Prompt ids. The round rides in each, so a press left over from an earlier round matches nothing. */
export const battleChoosePrompt = (groupId: string, round: number, choice: string) =>
  `battle-choose--${groupId}--r${round}--${choice}`;
export const battleActPrompt = (heroId: string, round: number, action: string) =>
  `battle-act--${heroId}--r${round}--${action}`;
export const battleChangePrompt = (heroId: string, round: number) =>
  `battle-change--${heroId}--r${round}`;
export const battlePickForPrompt = (heroId: string, round: number) =>
  `battle-pickfor--${heroId}--r${round}`;
export const battleCoverPrompt = (heroId: string, round: number, answer: "yes" | "no") =>
  `battle-cover--${heroId}--r${round}--${answer}`;

/** C4/11 UI-040: "Give to {hero}", one per present hero, while the reward card waits for its taker. */
export const battleGivePrompt = (heroId: string, round: number) =>
  `battle-give--${heroId}--r${round}`;

export const isBattlePrompt = (promptId: string): boolean => promptId.startsWith("battle-");

/** The exact button labels (C4/10 Copy: button.fight, button.retreat, button.attack, ...). */
export const battleLabel = (promptId: string, nameOf: (heroId: string) => string): string => {
  const parts = promptId.split("--");
  const verb = parts[0];
  const last = parts.at(-1) ?? "";
  if (verb === "battle-choose") return last === "retreat" ? "Retreat" : "Fight";
  if (verb === "battle-change") return "Change pick";
  // DEC-680: the guard's answers before a retreat, `button.cover.yes` and `button.cover.no`
  // (packs/base/COPY-battle-and-quest.md).
  if (verb === "battle-cover") return last === "yes" ? "Cover the retreat" : "No cover";
  if (verb === "battle-pickfor") return `Pick for ${nameOf(parts[1] ?? "")}`;
  // C4/11 Copy `button.give`.
  if (verb === "battle-give") return `Give to ${nameOf(parts[1] ?? "")}`;
  if (last === "attack") return "Attack";
  if (last === "guard") return "Guard";
  if (last.startsWith("spell-")) return SPELL_LABEL[last.slice("spell-".length) as SpellId] ?? last;
  if (last.startsWith("spend-")) return `Spend ${questItemName(last.slice("spend-".length))}`;
  return "Choose";
};

/**
 * The action a prompt's last part names: `attack`, `guard` or `spell-<id>`. A prompt id is letters,
 * digits, `_` and `-` only (64 at most), so the spell is joined with a hyphen, never a colon.
 */
const actionOf = (name: string): Action | null => {
  if (name === "attack") return { kind: "attack" };
  if (name === "guard") return { kind: "guard" };
  if (name.startsWith("spell-")) {
    const spell = name.slice("spell-".length) as SpellId;
    return ALL_SPELLS.includes(spell) ? { kind: "spell", spell } : null;
  }
  // Whether the hero may spend it is the loop's own check.
  if (name.startsWith("spend-")) return { kind: "spend", item: name.slice("spend-".length) };
  return null;
};

const offerBattle = (
  local: BattleLocal,
  ctx: { offerPrompt: (promptId: string, actionId: string) => void },
): void => {
  const s = local.battle;
  const offer = (promptId: string) => {
    ctx.offerPrompt(promptId, BATTLE_ACTION);
    recordOffer(promptId, BATTLE_ACTION);
  };
  if (local.beats[0]?.waitsForPick) {
    for (const hero of s.heroes) offer(battleGivePrompt(hero.id, s.round));
    return;
  }
  if (local.beats.length > 0) return;
  if (s.node === "choice") {
    offer(battleChoosePrompt(local.groupId, s.round, "fight"));
    if (s.canRetreat) offer(battleChoosePrompt(local.groupId, s.round, "retreat"));
    return;
  }
  if (s.node === "retreat-guard" && s.retreatGuard) {
    offer(battleCoverPrompt(s.retreatGuard, s.round, "yes"));
    offer(battleCoverPrompt(s.retreatGuard, s.round, "no"));
    return;
  }
  if (s.node !== "actions") return;
  for (const hero of s.heroes) {
    if (hero.out) continue;
    if (s.picks[hero.id]) {
      offer(battleChangePrompt(hero.id, s.round));
      continue;
    }
    offer(battleActPrompt(hero.id, s.round, "attack"));
    if (hero.canGuard) offer(battleActPrompt(hero.id, s.round, "guard"));
    for (const spell of hero.spells) {
      if (hero.usedSpells.includes(spell)) continue;
      offer(battleActPrompt(hero.id, s.round, `spell-${spell}`));
    }
    for (const card of hero.spendable ?? []) {
      offer(battleActPrompt(hero.id, s.round, `spend-${card.id}`));
    }
  }
  // A solo board offer (no other iPad) has no button to press, so no prompt (DEC-928).
  for (const row of offers(s)) {
    if (row.shownOn.length > 0) offer(battlePickForPrompt(row.heroId, s.round));
  }
};

/**
 * The foe a battle on the group's space fights: the caller's own (a disaster, a quest), else one a
 * retreat or fall left there (its level and count kept, DEC-314, DEC-555), else the chapter's level.
 * A test seed may set the next one.
 */
const takeFoe = (
  play: PlayState,
  spaceId: string,
  own: { level?: number; wounds?: number } | null,
): {
  level: number;
  wounds: number | undefined;
  rolls: boolean[];
  stepUp: boolean | undefined;
  card: string | null;
  ability: "spines" | null;
  foeId: string | null;
  cards: string[];
  stepped: boolean;
} => {
  const test = play.testBattle ?? null;
  play.testBattle = null;
  const left = own ? undefined : (play.standingFoes ?? []).find((foe) => foe.spaceId === spaceId);
  if (left) play.standingFoes = (play.standingFoes ?? []).filter((foe) => foe !== left);
  const kept = own ?? left;
  return {
    level: test?.level ?? kept?.level ?? foeLevelOf(play),
    wounds: test?.wounds ?? kept?.wounds,
    rolls: test?.rolls ?? [],
    stepUp: test?.stepUp,
    card: test?.card ?? null,
    ability: test?.ability ?? null,
    foeId: test?.foeId ?? null,
    cards: test?.cards ?? [],
    stepped: left?.stepped === true,
  };
};

export const battleLoop: LoopDefinition<BattleLocal, BattleDone> = {
  id: BATTLE_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "battle") {
      throw new Error("The battle needs childInput from the event.");
    }
    play.childInput = null;
    const group = groupById(play, input.groupId);
    if (!group) throw new Error(`Unknown group ${input.groupId}.`);
    const foe = takeFoe(play, group.spaceId, input.foe ?? (input.quest ? {} : null));
    const level = foe.level;
    const tomb = input.tomb;
    const tower = input.tower;
    // The Tower's top room is The Warden (DEC-688); any other foe is the level's own.
    const warden = tower?.warden;
    const entry = warden ? WARDEN : foeEntry(input.foe?.as ?? level);
    const foeId = foe.foeId ?? input.foe?.id ?? entry.id;
    // DEC-461: a one-use card is spent only in a quest, a Tomb or a Tower room.
    const against = { foeId, allowSpend: Boolean(input.quest || tomb || tower) };
    const seed = battleSeed(play, input.groupId, tomb?.fight ?? tower?.fight);
    const usedSpells = tomb?.usedSpells ?? tower?.usedSpells;
    const tuning = battleTuning(play);
    const battle = startBattle(
      {
        seed,
        tuning,
        foe: {
          ...(warden
            ? wardenInput(level, warden.countLevel, tuning, warden)
            : foeInput(
                level,
                input.disaster,
                // DEC-980: The Ruined Keep's ordinary foes draw the eight-card deck from the first
                // battle; every other story keeps the placeholder Strikes (Bob, 2026-12-17).
                tryChapters(play)?.plan.route
                  ? { traits: entry.traits, steppedUp: foe.stepped }
                  : undefined,
              )),
          id: entry.id,
          ...(foe.wounds === undefined ? {} : { wounds: foe.wounds }),
          ...(foe.ability ? { wonRoundAbility: foe.ability } : {}),
        },
        // Seat order, however the group was joined (#673).
        heroes: seatOrder(play, group.heroIds).map((id) => ({
          ...heroInput(play, id, against),
          ...(usedSpells ? { usedSpells: usedSpells[id] ?? [] } : {}),
        })),
        canRetreat: input.canRetreat,
        ...(tomb ? { stance: tomb.stance, tombRoom: true } : {}),
        script: {
          rolls: foe.rolls,
          cardOrder: foe.cards,
          ...(foe.stepUp === undefined ? {} : { stepUp: foe.stepUp }),
        },
      },
      playPorts(play, seed, input.groupId),
    );
    // CUE-010: the horn is on the tower when one is linked; the board plays it otherwise (Q-C4-14).
    towerCue("sound.play-stateful", { soundIndex: BATTLE_HORN_SOUND_INDEX });
    // C5/08, DEC-567: his arrival is the horn and then a light show (DEC-616 beat 1).
    if (warden) towerCue("lighting.sequence", { sequence: BOSS_ARRIVAL_LIGHT_SEQUENCE });
    syncHeroes(play, battle);
    return takeBeats({
      groupId: input.groupId,
      battle,
      foeName: entry.name,
      // The adversary's bar keeps the count their first battle started with (DEC-567).
      foeStart: battle.foe.boss?.start ?? foeWounds(tuning, level, group.heroIds.length),
      traits: [...entry.traits],
      ...(input.context ? { context: input.context } : {}),
      ...(input.quest ? { quest: true } : {}),
      ...(foe.stepped ? { steppedUp: true } : {}),
      ...(input.foe?.as === undefined ? {} : { foeAs: input.foe.as }),
      ...(tomb?.guardianOf ? { guardianOf: tomb.guardianOf } : {}),
      ...(tower ? { tower: true } : {}),
      seen: 0,
      beats: [],
      serial: 0,
      applied: false,
      done: false,
      last: null,
      ...(foe.card ? { testCard: foe.card } : {}),
    });
  },
  body: (local, ctx) => {
    const play = playState();
    // An iPad that rejoined holds its hero under a new id: the battle follows the holdings (DEC-952).
    const holdings = shellState().holdings;
    if (local.battle.heroes.some((h) => holdings[h.id] && holdings[h.id] !== h.deviceId)) {
      local = {
        ...local,
        battle: {
          ...local.battle,
          heroes: local.battle.heroes.map((h) => {
            const held = holdings[h.id];
            return held && held !== h.deviceId ? { ...h, deviceId: held } : h;
          }),
        },
      };
    }
    // DEC-676: a third corruption (or any loss) stops the battle at once.
    if (isGameLost(play)) return { local: { ...local, done: true }, passComplete: true };
    if (local.done) return { local, passComplete: true };
    if (local.beats.length > 0) {
      local = cueBeat(local);
      // The reward Reveal's Give to buttons are its only press (C4/11); other beats offer none.
      offerBattle(local, ctx);
      return { local, passComplete: false };
    }
    if (local.battle.node === "closed") {
      // A save from before C4/03 closed without writing the close: write it now, once.
      const closed = applyClose(play, local);
      return { local: { ...closed, done: true }, passComplete: true };
    }
    offerBattle(local, ctx);
    return { local, passComplete: false };
  },
  exit: (local) => local.done || isGameLost(playState()),
  resultUp: (local) => {
    const kind = local.battle.result?.kind ?? "game-lost";
    const level = local.end?.foeLevel?.to;
    const boss = local.battle.foe.boss;
    return {
      groupId: local.groupId,
      kind,
      ...(level === undefined
        ? {}
        : {
            foe: {
              level,
              wounds: local.battle.foe.wounds,
              ...(boss
                ? {
                    boss: {
                      start: boss.start,
                      phases: local.battle.phases,
                      deck: {
                        order: [...local.battle.deck],
                        pos: local.battle.deckPos,
                        cycle: local.battle.cycle,
                      },
                    },
                  }
                : {}),
            },
          }),
      ...(local.end?.moveSpent ? { moveSpent: true } : {}),
      ...(local.battle.tombRoom || local.tower
        ? {
            usedSpells: Object.fromEntries(
              local.battle.heroes.map((h) => [h.id, [...h.usedSpells]]),
            ),
          }
        : {}),
    };
  },
};

type Parsed = { verb: string; parts: string[]; round: number };

const parse = (promptId: string): Parsed | null => {
  const parts = promptId.split("--");
  const verb = parts[0];
  const roundPart = parts.find((part) => /^r\d+$/.test(part));
  if (!verb || !roundPart) return null;
  return {
    verb,
    parts: parts.filter((part) => part !== verb && part !== roundPart),
    round: Number(roundPart.slice(1)),
  };
};

const holds = (local: BattleLocal, deviceId: string | undefined, heroId: string): boolean => {
  const hero = local.battle.heroes.find((row) => row.id === heroId);
  return Boolean(hero && deviceId && hero.deviceId === deviceId);
};

/**
 * C4/11 UI-040: Give to {hero}. Any present hero's iPad may press it; the first press gives the
 * card, once, and the Reveal makes way for "{hero} takes {item}." (EV-06, EV-16). A late press finds
 * the pick closed and is refused.
 */
const give = (
  play: PlayState,
  local: BattleLocal,
  heroId: string,
  deviceId: string | undefined,
): BattleLocal => {
  const beat = local.beats[0];
  const end = local.end;
  if (!beat?.waitsForPick || !end?.card || end.takenBy) {
    return refused(local, "The card has already been given.");
  }
  if (!local.battle.heroes.some((h) => h.id === heroId)) return refused(local);
  if (!deviceId || !local.battle.heroes.some((h) => h.deviceId === deviceId)) {
    return refused(local, "Only an iPad of the group can give the card.");
  }
  giveCard(play, heroId, end.card);
  const rest = { ...local, beats: local.beats.slice(1), end: { ...end, takenBy: heroId } };
  const taken = pushBeat(rest, { kind: "taken", round: beat.round, heroId, cut: null, hit: null });
  // The "taken" beat shows next, before any beat that was queued after the Reveal.
  const last = taken.beats.at(-1) as BattleBeat;
  return { ...taken, refusal: null, beats: [last, ...taken.beats.slice(0, -1)] };
};

/**
 * One press on the battle's own buttons (action `battle`). A press that does not fit the step it
 * names is refused, not ignored: `refusal` carries the words, and the shell logs and tells the iPad.
 */
export const handleBattlePress = (
  local: BattleLocal,
  promptId: string,
  deviceId?: string,
): BattleLocal => {
  const press = parse(promptId);
  const s = local.battle;
  if (!press || press.round !== s.round)
    return refused(local, "That press is for a round the battle has moved past.");
  const play = playState();
  const ports = playPorts(play, s.seed, local.groupId);
  if (press.verb === "battle-give") return give(play, local, press.parts[0] ?? "", deviceId);
  try {
    if (press.verb === "battle-choose") {
      const choice = press.parts[1];
      if (s.node !== "choice" || (choice !== "fight" && choice !== "retreat") || !deviceId) {
        return refused(local);
      }
      return change(local, choose(s, deviceId, choice, ports));
    }
    const heroId = press.parts[0];
    if (!heroId) return refused(local);
    if (press.verb === "battle-act") {
      const action = actionOf(press.parts[1] ?? "");
      if (!action || s.node !== "actions" || !holds(local, deviceId, heroId)) return refused(local);
      return change(local, pick(s, heroId, action, ports));
    }
    if (press.verb === "battle-cover") {
      const answer = press.parts[1];
      if (s.node !== "retreat-guard" || (answer !== "yes" && answer !== "no"))
        return refused(local);
      if (!holds(local, deviceId, heroId)) return refused(local);
      return change(local, coverRetreat(s, heroId, answer === "yes", ports));
    }
    if (press.verb === "battle-change") {
      if (s.node !== "actions" || !holds(local, deviceId, heroId)) return refused(local);
      return change(local, changePick(s, heroId));
    }
    if (press.verb === "battle-pickfor") {
      if (!deviceId) return refused(local);
      const next = pickFor(s, { deviceId, heroId }, ports);
      return next === s
        ? refused(local, "That Pick for is no longer offered.")
        : change(local, next);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return refused(local, detail.trim() === "" ? REFUSED : detail);
  }
  return refused(local);
};

const battleFrame = (stack: readonly { loopId: string; local: unknown }[]) =>
  stack.find((row) => row.loopId === BATTLE_LOOP_ID) as
    | { loopId: string; local: BattleLocal }
    | undefined;

/** The wait of the result beat on now, or null. The host runs it with the day's other waits. */
export const openBattleWait = (
  stack: readonly { loopId: string; local: unknown }[],
): BattleWait | null => {
  const beat = battleFrame(stack)?.local.beats[0];
  // The reward Reveal with a pick open waits for the Give to press, never a timer (C4/11 EV-12).
  return beat && !beat.waitDone && !beat.waitsForPick ? beat.wait : null;
};

/** Ends the open beat when `waitId` names it. False means nothing was open for it. */
export const endBattleWait = (
  stack: { loopId: string; local: unknown }[],
  waitId: string,
): boolean => {
  const frame = battleFrame(stack);
  const beat = frame?.local.beats[0];
  if (!frame || !beat || beat.waitDone || beat.waitsForPick || beat.wait.id !== waitId) {
    return false;
  }
  frame.local = { ...frame.local, beats: frame.local.beats.slice(1) };
  return true;
};

/** The words a refused press left on the battle frame, cleared once taken. */
export const takeBattleRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = battleFrame(stack);
  if (!frame?.local.refusal) return null;
  const words = frame.local.refusal;
  frame.local = { ...frame.local, refusal: null };
  return words;
};

/**
 * PT-20: the silence clock of the open action step, or null. The host times the `seconds` still to
 * run, counted from 0 at each action step and again after a Continue (Bob, 2026-11-14), and sends
 * `battle-silent`.
 */
export const openBattleSilence = (
  stack: readonly { loopId: string; local: unknown }[],
): { key: string; seconds: number } | null => {
  const local = battleFrame(stack)?.local;
  if (!local || local.beats.length > 0 || local.battle.node !== "actions") return null;
  if (waitingFor(local.battle).length === 0) return null;
  return {
    key: `battle-${local.groupId}-r${local.battle.round}`,
    seconds: Math.max(0, local.battle.tuning.silentSeatSeconds - local.battle.silence.elapsed),
  };
};

/**
 * DEC-154, C4/02 EV-16(c): a pause or an open gear panel stops the open step's silence clock with
 * `elapsedSeconds` more counted. Nothing happens when the step named by `key` has moved on.
 */
export const holdBattleSilence = (
  stack: LoopFrame[],
  key: string,
  elapsedSeconds: number,
): void => {
  const frame = battleFrame(stack);
  if (!frame || openBattleSilence(stack)?.key !== key) return;
  frame.local = {
    ...frame.local,
    // The stretch being counted ran while play did, so the clock is running for it.
    battle: pauseClock(tick(resumeClock(frame.local.battle), elapsedSeconds)),
  };
};

/** The host's `battle-silent`: the step has been silent for the tuned seconds. False when stale. */
export const applyBattleSilence = (stack: LoopFrame[], key: string): boolean => {
  const frame = battleFrame(stack);
  const open = openBattleSilence(stack);
  if (!frame || !open || open.key !== key) return false;
  frame.local = {
    ...frame.local,
    // The host's timer ran out its time: a whole step's seconds covers it with no rounding left over.
    battle: tick(resumeClock(frame.local.battle), frame.local.battle.tuning.silentSeatSeconds),
  };
  return true;
};

/** A Continue starts the silence clock at 0 and offers everything again (DEC-675, Bob 2026-11-14). */
export const restoreBattleFrame = (local: BattleLocal): BattleLocal => ({
  ...local,
  battle: { ...local.battle, silence: { elapsed: 0, paused: false } },
  refusal: null,
});

const PICK_LABEL: Record<string, string> = { attack: "Attack", guard: "Guard" };

const pickLabelOf = (hero: BattleHero, battle: BattleState): string | null => {
  const action = battle.picks[hero.id];
  if (!action) return null;
  if (action.kind === "spell") return SPELL_LABEL[action.spell];
  if (action.kind === "spend") return questItemName(action.item);
  return PICK_LABEL[action.kind] ?? action.kind;
};

/**
 * The round total while a card waits to be spent (C4/10 EV-27): the standing heroes who attack or
 * have yet to pick add their fight, a spender adds the card's Wild instead (DEC-461, DEC-484).
 */
const spendTotalOf = (s: BattleState): { spendTotal?: BattleScene["spendTotal"] } => {
  if (s.node !== "actions") return {};
  let fight = 0;
  let wild = 0;
  const heroIds: string[] = [];
  for (const hero of s.heroes) {
    if (hero.out) continue;
    const action = s.picks[hero.id];
    if (action?.kind === "spend") {
      wild += hero.spendable?.find((card) => card.id === action.item)?.wild ?? 0;
      heroIds.push(hero.id);
    } else if (!action || action.kind === "attack") {
      fight += roundStrength(hero).strength;
    }
  }
  return heroIds.length > 0 ? { spendTotal: { fight, wild, heroIds } } : {};
};

/**
 * DEC-567, DEC-909: the adversary's phase (1 to 3) and what is left of their deck. A result beat
 * shows the phase it was made in (C5/08), so a round's result stays in the phase it was won in
 * until the "boss-phase" beat changes the painting.
 */
const bossViewOf = (
  s: BattleState,
  beat: BattleBeat | null,
  play: PlayState,
): NonNullable<BattleScene["foe"]["boss"]> => {
  const { cardsLeft, rendsLeft } = deckPiles(s);
  const openingLine = packedLine(play.content.narration, BOSS_LINES.opening);
  return {
    phase: beat?.phase ?? s.phases + 1,
    cardsLeft,
    rendsLeft,
    abilities: [...WARDEN.abilities],
    ...(openingLine ? { openingLine } : {}),
  };
};

/** DEC-979: the card already face-up, as the screens may show it. Reads the state; draws nothing. */
export const attackOf = (s: BattleState): Pick<BattleScene, "attack"> => {
  const card = s.node === "actions" ? revealedCard(s) : null;
  if (!card) return {};
  const room = s.foe.boss ? s.foe.boss.start - s.foe.wounds : Number.POSITIVE_INFINITY;
  return {
    attack: {
      name: card.name,
      kind: card.kind,
      strikes: card.strikes,
      regrows: Math.min(card.regrow ?? 0, room) > 0,
      consequence: card.consequence?.kind ?? null,
    },
  };
};

/** #1192: the stance's own blow, read back from the log, until the first round lands. */
export const firstStrikeOf = (s: BattleState): Pick<BattleScene, "firstStrike"> => {
  const at = s.log.findIndex((row) => row.kind === "battle.stance");
  const row = s.log[at];
  if (!row || s.log.some((entry) => entry.kind === "round.result")) return {};
  if (row.data.stance === "bold")
    return { firstStrike: { by: "party", cut: Number(row.data.cut) } };
  if (row.data.stance !== "on-guard") return {};
  // The stance's hits are the rows right after it (`applyHits`), before anything else is noted.
  const hits: { heroId: string; hit: number }[] = [];
  for (const next of s.log.slice(at + 1)) {
    if (next.kind === "hero.hit")
      hits.push({ heroId: String(next.data.heroId), hit: Number(next.data.amount) });
    else if (next.kind !== "hero.fall") break;
  }
  return { firstStrike: { by: "foe", hits } };
};

/** The battle as the board and the iPads read it. Null when the stack holds no battle. */
export const battleSceneOf = (
  play: PlayState,
  stack: readonly { loopId: string; local: unknown }[],
  nameOf: (heroId: string) => string,
): BattleScene | null => {
  const local = battleFrame(stack)?.local;
  if (!local) return null;
  const s = local.battle;
  const beat = local.beats[0] ?? null;
  const clock = peekClock(play);
  const lastRow = (heroId: string) => local.last?.heroes.find((row) => row.heroId === heroId);
  const pickForOffers = offers(s).map((row) => ({
    heroId: row.heroId,
    name: nameOf(row.heroId),
    promptId: battlePickForPrompt(row.heroId, s.round),
    shownTo: s.heroes.filter((h) => row.shownOn.includes(h.deviceId)).map((h) => h.id),
  }));
  return {
    battleId: `${local.groupId}-day-${play.dayNumber}`,
    groupId: local.groupId,
    stage: beat
      ? "beat"
      : s.node === "closed"
        ? "closed"
        : s.node === "actions"
          ? "actions"
          : s.node === "retreat-guard"
            ? "retreat-guard"
            : "choice",
    round: s.round,
    canRetreat: s.canRetreat,
    guard: s.node === "retreat-guard" ? (s.retreatGuard ?? null) : null,
    foe: {
      id: s.foe.id,
      name: (local.guardianOf && GUARDIAN_NAMES[local.guardianOf]) || local.foeName,
      level: s.foe.level,
      ...(local.foeAs === undefined ? {} : { as: local.foeAs }),
      ...(local.guardianOf ? { guardianOf: local.guardianOf } : {}),
      wounds: s.foe.wounds,
      start: local.foeStart,
      traits: local.traits.slice(0, 2),
      ...(s.foe.boss ? { boss: bossViewOf(s, beat, play) } : {}),
    },
    ...(beat ? {} : { ...attackOf(s), ...firstStrikeOf(s) }),
    heroes: s.heroes.map((hero) => {
      const sheet = clock ? heroSheet(clock, hero.id) : null;
      // The battle's own list holds a held item's standing bonus too; an older save has none.
      const advantages = hero.advantages ?? sheet?.advantages ?? [];
      const cursed = hero.cursed === true;
      const round = lastRow(hero.id);
      const split = countedAdvantages(advantages);
      return {
        heroId: hero.id,
        name: nameOf(hero.id),
        hp: { hp: hero.hp, max: hero.max },
        out: hero.out,
        corruptions: hero.corruptions,
        picked: Boolean(s.picks[hero.id]),
        pickLabel: pickLabelOf(hero, s),
        canGuard: hero.canGuard,
        spells: hero.spells.map((id) => ({
          id,
          label: SPELL_LABEL[id],
          used: hero.usedSpells.includes(id),
        })),
        cursed: cursed
          ? {
              total: advantages.length,
              limit: CURSED_ADVANTAGE_LIMIT,
              counted: round?.counted ?? split.counted.map((a) => a.id),
              dimmed: round?.dimmed ?? split.ignored.map((a) => a.id),
            }
          : null,
        marked: !hero.out && hero.corruptions === CORRUPTION_LOSS_LIMIT - 1,
        ...(hero.spendable && hero.spendable.length > 0
          ? {
              spendable: hero.spendable.map((card) => ({
                id: card.id,
                name: questItemName(card.id),
                wild: card.wild,
              })),
            }
          : {}),
      };
    }),
    ...spendTotalOf(s),
    waiting: waitingFor(s),
    choice: s.choice,
    warn: s.heroes
      .filter((hero) => !hero.out && hero.corruptions === CORRUPTION_LOSS_LIMIT - 1)
      .map((hero) => hero.id),
    pickFor: pickForOffers,
    beat: beat
      ? {
          kind: beat.kind,
          round: beat.round,
          heroId: beat.heroId,
          cut: beat.cut,
          hit: beat.hit,
          ...(beat.swept ? { swept: beat.swept } : {}),
          ...(beat.regrown === undefined ? {} : { regrown: beat.regrown }),
          ...(beat.phase === undefined ? {} : { phase: beat.phase }),
          ...(beat.show === undefined ? {} : { show: beat.show }),
          holdMs: beat.wait.maxMs,
          lineId: beat.wait.lineId,
          // The board plays the line only when it has its file; a test seed's line has none.
          ...(packedLine(play.content.narration, beat.wait.lineId ?? undefined)
            ? { clip: true }
            : {}),
          waitsForPick: beat.waitsForPick === true,
        }
      : null,
    end: local.end
      ? {
          kind: local.end.kind,
          gold: local.end.gold,
          card: local.end.card,
          takenBy: local.end.takenBy,
          give: beat?.waitsForPick
            ? s.heroes.map((hero) => ({
                heroId: hero.id,
                name: nameOf(hero.id),
                promptId: battleGivePrompt(hero.id, s.round),
              }))
            : [],
          lost: local.end.lost,
          lastHit: local.end.lastHit,
          moveSpent: local.end.moveSpent,
          fallen: local.end.fallen,
          foeLevel: local.end.foeLevel,
          purse: local.end.heroes.map((heroId) => ({
            heroId,
            gold: local.end?.purse[heroId] ?? 0,
          })),
        }
      : null,
    horn: s.horn,
    lastRound: local.last,
  };
};
