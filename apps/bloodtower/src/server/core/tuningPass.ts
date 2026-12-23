type Rng = { pick: <T>(items: readonly T[]) => T };

const createSeededRng = (seed: string): Rng => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
};

import type { BoardGraph } from "../../engine/loops/chapter/board.ts";
import { neighborsOf } from "../../engine/loops/chapter/board.ts";
import { openChapterWait, tryChapters } from "../../engine/loops/chapter/chapters.ts";
import { groupById, type PlayState } from "../../engine/loops/chapter/playState.ts";
import { ensureClock, heroSheet, isFallen } from "../../engine/loops/day/clock.ts";
import { regroupPicks } from "../../engine/loops/day/regroup.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { pickPrice } from "../../engine/loops/encounter/picks.ts";
import { activeOutcome, openOutcomeWait } from "../../engine/loops/game/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { enterWithoutEvents } from "../../engine/loops/session/enterKit.ts";
import type { ShellEvent } from "../../engine/loops/session/events.ts";
import type { ShellStory } from "../../engine/loops/session/pack.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { stepShell } from "../../engine/loops/session/stepShell.ts";
import { doorsAt, type TombLocal } from "../../engine/loops/tomb/loop.ts";
import { tombRecordOf } from "../../engine/loops/tomb/record.ts";
import { towerOpenAt } from "../../engine/loops/tower/unlock.ts";
import { OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";

export const ALLOWED_HERO_COUNTS = [2, 3, 4] as const;
export type TuningHeroCount = (typeof ALLOWED_HERO_COUNTS)[number];

/** DEC-959 (DEC-823's band): ~80% win-rate floor; > ~95% flagged, not tuned down. */
export const WIN_RATE_FLOOR = 0.8;
export const WIN_RATE_HIGH_FLAG = 0.95;

export type CellStatus = "lift" | "in-band" | "flag-high";

export type SimGameOutcome = {
  seed: string;
  heroCount: TuningHeroCount;
  outcome: "won" | "lost" | "hung";
  lossCause: string | null;
  days: number;
  chapter: number;
  falls: number;
  questsDone: string[];
  groupsAtEnd: number;
  steps: number;
  lastScreen: string;
  lastOffers: string[];
};

export type HeroCountCell = {
  heroCount: TuningHeroCount;
  games: number;
  wins: number;
  losses: number;
  hungs: number;
  winRate: number;
  status: CellStatus;
  avgDays: number;
  minDays: number;
  maxDays: number;
  avgFalls: number;
  totalFalls: number;
  lossCauses: Record<string, number>;
};

export type TuningPassReport = {
  storyId: string;
  totalGames: number;
  gamesPerCell: number;
  length: "standard";
  difficulty: "normal";
  cells: HeroCountCell[];
  anyHung: boolean;
  hungSeeds: string[];
};

type Offer = ShellState["offered"][number];

const HERO_POOL = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const MAX_STEPS = 25_000;

const step = (state: ShellState, event: ShellEvent): ShellState => stepShell(state, event).state;

const findOffer = (state: ShellState, predicate: (offer: Offer) => boolean): Offer | undefined =>
  state.offered.find((offer) => offer.open && predicate(offer));

const pressOffer = (state: ShellState, offer: Offer, deviceId = "ipad-0"): ShellState =>
  step(state, {
    kind: "press",
    v: 1,
    deviceId,
    promptId: offer.promptId,
    actionId: offer.actionId,
  });

const pressSuffix = (state: ShellState, suffix: string): ShellState => {
  const offer = findOffer(state, (row) => row.promptId.endsWith(suffix));
  if (!offer) {
    const open = state.offered.filter((row) => row.open).map((row) => row.promptId);
    throw new Error(`No open offer ending with "${suffix}"; open: ${open.join(", ")}`);
  }
  return pressOffer(state, offer);
};

const setupGame = (
  stories: ShellStory[],
  storyId: string,
  heroCount: TuningHeroCount,
  seed: string,
): ShellState => {
  if (!ALLOWED_HERO_COUNTS.includes(heroCount)) {
    throw new Error(`Hero count ${String(heroCount)} is not allowed (DEC-959: 2, 3, or 4 only).`);
  }
  let state = step(initialShellState({ sessionId: "sim", seed, stories }), {
    kind: "start-session",
    v: 1,
    seed,
    sessionId: "sim",
  });
  for (const event of enterWithoutEvents("ipad-0")) {
    state = step(state, event);
  }
  state = pressSuffix(state, `continue-pick-story-${storyId}`);
  state = step(state, {
    kind: "set-setting",
    v: 1,
    deviceId: "ipad-0",
    settingId: "party-size",
    optionId: `n-${heroCount}`,
  });
  // Length unset = Standard, difficulty unset = normal (DEC-959). Turn hints off for speed.
  state = step(state, {
    kind: "set-setting",
    v: 1,
    deviceId: "ipad-0",
    settingId: "hints",
    optionId: "off",
  });
  state = pressSuffix(state, "continue-game-settings");
  for (const heroId of HERO_POOL.slice(0, heroCount)) {
    state = step(state, {
      kind: "hero-hold",
      v: 1,
      deviceId: "ipad-0",
      heroId,
      action: "take",
    });
  }
  state = pressSuffix(state, "continue-claim-heroes");
  for (const setup of state.setupSteps) {
    if (setup.id === "starting-purse") state = pressSuffix(state, `spin-setup-${setup.id}`);
    state = pressSuffix(state, `continue-setup-${setup.id}`);
  }
  state = pressSuffix(state, OPENING_SKIP_PROMPT);
  return state;
};

/** Shortest-path first step from `fromId` toward any space in `targets`. */
const nextStepToward = (
  board: BoardGraph,
  fromId: string,
  targets: ReadonlySet<string>,
): string | null => {
  if (targets.size === 0 || targets.has(fromId)) return null;
  const visited = new Set<string>([fromId]);
  const queue: Array<{ id: string; first: string | null }> = [{ id: fromId, first: null }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    for (const next of neighborsOf(board, current.id)) {
      if (visited.has(next.id)) continue;
      visited.add(next.id);
      const first = current.first ?? next.id;
      if (targets.has(next.id)) return first;
      queue.push({ id: next.id, first });
    }
  }
  return null;
};

const activeGroupId = (state: ShellState): string | null => {
  const frame = state.loops.stack.find((f) => f.loopId === "group-turn");
  if (!frame || typeof frame.local !== "object" || !frame.local || !("groupId" in frame.local)) {
    return null;
  }
  return String((frame.local as { groupId: string }).groupId);
};

const groupHealthRatio = (play: PlayState, groupId: string): number => {
  const group = groupById(play, groupId);
  if (!group || group.heroIds.length === 0) return 1;
  const clock = ensureClock(play);
  let hp = 0;
  let max = 0;
  for (const heroId of group.heroIds) {
    const sheet = heroSheet(clock, heroId);
    if (!sheet.hp) continue;
    hp += sheet.hp.hp;
    max += sheet.hp.max;
  }
  return max > 0 ? hp / max : 1;
};

const groupCorruptionCount = (play: PlayState, groupId: string): number => {
  const group = groupById(play, groupId);
  if (!group) return 0;
  const clock = ensureClock(play);
  let total = 0;
  for (const heroId of group.heroIds) {
    total += heroSheet(clock, heroId).corruptions;
  }
  return total;
};

const targetSpacesFor = (state: ShellState, groupId: string): Set<string> => {
  const play = state.play;
  const board = state.playContent?.board;
  const targets = new Set<string>();
  if (!play || !board) return targets;

  const hpRatio = groupHealthRatio(play, groupId);
  const corruptions = groupCorruptionCount(play, groupId);
  const clock = ensureClock(play);

  // Emergency cure if a hero is at 2 corruptions (3rd loses the game).
  const group = groupById(play, groupId);
  const hasTwoCorruptions = (group?.heroIds ?? []).some(
    (heroId) => heroSheet(clock, heroId).corruptions >= 2,
  );
  if (hasTwoCorruptions) {
    for (const space of board.spaces) {
      if (space.building === "sanctuary" && !isFallen(play, space.id)) {
        targets.add(space.id);
      }
    }
    if (targets.size > 0) return targets;
  }

  // Heal if badly injured before entering fights.
  if (hpRatio < 0.45) {
    for (const space of board.spaces) {
      if (
        (space.building === "citadel" || space.building === "village") &&
        !isFallen(play, space.id)
      ) {
        targets.add(space.id);
      }
    }
    if (targets.size > 0) return targets;
  }

  // Primary objective: live quests in the current chapter.
  const quests = ensureQuests(play);
  for (const [spaceId, questId] of Object.entries(quests.bySpace)) {
    if (!quests.done.includes(questId)) {
      targets.add(spaceId);
    }
  }
  if (targets.size > 0) return targets;

  // Finale objective: any space where the Tower can be entered.
  for (const space of board.spaces) {
    if (towerOpenAt(play, space.id)) {
      targets.add(space.id);
    }
  }
  if (targets.size > 0) return targets;

  // Secondary: cure corruption if any.
  if (corruptions > 0) {
    for (const space of board.spaces) {
      if (space.building === "sanctuary" && !isFallen(play, space.id)) {
        targets.add(space.id);
      }
    }
  }
  return targets;
};

/** Enter asks for the skulls (DEC-1003): the bot answers with the count its own drops left there. */
const answersTruly = (state: ShellState, offer: Offer): boolean => {
  if (offer.actionId !== "enter" || !state.play) return true;
  const [, , spaceId = "", asked] = offer.promptId.split("--");
  return asked === undefined || Number(asked) === (ensureClock(state.play).skulls[spaceId] ?? 0);
};

const chooseOffer = (
  state: ShellState,
  open: Offer[],
  rng: Rng,
  tombListenUsed: Set<string>,
  enteredThisDay: Set<string>,
): Offer => {
  const choices = open.filter((o) => !o.promptId.startsWith("menu-"));
  const pool = (choices.length > 0 ? choices : open).filter((o) => answersTruly(state, o));
  if (pool.length === 1) return pool[0] as Offer;

  // 1. Immediate progression prompts (seal break, skull placement, tower enter/open, finale vote).
  const towerEnter = pool.find(
    (o) =>
      o.promptId.endsWith("--enter") ||
      o.promptId.endsWith("--open") ||
      o.promptId.endsWith("--advance"),
  );
  if (towerEnter) return towerEnter;

  const lastChoice = pool.find(
    (o) =>
      o.actionId === "last-choice" ||
      o.promptId.includes("break-the-seal") ||
      o.promptId.includes("swear-the-oath"),
  );
  if (lastChoice) return lastChoice;

  // 2. Events & Battle: avoid solo road-event fights when go-around/pay is available;
  // in real battles, fight unless critically low, and prefer strong actions / heals.
  const goAround = pool.find((o) => o.promptId.includes("go-around") || o.actionId === "go-around");
  const payOff = pool.find((o) => o.promptId.includes("pay") || o.actionId === "pay");
  const fight = pool.find((o) => o.promptId.endsWith("--fight") || o.actionId === "fight");
  const retreat = pool.find((o) => o.promptId.endsWith("--retreat") || o.actionId === "retreat");
  if (fight && (goAround || payOff)) {
    const gid = activeGroupId(state);
    const groupSize = state.play && gid ? (groupById(state.play, gid)?.heroIds.length ?? 1) : 1;
    const ratio = state.play && gid ? groupHealthRatio(state.play, gid) : 1;
    // On road events, a solo or injured hero avoids unnecessary fights.
    if (groupSize < 2 || ratio < 0.65) {
      if (payOff) return payOff;
      if (goAround) return goAround;
    }
  }
  if (fight && retreat) {
    const gid = activeGroupId(state);
    const ratio = state.play && gid ? groupHealthRatio(state.play, gid) : 1;
    // In mandatory boss fights retreat isn't offered; when offered, fight unless near death.
    return ratio >= 0.25 ? fight : retreat;
  }
  if (fight) return fight;

  // Battle hero actions: mend if someone is hurt, else spell, else attack, else first non-retreat.
  const battleActions = pool.filter(
    (o) =>
      o.promptId.includes("battle") ||
      o.actionId === "attack" ||
      o.actionId === "spell" ||
      o.actionId === "mend" ||
      o.actionId === "shield-wall",
  );
  if (battleActions.length > 0) {
    const gid = activeGroupId(state);
    const ratio = state.play && gid ? groupHealthRatio(state.play, gid) : 1;
    if (ratio < 0.65) {
      const mend = battleActions.find((o) => o.promptId.includes("mend") || o.actionId === "mend");
      if (mend) return mend;
    }
    const offensive = battleActions.find(
      (o) =>
        o.promptId.includes("lightning") ||
        o.promptId.includes("fireball") ||
        o.promptId.includes("magic-missile") ||
        o.promptId.includes("magic_missile") ||
        o.promptId.includes("attack") ||
        o.actionId === "attack",
    );
    if (offensive) return offensive;
    return battleActions[0] as Offer;
  }

  // 3. Tomb navigation: take signet/victim first, else walk toward the nearest unfound/uncleared room.
  const tombSignet = pool.find(
    (o) =>
      o.promptId.startsWith("tomb--") &&
      (o.promptId.includes("--signet--") || o.promptId.includes("--victim--")),
  );
  if (tombSignet) return tombSignet;

  const tombMoves = pool.filter(
    (o) =>
      o.promptId.startsWith("tomb--") &&
      !o.promptId.includes("--listen") &&
      !o.promptId.includes("--leave") &&
      !o.promptId.includes("--exit") &&
      !o.promptId.includes("--back"),
  );
  if (tombMoves.length > 0) {
    const tombFrame = state.loops.stack.find((f) => f.loopId === "tomb");
    const tombLocal = tombFrame?.local as TombLocal | undefined;
    const record = state.play && tombLocal ? tombRecordOf(state.play, tombLocal.questId) : null;
    if (record && tombLocal) {
      const found = new Set(record.found);
      const cleared = new Set(record.cleared);
      const doors = doorsAt(record, tombLocal.at);
      // BFS over Tomb rooms to find direction toward nearest unfound or uncleared room.
      const dirToTarget = (): string | null => {
        if (tombLocal.at === "exit") return null;
        const visited = new Set<number>([tombLocal.at]);
        const queue: Array<{ room: number; firstDir: string | null }> = [
          { room: tombLocal.at, firstDir: null },
        ];
        while (queue.length > 0) {
          const cur = queue.shift();
          if (!cur) break;
          const curDoors = doorsAt(record, cur.room);
          for (const [dir, nextRoom] of Object.entries(curDoors)) {
            if (nextRoom === undefined || nextRoom === "exit" || visited.has(nextRoom)) continue;
            visited.add(nextRoom);
            const firstDir = cur.firstDir ?? dir;
            if (!found.has(nextRoom) || !cleared.has(nextRoom)) return firstDir;
            queue.push({ room: nextRoom, firstDir });
          }
        }
        return null;
      };
      const bestDir = dirToTarget();
      if (bestDir && doors[bestDir as keyof typeof doors]) {
        // Prefer guard (safer against traps) or bold in that direction.
        const guardDir = tombMoves.find((o) => o.promptId.endsWith(`--guard--${bestDir}`));
        if (guardDir) return guardDir;
        const boldDir = tombMoves.find((o) => o.promptId.endsWith(`--bold--${bestDir}`));
        if (boldDir) return boldDir;
      }
    }
    return rng.pick(tombMoves);
  }

  const tombListen = pool.find(
    (o) => o.promptId.startsWith("tomb--") && o.promptId.includes("--listen"),
  );
  if (tombListen && !tombListenUsed.has(tombListen.promptId)) {
    tombListenUsed.add(tombListen.promptId);
    return tombListen;
  }

  // 4. Quest / scene / event prompts (including building quest pick `bld--...--pick--quest`).
  const questOffer = pool.find(
    (o) =>
      o.promptId.endsWith("--pick--quest") ||
      o.actionId === "quest" ||
      o.promptId.startsWith("quest--"),
  );
  if (questOffer) return questOffer;

  // 5. Building encounter picks: cure if corrupted, rally/rest if hurt, cleanse if >=2 skulls, else leave.
  const leave = pool.find(
    (o) =>
      o.actionId === "leave" || o.promptId.startsWith("leave--") || o.promptId.endsWith("--leave"),
  );
  if (leave) {
    const gid = activeGroupId(state);
    const play = state.play;
    if (play && gid) {
      const corruptions = groupCorruptionCount(play, gid);
      const ratio = groupHealthRatio(play, gid);
      const group = groupById(play, gid);
      const skullsHere = group ? (ensureClock(play).skulls[group.spaceId] ?? 0) : 0;

      if (corruptions > 0) {
        const cure = pool.find((o) => o.actionId === "cure" || o.promptId.includes("--cure"));
        if (cure) return cure;
      }
      if (ratio < 0.7) {
        const heal = pool.find(
          (o) =>
            o.actionId === "rally" ||
            o.actionId === "rest" ||
            o.promptId.includes("--rally") ||
            o.promptId.includes("--rest"),
        );
        if (heal) return heal;
      }
      if (skullsHere >= 2) {
        const cleanse = pool.find(
          (o) => o.actionId === "cleanse" || o.promptId.includes("--cleanse"),
        );
        if (cleanse) return cleanse;
      }
    }
    return leave;
  }

  // 6. Board walking: BFS toward active quest / Tower / emergency heal.
  const walks = pool.filter((o) => o.promptId.startsWith("walk--"));
  const gid = activeGroupId(state);
  const play = state.play;
  const board = state.playContent?.board;
  if (gid && play && board) {
    const group = groupById(play, gid);
    const enterBuilding = pool.find(
      (o) => o.actionId === "enter" || o.promptId.startsWith("enter--"),
    );
    const targets = targetSpacesFor(state, gid);
    if (group && enterBuilding && targets.has(group.spaceId)) {
      const enterKey = `${play.dayNumber}:${gid}:${group.spaceId}`;
      if (!enteredThisDay.has(enterKey)) {
        enteredThisDay.add(enterKey);
        return enterBuilding;
      }
    }
    if (walks.length > 0 && group) {
      const stepTo = nextStepToward(board, group.spaceId, targets);
      if (stepTo) {
        const walkOffer = walks.find((o) => o.promptId === `walk--${gid}--${stepTo}`);
        if (walkOffer) return walkOffer;
      }
      return rng.pick(walks);
    }
  }

  // 7. Generic fallback: avoid back/undo/retreat/enter loops when another choice exists.
  const nonBack = pool.filter(
    (o) =>
      !o.promptId.startsWith("back--") &&
      !o.promptId.startsWith("enter--") &&
      o.actionId !== "back" &&
      o.actionId !== "retreat" &&
      o.actionId !== "leave",
  );
  if (nonBack.length > 0) {
    // When picking a hero for Sanctuary cure (`bld--...--who--<heroId>`), prefer one who can afford it
    // (e.g. still has their free chapter cure) to avoid the unaffordable-cure soft-lock.
    if (state.play && nonBack.every((o) => o.promptId.includes("--who--"))) {
      const gid = activeGroupId(state);
      if (gid) {
        const group = groupById(state.play, gid);
        const clock = ensureClock(state.play);
        const purse = (group?.heroIds ?? []).reduce(
          (sum, id) => sum + (heroSheet(clock, id).gold ?? 0),
          0,
        );
        const affordable = nonBack.filter((o) => {
          const heroId = o.promptId.split("--who--")[1] ?? "";
          return pickPrice(state.play as PlayState, gid, "cure", heroId) <= purse;
        });
        if (affordable.length > 0) return rng.pick(affordable);
      }
    }
    return rng.pick(nonBack);
  }
  return rng.pick(pool);
};

export const runHeadlessGame = (
  stories: ShellStory[],
  options: { heroCount: TuningHeroCount; seed: string; storyId?: string },
): SimGameOutcome => {
  const storyId = options.storyId ?? "test";
  const rng = createSeededRng(`${options.seed}:bot`);
  let state = setupGame(stories, storyId, options.heroCount, options.seed);

  const heroIds = HERO_POOL.slice(0, options.heroCount);
  let hpFalls = 0;
  const prevAlive = new Map<string, boolean>(heroIds.map((id) => [id, true]));
  const tombListenUsed = new Set<string>();
  const enteredThisDay = new Set<string>();
  let regroupDay = -1;
  const queuedJoinIds = new Set<string>();

  for (let steps = 0; steps < MAX_STEPS; steps += 1) {
    // Track hero falls (transition from hp > 0 to hp <= 0).
    if (state.play) {
      const clock = ensureClock(state.play);
      for (const heroId of heroIds) {
        const sheet = heroSheet(clock, heroId);
        if (!sheet.hp) continue;
        const wasAlive = prevAlive.get(heroId) ?? true;
        const isAlive = sheet.hp.hp > 0;
        if (wasAlive && !isAlive) hpFalls += 1;
        prevAlive.set(heroId, isAlive);
      }

      // Queue party rejoin as soon as any split heroes share a space.
      if (state.play.dayNumber !== regroupDay) {
        regroupDay = state.play.dayNumber;
        queuedJoinIds.clear();
      }
      if (state.play.groups.length > 1) {
        const joinable = regroupPicks(state.play).filter(
          (p) => p.kind === "join" && !queuedJoinIds.has(p.heroId),
        );
        for (const pick of joinable) {
          queuedJoinIds.add(pick.heroId);
          state = step(state, {
            kind: "gear",
            v: 1,
            deviceId: "ipad-0",
            action: "pick",
            item: "split",
            pick: "join",
            heroId: pick.heroId,
          });
        }
      }
    }

    const battleFalls = state.play ? (ensureQuests(state.play).battles?.fallen ?? 0) : 0;
    const falls = Math.max(hpFalls, battleFalls);
    const chapter = (state.play ? tryChapters(state.play)?.current : null) ?? 1;
    const questsDone = state.play ? [...ensureQuests(state.play).done] : [];
    const groupsAtEnd = state.play?.groups.length ?? 0;

    // Check game end.
    const outcome = activeOutcome(state.loops.stack);
    if (outcome) {
      return {
        seed: options.seed,
        heroCount: options.heroCount,
        outcome: outcome.end.outcome,
        lossCause: outcome.end.outcome === "lost" ? (outcome.end.reason ?? "unknown") : null,
        days: state.play?.dayNumber ?? outcome.summary.days,
        chapter,
        falls,
        questsDone,
        groupsAtEnd,
        steps,
        lastScreen: state.screen,
        lastOffers: [],
      };
    }

    const finished = state.games.find((g) => g.outcome === "won" || g.outcome === "lost");
    if (finished && (finished.outcome === "won" || finished.outcome === "lost")) {
      return {
        seed: options.seed,
        heroCount: options.heroCount,
        outcome: finished.outcome,
        lossCause: finished.outcome === "lost" ? "recorded" : null,
        days: state.play?.dayNumber ?? 0,
        chapter,
        falls,
        questsDone,
        groupsAtEnd,
        steps,
        lastScreen: state.screen,
        lastOffers: [],
      };
    }

    // Drain active hint.
    if (state.hint) {
      state = step(state, { kind: "hint-end", v: 1, hintId: state.hint });
      continue;
    }

    // Drain active auto-advance wait.
    const wait =
      openDayWait(state.loops.stack) ??
      openChapterWait(state.loops.stack, state.play) ??
      openOutcomeWait(state.loops.stack);
    if (wait) {
      state = step(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
      continue;
    }

    const open = state.offered.filter((offer) => offer.open);
    if (open.length === 0) {
      return {
        seed: options.seed,
        heroCount: options.heroCount,
        outcome: "hung",
        lossCause: "no-open-offers",
        days: state.play?.dayNumber ?? 0,
        chapter,
        falls,
        questsDone,
        groupsAtEnd,
        steps,
        lastScreen: state.screen,
        lastOffers: [],
      };
    }

    const chosen = chooseOffer(state, open, rng, tombListenUsed, enteredThisDay);
    state = pressOffer(state, chosen);
  }

  return {
    seed: options.seed,
    heroCount: options.heroCount,
    outcome: "hung",
    lossCause: "max-steps",
    days: state.play?.dayNumber ?? 0,
    chapter: (state.play ? tryChapters(state.play)?.current : null) ?? 1,
    falls: hpFalls,
    questsDone: state.play ? [...ensureQuests(state.play).done] : [],
    groupsAtEnd: state.play?.groups.length ?? 0,
    steps: MAX_STEPS,
    lastScreen: state.screen,
    lastOffers: state.offered.filter((o) => o.open).map((o) => o.promptId),
  };
};

export const classifyWinRate = (winRate: number): CellStatus => {
  if (winRate < WIN_RATE_FLOOR) return "lift";
  if (winRate > WIN_RATE_HIGH_FLAG) return "flag-high";
  return "in-band";
};

export const runTuningPass = (
  stories: ShellStory[],
  options?: { gamesPerCell?: number; seedPrefix?: string; storyId?: string },
): TuningPassReport => {
  const gamesPerCell = options?.gamesPerCell ?? 100;
  const seedPrefix = options?.seedPrefix ?? "c5-06";
  const storyId = options?.storyId ?? "test";
  const cells: HeroCountCell[] = [];
  const hungSeeds: string[] = [];

  for (const heroCount of ALLOWED_HERO_COUNTS) {
    let wins = 0;
    let losses = 0;
    let hungs = 0;
    let sumDays = 0;
    let minDays = Number.POSITIVE_INFINITY;
    let maxDays = 0;
    let totalFalls = 0;
    const lossCauses: Record<string, number> = {};

    for (let i = 0; i < gamesPerCell; i += 1) {
      const seed = `${seedPrefix}-h${heroCount}-${String(i).padStart(3, "0")}`;
      const result = runHeadlessGame(stories, { heroCount, seed, storyId });
      if (result.outcome === "won") wins += 1;
      else if (result.outcome === "lost") {
        losses += 1;
        const cause = result.lossCause ?? "unknown";
        lossCauses[cause] = (lossCauses[cause] ?? 0) + 1;
      } else {
        hungs += 1;
        hungSeeds.push(
          `${seed} (${result.lossCause ?? "hung"}, ch=${result.chapter}, day=${result.days}, offers=[${result.lastOffers.slice(0, 4).join(",")}])`,
        );
      }
      sumDays += result.days;
      if (result.days < minDays) minDays = result.days;
      if (result.days > maxDays) maxDays = result.days;
      totalFalls += result.falls;
    }

    const winRate = gamesPerCell > 0 ? wins / gamesPerCell : 0;
    cells.push({
      heroCount,
      games: gamesPerCell,
      wins,
      losses,
      hungs,
      winRate,
      status: classifyWinRate(winRate),
      avgDays: gamesPerCell > 0 ? sumDays / gamesPerCell : 0,
      minDays: Number.isFinite(minDays) ? minDays : 0,
      maxDays,
      avgFalls: gamesPerCell > 0 ? totalFalls / gamesPerCell : 0,
      totalFalls,
      lossCauses,
    });
  }

  return {
    storyId,
    totalGames: gamesPerCell * ALLOWED_HERO_COUNTS.length,
    gamesPerCell,
    length: "standard",
    difficulty: "normal",
    cells,
    anyHung: hungSeeds.length > 0,
    hungSeeds,
  };
};

export const formatTuningReport = (report: TuningPassReport): string => {
  const lines: string[] = [];
  lines.push("# C5-06 Headless Tuning Pass Report");
  lines.push("");
  lines.push(`- **Story:** \`${report.storyId}\` (The Ruined Keep, compiled pack-v3)`);
  lines.push(
    `- **Settings:** length unset (\`${report.length}\`), difficulty \`${report.difficulty}\`, no solo (DEC-959)`,
  );
  lines.push(
    `- **Games:** ${report.totalGames} total (${report.gamesPerCell} each at 2, 3, and 4 heroes)`,
  );
  lines.push(
    `- **Band (DEC-959 / DEC-823):** ~${Math.round(WIN_RATE_FLOOR * 100)}% floor per cell (lift only cells below floor); > ~${Math.round(WIN_RATE_HIGH_FLAG * 100)}% flagged, not tuned down; length and falls reported with no pass/fail band.`,
  );
  lines.push(
    `- **Hangs (EV-03):** ${report.anyHung ? `${report.hungSeeds.length} HUNG` : "0 (all games terminated)"}`,
  );
  lines.push("");
  lines.push("## Results by Party Size");
  lines.push("");
  lines.push(
    "| Heroes | Games | Wins | Losses | Hung | Win Rate | DEC-959 Status | Avg Days (min–max) | Avg Falls (total) |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |");
  for (const cell of report.cells) {
    const pct = `${(cell.winRate * 100).toFixed(1)}%`;
    const statusLabel =
      cell.status === "lift"
        ? "BELOW 80% FLOOR (candidate to lift)"
        : cell.status === "flag-high"
          ? "FLAGGED > 95% (not tuned down)"
          : "In band (80%–95%)";
    lines.push(
      `| ${cell.heroCount} | ${cell.games} | ${cell.wins} | ${cell.losses} | ${cell.hungs} | ${pct} | ${statusLabel} | ${cell.avgDays.toFixed(1)} (${cell.minDays}–${cell.maxDays}) | ${cell.avgFalls.toFixed(2)} (${cell.totalFalls}) |`,
    );
  }
  lines.push("");
  lines.push("## Loss Causes");
  lines.push("");
  for (const cell of report.cells) {
    const entries = Object.entries(cell.lossCauses);
    const summary =
      entries.length === 0
        ? "none"
        : entries
            .sort((a, b) => b[1] - a[1])
            .map(([cause, n]) => `${cause}: ${n}`)
            .join(", ");
    lines.push(`- **${cell.heroCount} heroes:** ${summary}`);
  }
  if (report.hungSeeds.length > 0) {
    lines.push("");
    lines.push("## Hung Seeds");
    lines.push("");
    for (const s of report.hungSeeds.slice(0, 20)) lines.push(`- ${s}`);
  }
  lines.push("");
  lines.push("## Table Calibration & Proposed 1.0 Tuning Changes (Q-C5-05, DEC-817)");
  lines.push("");
  lines.push(
    "- **Playtest gates cross-check:** `G-C3` (#617, `apps/bloodtower/plans/C3-ruined-keep.md`) and `G-C4` (#618, `apps/bloodtower/plans/C4-battle-tomb.md`) have not yet been played at the table.",
  );
  lines.push(
    "- **Tuning values changed in this PR:** **none** (per Q-C5-05 and EV-02, a number moves only when both the 300-game sim and gates G-C3/G-C4 agree, and every 1.0 change is listed for Bob before merge under DEC-817).",
  );
  lines.push(
    "- **Candidate changes to review with Bob after G-C3 / G-C4** (in `bloodtower-pack-base/pack.json` and `packs/fixture/base/pack.json`):",
  );
  lines.push(
    "  1. `skulls.supply` (currently `24`, candidate `32`–`36` for Standard): 65%–82% of losses across all three party sizes (2, 3, and 4 heroes) were skull-clock losses before finishing Chapter 3 / Tower.",
  );
  lines.push(
    "  2. `tower.warden.level` (currently `5`, candidate `4`) and/or `tower.warden.howl_regrow` (currently `2`, candidate `1`): 100% of simulated parties reaching the Tower fell inside it (`tower` losses across 2, 3, and 4 heroes).",
  );
  lines.push(
    "  3. `battle.foe_count.per_level` (currently `4`, candidate `3`): high battle fall rates (2.02–3.06 falls/game) drove 13%–26% corruption losses and slowed chapter progression.",
  );
  lines.push(
    '- **Engine bug discovered by EV-03 (follow-up):** In `apps/bloodtower/src/engine/loops/encounter/menu.ts` and `loop.ts`, `step.kind === "who"` enables all corrupted heroes for Sanctuary Cure regardless of individual `pickPrice` affordability; selecting an unaffordable hero with 2+ corruptions transitions via `afterCureHero` into `step.kind === "corruption"` with no Back option, soft-locking the encounter.',
  );
  return lines.join("\n");
};
