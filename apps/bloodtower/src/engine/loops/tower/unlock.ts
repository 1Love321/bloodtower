import type { PackTowerUnlock } from "@dark-tower/pack-core";
import { type ChapterStore, chapterDef, tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { routeUnlockFired } from "../chapter/route.ts";
import { ensureQuests } from "../quest/store.ts";

const chapterQuestsDone = (play: PlayState, store: ChapterStore, chapter: number): boolean => {
  const done = ensureQuests(play).done;
  return chapterDef(store, chapter).quests.every((quest) => done.includes(quest.id));
};

/**
 * DEC-645: has the story's one unlock trigger fired? A plan with no trigger (a save from before the
 * pack named one) keeps DEC-356's rule: the finale chapter's quests are all done.
 */
export const towerTriggerFired = (
  play: PlayState,
  store: ChapterStore,
  finale: number,
): boolean => {
  // DEC-967 (Bob, 2026-12-17): on a route The Lock is the trigger, whatever the pack names.
  const routed = routeUnlockFired(play, store);
  if (routed !== null) return routed;
  const trigger: PackTowerUnlock | undefined = store.plan.towerUnlock;
  if (!trigger) return chapterQuestsDone(play, store, finale);
  if (trigger.chapter_opens !== undefined) return store.entered.includes(trigger.chapter_opens);
  if (trigger.chapter_quests_done !== undefined) {
    return chapterQuestsDone(play, store, trigger.chapter_quests_done);
  }
  const quests = ensureQuests(play);
  if (trigger.quest_done !== undefined) return quests.done.includes(trigger.quest_done);
  return Object.values(quests.items).some((held) => held.includes(trigger.item_held as string));
};

/** MEC-076 .1: the Tower is unlocked and still standing, and this space touches it (DEC-363). */
export const towerOpenAt = (play: PlayState, spaceId: string): boolean => {
  const store = tryChapters(play);
  if (!store?.towerUnlocked || store.towerWon) return false;
  return play.content.board.spaceById.get(spaceId)?.tower_adjacent === true;
};
