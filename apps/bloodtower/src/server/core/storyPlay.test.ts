import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";

const packsDir = FIXTURE_PACKS_DIR;

const storyOf = (catalog: ReturnType<typeof loadStoryCatalog>, id: string) =>
  catalog.stories.find((story) => story.card.id === id);

const copyPacks = (): string => {
  const root = mkdtempSync(join(tmpdir(), "story-play-"));
  for (const id of ["base", "test", "dracula"]) {
    cpSync(join(packsDir, id), join(root, id), { recursive: true });
  }
  return root;
};

describe("the loader gives a story its quests and chapter plan (F1/03)", () => {
  it("EV-01: The Ruined Keep has its quests, scenes and chapter plan; the unready Dracula door has none", () => {
    const catalog = loadStoryCatalog(packsDir);
    expect(catalog.issues).toEqual([]);
    const play = storyOf(catalog, "test")?.play;
    expect(play).toBeDefined();
    if (!play) return;
    const quests = play.quests.chapters.map((chapter) => ({
      index: chapter.index,
      quests: chapter.quests.map((q) => [q.id, q.scene, q.place?.space]),
    }));
    expect(quests).toEqual([
      {
        index: 1,
        quests: [
          ["herald", "herald", "N-egans-end"],
          ["ambush", "ambush", "N-muted-forest"],
        ],
      },
      {
        index: 2,
        quests: [
          ["barrow", undefined, "E-utars-barrows"],
          ["shrine", "shrine", "E-greater-tombstones"],
        ],
      },
      {
        index: 3,
        quests: [
          ["lock", "lock", "S-howling-desert"],
          ["last-stand", "last-stand", "W-the-grass-sea"],
        ],
      },
    ]);
    expect((play.quests.scenes ?? []).map((scene) => scene.id).sort()).toEqual(
      ["ambush", "herald", "last-stand", "lock", "shrine", "tower-end"].sort(),
    );
    const plan = play.chapters;
    expect(plan).not.toBeNull();
    expect(plan?.chapters).toEqual([
      {
        id: "the-roads",
        index: 1,
        kingdoms: ["N"],
        quests: [
          { id: "herald", spaceId: "N-egans-end" },
          { id: "ambush", spaceId: "N-muted-forest" },
        ],
      },
      {
        id: "the-keep",
        index: 2,
        kingdoms: ["N", "E"],
        quests: [
          { id: "barrow", spaceId: "E-utars-barrows" },
          { id: "shrine", spaceId: "E-greater-tombstones" },
        ],
      },
      {
        id: "the-tower",
        index: 3,
        kingdoms: ["N", "E", "S", "W"],
        quests: [
          { id: "lock", spaceId: "S-howling-desert" },
          { id: "last-stand", spaceId: "W-the-grass-sea" },
        ],
      },
    ]);
    // Chapter N breaks seal N; each takes the base pack's boon at its place (#450).
    expect(plan?.seals).toEqual([
      {
        id: "road-seal",
        name: "The Road Seal",
        glyph: "glyph-road",
        boon: "the long road gives a little: your next roll gets +1 move",
        moves: 1,
        line: "seal-break.01~vo-01",
        caption:
          "The roads are clear, and a seal breaks like an old oath giving way. Ahead stands the Ruined Keep.",
      },
      {
        id: "keep-seal",
        name: "The Keep Seal",
        glyph: "glyph-keep",
        boon: "the old stone holds you steady: your next roll gets +1 move",
        moves: 1,
        line: "seal-break.02~vo-01",
        caption: "The Keep gives up its dead, and a second seal cracks. The Tower waits.",
      },
      {
        id: "warden-seal",
        name: "The Warden's Seal",
        glyph: "glyph-warden",
        boon: "the Warden's mark drives you on: your next roll gets +1 move",
        moves: 1,
        line: "seal-break.03~vo-01",
        caption: "The last stand holds, and the third seal breaks. Only the Warden remains.",
      },
    ]);
    // DEC-967: the engine reads the route from the quests; the pack names none (no pack change).
    expect(plan?.route?.unlockQuest).toBe("lock");
    expect(plan?.route?.detours.map((detour) => detour.id)).toEqual(["shrine", "last-stand"]);
    const base = storyOf(catalog, "base")?.play;
    expect(base?.chapters?.route).toBeUndefined();
    expect(plan).not.toHaveProperty("c3EndAfterChapter1");
    expect(plan).not.toHaveProperty("c4EndAfterChapter3");
    expect(plan?.foeLevel).toEqual({ chapter1: 1, perChapter: 1 });
    expect(plan?.sealBreakMin).toBe(0);
    expect(storyOf(catalog, "dracula")?.play).toBeUndefined();
  });

  it("EV-02: an unplaced quest is not in its chapter's goal, and the plan reads the tuning", () => {
    const editManifest = (root: string, edit: (manifest: Record<string, any>) => void) => {
      const file = join(root, "test", "manifest.json");
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      edit(manifest);
      writeFileSync(file, JSON.stringify(manifest));
    };
    const root = copyPacks();
    try {
      editManifest(root, (manifest) => {
        const ambush = manifest.chapters[0].quests.find(
          (quest: { id: string }) => quest.id === "ambush",
        );
        expect(ambush?.place).toBeDefined();
        delete ambush.place;
      });
      const catalog = loadStoryCatalog(root);
      expect(catalog.issues).toEqual([]);
      const play = storyOf(catalog, "test")?.play;
      expect(play?.chapters?.chapters[0]?.quests).toEqual([
        { id: "herald", spaceId: "N-egans-end" },
      ]);
      expect(play?.quests.chapters[0]?.quests.map((q) => [q.id, q.scene])).toContainEqual([
        "ambush",
        "ambush",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }

    const tuned = copyPacks();
    try {
      editManifest(tuned, (manifest) => {
        expect(manifest.tuning.setup.foe_level_by_chapter.chapter_1).toBe(1);
        manifest.tuning.setup.foe_level_by_chapter.chapter_1 = 2;
      });
      const catalog = loadStoryCatalog(tuned);
      const plan = storyOf(catalog, "test")?.play?.chapters;
      expect(plan?.foeLevel.chapter1).toBe(2);
    } finally {
      rmSync(tuned, { recursive: true, force: true });
    }
  });
});
