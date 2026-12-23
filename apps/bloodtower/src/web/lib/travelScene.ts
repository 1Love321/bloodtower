import type { BoardView } from "bloodtower-protocols";
import boardJson from "../../engine/board/spaces.json" with { type: "json" };
import { placeStillFile } from "./packAsset.ts";
import { pageServerOrigin } from "./serverOrigin.ts";

type Table = NonNullable<BoardView["table"]>;
export type TravelGroup = Table["groups"][number];

const TERRAIN_OF: ReadonlyMap<string, string> = new Map(
  boardJson.spaces.map((space) => [space.id, space.terrain]),
);

/** The printed terrain of a space on the Board, or null for one the Board does not have. */
export const terrainOf = (spaceId: string): string | null => TERRAIN_OF.get(spaceId) ?? null;

type Painting = { file: string; grade?: string };

/**
 * The painting each terrain is shown with. The packs have no terrain paintings of their own yet:
 * these are the story's paintings of the same country. Desert and lake have none that fits, so
 * they are another painting in a different light until their own are made.
 */
const TERRAIN_PAINTINGS: Record<string, Painting> = {
  forest: { file: "painting.ch1-the-roads.webp" },
  hills: { file: "painting.quest-shrine.webp" },
  grasslands: { file: "painting.ch3-the-tower.webp" },
  mountains: { file: "/landing/hero.webp" },
  desert: { file: "painting.ch3-the-tower.webp", grade: "desert" },
  lake: { file: "/landing/hero.webp", grade: "lake" },
};

const OPEN_ROAD: Painting = { file: "painting.ch1-the-roads.webp" };

/**
 * #1192: the story's own painting of a place, while its quest waits there. Only where the quest is
 * the place itself: the Ambush's shows the raiders, who have not stepped out yet.
 */
const QUEST_GROUND: Record<string, string> = {
  barrow: "painting.ch2-the-keep.webp",
  shrine: "painting.quest-shrine.webp",
  lock: "painting.keep-sealed-door.webp",
  "last-stand": "painting.quest-last-stand.webp",
};

/** What the TV shows behind a group: its quest's place, else its building, else its terrain. */
export const travelPainting = (
  group: Pick<TravelGroup, "spaceId" | "building" | "fallen">,
  leads: Table["leads"] = undefined,
): Painting => {
  const quest = leads?.find((lead) => lead.spaceId === group.spaceId);
  const ground = quest && !group.fallen ? QUEST_GROUND[quest.questId] : undefined;
  if (ground) return { file: ground };
  if (group.building) {
    const file = placeStillFile(`place.${group.building}`);
    return group.fallen ? { file, grade: "fallen" } : { file };
  }
  return TERRAIN_PAINTINGS[terrainOf(group.spaceId) ?? ""] ?? OPEN_ROAD;
};

/**
 * The story's own picture of a place, on a party's first arrival there (#1260; Bob, 2026-12-23).
 * It wins over the place's picture for as long as that beat is the one on stage. Null on a later
 * visit, for another party's place, and when the story stages no picture.
 */
export const storyPainting = (
  stage: BoardView["stage"],
  group: Pick<TravelGroup, "spaceId" | "fallen">,
): Painting | null => {
  if (
    stage?.beat !== "space.arrive" ||
    stage.layer !== "story" ||
    stage.context.first_visit !== true ||
    stage.context.space !== group.spaceId ||
    !stage.backdrop
  )
    return null;
  const file = stage.backdrop.startsWith("/")
    ? `${pageServerOrigin()}${stage.backdrop}`
    : stage.backdrop;
  return group.fallen ? { file, grade: "fallen" } : { file };
};

/** The group whose turn it is, else the first: the one the TV follows. */
export const followedGroup = (table: Table): TravelGroup | null =>
  table.groups.find(
    (group) =>
      group.heroId === table.actingHeroId ||
      group.heroes?.some((hero) => hero.heroId === table.actingHeroId),
  ) ??
  table.groups[0] ??
  null;

/** "3 moves left". An unknown count says so and is never shown as zero. */
export const movesText = (moves: number | null | undefined): { count: string; words: string } =>
  moves == null
    ? { count: "–", words: "Moves unavailable" }
    : { count: String(moves), words: moves === 1 ? "move left" : "moves left" };
