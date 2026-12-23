import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import boardJson from "../../engine/board/spaces.json" with { type: "json" };
import { pageServerOrigin } from "./serverOrigin.ts";
import {
  followedGroup,
  movesText,
  storyPainting,
  type TravelGroup,
  travelPainting,
} from "./travelScene.ts";

/** A story's compiled pack holds the base pack's files too, so either folder will do. */
const FIXTURE_ART = ["story", "base"].map((pack) =>
  resolve(import.meta.dirname, "../../../../../packs/fixture", pack, "assets"),
);
const PUBLIC = resolve(import.meta.dirname, "../public");

const group = (heroId: string, over: Partial<TravelGroup> = {}): TravelGroup => ({
  heroId,
  heroName: heroId,
  kingdom: "N",
  kingdomLabel: "Arisilon (N)",
  spaceId: "N-egans-end",
  spaceName: "Egan’s End",
  building: null,
  inside: false,
  alone: true,
  ...over,
});
type Table = Parameters<typeof followedGroup>[0];

describe("the road on the TV (#1187)", () => {
  it("has a painting on disk for every space of the Board", () => {
    for (const space of boardJson.spaces) {
      const building = "building" in space ? (space.building ?? null) : null;
      const { file } = travelPainting({ spaceId: space.id, building });
      const paths = file.startsWith("/")
        ? [resolve(PUBLIC, `.${file}`)]
        : FIXTURE_ART.map((dir) => resolve(dir, file));
      expect(paths.some(existsSync), `${space.id}: ${file}`).toBe(true);
    }
  });

  it("gives each terrain a painting of its own, with no regrade (#1193)", () => {
    const spaces = new Map(boardJson.spaces.map((space) => [space.terrain, space.id]));
    const shown = [...spaces].map(([terrain, spaceId]) => {
      const painting = travelPainting({ spaceId, building: null });
      expect(painting).toEqual({ file: `painting.terrain-${terrain}.webp` });
      return painting.file;
    });
    expect(new Set(shown).size).toBe(6);
  });

  it("shows a space the Board does not have as open road, and a fallen building as fallen", () => {
    expect(travelPainting({ spaceId: "nowhere", building: null }).file).toMatch(/\.webp$/);
    const fallen = travelPainting({ spaceId: "x", building: "village", fallen: true });
    expect(fallen).toEqual({ file: "place-village.jpg", grade: "fallen" });
  });

  it("shows the story's picture on a first arrival, and only then (#1260)", () => {
    type Stage = Parameters<typeof storyPainting>[0];
    const stage = (over: object = {}, context: object = {}) =>
      ({
        beat: "space.arrive",
        layer: "story",
        backdrop: "http://host/packs/story/assets/bd.egans-end.webp",
        context: { space: "N-egans-end", first_visit: true, ...context },
        ...over,
      }) as unknown as Stage;
    const here = { spaceId: "N-egans-end" };
    const file = "http://host/packs/story/assets/bd.egans-end.webp";
    expect(storyPainting(stage(), here)).toEqual({ file });
    expect(storyPainting(stage(), { ...here, fallen: true })).toEqual({ file, grade: "fallen" });
    // The server sends a path; it is read from the host the page came from.
    const path = "/packs/story/media/bd.egans-end.webp";
    expect(storyPainting(stage({ backdrop: path }), here)).toEqual({
      file: `${pageServerOrigin()}${path}`,
    });
    for (const other of [
      null,
      stage({}, { first_visit: false }),
      stage({}, { first_visit: undefined }),
      stage({}, { space: "N-fivepint" }),
      stage({ layer: "base" }),
      stage({ beat: "day.dawn" }),
      stage({ backdrop: null }),
    ])
      expect(storyPainting(other, here)).toBeNull();
  });

  it("follows the acting group, by its lead or by any hero in it, else the first", () => {
    const second = group("hero-c", {
      heroes: ["hero-c", "hero-d"].map((heroId) => ({
        heroId,
        heroName: heroId,
        hp: null,
        out: false,
        corruptions: 0,
      })),
    });
    const at = (actingHeroId: string | null) =>
      followedGroup({ groups: [group("hero-a"), second], actingHeroId } as unknown as Table)
        ?.heroId;
    expect(at("hero-c")).toBe("hero-c");
    expect(at("hero-d")).toBe("hero-c");
    expect(at(null)).toBe("hero-a");
    expect(followedGroup({ groups: [], actingHeroId: null } as unknown as Table)).toBeNull();
  });

  it("counts zero, one and many, and never shows an unknown count as zero", () => {
    expect(movesText(0)).toEqual({ count: "0", words: "moves left" });
    expect(movesText(1)).toEqual({ count: "1", words: "move left" });
    expect(movesText(5)).toEqual({ count: "5", words: "moves left" });
    expect(movesText(null)).toEqual({ count: "–", words: "Moves unavailable" });
  });
});
