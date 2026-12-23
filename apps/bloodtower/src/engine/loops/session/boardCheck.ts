import type { GearBoardCheck } from "../../../protocols/v2/views.ts";
import { QUEST_TOKEN_NAMES } from "../../views/chapter.ts";
import { spaceName } from "../chapter/board.ts";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { detourRows } from "../chapter/route.ts";
import { captureClock, knownSkulls } from "../day/clock.ts";
import { openQuestTokens } from "../quest/store.ts";
import type { TowerLocal } from "../tower/loop.ts";
import type { ShellState } from "./state.ts";

/*
 * DEC-978, UI-033: Check the Board, the iPad Menu's read-only look at the table. This reads the game
 * and writes nothing: no move, no random draw, no encounter, no tower command. A count the game does
 * not hold reads "unavailable", never 0.
 */

const UNAVAILABLE = "unavailable" as const;

/** Names the Board's quest markers by id; a quest the list does not know shows its id. */
const QUEST_NAMES: Record<string, string> = {
  ...QUEST_TOKEN_NAMES,
  herald: "The Herald",
  ambush: "The Ambush",
  lock: "The Lock",
  "last-stand": "The Last Stand",
};

export const questName = (id: string): string => QUEST_NAMES[id] ?? id;

/** The groups now inside the Tower: a group there stands on no space of the Board. */
const groupsInTower = (state: ShellState): Set<string> =>
  new Set(
    state.loops.stack
      .filter((frame) => frame.loopId === "tower")
      .map((frame) => (frame.local as TowerLocal).groupId),
  );

/** Where the Warden is. Until #1102 gives him roaming moves he is never on the Board. */
export const WARDEN_ABSENT_LINE = "The Warden is not on the Board.";

export const checkTheBoard = (
  state: ShellState,
  nameOf: (heroId: string) => string,
): GearBoardCheck | null => {
  const play: PlayState | null = state.play;
  if (!play) return null;
  const board = play.content.board;
  const inTower = groupsInTower(state);
  const clock = captureClock(play);
  const chapters = tryChapters(play);
  const detours = new Set(chapters?.plan.route?.detours.map((detour) => detour.id) ?? []);

  const quests: GearBoardCheck["quests"] = [
    ...openQuestTokens(play).map((token) => ({
      id: token.questId,
      name: questName(token.questId),
      place: token.spaceName,
      kind: detours.has(token.questId) ? ("detour" as const) : ("required" as const),
      status: "open" as const,
    })),
    // DEC-968: a detour the first Tower entry closed stays listed as removed, never as done.
    ...detourRows(play)
      .filter((row) => row.state === "closed")
      .map((row) => ({
        id: row.id,
        name: questName(row.id),
        place: spaceName(board, row.spaceId),
        kind: "detour" as const,
        status: "removed" as const,
      })),
  ];

  return {
    groups: play.groups.map((group) => {
      const inside = inTower.has(group.id);
      return {
        id: group.id,
        heroes: group.heroIds.map((id) => ({ id, name: nameOf(id) })),
        place: inside ? "In the Tower" : spaceName(board, group.spaceId),
        inTower: inside,
      };
    }),
    warden: { onBoard: false, line: WARDEN_ABSENT_LINE },
    quests,
    buildings: board.spaces
      .filter((space) => Boolean(space.building))
      .map((space) => {
        const count = (clock && knownSkulls(clock, space.id)) ?? UNAVAILABLE;
        return {
          id: space.id,
          name: space.name,
          skulls: count,
          fallen: count !== UNAVAILABLE && count >= 4,
        };
      }),
    reserve: clock ? clock.supply : UNAVAILABLE,
    // Nobody reports a skull that stays inside (DEC-1003), so after a drop the count is not known.
    inside: clock && !clock.landingsUnknown ? clock.held : UNAVAILABLE,
  };
};
