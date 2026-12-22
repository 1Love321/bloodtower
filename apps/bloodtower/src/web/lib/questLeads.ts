import type { BoardView } from "bloodtower-protocols";

type Table = NonNullable<BoardView["table"]>;
export type QuestLead = NonNullable<Table["leads"]>[number];

/** "4 spaces away". An unknown distance says so and is never shown as zero. */
export const leadDistance = (spaces: number | null): string =>
  spaces === null
    ? "distance unknown"
    : spaces === 0
      ? "here"
      : `${spaces} ${spaces === 1 ? "space" : "spaces"} away`;

/** What the road shows of a quest: `near` from the next space, `here` on its own. */
const SIGNS: Record<string, { near: string; here: string }> = {
  herald: {
    near: "One chimney is smoking. Somebody in the village is still awake.",
    here: "Greyford's herald stands at the well. He has seen you.",
  },
  ambush: {
    near: "The birds have stopped. Somewhere ahead, an axe has been at the trees.",
    here: "Felled trees lie across the road. The cuts are fresh.",
  },
  barrow: {
    near: "The wind drops. The keep stands black on its hill, and its gate is open.",
    here: "Steps go down under the keep. Cold air comes up to meet you.",
  },
  shrine: {
    near: "A stone leans by the road ahead, too square to be natural.",
    here: "An altar, cracked through. Somebody's oath is cut into it.",
  },
  lock: {
    near: "The road narrows. Iron shows between the rocks.",
    here: "The gate is shut, and the Warden's crest is on it.",
  },
  "last-stand": {
    near: "A line of spear points stands above the grass. Nobody moves.",
    here: "His guard is waiting. They have locked shields.",
  },
};

/** The nearest quest the party stands at or beside, with its line; null when the road is quiet. */
export const signOnTheRoad = (
  leads: readonly QuestLead[] | undefined,
): { questId: string; at: "near" | "here"; text: string } | null => {
  for (const at of ["here", "near"] as const) {
    const lead = leads?.find((row) => row.spaces === (at === "here" ? 0 : 1));
    const text = lead ? SIGNS[lead.questId]?.[at] : undefined;
    if (lead && text) return { questId: lead.questId, at, text };
  }
  return null;
};

/** The question over a quest's options, where it is not "Will you help?". */
const QUEST_PROMPTS: Record<string, string> = {
  shrine: "What do you ask of it?",
  lock: "Do you have what it wants?",
};

/** The question the TV and the iPad both ask over a quest's options (Copy `choice.prompt`). */
export const questPrompt = (questId: string): string => QUEST_PROMPTS[questId] ?? "Will you help?";

/** The quest waiting on a space, by the name the Board prints on it. */
export const leadAt = (
  leads: readonly QuestLead[] | undefined,
  spaceName: string | undefined,
): QuestLead | null => leads?.find((lead) => lead.spaceName === spaceName) ?? null;
