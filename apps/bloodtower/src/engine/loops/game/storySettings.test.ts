import { describe, expect, it } from "vitest";
import { type ShellStory, TEST_STORY } from "../session/pack.ts";
import { initialShellState } from "../session/state.ts";
import { bindStoryChoice, PARTY_SIZE_ID, partySize, storySettings } from "./setupFlow.ts";

/** #1180: party size is bounded by the story: its players range and its roster. */

const sizes = (story: ShellStory) => {
  const row = storySettings(story).find((setting) => setting.id === PARTY_SIZE_ID);
  return { ids: row?.options.map((option) => option.id), default: row?.default };
};
const players = (min: number, max: number): ShellStory => ({
  ...TEST_STORY,
  card: { ...TEST_STORY.card, players: { min, max } },
});

describe("#1180 party size within the story's limits", () => {
  it("keeps every size of a story that seats them all", () => {
    expect(sizes(players(1, 4))).toEqual({ ids: ["n-1", "n-2", "n-3", "n-4"], default: "n-4" });
  });

  it("drops the sizes outside the players range, and a default it no longer offers", () => {
    expect(sizes(players(2, 3))).toEqual({ ids: ["n-2", "n-3"], default: "n-3" });
  });

  it("never offers more seats than the roster has heroes", () => {
    const two = { ...TEST_STORY, heroes: TEST_STORY.heroes.slice(0, 2) };
    expect(sizes(two)).toEqual({ ids: ["n-1", "n-2"], default: "n-2" });
  });

  it("seats what the table sees, and lets a saved size stand", () => {
    const story = players(2, 3);
    const state = initialShellState({ sessionId: "s", seed: "s", stories: [story] });
    bindStoryChoice(state, story.card.id);
    expect(partySize(state)).toBe(3);
    state.settingValues = {};
    expect(partySize(state)).toBe(3);
    state.settingValues = { [PARTY_SIZE_ID]: "n-4" };
    expect(partySize(state)).toBe(4);
  });
});
