import { describe, expect, it } from "vitest";
import { RUINED_KEEP_ROUTE, storyRouteOf } from "./route.ts";

const chapter = (index: number, ...ids: string[]) => ({
  index,
  quests: ids.map((id) => ({ id })),
});

describe("the Ruined Keep's route (DEC-967)", () => {
  it("is recognised by its six quests in their three chapters", () => {
    expect(
      storyRouteOf([
        chapter(1, "herald", "ambush"),
        chapter(2, "barrow", "shrine"),
        chapter(3, "lock", "last-stand"),
      ]),
    ).toBe(RUINED_KEEP_ROUTE);
  });

  it("is not given to any other story or a story with a quest moved", () => {
    expect(storyRouteOf([chapter(1, "a"), chapter(2, "b"), chapter(3, "c")])).toBeNull();
    expect(
      storyRouteOf([
        chapter(1, "herald", "ambush"),
        chapter(2, "barrow"),
        chapter(3, "lock", "last-stand", "shrine"),
      ]),
    ).toBeNull();
    expect(storyRouteOf([chapter(1, "herald", "ambush")])).toBeNull();
  });

  it("makes The Barrow and The Lock required and the Shrine and Last Stand detours", () => {
    expect(RUINED_KEEP_ROUTE.required).toEqual({
      1: ["herald", "ambush"],
      2: ["barrow"],
      3: ["lock"],
    });
    expect(RUINED_KEEP_ROUTE.detours.map((d) => d.id)).toEqual(["shrine", "last-stand"]);
    expect(RUINED_KEEP_ROUTE.unlockQuest).toBe("lock");
  });
});
