import type { Rng } from "@dark-tower/rng";
import { parseFellPrompt } from "../loops/day/skull.ts";
import type { ShellState } from "../loops/session/state.ts";

/**
 * One of the open presses, at random. Never "a building fell": the simulator has no Board to see it
 * on, so a random report would close buildings that never took a 4th skull (DEC-1003).
 */
export const pickPress = (
  state: ShellState,
  rng: Rng,
): { promptId: string; actionId: string } | null => {
  const open = state.offered.filter((offer) => offer.open && !parseFellPrompt(offer.promptId));
  if (open.length === 0) return null;
  const choice = rng.pick(open);
  return { promptId: choice.promptId, actionId: choice.actionId };
};
