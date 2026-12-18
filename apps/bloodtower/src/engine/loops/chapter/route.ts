import { ensureQuests } from "../quest/store.ts";
import { type ChapterStore, chapterDef, tryChapters } from "./chapters.ts";
import type { PlayState } from "./playState.ts";

/*
 * DEC-967, DEC-968: The Ruined Keep's route. Four quests carry the story (The Herald and The Ambush,
 * The Barrow, The Lock); The Shrine and The Last Stand are detours the party may take or skip. A
 * detour opens with its chapter, stays on the Board while unfinished, and is closed for the whole
 * party at the first Tower entry. A story with no route (every other pack) waits for all its quests.
 */

/** Where a detour stands now. `unopened`: its chapter has not begun. */
export type DetourState = "unopened" | "open" | "done" | "closed";

export type DetourRow = {
  id: string;
  chapter: number;
  spaceId: string;
  state: DetourState;
};

/** The quests a chapter's exit waits for: the route's required ones, else every quest of the chapter. */
export const requiredQuestIds = (store: ChapterStore, chapter: number): string[] => {
  const route = store.plan.route;
  const required = route?.required[chapter];
  if (required) return required;
  return chapterDef(store, chapter).quests.map((quest) => quest.id);
};

/** MEC-033 .11 for a chapter: its required quests are all done. Optional detours never count. */
export const chapterGoalDone = (play: PlayState, store: ChapterStore, chapter: number): boolean => {
  const done = ensureQuests(play).done;
  return requiredQuestIds(store, chapter).every((id) => done.includes(id));
};

/** DEC-967: the story's route-given Tower trigger, or null when the story has no route. */
export const routeUnlockFired = (play: PlayState, store: ChapterStore): boolean | null => {
  const route = store.plan.route;
  if (!route) return null;
  return ensureQuests(play).done.includes(route.unlockQuest);
};

/** Every detour of the route with its state, in route order. Empty for a story with no route. */
export const detourRows = (play: PlayState): DetourRow[] => {
  const store = tryChapters(play);
  const route = store?.plan.route;
  if (!store || !route) return [];
  const done = ensureQuests(play).done;
  const closed = store.detoursClosed ?? [];
  return route.detours.flatMap((detour) => {
    // A plan cut down by a test seed may lack the chapter: its detour is then not on the Board.
    const space = store.plan.chapters
      .find((chapter) => chapter.index === detour.chapter)
      ?.quests.find((quest) => quest.id === detour.id);
    if (!space) return [];
    const state: DetourState = done.includes(detour.id)
      ? "done"
      : closed.includes(detour.id)
        ? "closed"
        : store.entered.includes(detour.chapter)
          ? "open"
          : "unopened";
    return [{ id: detour.id, chapter: detour.chapter, spaceId: space.spaceId, state }];
  });
};

/**
 * The detours a rumour may point at (#1147): opened by their chapter, not finished, and not yet cut
 * off by a Tower entry. Read-only. Empty for a story with no route, which has no optional content.
 */
export const availableDetours = (play: PlayState): DetourRow[] =>
  detourRows(play).filter((row) => row.state === "open");

/**
 * DEC-968: the first group into the Tower closes every unfinished detour for the whole party. They
 * stay uncompleted, grant nothing and are never reopened by a retreat. A second call changes nothing.
 * Returns the ids it closed this time.
 */
export const closeDetours = (play: PlayState): string[] => {
  const store = tryChapters(play);
  if (!store?.plan.route) return [];
  const open = detourRows(play).filter((row) => row.state === "open" || row.state === "unopened");
  if (open.length === 0) return [];
  const quests = ensureQuests(play);
  for (const row of open) {
    delete store.tokens[row.spaceId];
    if (quests.bySpace[row.spaceId] === row.id) delete quests.bySpace[row.spaceId];
    for (const markers of Object.values(quests.markersByChapter ?? {})) {
      if (markers[row.spaceId] === row.id) delete markers[row.spaceId];
    }
  }
  store.detoursClosed = [...(store.detoursClosed ?? []), ...open.map((row) => row.id)];
  return open.map((row) => row.id);
};
