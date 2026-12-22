import type { BoardView } from "../../../protocols/v2/views.ts";
import { type BoardGraph, neighborsOf } from "../chapter/board.ts";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { openQuestTokens } from "../quest/store.ts";
import { questName } from "./boardCheck.ts";

export type QuestLead = NonNullable<NonNullable<BoardView["table"]>["leads"]>[number];

/** How many spaces each space of the Board is from `from`. A space no road reaches is left out. */
export const spacesFrom = (board: BoardGraph, from: string): ReadonlyMap<string, number> => {
  const away = new Map<string, number>();
  if (!board.spaceById.has(from)) return away;
  away.set(from, 0);
  // A Map walks the entries added while it runs, so this is the breadth-first queue.
  for (const [id, steps] of away) {
    for (const space of neighborsOf(board, id)) {
      if (!away.has(space.id)) away.set(space.id, steps + 1);
    }
  }
  return away;
};

/**
 * #1192: the quests whose tokens stand on the Board, and how far each is from the party the TV
 * follows. It says where, never how: the table picks its own road. The nearest comes first.
 */
export const questLeads = (play: PlayState, actingHeroId: string | null): QuestLead[] => {
  const board = play.content.board;
  const group =
    play.groups.find((row) => actingHeroId !== null && row.heroIds.includes(actingHeroId)) ??
    play.groups[0];
  const tokens = openQuestTokens(play);
  if (tokens.length === 0) return [];
  const away = group ? spacesFrom(board, group.spaceId) : null;
  const detours = new Set(tryChapters(play)?.plan.route?.detours.map((detour) => detour.id) ?? []);
  return tokens
    .map((token) => ({
      questId: token.questId,
      name: questName(token.questId),
      spaceId: token.spaceId,
      spaceName: token.spaceName,
      kingdomLabel: board.kingdoms.find((row) => row.id === token.kingdom)?.label ?? token.kingdom,
      spaces: away?.get(token.spaceId) ?? null,
      detour: detours.has(token.questId),
    }))
    .sort((a, b) => (a.spaces ?? 99) - (b.spaces ?? 99));
};
