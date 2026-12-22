import type { EngineEffect } from "../../effects.ts";
import type { KingdomId } from "../chapter/board.ts";
import type { ShellEffect } from "./effects.ts";
import type { DrumSide } from "./pieceCheck.ts";
import { DRUM_SIDES } from "./pieceCheck.ts";
import { PROVING_GROUNDS_BOARD } from "./playContent.ts";
import type { ShellState } from "./state.ts";
import { type TowerSnapshot, towerLost, towerReady } from "./tower.ts";

/*
 * MEC-017, DEC-1007 (#1184): which way the Tower stands on the Board. The Tower cannot sense it, so
 * a press lights its north side and a player taps the kingdom that side faces. It is asked after
 * every calibration. Until a player answers it is unavailable, never a guess.
 */

type Effects = Array<EngineEffect | ShellEffect>;

/** The kingdom the Tower's north side faces, as a player last said, and whether that still holds. */
export type TowerFacing = { kingdom: KingdomId | null; confirmed: boolean };

/** `facing` asks, `lighting` waits for the Tower, `facing-pick` waits for the kingdom. */
export type FacingStep = "facing" | "lighting" | "facing-pick";

export const FACING_LIGHT_PROMPT = "tower-facing-light";
export const FACING_LIGHT_ACTION = "tower-light-side";
export const FACING_SAME_PROMPT = "tower-facing-same";
export const FACING_SAME_ACTION = "tower-facing-same";
export const FACING_PICK_ACTION = "tower-facing";
/** The way out when the Tower will not light. Shared with the tower choice. */
export const FACING_WITHOUT = "play-without-tower";

const KINGDOM_ORDER: readonly KingdomId[] = ["N", "E", "S", "W"];
const DIRECTION: Record<KingdomId, string> = { N: "North", E: "East", S: "South", W: "West" };

export const facingPickPrompt = (kingdom: KingdomId): string => `tower-facing-${kingdom}`;

/** "Arisilon (North)". The physical Board's kingdoms are the engine's own. */
export const kingdomLabel = (kingdom: KingdomId): string => {
  const name = PROVING_GROUNDS_BOARD.kingdoms.find((row) => row.id === kingdom)?.name ?? kingdom;
  return `${name} (${DIRECTION[kingdom]})`;
};

/** The Tower side that faces a kingdom, or null while the facing is unavailable. */
export const towerSideFacing = (facing: TowerFacing, kingdom: KingdomId): DrumSide | null => {
  if (!facing.confirmed || facing.kingdom === null) return null;
  // Both the Tower's sides and the Board's kingdoms run clockwise from north.
  const turn = KINGDOM_ORDER.indexOf(kingdom) - KINGDOM_ORDER.indexOf(facing.kingdom);
  return DRUM_SIDES[(turn + 4) % 4] ?? null;
};

/**
 * Every light on the Tower, named once: the north doorways on, or all of them off. The rest are
 * named too, so no light left from play can be taken for the lit side.
 */
export const sideLights = (lit: boolean): Record<string, unknown> => ({
  doorway: DRUM_SIDES.flatMap((position) =>
    (["top", "middle", "bottom"] as const).map((level) => ({
      position,
      level,
      style: lit && position === "north" ? "on" : "off",
    })),
  ),
  ledge: ["northeast", "southeast", "southwest", "northwest"].map((position) => ({
    position,
    style: "off",
  })),
  base: DRUM_SIDES.flatMap((side) =>
    ["top", "bottom"].map((level) => ({ position: { side, level }, style: "off" })),
  ),
});

/** Whether a `lighting.set` was the question's own light, and not the one that puts it out. */
export const lightsASide = (params: Record<string, unknown>): boolean =>
  JSON.stringify(params) === JSON.stringify(sideLights(true));

const sendLights = (effects: Effects, lit: boolean): void => {
  effects.push({
    kind: "tower-command",
    v: 1,
    capabilityId: "lighting.set",
    params: sideLights(lit),
  });
};

/** Where the facing question stands, in the Enter or in a Reconnect, or null when it is not asked. */
export const facingAt = (state: ShellState): { step: FacingStep; failed: boolean } | null => {
  const at = state.reconnect ?? state.enter;
  if (!at || (at.step !== "facing" && at.step !== "lighting" && at.step !== "facing-pick")) {
    return null;
  }
  return { step: at.step, failed: at.failed ?? false };
};

const moveTo = (state: ShellState, step: FacingStep, failed = false): void => {
  if (state.reconnect) state.reconnect = { ...state.reconnect, step, failed };
  else state.enter = { step, failed };
};

export const askFacing = (state: ShellState): void => moveTo(state, "facing");

/** The last answer stays to be offered again, but it no longer counts as known. */
export const forgetFacing = (state: ShellState): void => {
  if (state.facing.confirmed) state.facing = { ...state.facing, confirmed: false };
};

/** The presses of the step it is on. Nothing is offered while the Tower answers. */
export const facingOffers = (state: ShellState): { promptId: string; actionId: string }[] => {
  const at = facingAt(state);
  if (!at || at.step === "lighting") return [];
  const light = { promptId: FACING_LIGHT_PROMPT, actionId: FACING_LIGHT_ACTION };
  const same = { promptId: FACING_SAME_PROMPT, actionId: FACING_SAME_ACTION };
  const picks = KINGDOM_ORDER.map((kingdom) => ({
    promptId: facingPickPrompt(kingdom),
    actionId: FACING_PICK_ACTION,
  }));
  return [
    ...(at.step === "facing-pick" ? picks : state.facing.kingdom === null ? [] : [same]),
    light,
    // A Reconnect from the Menu has its own Cancel.
    ...(state.reconnect?.origin === "menu"
      ? []
      : [{ promptId: FACING_WITHOUT, actionId: FACING_WITHOUT }]),
  ];
};

export type FacingPress = "none" | "waiting" | "confirmed" | "without";

/** Takes one of the question's presses. The caller finishes the Enter or the Reconnect. */
export const pressFacing = (
  state: ShellState,
  promptId: string,
  actionId: string,
  effects: Effects,
): FacingPress => {
  const at = facingAt(state);
  if (!at || at.step === "lighting") return "none";
  if (promptId === FACING_LIGHT_PROMPT && actionId === FACING_LIGHT_ACTION) {
    moveTo(state, "lighting");
    sendLights(effects, true);
    return "waiting";
  }
  const picked =
    at.step === "facing-pick" && actionId === FACING_PICK_ACTION
      ? KINGDOM_ORDER.find((kingdom) => facingPickPrompt(kingdom) === promptId)
      : undefined;
  const same =
    at.step === "facing" && promptId === FACING_SAME_PROMPT && actionId === FACING_SAME_ACTION;
  const without = promptId === FACING_WITHOUT && actionId === FACING_WITHOUT;
  if (!picked && !same && !without) return "none";
  // The answer to the lit side also puts its light out.
  if (at.step === "facing-pick") sendLights(effects, false);
  if (without) return "without";
  state.facing = { kingdom: picked ?? state.facing.kingdom, confirmed: true };
  return "confirmed";
};

/** Puts the lit side out when the question ends with no answer (the Menu's Cancel). */
export const putOutFacingLight = (state: ShellState, effects: Effects): void => {
  if (facingAt(state)?.step === "facing-pick") sendLights(effects, false);
};

/** The Tower lit its side, or did not: then the question is asked again, with nothing retried. */
export const applyFacingLight = (state: ShellState, ok: boolean): void => {
  if (facingAt(state)?.step !== "lighting") return;
  moveTo(state, ok ? "facing-pick" : "facing", !ok);
};

/** Takes a new reading. True when the link went while the question was open: it cannot go on. */
export const facingLost = (state: ShellState, tower: TowerSnapshot): boolean => {
  if (!towerReady(tower)) forgetFacing(state);
  return facingAt(state) !== null && towerLost(tower);
};

/** The question in words, for the TV and the iPads. */
export const facingLine = (state: ShellState): string | null => {
  const at = facingAt(state);
  if (!at) return null;
  if (at.step === "lighting") return "Lighting one side of the Tower...";
  if (at.step === "facing-pick") {
    return "One side of the Tower is lit. Which kingdom does it face? Tap it on an iPad.";
  }
  if (at.failed) return "The Tower did not light. Try again, or go on without it.";
  const last = state.facing.kingdom;
  return last === null
    ? "Which way does the Tower face? Light one side from an iPad, then find it on the Board."
    : `The Tower's lit side last faced ${kingdomLabel(last)}. If it has moved, light it again.`;
};

/** The facing as the iPad's Menu shows it. */
export const facingStatus = (facing: TowerFacing): string =>
  facing.confirmed && facing.kingdom !== null ? kingdomLabel(facing.kingdom) : "unavailable";
