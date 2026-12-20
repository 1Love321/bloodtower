import type { TowerScene } from "../../../protocols/v2/views.ts";
import { seatOrder } from "../../rules/purse/index.ts";
import type { PlayState } from "../chapter/playState.ts";
import { heroSheet, peekClock } from "../day/clock.ts";
import { TOWER_LEVELS } from "./deal.ts";
import { TOWER_LOOP_ID, type TowerLocal, type TowerVerb, towerPrompt, towerVerbs } from "./loop.ts";
import { nextRoom, roomsOf, type TowerRecord, type TowerRoom, towerRecordOf } from "./record.ts";

/* The Tower as the board and the iPads see it (C5/07), read from its loop frame and the record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

/** The room the view half shows, and what is in it. */
const shownRoom = (
  local: TowerLocal,
  record: TowerRecord,
): { view: TowerScene["view"]; room: TowerRoom } => {
  const rooms = roomsOf(record);
  const at = (key: string | undefined) => rooms.find((row) => row.key === key);
  const next = nextRoom(record) ?? rooms.at(-1);
  if (!next) throw new Error("The Tower has no rooms.");
  if (local.step.kind === "battle") return { view: "battle", room: next };
  const sprung = at(local.sprung?.room);
  if (sprung) return { view: "trap", room: sprung };
  // The stairs belong to the level whose stair room was just won.
  if (record.climbPending) {
    const beaten = rooms[rooms.findIndex((row) => row.key === next.key) - 1];
    if (!beaten) {
      throw new Error(
        `The Tower's record says there are stairs to climb, but no room comes before ${next.key}.`,
      );
    }
    return { view: "stairs", room: beaten };
  }
  if (next.kind === "warden" && record.found.includes(next.key)) {
    return { view: "warden", room: next };
  }
  const latest = at(record.found.at(-1));
  if (latest?.kind === "shrine" && !record.rested.includes(latest.key)) {
    return { view: "shrine", room: latest };
  }
  return { view: "door", room: next };
};

export const towerSceneOf = (play: PlayState, stack: Stack, nameOf: NameOf): TowerScene | null => {
  const frame = stack.find((row) => row.loopId === TOWER_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as TowerLocal;
  const record = towerRecordOf(play);
  if (!record) throw new Error("The Tower loop runs and the game has no Tower.");
  const group = play.groups.find((row) => row.id === local.groupId);
  if (!group) throw new Error(`The Tower holds unknown group ${local.groupId}.`);
  const { view, room } = shownRoom(local, record);
  const levelName = TOWER_LEVELS[room.level];
  if (!levelName) throw new Error(`The Tower has no level ${room.level + 1}.`);
  const verbs = towerVerbs(local, record);
  const press = (verb: TowerVerb): string | null =>
    verbs.includes(verb) ? towerPrompt(local.groupId, local.serial, verb) : null;
  const heroIds = seatOrder(play, group.heroIds);
  return {
    groupId: local.groupId,
    heroIds,
    level: room.level + 1,
    levelName,
    roomsFound: record.found.length,
    view,
    rooms: roomsOf(record)
      .filter((row) => row.level === room.level)
      .map((row) => ({
        key: row.key,
        // An unopened room keeps its secret.
        kind: record.found.includes(row.key) ? row.kind : null,
        current: row.key === room.key,
        cleared: record.cleared.includes(row.key),
      })),
    heroes: heroIds.map((heroId) => {
      const clock = peekClock(play);
      const hp = clock ? heroSheet(clock, heroId).hp : undefined;
      return {
        heroId,
        name: nameOf(heroId),
        hp: hp ? { hp: hp.hp, max: hp.max } : null,
        lost: local.sprung?.lost[heroId] ?? null,
      };
    }),
    open: press("open"),
    climb: press("climb"),
    rest: press("rest"),
    retreat: press("retreat"),
    proceed: press("continue"),
    fight: press("fight"),
  };
};
