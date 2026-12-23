import { type GoldMap, splitLoss } from "../../rules/battle/reward.ts";
import { gainCorruption } from "../../rules/corruption/index.ts";
import { poolSides } from "../../rules/purse/index.ts";
import { nextPlayRng, type PlayState } from "../chapter/playState.ts";
import {
  ensureClock,
  heroSheet,
  isGameLost,
  setHeroSheet,
  spendTowerSkulls,
  takeSeedKingdom,
} from "../day/clock.ts";
import { kingdomFromD4 } from "../day/rules.ts";
import { pressesDrops, recordsLandings, simulateSkullDrop } from "../day/skull.ts";
import { tryShellState } from "../session/shellRef.ts";
import type { BattlePorts } from "./loop.ts";

/**
 * The battle's doors into a running game: a corruption goes through the game's own draw and record
 * (a third one sets the clock's loss, DEC-676), any game loss already set stops the battle, and a
 * landed trait card reaches the game's skulls and gold (DEC-559). `groupId` names the group whose
 * purse an Undead card takes from; without it the card takes nothing.
 */
export const playPorts = (play: PlayState, seed: string, groupId?: string): BattlePorts => ({
  corrupt: (heroId) => {
    const gained = gainCorruption(play, seed, heroId);
    return { count: gained.count, lost: gained.lost };
  },
  gameLost: () => isGameLost(play),
  // DEC-559, DEC-305: without the Tower the drop is the game's simulated one, through the same checks
  // as a night's skull, so the last skull or a fourth fallen building loses at once. With the Tower
  // only the reserve goes down, and the table keeps where the skull stands (DEC-1003); telling it
  // when to move the skull is DEC-1011's (#1224). A Magic card's skull goes through the Tower, which
  // then senses it: it is paid for here and is not tonight's (DEC-1011).
  dropSkull: (kind) => {
    if (tryShellState()?.towerLinked && !recordsLandings()) {
      const spent = spendTowerSkulls(play, 1);
      if (kind === "magic" && !pressesDrops()) ensureClock(play).night.battle += spent;
      return { spaceId: null, lost: isGameLost(play) };
    }
    const clock = ensureClock(play);
    const drawKingdom = () =>
      takeSeedKingdom(clock) ??
      kingdomFromD4(nextPlayRng(seed, play).roll(clock.tuning.kingdomDie).total);
    const drop = simulateSkullDrop(seed, drawKingdom);
    return { spaceId: drop.landed ? drop.spaceId : null, lost: isGameLost(play) };
  },
  loseGold: (amount) => {
    if (!groupId) return 0;
    const heroes = poolSides(play, groupId).present;
    const clock = ensureClock(play);
    const gold: GoldMap = Object.fromEntries(
      heroes.map((id) => [id, heroSheet(clock, id).gold ?? 0]),
    );
    const split = splitLoss(gold, heroes, amount);
    for (const id of heroes) {
      const after = split.gold[id];
      const sheet = heroSheet(clock, id);
      if (after !== undefined && after !== (sheet.gold ?? 0)) {
        setHeroSheet(play, id, { ...sheet, gold: after });
      }
    }
    return split.paid;
  },
});
