import { describe, expect, it } from "vitest";
import { leadAt, leadDistance, type QuestLead, questPrompt, signOnTheRoad } from "./questLeads.ts";

const lead = (questId: string, spaces: number | null, spaceName = questId): QuestLead => ({
  questId,
  name: questId,
  spaceId: `N-${questId}`,
  spaceName,
  kingdomLabel: "Arisilon (N)",
  spaces,
  detour: false,
});

/** #1192: what the road says about the quests around the party. */
describe("the quests on the road", () => {
  it("says how far, and never shows an unknown distance as zero", () => {
    expect([null, 0, 1, 4].map(leadDistance)).toEqual([
      "distance unknown",
      "here",
      "1 space away",
      "4 spaces away",
    ]);
  });

  it("speaks of the quest underfoot before the one next door, and of nothing further off", () => {
    expect(signOnTheRoad([lead("ambush", 1), lead("herald", 0)])).toMatchObject({
      questId: "herald",
      at: "here",
    });
    expect(signOnTheRoad([lead("ambush", 1), lead("herald", 4)])).toMatchObject({
      questId: "ambush",
      at: "near",
    });
    expect(signOnTheRoad([lead("ambush", 2), lead("herald", null)])).toBeNull();
    expect(signOnTheRoad(undefined)).toBeNull();
  });

  it("assumes no journey to the village: the party may begin there (DEC-1009)", () => {
    expect(signOnTheRoad([lead("herald", 0)])?.text).not.toMatch(/arriv|road you|came/i);
  });

  it("finds the quest on a space, and asks a quest's own question", () => {
    expect(leadAt([lead("herald", 0, "Egan’s End")], "Egan’s End")?.questId).toBe("herald");
    expect(leadAt([lead("herald", 0)], undefined)).toBeNull();
    expect(questPrompt("shrine")).toBe("What do you ask of it?");
    expect(questPrompt("herald")).toBe("Will you help?");
  });
});
