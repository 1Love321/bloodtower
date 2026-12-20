import { AUTO_ADVANCE_MS, TOMB_DIRECTIONS, type TombScene } from "../../../protocols/v2/views.ts";
import type { PlayState } from "../chapter/playState.ts";
import { heroSheet, peekClock } from "../day/clock.ts";
import type { Cell, Door } from "./layout.ts";
import {
  doorsAt,
  heroesOf,
  TOMB_LOOP_ID,
  type TombLocal,
  type TombStep,
  tombOffersOf,
  tombPrompt,
} from "./loop.ts";
import { type TombRecord, tombRecordOf } from "./record.ts";

/* The Tomb as the board and the iPads see it (C4/12), read from its loop frame and its record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

const side = (from: Cell, to: Cell) => {
  if (to.x > from.x) return "east" as const;
  if (to.x < from.x) return "west" as const;
  return to.y > from.y ? ("south" as const) : ("north" as const);
};

const viewKind = (local: TombLocal): TombScene["view"] => {
  const { step } = local;
  if (step.kind !== "room") return step.kind;
  return local.at === "exit" ? "exit" : "corridors";
};

const mapRooms = (record: TombRecord, at: Door): TombScene["rooms"] =>
  record.found.map((id, index) => {
    const room = record.layout.rooms[id];
    if (!room) throw new Error(`The tomb has no room ${id}.`);
    return {
      number: index + 1,
      x: room.x,
      y: room.y,
      current: at === id,
      doors: Object.values(room.doors).map((door) => {
        const next = door === "exit" ? record.layout.exit : record.layout.rooms[door];
        if (!next) throw new Error(`Room ${id} opens on no room ${String(door)}.`);
        return side(room, next);
      }),
    };
  });

const trapOf = (
  play: PlayState,
  step: Extract<TombStep, { kind: "trap" }>,
  heroIds: readonly string[],
  promptFor: (heroId: string) => string,
  nameOf: NameOf,
): NonNullable<TombScene["trap"]> => ({
  kind: step.trap,
  heroes: heroIds.map((heroId) => {
    const clock = peekClock(play);
    const hp = clock ? heroSheet(clock, heroId).hp : undefined;
    return { heroId, name: nameOf(heroId), hp: hp ? { hp: hp.hp, max: hp.max } : null };
  }),
  victims: step.applied
    ? []
    : heroIds.map((heroId) => ({ heroId, name: nameOf(heroId), promptId: promptFor(heroId) })),
  wait:
    step.wait && !step.waitDone
      ? { holdMs: step.wait.maxMs ?? AUTO_ADVANCE_MS, lineId: step.wait.lineId }
      : null,
});

export const tombSceneOf = (play: PlayState, stack: Stack, nameOf: NameOf): TombScene | null => {
  const frame = stack.find((row) => row.loopId === TOMB_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as TombLocal;
  const record = tombRecordOf(play, local.questId);
  if (!record) throw new Error(`The Tomb loop runs and ${local.questId} has no tomb.`);
  const heroIds = heroesOf(play, local.groupId);
  const offered = new Set(tombOffersOf(local, record, heroIds).map((row) => row.promptId));
  const press = (verb: Parameters<typeof tombPrompt>[2], arg?: string): string | null => {
    const id = tombPrompt(local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const doors = doorsAt(record, local.at);
  const { step } = local;
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    view: viewKind(local),
    roomsFound: record.found.length,
    // DEC-487: what the present heroes bring against the Undead.
    advantage: heroIds.reduce((sum, id) => {
      const clock = peekClock(play);
      const advantages = clock ? (heroSheet(clock, id).advantages ?? []) : [];
      return sum + advantages.reduce((all, a) => all + a.value, 0);
    }, 0),
    rooms: mapRooms(record, local.at),
    exit: { x: record.layout.exit.x, y: record.layout.exit.y, current: local.at === "exit" },
    corridors: TOMB_DIRECTIONS.map((direction) => {
      const door = doors[direction];
      const open =
        door !== undefined &&
        (step.kind === "room" || (step.kind === "threshold" && step.direction === direction));
      const listened = door !== undefined && local.listened.includes(door);
      return {
        direction,
        open,
        listened,
        // The card of a listened corridor drops Listen and strikes Bold out (mockup "After Listen").
        listen: listened ? null : press("listen", direction),
        bold: press("bold", direction),
        guard: press("guard", direction),
      };
    }),
    leave: press("leave"),
    heard: local.heard
      ? {
          direction: local.heard.direction,
          sound: `snd.listen-${local.heard.hint}`,
          serial: local.heard.serial,
        }
      : null,
    trap:
      step.kind === "trap"
        ? trapOf(play, step, heroIds, (id) => press("victim", id) ?? "", nameOf)
        : null,
    signet:
      step.kind === "signet"
        ? {
            item: step.item,
            picks: heroIds.map((heroId) => ({
              heroId,
              name: nameOf(heroId),
              promptId: tombPrompt(local.groupId, local.serial, "signet", heroId),
            })),
          }
        : null,
  };
};

/** The words on a Tomb press (Copy table, C4/12). */
export const tombLabel = (promptId: string, nameOf: NameOf): string => {
  const [, , , verb, arg] = promptId.split("--");
  switch (verb) {
    case "listen":
      return "Listen";
    case "bold":
      return "Bold";
    case "guard":
      return "On guard";
    case "leave":
      return "Leave";
    default:
      return arg ? nameOf(arg) : "Choose";
  }
};
