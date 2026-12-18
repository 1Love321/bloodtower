/**
 * The route through a story's chapters (DEC-967, DEC-968): which quests a chapter's exit and the
 * Tower's unlock wait for, and which are optional detours the party may skip. The Ruined Keep is
 * the only story that has one. A pack does not name it (Bob, 2026-12-17: no pack repo change), so
 * the loader recognises the story by its six quests.
 */
export type StoryRoute = {
  /** Quests a chapter's exit waits for, by chapter index. A detour is never in the list. */
  required: Record<number, string[]>;
  /** Optional quests: open from their chapter on, closed for good at the first Tower entry. */
  detours: { id: string; chapter: number }[];
  /** The quest whose completion unlocks the Tower (the finale chapter's required quest). */
  unlockQuest: string;
};

/** DEC-967: Herald and Ambush, Barrow with Shrine optional, Lock with Last Stand optional. */
export const RUINED_KEEP_ROUTE: StoryRoute = {
  required: { 1: ["herald", "ambush"], 2: ["barrow"], 3: ["lock"] },
  detours: [
    { id: "shrine", chapter: 2 },
    { id: "last-stand", chapter: 3 },
  ],
  unlockQuest: "lock",
};

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

/** The route of a story whose chapters are The Ruined Keep's, else null (every other story). */
export const storyRouteOf = (
  chapters: ReadonlyArray<{ index: number; quests: ReadonlyArray<{ id: string }> }>,
): StoryRoute | null => {
  const route = RUINED_KEEP_ROUTE;
  const ids = (index: number) => chapters.find((c) => c.index === index)?.quests.map((q) => q.id);
  const expected: Record<number, string[]> = {
    1: route.required[1] ?? [],
    2: [...(route.required[2] ?? []), "shrine"],
    3: [...(route.required[3] ?? []), "last-stand"],
  };
  if (chapters.length !== 3) return null;
  for (const [index, quests] of Object.entries(expected)) {
    const found = ids(Number(index));
    if (!found || !sameSet(found, quests)) return null;
  }
  return route;
};
