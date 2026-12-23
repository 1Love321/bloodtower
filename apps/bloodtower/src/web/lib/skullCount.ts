import type { SkullCountView } from "bloodtower-protocols";

/** The act every tap of Stop for tonight's skull count sends (#1223). */
export const SKULL_COUNT_PROMPT = "skull-count";
export type SkullCountAct = "open" | "set" | "rest" | "close" | "done" | "skip";

/** What the TV says under the counts: a mistake, what is still to answer, or what is inside. */
export const skullCountLine = (count: SkullCountView): string => {
  if (count.problem) return count.problem;
  if (count.blank > 0) {
    return `${count.blank} ${count.blank === 1 ? "building" : "buildings"} still to count.`;
  }
  if (count.inside === null) return "The skulls inside the Tower: unavailable.";
  if (count.inside === 0) return "No skulls are inside the Tower.";
  return count.inside === 1
    ? "That leaves 1 skull inside the Tower."
    : `That leaves ${count.inside} skulls inside the Tower.`;
};
