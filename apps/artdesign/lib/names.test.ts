// Plain names and story order for the wall (issue #1244).

import type { SourceBasePack, SourceStoryPack } from "@dark-tower/pack-core";
import { sourceBasePackSchema, sourceStoryPackSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { basePackJson, storyPackJson } from "./fixtures.ts";
import { findPieces, needOf, spoken, wallOf } from "./names.ts";
import { buildRows, type Row } from "./rows.ts";

const picture = (more: object = {}) => ({ type: "atomic", kind: "image", file: "p.png", ...more });
const voice = (more: object = {}) => ({ type: "atomic", kind: "voice", file: "v.ogg", ...more });
const baseJson = basePackJson();
const base = sourceBasePackSchema.parse({
  ...baseJson,
  assets: {
    ...baseJson.assets,
    "por.sage": { type: "atomic", kind: "portrait", file: "img/sage.png" },
    "por.sage~grim": { type: "atomic", kind: "portrait", file: "img/grim.png" },
  },
}) as SourceBasePack;
const storyJson = storyPackJson();
const raw = {
  ...storyJson,
  chapters: [
    { index: 2, id: "the-keep", quests: [] },
    { index: 1, id: "the-roads", quests: [{ id: "herald", place: { space: "N-egans-end" } }] },
  ],
  items: [{ id: "signet", label: "The Warden's Signet", from: { quest: "herald" } }],
};
const story = sourceStoryPackSchema.parse({
  ...storyJson,
  assets: {
    ...storyJson.assets,
    "painting.cover": picture(),
    "painting.ch1-the-roads": picture(),
    "painting.ch2-the-keep": picture({ status: "draft" }),
    "bd.egans-end": picture({ lore: "Egan's End, at dusk: a well." }),
    "item.signet": picture(),
    "vo.warden.herald": voice({ text: "The gate stays shut." }),
    "painting.finale-win": picture(),
  },
}) as SourceStoryPack;
const rows = buildRows({ mode: "story", base, story });
const wall = wallOf({ rows, pack: raw, base, story: true });
const named = (key: string) =>
  wall
    .flatMap((group) => group.pieces.map((p) => ({ ...p, group: group.title })))
    .find((p) => p.key === key);

describe("wallOf", () => {
  it("hangs every row exactly once", () => {
    const keys = wall.flatMap((group) => group.pieces.map((piece) => piece.key));
    expect([...keys].sort()).toEqual(rows.map((row) => row.key).sort());
  });

  it("puts the chapters in story order, whatever order the pack lists them in", () => {
    const titles = wall.map((group) => group.title);
    expect(titles.slice(0, 3)).toEqual([
      "Opening",
      "Chapter 1 · The Roads",
      "Chapter 2 · The Keep",
    ]);
    expect(titles).toContain("Endings");
  });

  it("takes names from the words saved in the pack", () => {
    expect(named("assets:bd.egans-end")).toMatchObject({
      title: "Egan's End",
      group: "Chapter 1 · The Roads",
    });
    expect(named("assets:item.signet")).toMatchObject({
      title: "The Warden's Signet",
      group: "Chapter 1 · The Roads",
    });
    expect(named("assets:vo.warden.herald")?.title).toBe("The gate stays shut.");
    expect(named("characters:sage")?.title).toBe("Old Sage");
    expect(named("assets:por.sage~grim")?.title).toBe("Old Sage, grim");
  });

  it("folds away parts and what the base pack shares", () => {
    const folded = wall.filter((group) => group.folded).map((group) => group.title);
    expect(folded).toEqual(["Shared by every story", "Moments and parts"]);
  });

  it("does not leave a cut-off line with a full stop before the ellipsis", () => {
    const long =
      "The roads are clear, and a seal breaks like an old oath giving way. And then the night.";
    const [row] = rows.filter((item) => item.key === "assets:vo.warden.herald");
    const changed = { ...(row as Row), value: { text: long } };
    const [group] = wallOf({ rows: [changed], pack: raw, base, story: true });
    expect(group?.pieces[0]?.title).toMatch(/[a-z]…$/);
  });
});

it("rewords an id only as a last resort", () => {
  expect(spoken("painting.blade-tomb~left-wall")).toBe("Blade tomb, left wall");
  expect(spoken("cover")).toBe("Cover");
});

it("says what a piece needs, and nothing of what another pack owns", () => {
  const cover = rows.find((row) => row.key === "assets:painting.cover") as Row;
  expect(needOf(cover)).toBeNull();
  expect(needOf({ ...cover, standIn: true })).toBe("art");
  expect(needOf({ ...cover, standIn: true, readOnly: true })).toBeNull();
  expect(needOf({ ...cover, status: "draft" })).toBe("draft");
  expect(needOf({ ...cover, status: "missing", media: undefined })).toBe("missing");
});

it("finds pieces by title, saved words, heading or id", () => {
  const hits = (query: string) =>
    findPieces(wall, query).flatMap((group) => group.pieces.map((piece) => piece.key));
  expect(hits("dusk")).toEqual(["assets:bd.egans-end"]);
  expect(hits("vo.warden")).toEqual(["assets:vo.warden.herald"]);
  expect(hits("chapter 2")).toEqual(["assets:painting.ch2-the-keep"]);
  expect(hits("  ")).toHaveLength(rows.length);
});
