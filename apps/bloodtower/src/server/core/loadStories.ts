import { basename } from "node:path";
import { type RuntimePack, storyRouteOf } from "@dark-tower/pack-core";
import type { PlayContent } from "../../engine/loops/chapter/playState.ts";
import { BOARD_LINE_IDS } from "../../engine/loops/game/boardLines.ts";
import { OUTCOME_LINE_IDS } from "../../engine/loops/game/outcomeLine.ts";
import { mergeSetupSteps, type ShellStory } from "../../engine/loops/session/pack.ts";
import {
  PROVING_GROUNDS_BOARD,
  PROVING_GROUNDS_PLAY,
} from "../../engine/loops/session/playContent.ts";
import type { StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import { type CompiledPack, type PackLoadIssue, scanPacks } from "../pack/runtime.ts";
import { attachPackMedia } from "./demoLine.ts";

export type StoryCatalog = {
  stories: ShellStory[];
  defaultPlay: PlayContent | null;
  issues: PackLoadIssue[];
  /** Every compiled pack found, base packs too: `/packs/<id>/…` serves their media. */
  packs: CompiledPack[];
};

const coverUrl = (packId: string, file: string) =>
  `/packs/${encodeURIComponent(packId)}/assets/${encodeURIComponent(file)}`;

/** A line's caption is `<line id>.caption`; its speaker is on a `<line id>.say` composite. */
export const CAPTION_SUFFIX = ".caption";
export const SAY_SUFFIX = ".say";

/**
 * The pack's spoken lines by id: a voice asset with its caption text and speaker, or a caption
 * alone (a line with no clip yet, which the board shows on the host's timer).
 */
export const packLines = (
  manifest: RuntimePack,
): Map<string, { speaker: string; text: string; voiced: boolean }> => {
  const lines = new Map<string, { speaker: string; text: string; voiced: boolean }>();
  const assets = manifest.assets;
  const own = (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
  for (const [id, asset] of Object.entries(assets)) {
    if (asset.type !== "atomic") continue;
    if (id.endsWith(CAPTION_SUFFIX)) continue;
    const voiced = asset.kind === "voice";
    if (!voiced && asset.kind !== "caption") continue;
    const caption = voiced ? own(`${id}${CAPTION_SUFFIX}`) : asset;
    if (caption?.type !== "atomic" || caption.kind !== "caption" || caption.text === undefined) {
      continue;
    }
    const say = own(`${id}${SAY_SUFFIX}`);
    const speaker =
      say?.type === "composite" && say.layers.speaker ? say.layers.speaker.character : "narrator";
    lines.set(id, { speaker, text: caption.text, voiced });
  }
  return lines;
};

/** pack-v2 kinds the board's media code still names (`line`, `still`, `portrait`, ...). */
const LEGACY_KIND: Record<string, string> = {
  voice: "line",
  image: "still",
  portrait: "portrait",
  mouth_set: "portrait",
  sfx: "sfx",
  ambient: "ambient",
  music: "music",
};

/** The voiced lines the board can name, and those with a clip on disk (#463). */
const narrationFrom = (pack: CompiledPack) => {
  const manifest = pack.manifest;
  const seals = new Set((manifest.seals ?? []).flatMap((seal) => (seal.voice ? [seal.voice] : [])));
  const spoken = (id: string) =>
    OUTCOME_LINE_IDS.includes(id) || BOARD_LINE_IDS.includes(id) || seals.has(id);
  const lines = [...packLines(manifest).keys()].filter(spoken);
  return { lines, clips: lines.filter((id) => pack.files.has(id)) };
};

/**
 * The story's seals, each with the base pack's boon at the same place (DEC-303, Q-C3-17). A seal
 * with no boon row is reported as a pack issue and left out.
 */
const sealDefs = (pack: CompiledPack, issues: PackLoadIssue[]) => {
  const manifest = pack.manifest;
  const lines = packLines(manifest);
  return (manifest.seals ?? []).flatMap((seal, index) => {
    const boon = manifest.seal_boons?.[index];
    if (!boon) {
      issues.push({
        rule: "P2-1",
        file: `${pack.id}/manifest.json`,
        path: `seals.${index}`,
        message: `P2-1: seal ${seal.id} has no boon: the base pack lists too few seal_boons.`,
      });
      return [];
    }
    const caption = seal.voice ? lines.get(seal.voice)?.text : undefined;
    return [
      {
        id: seal.id,
        name: seal.name,
        glyph: boon.glyph,
        boon: boon.text,
        moves: boon.move,
        ...(seal.voice ? { line: seal.voice } : {}),
        ...(caption ? { caption } : {}),
      },
    ];
  });
};

/**
 * Random placements (pack-v3): each top-level quest the story places with `space: random`. The
 * engine draws its space from the game seed when play begins (ADR 0005), so it is not fixed here.
 */
const placementsFrom = (manifest: RuntimePack) =>
  Object.entries(manifest.quests).flatMap(([id, quest]) =>
    quest.place.space === "random"
      ? [
          {
            quest: id,
            kingdom: quest.place.kingdom,
            ...(quest.place.terrain ? { terrain: quest.place.terrain } : {}),
          },
        ]
      : [],
  );

/** Named character bosses (pack-v3): chapter quests and top-level quests that name one. */
const bossesFrom = (manifest: RuntimePack): Record<string, string> => {
  const bosses: Record<string, string> = {};
  for (const [id, quest] of Object.entries(manifest.quests)) {
    if (quest.boss) bosses[id] = quest.boss;
  }
  for (const chapter of manifest.chapters ?? []) {
    for (const quest of chapter.quests) if (quest.boss) bosses[quest.id] = quest.boss;
  }
  return bosses;
};

const storyPlayData = (pack: CompiledPack, issues: PackLoadIssue[]): StoryPlayData => {
  const manifest = pack.manifest;
  const tuning = manifest.tuning;
  const chapters = manifest.chapters ?? [];
  // A chapter quest with a top-level quest's id is that quest (pack-v3): it takes the top-level
  // quest's fixed space when the chapter entry names none.
  const chapterQuests = chapters.map((chapter) => ({
    ...chapter,
    quests: chapter.quests.map((quest) => {
      const top = Object.hasOwn(manifest.quests, quest.id) ? manifest.quests[quest.id] : undefined;
      if (quest.place || !top || top.place.space === "random") return quest;
      return { ...quest, place: { space: top.place.space, type: "wild" as const } };
    }),
  }));
  const placements = placementsFrom(manifest);
  const bosses = bossesFrom(manifest);
  const route = storyRouteOf(chapterQuests);
  return {
    narration: narrationFrom(pack),
    quests: { chapters: chapterQuests, scenes: manifest.scenes, items: manifest.items },
    ...(tuning ? { tuning } : {}),
    ...(placements.length > 0 ? { placements } : {}),
    ...(Object.keys(bosses).length > 0 ? { bosses } : {}),
    chapters: tuning
      ? {
          chapters: chapterQuests.map((chapter) => ({
            id: chapter.id,
            index: chapter.index,
            kingdoms: chapter.kingdoms,
            quests: chapter.quests.flatMap((quest) =>
              quest.place ? [{ id: quest.id, spaceId: quest.place.space }] : [],
            ),
          })),
          seals: sealDefs(pack, issues),
          ...(manifest.tower ? { towerUnlock: manifest.tower.unlock } : {}),
          // DEC-967: The Ruined Keep's required quests and detours; no other story has a route.
          ...(route ? { route } : {}),
          foeLevel: {
            chapter1: tuning.setup.foe_level_by_chapter.chapter_1,
            perChapter: tuning.setup.foe_level_by_chapter.per_chapter,
          },
          sealBreakMin: tuning.skulls.seal_break.min,
        }
      : null,
  };
};

/** What a story needs to be played: without these it is listed, but Not ready. */
const missingForPlay = (manifest: RuntimePack): string[] =>
  (["players", "day", "start", "chapters"] as const).filter((key) => manifest[key] === undefined);

/** The board graph a story plays on: the physical board, with the story's day and start. */
const playContentFor = (manifest: RuntimePack): PlayContent | null => {
  if (!manifest.day || !manifest.start) return null;
  const sameAsBase =
    manifest.day.move_roll.floor === PROVING_GROUNDS_PLAY.moveRoll.floor &&
    JSON.stringify(manifest.start) === JSON.stringify(PROVING_GROUNDS_PLAY.start);
  if (sameAsBase) return PROVING_GROUNDS_PLAY;
  return {
    board: PROVING_GROUNDS_BOARD,
    moveRoll: { dice: manifest.day.move_roll.dice, floor: manifest.day.move_roll.floor },
    start: {
      mode: manifest.start.mode,
      assignments: manifest.start.assignments.map((row) => ({
        hero: row.hero,
        kingdom: row.kingdom,
      })),
    },
  };
};

const storyFrom = (pack: CompiledPack, issues: PackLoadIssue[]): ShellStory => {
  const manifest = pack.manifest;
  const missing = missingForPlay(manifest);
  if (missing.length > 0 && manifest.playable !== false) {
    issues.push({
      rule: "P2-1",
      file: `${pack.id}/manifest.json`,
      path: "(file)",
      message: `P2-1: story ${pack.id} has no ${missing.join(", ")}, so it is listed as Not ready.`,
    });
  }
  const playable = (manifest.playable ?? true) && missing.length === 0;
  const tuningHeroes = manifest.tuning?.heroes;
  const heroes = (manifest.heroes ?? []).map((hero) => {
    // The tuning key for the magic user is `magic_user`; a role with no row leaves fight and hit
    // points unset, which the board reads as unavailable.
    const key = hero.role.replace("-", "_");
    const row =
      tuningHeroes && Object.hasOwn(tuningHeroes, key)
        ? tuningHeroes[key as keyof typeof tuningHeroes]
        : undefined;
    return {
      id: hero.id,
      name: hero.name,
      card: {
        role: hero.role,
        ability: hero.ability,
        ...(row ? { fight: row.fight, hitPoints: row.hit_points } : {}),
      },
    };
  });
  const story: ShellStory = {
    card: {
      id: pack.id,
      title: manifest.name,
      tagline: manifest.tagline ?? null,
      playable,
      players: manifest.players ?? null,
      cover: pack.cover ? coverUrl(pack.id, basename(pack.cover)) : null,
    },
    settings: (manifest.settings ?? []).map((setting) => ({
      id: setting.id,
      label: setting.label,
      options: setting.options.map((option) => ({ id: option.id, label: option.label })),
      default: setting.default,
    })),
    setup: mergeSetupSteps(
      (manifest.setup ?? []).map((step) => ({ id: step.id, label: step.label })),
    ),
    heroes,
    ...(playable ? { play: storyPlayData(pack, issues) } : {}),
  };
  const indexed = new Map<string, { kind: string }>();
  for (const id of pack.files.keys()) {
    const asset = Object.hasOwn(manifest.assets, id) ? manifest.assets[id] : undefined;
    if (asset?.type !== "atomic") continue;
    // pack-v3 has no `glow` kind: a cover's mask is an image named `glow.*` (A1-8b-2).
    const kind =
      asset.kind === "image" && id.startsWith("glow.") ? "glow" : LEGACY_KIND[asset.kind];
    indexed.set(id, { kind: kind ?? asset.kind });
  }
  // The demo entry's line rows and packed files (A1-8b-2, D49). Ids only.
  attachPackMedia(story, {
    packId: pack.id,
    lines: new Map(
      [...packLines(manifest)].map(([id, line]) => [
        id,
        { speaker: line.speaker, text: line.text },
      ]),
    ),
    indexed,
  });
  return story;
};

/**
 * The stories `PACKS_DIR` holds, from its compiled packs (#952). A base pack gets no door, but its
 * media is served. A story that cannot be played (no chapters, or `playable: false`) is listed as
 * Not ready. Nothing throws: every problem is an issue the host logs.
 */
export const loadStoryCatalog = (packsDir: string): StoryCatalog => {
  const scan = scanPacks(packsDir);
  const issues = [...scan.issues];
  const stories: ShellStory[] = [];
  let defaultPlay: PlayContent | null = null;
  for (const pack of scan.packs) {
    if (pack.kind !== "story") continue;
    const story = storyFrom(pack, issues);
    stories.push(story);
    if (story.card.playable && !defaultPlay) defaultPlay = playContentFor(pack.manifest);
  }
  stories.sort((a, b) => a.card.id.localeCompare(b.card.id));
  return { stories, defaultPlay, issues, packs: scan.packs };
};
