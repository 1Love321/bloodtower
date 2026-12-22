import { describe, expect, it } from "vitest";
import { neighborsOf } from "../chapter/board.ts";
import { initPlayState } from "../chapter/playState.ts";
import { configureQuests, ensureQuests } from "../quest/store.ts";
import { questLeads, spacesFrom } from "./leads.ts";
import { PROVING_GROUNDS_PLAY } from "./playContent.ts";

/** #1192: where the open quests are, read from the Board and written nowhere. */

const FOREST = "N-muted-forest";
const VILLAGE = "N-egans-end";

const game = () => {
  const play = initPlayState("leads", PROVING_GROUNDS_PLAY);
  configureQuests(play, { bySpace: { [VILLAGE]: "herald", [FOREST]: "ambush" } });
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  return { play, group, hero: group.heroIds[0] ?? "" };
};

describe("spacesFrom", () => {
  it("counts roads: 0 here, 1 for each neighbour, and the same both ways", () => {
    const board = PROVING_GROUNDS_PLAY.board;
    const away = spacesFrom(board, VILLAGE);
    expect(away.get(VILLAGE)).toBe(0);
    for (const space of neighborsOf(board, VILLAGE)) expect(away.get(space.id)).toBe(1);
    expect(away.get(FOREST)).toBe(spacesFrom(board, FOREST).get(VILLAGE));
    expect(away.size).toBe(board.spaces.length);
  });

  it("knows nothing from a space the Board does not have", () => {
    expect(spacesFrom(PROVING_GROUNDS_PLAY.board, "nowhere").size).toBe(0);
  });
});

describe("questLeads", () => {
  it("lists the nearest first, from where the acting party stands", () => {
    const { play, group, hero } = game();
    group.spaceId = FOREST;
    expect(questLeads(play, hero).map((lead) => [lead.name, lead.spaces === 0])).toEqual([
      ["The Ambush", true],
      ["The Herald", false],
    ]);
    group.spaceId = VILLAGE;
    expect(questLeads(play, hero)[0]).toMatchObject({ questId: "herald", spaces: 0 });
  });

  it("drops a finished quest, and changes nothing in the game", () => {
    const { play, hero } = game();
    ensureQuests(play).done.push("ambush");
    const before = JSON.stringify(play.groups);
    expect(questLeads(play, hero).map((lead) => lead.questId)).toEqual(["herald"]);
    expect(JSON.stringify(play.groups)).toBe(before);
  });

  it("says a distance is unknown, never zero, for a party off the Board", () => {
    const { play, group, hero } = game();
    group.spaceId = "nowhere";
    expect(questLeads(play, hero).map((lead) => lead.spaces)).toEqual([null, null]);
  });
});
