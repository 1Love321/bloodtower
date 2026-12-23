import {
  OPENING_MOMENTS,
  OPENING_PLACEHOLDER,
  OPENING_SKIP_PROMPT,
  openingActiveIndex,
} from "../../../protocols/opening.ts";
import {
  AUTO_ADVANCE_MS,
  type BattleScene,
  type GearView,
  type HintView,
  type LastChoiceScene,
  type TombScene,
} from "../../../protocols/v2/views.ts";
import {
  HINT_TEXT,
  HINTS_COPY,
  HINTS_OFF,
  HINTS_ON,
  HINTS_SETTING_ID,
  RULES_GROUP,
  RULES_PAGES,
  rulesPage,
} from "../../hints/copy.ts";
import { inNightPhase } from "../../hints/flow.ts";
import { itemName } from "../../rules/items/index.ts";
import { BASE_PURSE_WHEEL, isPurseAmount, poolSides, seatOrder } from "../../rules/purse/index.ts";
import { virtueName } from "../../rules/virtues/index.ts";
import {
  buildChapterBeat,
  buildingInKingdom,
  buildingTitle,
  CHAPTER_COPY,
  CHAPTER_COPY_LINES,
  fallenPick,
  freedSkullsLine,
  isSealBreakBeat,
  SEAL_BREAK_HELP_SCREEN,
} from "../../views/chapter.ts";
import { comingDrop, dayPhaseView, NIGHT_COPY, rollView } from "../../views/day.ts";
import { buildOutcomeView, type OutcomeView } from "../../views/outcome.ts";
import { questItemName } from "../../views/questItems.ts";
import type {
  BuildingPanelView,
  ChanceView,
  DaySkullView,
  EventSceneView,
  GroupsCardView,
  LoopLevel,
  PlaceStill,
  QuestSceneView,
  TableBand,
  ViewState,
  VirtuePanelView,
} from "../../views/state.ts";
import { type GameStatsInput, gameStatsLines } from "../../views/stats.ts";
import { DAY_CLOSE_CONTEXT } from "../battle/close.ts";
import { foeEntry } from "../battle/foes.ts";
import { BATTLE_ACTION, type BattleLocal, battleLabel, battleSceneOf } from "../battle/play.ts";
import { type CompassSlot, slottedNeighborsOf } from "../chapter/board.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { heroCount, heroSheet, isFallen, menuSkulls, peekClock } from "../day/clock.ts";
import { type DayLocal, eventChoicePromptId, parseEventChoicePrompt } from "../day/loop.ts";
import { publicMood } from "../day/mood.ts";
import { partyIsSplit, regroupPicks, regroupQueue } from "../day/regroup.ts";
import { splitShiftOf } from "../day/roll.ts";
import { daysLeft } from "../day/rules.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import {
  COPY as BUILDING_COPY,
  buildingModel,
  corruptionName,
  rallyResult,
  virtueResult,
} from "../encounter/menu.ts";
import { presentGold, purseKnown } from "../encounter/picks.ts";
import {
  eventOptions,
  eventState,
  eventTuningFrom,
  type OptionId,
  refreshLedger,
} from "../event/index.ts";
import { lastChoiceLine, packedLine, QUEST_OPENING_LINES } from "../game/boardLines.ts";
import { activeOutcome, isOnOutcome } from "../game/loop.ts";
import {
  heldCount,
  onPurseStep,
  PURSE_STEP_LABEL,
  partyHeroIds,
  partySize,
  SPIN_ACTION,
  startsStory,
  storySettings,
  TOWER_SPIN_PROMPT,
  towerSpins,
} from "../game/setupFlow.ts";
import { type GroupTurnLocal, virtuePanelOf, virtuePromptId } from "../group-turn/loop.ts";
import { offeredOptions, openQuestAt } from "../quest/quest.ts";
import { ensureQuests, tryQuests } from "../quest/store.ts";
import {
  LAST_CHOICE_ACTION,
  lastChoiceDevice,
  lastChoiceLabel,
  voteForDevices,
  voteForPromptsOf,
  votePromptsOf,
} from "../scene/vote.ts";
import { TOMB_ACTION, TOMB_LOOP_ID } from "../tomb/loop.ts";
import { tombLabel, tombSceneOf } from "../tomb/view.ts";
import { activeLastChoice, TOWER_ACTION, TOWER_LOOP_ID, towerLabel } from "../tower/loop.ts";
import { towerSceneOf } from "../tower/view.ts";
import { checkTheBoard } from "./boardCheck.ts";
import { BOARD_SET_UP_PROMPT } from "./enter.ts";
import {
  FACING_LIGHT_ACTION,
  FACING_PICK_ACTION,
  FACING_SAME_ACTION,
  facingAt,
  facingLine,
  facingPickPrompt,
  kingdomLabel,
} from "./facing.ts";
import { fixPositionRefusal } from "./gear.ts";
import {
  canContinue,
  DONE_LINE,
  EMPTY_GAMES_LINE,
  gameNumber,
  PLAY_AGAIN_LINE,
  PLAY_AGAIN_TITLE,
  RATING_LABEL,
  RATING_OPTIONS,
  RATING_SETTING,
  RATING_UNSET,
  REPLACE_SAVE_LINE,
  SESSION_OVER_LINE,
  statsLines,
  TOWER_LOST,
  towerLine,
} from "./hub.ts";
import { questLeads } from "./leads.ts";
import type { ShellStory, StorySetting } from "./pack.ts";
import {
  buildPieceCheckView,
  PIECE_CHECK_CONFIRM_ACTION,
  PIECE_CHECK_COPY,
  PIECE_CHECK_SKIP_ACTION,
  PIECE_CHECK_TURN_DRUMS_ACTION,
  pieceCheckCurrentStep,
  pieceCheckStepNumber,
} from "./pieceCheck.ts";
import {
  isPlaceBuilding,
  PLACE_CAPTION,
  PLACE_STILL_ID,
  QUEST_WAITS_CAPTION,
} from "./placeCaption.ts";
import { isChoosing } from "./screens.ts";
import { buildSkullCountView, stopNeedsCounts } from "./skullCount.ts";
import { parseSkullPress, SKULL_PRESS_LABEL, skullCue } from "./skullDrops.ts";
import { soundActions, soundStepOnBoard, VOLUME_LINE } from "./sound.ts";
import type { HintHold, ShellState, TonightGame } from "./state.ts";
import { towerReady } from "./tower.ts";

/** Matches protocol v2 setup screens (private lines on these only). */
const SETUP_SCREENS = new Set(["pick-story", "game-settings", "claim-heroes", "setup"]);

const isSetupScreen = (screen: ViewState["screen"]): boolean => SETUP_SCREENS.has(screen);

/**
 * The words of an event choice (Copy table, C3/12): hazard.cost.hp.label, choice.go-around and
 * choice.pay-off. The lose-a-turn cost has no line in the Copy table yet, so it reads a plain
 * placeholder until Loremaster writes one.
 */
const eventOptionLabel = (id: OptionId | undefined): string => {
  const tuning = eventTuningFrom();
  switch (id) {
    case "hit-points":
      return `Lose ${Math.abs(tuning.hazardHitPoints)} hit points`;
    case "lose-turn":
      return "Lose a turn";
    case "go-around":
      return "Go around";
    case "pay-off":
      return `Pay them off (${tuning.payOff} gold)`;
    case "fight":
      return "Fight";
    default:
      return "Choose";
  }
};

const START_STORY_LABEL = "Begin the story";

const labelFor = (state: ShellState, promptId: string, actionId: string): string => {
  if (promptId === BOARD_SET_UP_PROMPT) return "Board is set up";
  const game = gameNumber(promptId);
  // Tonight's games: each row says how its game ended (DEC-214, C3/10 EV-06).
  if (game !== null && actionId === "open-game") {
    const outcome = state.games[game - 1]?.outcome;
    return outcome ? `Game ${game} ${outcome}` : `Game ${game}`;
  }
  // The last press of the setup starts the story, and says so.
  if (promptId === "continue-claim-heroes") {
    if (startsStory(state)) return START_STORY_LABEL;
    return state.playAgain ? "Confirm" : "Continue";
  }
  if (promptId.startsWith("continue-setup-")) {
    return startsStory(state) ? START_STORY_LABEL : "Done";
  }
  if (promptId === OPENING_SKIP_PROMPT) return "Skip story";
  if (actionId === "walk") {
    const spaceId = promptId.split("--").slice(2).join("--");
    const name = state.play?.content.board.spaceById.get(spaceId)?.name ?? spaceId;
    return name;
  }
  if (actionId === "enter") {
    const [, , spaceId = "", skulls] = promptId.split("--");
    const building = state.play?.content.board.spaceById.get(spaceId)?.building;
    const enter = building ? `Enter ${buildingTitle(building)}` : "Enter";
    // The press answers "How many skulls are here?" (DEC-1003).
    return skulls === undefined
      ? enter
      : `${enter}, ${skulls} ${skulls === "1" ? "skull" : "skulls"}`;
  }
  if (actionId === "leave") return "Leave";
  if (actionId === "choose") return eventOptionLabel(parseEventChoicePrompt(promptId)?.optionId);
  if (actionId === BATTLE_ACTION) return battleLabel(promptId, (id) => heroName(state, id));
  if (actionId === TOMB_ACTION) return tombLabel(promptId, (id) => heroName(state, id));
  if (actionId === TOWER_ACTION) return towerLabel(promptId);
  if (actionId === LAST_CHOICE_ACTION) {
    const scene = state.play ? ensureQuests(state.play).towerEnd : undefined;
    if (!scene) throw new Error(`The offer ${promptId} has no end scene to name it.`);
    return lastChoiceLabel(scene, promptId, state.holdings, (id) => heroName(state, id));
  }
  if (actionId === "build") return buildingLabel(state, promptId);
  if (actionId === "end-turn") return "End turn";
  // Set the table's one Done (C3/15 Copy `table.done`).
  if (actionId === "done" && promptId.startsWith("table-done--"))
    return CHAPTER_COPY_LINES.tableDone;
  // The seal row of Set the table, named by its seal (C4/13 EV-05).
  if (actionId === "tick" && promptId.startsWith("table-seal--")) {
    return (state.play ? tryChapters(state.play)?.table?.seal?.name : undefined) ?? "Seal";
  }
  if (actionId === "record") {
    const skull = parseSkullPress(promptId);
    if (skull) return SKULL_PRESS_LABEL[skull];
    // The building that took its 4th skull (DEC-1003), or a virtue's pick.
    const target = promptId.split("--").slice(2).join("--");
    return state.play?.content.board.spaceById.get(target)?.name ?? "Record";
  }
  if (promptId.startsWith("continue-pick-story-")) {
    const id = promptId.slice("continue-pick-story-".length);
    const story = state.stories.find((entry) => entry.card.id === id);
    return story ? `Choose ${story.card.title}` : "Choose";
  }
  if (promptId === TOWER_SPIN_PROMPT) return "Roll with the Tower’s lights";
  if (actionId === SPIN_ACTION) {
    return towerSpins(state) ? "Roll on the TV only" : "Roll for gold";
  }
  // The freed skulls are on the Board (DEC-1003), after a seal breaks.
  if (actionId === "continue" && promptId.startsWith("seal-skulls-")) return "Done";
  if (actionId === "continue") return "Continue";
  if (actionId === "back") return "Back";
  if (actionId === "new-game") return "New game";
  if (actionId === "play-again") return "Play again";
  if (actionId === "done-for-tonight") return "Done for tonight";
  // The pause's buttons are short words (DEC-301); the Menu's is Quit story.
  if (actionId === "quit-story") return promptId.startsWith("pause-") ? "Quit" : "Quit story";
  if (actionId === "abandon-game") return "Abandon game";
  if (actionId === "reconnect") return "Reconnect";
  if (actionId === "go-on-without") return "Go on without";
  if (actionId === "reconnect-cancel") return "Cancel";
  if (actionId === FACING_LIGHT_ACTION) {
    return facingAt(state)?.step === "facing-pick" ? "Light it again" : "Light one side";
  }
  if (actionId === FACING_SAME_ACTION && state.facing.kingdom) {
    return `Still ${kingdomLabel(state.facing.kingdom)}`;
  }
  if (actionId === FACING_PICK_ACTION) {
    const kingdom = (["N", "E", "S", "W"] as const).find((id) => facingPickPrompt(id) === promptId);
    if (kingdom) return kingdomLabel(kingdom);
  }
  if (promptId === "tower-connect" && actionId === "tower-connect") return "Connect Tower";
  if (actionId === "play-without-tower") return "Play without Tower";
  if (promptId === "tower-calibrate" && actionId === "tower-calibrate") return "Calibrate";
  if (actionId === PIECE_CHECK_CONFIRM_ACTION) return "Done";
  if (actionId === PIECE_CHECK_SKIP_ACTION) return "Skip";
  if (actionId === PIECE_CHECK_TURN_DRUMS_ACTION) return "Turn the drums";
  return actionId;
};

/** The words on a building button, read from the menu step the encounter is on. */
const buildingLabel = (state: ShellState, promptId: string): string => {
  const top = state.loops.stack.at(-1);
  if (!state.play || top?.loopId !== "encounter") return "Choose";
  const model = buildingModel(state.play, top.local as EncounterLocal, (id) => heroName(state, id));
  return model.options.find((option) => option.promptId === promptId)?.label ?? "Choose";
};

/** Why a closed building button is closed (UI-043): the menu's own reason, never "Already taken". */
const buildingReason = (state: ShellState, promptId: string): string => {
  const top = state.loops.stack.at(-1);
  if (!state.play || top?.loopId !== "encounter") return "Already taken.";
  const model = buildingModel(state.play, top.local as EncounterLocal, (id) => heroName(state, id));
  return (
    model.options.find((option) => option.promptId === promptId)?.reason ?? "Not possible now."
  );
};

/** Walk offers carry the compass slot of their neighbour (UI-023). */
const slotFor = (state: ShellState, promptId: string, actionId: string): { slot?: CompassSlot } => {
  if (actionId !== "walk" || !state.play) return {};
  const [, groupId, ...rest] = promptId.split("--");
  const group = state.play.groups.find((row) => row.id === groupId);
  if (!group) return {};
  const found = slottedNeighborsOf(state.play.content.board, group.spaceId).find(
    (n) => n.space.id === rest.join("--"),
  );
  return found ? { slot: found.slot } : {};
};

/** A hero's name from the stories the table loaded, or the id when none names it. */
export const heroName = (state: ShellState, heroId: string): string => {
  for (const story of state.stories) {
    const hero = story.heroes.find((row) => row.id === heroId);
    if (hero) return hero.name;
  }
  return heroId;
};

/** "The Bazaar in Brynthia (E)" for each building, once. */
const fallenNames = (
  board: NonNullable<ShellState["play"]>["content"]["board"],
  ids: string[],
): string[] =>
  [...new Set(ids)].map((id) => {
    const name = buildingInKingdom(board, id);
    return board.spaceById.get(id)?.building ? `The ${name}` : name;
  });

/**
 * Without the tower the board names where each skull landed, one line per skull in drop order,
 * so the table can place it (DEC-305, PT-07). No line is cut, joined or dropped.
 */
const simulatedSkullLines = (state: ShellState): string[] => {
  const play = state.play;
  if (!play) return [];
  const day = state.loops.stack.find((frame) => frame.loopId === "day");
  if (!day || (day.local as DayLocal).phase !== "skull-sim") return [];
  return (peekClock(play)?.nightDrops ?? []).map((drop) => {
    const space = play.content.board.spaceById.get(drop.spaceId);
    const building = space?.building ? buildingTitle(space.building) : "a building";
    return `A skull falls on ${building}.`;
  });
};

const onSkullSim = (state: ShellState): boolean =>
  state.loops.stack.some(
    (frame) => frame.loopId === "day" && (frame.local as DayLocal).phase === "skull-sim",
  );

const groupName = (state: ShellState, heroIds: readonly string[], fallback: string): string => {
  const first = heroIds[0];
  return first ? heroName(state, first) : fallback;
};

/**
 * The day panels for the board (C3 feature 11): the day's moves, days left, the coming drop,
 * effects lines, skull placement and hero corruptions. Read from the day clock only.
 */
const buildDayPanels = (
  state: ShellState,
): Pick<
  TableBand,
  | "daysLeft"
  | "threat"
  | "mood"
  | "phase"
  | "rolls"
  | "effects"
  | "skull"
  | "corruptions"
  | "groupsCard"
> => {
  const play = state.play;
  if (!play) return {};
  // Projection must not invent a clock: a missing reserve stays unknown on every later view.
  const mood = publicMood(play);
  const clock = peekClock(play);
  const heroes = heroCount(play);
  const dayFrame = state.loops.stack.find((frame) => frame.loopId === "day");
  const local = dayFrame ? (dayFrame.local as DayLocal) : undefined;
  const phase = dayPhaseView(local?.phase, (clock?.effects.length ?? 0) > 0);
  if (!clock) {
    return {
      daysLeft: null,
      mood,
      threat: null,
      phase,
      rolls: [],
      effects: [],
      skull: null,
      corruptions: play.groups.flatMap((group) =>
        group.heroIds.map((heroId) => ({
          heroId,
          heroName: heroName(state, heroId),
          panelHeroId: group.heroIds[0] ?? heroId,
          count: 0,
        })),
      ),
      groupsCard:
        local?.phase === "roll" && play.regroupCardDay === play.dayNumber && play.dayNumber > 0
          ? {
              day: play.dayNumber,
              holdMs: AUTO_ADVANCE_MS,
              groups: play.turnOrder.flatMap((groupId) => {
                const group = play.groups.find((row) => row.id === groupId);
                if (!group || group.heroIds.length === 0) return [];
                return [{ groupId, heroNames: group.heroIds.map((id) => heroName(state, id)) }];
              }),
            }
          : null,
    };
  }

  const rolls = play.turnOrder.flatMap((groupId) => {
    const shift = clock.shifts[groupId];
    const group = play.groups.find((row) => row.id === groupId);
    if (!shift || !group) return [];
    return [
      rollView({
        groupId,
        name: groupName(state, group.heroIds, groupId),
        shift: { ...shift, split: splitShiftOf(shift) },
      }),
    ];
  });

  // The groups card: only at the start of a day whose start applied a queued change (Q4.1).
  const groupsCard: GroupsCardView | null =
    local?.phase === "roll" && play.regroupCardDay === play.dayNumber && play.dayNumber > 0
      ? {
          day: play.dayNumber,
          holdMs: AUTO_ADVANCE_MS,
          groups: play.turnOrder.flatMap((groupId) => {
            const group = play.groups.find((row) => row.id === groupId);
            if (!group || group.heroIds.length === 0) return [];
            return [{ groupId, heroNames: group.heroIds.map((id) => heroName(state, id)) }];
          }),
        }
      : null;

  let skull: DaySkullView | null = null;
  if (phase === "skull" || phase === "skull-sim") {
    const board = play.content.board;
    const fallen = [
      ...clock.nightDrops.map((drop) => drop.spaceId).filter((id) => isFallen(play, id)),
      ...(clock.nightFallen ?? []),
    ];
    skull = {
      note:
        phase === "skull-sim"
          ? null
          : local?.phase === "skull-prompt"
            ? NIGHT_COPY.drop(Math.min(local.skullsLeft, clock.supply), clock.night.taken)
            : NIGHT_COPY.put,
      fell: fallenNames(board, fallen),
      ...(phase === "skull-sim" ? { lines: simulatedSkullLines(state) } : {}),
    };
  }

  // DEC-947: count from the next counted night; a quest won today adds tonight, which it spends.
  const tonight = clock.nightsCounted + 1;
  // An early skull has left the reserve, and the night it pays for is still to come.
  const early = clock.night.due === null ? clock.night.taken : 0;
  const questSkipsTonight = clock.questsWon > 0 && clock.tuning.questSkips;
  const left =
    heroes < 1
      ? null
      : daysLeft(clock.supply + early, heroes, tonight, clock.tuning) + (questSkipsTonight ? 1 : 0);
  const coming = comingDrop({
    heroes,
    night: tonight,
    questWon: clock.questsWon > 0,
    tuning: clock.tuning,
  });
  const corruptionHeroes = play.groups.flatMap((group) =>
    group.heroIds.map((heroId) => ({ heroId, panelHeroId: group.heroIds[0] ?? heroId })),
  );
  return {
    daysLeft: left,
    mood,
    // A count undone after its night closed is asked for again with the next drop (DEC-1006).
    threat: coming === null || questSkipsTonight ? coming : coming + clock.night.owed,
    phase,
    rolls,
    // Effects belong to the live day only: none once the day loop has left the stack.
    effects: phase === "effects" ? [...clock.effects] : [],
    skull,
    corruptions: corruptionHeroes.map(({ heroId, panelHeroId }) => ({
      heroId,
      heroName: heroName(state, heroId),
      panelHeroId,
      count: heroSheet(clock, heroId).corruptions,
    })),
    groupsCard,
  };
};

type ActingGroup = {
  /** The acting group's id (the id of its lead hero), or null when no group acts. */
  actingId: string | null;
  movesLeft: number | null;
  waiting: boolean;
};

/**
 * Which group acts now, read from the loop stack (the Story board's "whose turn" and the use-item
 * rule share it, so they cannot disagree). A game with no play state has no acting group.
 */
export const actingGroupOf = (state: ShellState): ActingGroup => {
  const play = state.play;
  let actingId: string | null = null;
  let movesLeft: number | null = null;
  let waiting = false;
  if (!play) return { actingId, movesLeft, waiting };
  /** A retreat's move, spent but not yet handed back to the turn while its result shows. */
  let spent = 0;

  for (const frame of [...state.loops.stack].reverse()) {
    if (frame.loopId === "battle") {
      // The battle belongs to the group that met the foe; its heroes answer together (C4/10).
      const local = frame.local as BattleLocal;
      actingId = local.groupId;
      spent = local.end?.moveSpent ? 1 : 0;
      continue;
    }
    if (frame.loopId === "encounter") {
      const local = frame.local as EncounterLocal;
      actingId = local.groupId;
      waiting = true;
      if (local.movesLeft !== undefined) movesLeft = local.movesLeft;
      continue;
    }
    if (frame.loopId === "group-turn") {
      const local = frame.local as GroupTurnLocal;
      actingId = actingId ?? local.groupId;
      movesLeft = movesLeft ?? local.movesLeft;
      if (!waiting) waiting = local.awaitingPress;
      break;
    }
    if (frame.loopId === "day") {
      const local = frame.local as DayLocal;
      if (local.phase === "event" && local.eventGroup) {
        // The event scene belongs to the group that just moved, not to the next one in order.
        actingId = local.eventGroup;
        break;
      }
      const index = local.phase === "roll" ? 0 : local.groupIndex;
      actingId = play.turnOrder[index] ?? play.turnOrder[0] ?? null;
      waiting = local.awaitingPress && local.phase !== "done";
      break;
    }
  }
  return { actingId, movesLeft: movesLeft === null ? null : movesLeft - spent, waiting };
};

/** The prompt line when a virtue asks a choice (Loremaster, `virtue.choice.prompt`). */
const virtueAsks = (name: string) => `${name} asks you to choose.`;

/** Words of the quest's two closing steps; the board paints its own copy by quest id (C3/14). */
const QUEST_RESULT_LINE = { rewards: "The quest is done.", end: "The quest is over." } as const;

/** The quest scene (C3/14): structure for the board and the iPad. Null outside a quest. */
const buildQuestScene = (
  play: NonNullable<ShellState["play"]>,
  local: EncounterLocal,
  model: ReturnType<typeof buildingModel>,
): QuestSceneView | null => {
  const step = local.step;
  const store = ensureQuests(play);
  const group = play.groups.find((row) => row.id === local.groupId);
  const narration = play.content.narration;
  if (step?.kind === "result" && step.result.quest) {
    const info = step.result.quest;
    // #463: the rewards step's voice is its wait's own line, when the board has its file.
    const spoken = packedLine(narration, step.result.wait?.lineId ?? undefined);
    return {
      questId: info.questId,
      phase: info.phase,
      track: { done: info.left ? 0 : 1, total: 1 },
      optionId: info.optionId,
      options: [],
      pending: null,
      reveal: null,
      rewards: {
        gold: info.gold,
        questGold: info.questGold,
        items: info.items,
        tollShort: info.tollShort,
      },
      ...(spoken && !step.result.waitDone ? { voice: { lineId: spoken, waits: true } } : {}),
    };
  }
  if (step?.kind !== "quest" && step?.kind !== "quest-hero") return null;
  const def = store.defs.find((row) => row.id === step.questId);
  if (!def) return null;
  const heroes = group?.heroIds ?? [];
  const taken = store.progress[step.questId]?.optionId ?? null;
  const purse = purseKnown(play, local.groupId) ? presentGold(play, local.groupId) : null;
  const options = offeredOptions(play, def.scene).map((option) => {
    const row = model.options.find((o) => o.promptId.endsWith(`--qopt--${option.id}`));
    const cost = option.cost;
    return {
      promptId: row?.promptId ?? "",
      optionId: option.id,
      ...(option.battle ? { fight: true } : {}),
      needsItem: option.needsItem ?? null,
      held: option.needsItem
        ? heroes.some((hero) => store.items[hero]?.includes(option.needsItem as string))
        : true,
      cost: cost
        ? {
            kind: cost.kind,
            amount:
              cost.kind === "toll" ? store.tuning.tollGold : "amount" in cost ? cost.amount : 1,
            hitPoints: cost.kind === "toll" ? store.tuning.tollHitPoints : 0,
            purse,
          }
        : null,
      gains: option.effects.flatMap((e): QuestSceneView["options"][number]["gains"] =>
        e.kind === "gold"
          ? [{ kind: "gold", amount: e.amount }]
          : e.kind === "item"
            ? [{ kind: "item", item: e.item }]
            : [],
      ),
    };
  });
  const pending = step.kind === "quest-hero" ? step.pending : null;
  const takenOption = def.scene.options.find((o) => o.id === taken);
  const reveal =
    pending === "item"
      ? ((takenOption?.effects.find((e) => e.kind === "item") as { item: string } | undefined)
          ?.item ?? null)
      : null;
  // #463: the opening's voice plays while the choice is open; it holds nothing.
  const opening =
    step.kind === "quest" ? packedLine(narration, QUEST_OPENING_LINES[step.questId]) : null;
  return {
    questId: step.questId,
    phase: step.kind === "quest-hero" ? "hero" : "choose",
    track: { done: 0, total: 1 },
    optionId: taken,
    options: options.filter((o) => o.promptId !== ""),
    pending,
    reveal,
    rewards: null,
    ...(opening ? { voice: { lineId: opening, waits: false } } : {}),
  };
};

/** The building menu (C3/13): only while the encounter is on top of the loops. */
const buildBuilding = (state: ShellState): BuildingPanelView | null => {
  const play = state.play;
  const top = state.loops.stack.at(-1);
  if (!play || top?.loopId !== "encounter") return null;
  const local = top.local as EncounterLocal;
  const group = play.groups.find((row) => row.id === local.groupId);
  const model = buildingModel(play, local, (id) => heroName(state, id));
  let result: BuildingPanelView["result"] = null;
  if (model.result) {
    const done = model.result;
    const who = done.heroId ? heroName(state, done.heroId) : null;
    const hp = done.hp ? `${done.hp.hp}/${done.hp.max}` : null;
    const line =
      done.pick === "quest"
        ? QUEST_RESULT_LINE[done.quest?.phase ?? "rewards"]
        : done.pick === "rally"
          ? rallyResult(done.hp?.gained ?? 0)
          : done.pick === "virtue-draw"
            ? virtueResult(virtueName(done.tile ?? ""))
            : done.pick === "cure"
              ? BUILDING_COPY.cureResult
              : done.pick === "rest"
                ? BUILDING_COPY.restResult
                : BUILDING_COPY.cleanseResult;
    result = {
      pick: done.pick,
      line,
      detail:
        done.pick === "cure"
          ? [who, done.corruptionId ? corruptionName(done.corruptionId) : null]
              .filter(Boolean)
              .join(" · ") || null
          : who && hp
            ? `${who} ${hp}`
            : null,
      badge: done.pick === "cleanse" ? BUILDING_COPY.cleanseBadge : null,
      auto: done.auto,
    };
  }
  return {
    title: model.title,
    step: model.step,
    heroIds: group ? [...group.heroIds] : [],
    prompt: model.prompt,
    // Leave is its own action on the actions list, never a `build` press.
    options: model.options
      .filter((option) => option.actionId === "build")
      .map((option) => ({
        promptId: option.promptId,
        label: option.label,
        detail: option.detail ?? null,
        enabled: option.enabled,
        reason: option.reason ?? null,
      })),
    result,
    holdMs: AUTO_ADVANCE_MS,
    skulls: group ? menuSkulls(play, group.spaceId) : null,
    movesLeft: local.movesLeft ?? null,
    quest: buildQuestScene(play, local, model),
  };
};

/** The turn-start virtue panel (CU/14): only while a group's turn is on top of the loops. */
const buildVirtue = (state: ShellState): VirtuePanelView | null => {
  const play = state.play;
  const top = state.loops.stack.at(-1);
  if (!play || top?.loopId !== "group-turn") return null;
  const local = top.local as GroupTurnLocal;
  const panel = virtuePanelOf(play, local);
  if (!panel) return null;
  const group = play.groups.find((row) => row.id === local.groupId);
  const choice = panel.choice
    ? {
        virtueId: panel.choice.virtueId,
        prompt: virtueAsks(virtueName(panel.choice.virtueId)),
        options: panel.choice.options.map((option) => ({
          promptId: virtuePromptId(local.groupId, panel.choice?.virtueId ?? "", option.id),
          label: option.label,
          enabled: option.enabled,
        })),
      }
    : null;
  return {
    title: panel.title,
    heroIds: group ? [...group.heroIds] : [],
    lines: panel.lines,
    choice,
    picked: Object.entries(local.virtue?.picks ?? {}).map(([virtueId, pick]) => ({
      virtueId,
      name: virtueName(virtueId),
      label: pick.label,
    })),
  };
};

/** The battle (C4): only while its loop is on the stack. Words come from the board and the iPad. */
const buildBattle = (state: ShellState): BattleScene | null => {
  if (!state.play) return null;
  return battleSceneOf(state.play, state.loops.stack, (id) => heroName(state, id));
};

/** The Tomb (C4/12): only while its loop is on the stack. */
const buildTomb = (state: ShellState): TombScene | null => {
  if (!state.play) return null;
  return tombSceneOf(state.play, state.loops.stack, (id) => heroName(state, id));
};

/** The event scene (C3/12): only while the day loop is at an event. Words come from the board. */
const buildEvent = (state: ShellState): EventSceneView | null => {
  // A fight at the event hands the board to the battle (C4/09).
  if (state.loops.stack.some((frame) => frame.loopId === "battle")) return null;
  const play = state.play;
  const day = state.loops.stack.find((frame) => frame.loopId === "day");
  const local = day?.local as DayLocal | undefined;
  if (!play || !local || local.phase !== "event" || !local.eventGroup) return null;
  const event = eventState(play).open;
  const group = play.groups.find((row) => row.id === local.eventGroup);
  if (!event || !group || event.groupId !== group.id) return null;
  const stage = local.eventStage ?? "choose";
  if (event.status === "open") refreshLedger(play, group.id);
  const options =
    stage === "choose" && event.status === "open"
      ? eventOptions(play, eventTuningFrom(play.content.tuning)).map((option) => ({
          promptId: eventChoicePromptId(group.id, option.id),
          optionId: option.id,
          enabled: option.enabled,
        }))
      : [];
  const heroes = heroLines(state, play, group.heroIds);
  const result = event.result ?? null;
  return {
    groupId: group.id,
    heroIds: [...group.heroIds],
    type: event.type,
    hazard: event.hazard,
    offer: event.offer,
    stage,
    options,
    result:
      result?.kind === "saved"
        ? { ...result, counterName: heroName(state, result.counterHeroId) }
        : result,
    line: event.line ?? null,
    heroes,
    purse: pooledGold(play, group.id, heroes),
  };
};

const heroLines = (
  state: ShellState,
  play: NonNullable<ShellState["play"]>,
  heroIds: readonly string[],
) =>
  heroIds.map((heroId) => {
    const clock = peekClock(play);
    const sheet = clock ? heroSheet(clock, heroId) : null;
    return {
      heroId,
      name: heroName(state, heroId),
      hp: sheet?.hp ? { hp: sheet.hp.hp, max: sheet.hp.max } : null,
      gold: sheet?.gold ?? null,
    };
  });

/**
 * The pool (DEC-911, DEC-944): the heroes present plus every other seated hero's gold. Null, shown
 * as unavailable, when any of them has no gold figure.
 */
const pooledGold = (
  play: NonNullable<ShellState["play"]>,
  groupId: string,
  present: readonly { gold: number | null }[],
): number | null => {
  const amounts = [
    ...present.map((hero) => hero.gold),
    ...poolSides(play, groupId).absent.map((id) => {
      const clock = peekClock(play);
      return clock ? (heroSheet(clock, id).gold ?? null) : null;
    }),
  ];
  return amounts.reduce<number | null>(
    (sum, gold) => (sum === null || gold === null ? null : sum + gold),
    0,
  );
};

/** The top bar's hit points and gold while a battle runs or a group is in the Tower (#673). */
const buildParty = (state: ShellState) => {
  const play = state.play;
  const frame = state.loops.stack.find(
    (row) => row.loopId === "battle" || row.loopId === TOWER_LOOP_ID,
  );
  if (!play || !frame) return null;
  const { groupId } = frame.local as { groupId: string };
  const group = play.groups.find((row) => row.id === groupId);
  if (!group) return null;
  const here = new Set(group.heroIds);
  const seated = seatOrder(play, [...new Set(play.groups.flatMap((row) => row.heroIds))]);
  return {
    heroes: heroLines(state, play, seated).map(({ gold: _gold, ...hero }) => ({
      ...hero,
      present: here.has(hero.heroId),
    })),
    purse: pooledGold(play, group.id, heroLines(state, play, group.heroIds)),
  };
};

/** The roll's result in words. The same line on the TV and the iPads, with the Tower or without. */
const chanceResult = (amount: number) => `The die lands on ${amount} gold.`;

/**
 * The starting-purse step (CU/15): only while that setup step is on screen. `rolling` is the host's
 * to say, as it runs the clock.
 */
const buildChance = (state: ShellState): ChanceView | null => {
  if (!onPurseStep(state)) return null;
  const purse = state.startingPurse;
  const shared = {
    title: PURSE_STEP_LABEL,
    sides: [...BASE_PURSE_WHEEL.sides],
    rolling: false,
    cue: state.purseCue,
  };
  if (purse === null) {
    return { ...shared, amount: null, line: null };
  }
  if (!isPurseAmount(purse)) {
    return { ...shared, amount: "unavailable", line: null };
  }
  return { ...shared, amount: purse, line: chanceResult(purse) };
};

const buildOutcome = (state: ShellState): OutcomeView | null => {
  if (state.screen !== "play") return null;
  const outcome = activeOutcome(state.loops.stack);
  if (!outcome) return null;
  const wait = outcome.wait;
  const packLine = wait?.packLine ?? null;
  return buildOutcomeView({
    stage: outcome.stage,
    end: outcome.end,
    closing: outcome.closing,
    summary: outcome.summary,
    lineId: wait?.lineId ?? packLine,
    clip: packLine !== null && wait?.lineId === packLine,
  });
};

/** The Tower's last choice (C5/09): who has voted, and the presses; never what anyone chose. */
const buildLastChoice = (state: ShellState): LastChoiceScene | null => {
  const open = activeLastChoice(state.loops.stack);
  if (!open || !state.play) return null;
  const scene = ensureQuests(state.play).towerEnd;
  if (!scene) throw new Error("The last choice runs and the game has no end scene.");
  const { vote, silent } = open;
  const presses = (promptIds: string[]) =>
    promptIds.map((promptId, index) => ({ optionId: vote.options[index] ?? "", promptId }));
  const toVote = (heroId: string) => vote.votes[heroId] === undefined;
  const seated = seatOrder(state.play, vote.voters);
  // #463: the round's voice; it plays while the vote is open and holds nothing.
  const line = lastChoiceLine(state.play.content.narration, vote.round);
  return {
    round: vote.round,
    options: vote.options.map((id) => {
      const option = scene.options.find((row) => row.id === id);
      if (!option) throw new Error(`The end scene has no option ${id}.`);
      return { id, label: option.label };
    }),
    voters: seated.map((heroId) => ({
      heroId,
      name: heroName(state, heroId),
      voted: !toVote(heroId),
      prompts: toVote(heroId) ? presses(votePromptsOf(vote, heroId)) : [],
    })),
    voteFor: (silent ? seated.filter(toVote) : []).map((heroId) => {
      const devices = voteForDevices(vote, heroId, state.holdings);
      return {
        heroId,
        name: heroName(state, heroId),
        shownTo: seated.filter((id) => devices.includes(state.holdings[id] ?? "")),
        prompts: presses(voteForPromptsOf(vote, heroId, state.holdings)),
      };
    }),
    ...(line ? { line } : {}),
  };
};

/** Party HP total across all seated heroes, or null when any hero's HP is unknown (never 0). */
const partyHealth = (play: NonNullable<ShellState["play"]>): { hp: number; max: number } | null => {
  const seated = seatOrder(play, [...new Set(play.groups.flatMap((row) => row.heroIds))]);
  if (seated.length === 0) return null;
  const clock = peekClock(play);
  if (!clock) return null;
  let hp = 0;
  let max = 0;
  for (const heroId of seated) {
    const sheet = heroSheet(clock, heroId);
    if (!sheet.hp) return null;
    hp += sheet.hp.hp;
    max += sheet.hp.max;
  }
  return { hp, max };
};

/** Shared party purse across all seated heroes (DEC-911, DEC-944), or null when any hero's gold is unknown (never 0). */
const partyPurse = (play: NonNullable<ShellState["play"]>): number | null => {
  const seated = seatOrder(play, [...new Set(play.groups.flatMap((row) => row.heroIds))]);
  if (seated.length === 0) return null;
  const clock = peekClock(play);
  if (!clock) return null;
  let total = 0;
  for (const heroId of seated) {
    const gold = heroSheet(clock, heroId).gold;
    if (gold === undefined) return null;
    total += gold;
  }
  return total;
};

/** Full chapter title from the active chapter plan, or null when none is configured. */
const buildChapterTitle = (play: NonNullable<ShellState["play"]>): string | null => {
  const store = tryChapters(play);
  if (!store) return null;
  const def = store.plan.chapters.find((row) => row.index === store.current);
  const label = CHAPTER_COPY_LINES.label(store.current);
  const name = def ? CHAPTER_COPY[def.id]?.name : undefined;
  return name ? `${label}: ${name}` : label;
};

/** Broken and total seals from the active chapter plan, or null when seals are not in play. */
const buildSealsProgress = (
  play: NonNullable<ShellState["play"]>,
): { broken: number; total: number } | null => {
  const store = tryChapters(play);
  if (!store || store.sealsDroppedOut || store.plan.seals.length === 0) return null;
  return {
    broken: store.brokenSeals.length,
    total: store.plan.seals.length,
  };
};

/** Completed and total quests in the current chapter, or null when no quests are configured. */
const buildQuestProgress = (
  play: NonNullable<ShellState["play"]>,
): { completed: number; total: number } | null => {
  const quests = tryQuests(play);
  const done = quests?.done ?? [];
  const chapters = tryChapters(play);
  if (chapters) {
    const def = chapters.plan.chapters.find((row) => row.index === chapters.current);
    if (def && def.quests.length > 0) {
      return {
        completed: def.quests.filter((q) => done.includes(q.id)).length,
        total: def.quests.length,
      };
    }
    return null;
  }
  if (!quests) return null;
  const ids = [...new Set(Object.values(quests.bySpace))];
  if (ids.length === 0) return null;
  return {
    completed: ids.filter((id) => done.includes(id)).length,
    total: ids.length,
  };
};

const buildTable = (state: ShellState, chapter: string): TableBand | null => {
  if (state.screen !== "play" && state.screen !== "pause") return null;
  const play = state.play;
  if (!play) return null;
  const board = play.content.board;
  // Unknown reserve stays unknown: projection never invents a clock.
  const mood = publicMood(play);
  const clock = peekClock(play);
  const outcome = buildOutcome(state);
  // The last choice and the ending's beats are centred cards: no room, battle or waiting box under.
  const lastChoice = outcome ? null : buildLastChoice(state);
  const ending = outcome !== null || lastChoice !== null;

  const { actingId, movesLeft, waiting } = actingGroupOf(state);

  const actingHeroId = actingId;
  const actingName = actingHeroId ? heroName(state, actingHeroId) : null;
  const rolled = actingHeroId ? play.dayRolls[actingHeroId] : undefined;
  const dayPanels = buildDayPanels(state);
  const leads = ending ? [] : questLeads(play, actingHeroId);
  const skullsNote = outcome ? null : freedSkullsLine(play, state.loops.stack.at(-1)?.loopId);

  return {
    chapter,
    chapterTitle: buildChapterTitle(play),
    day: play.dayNumber,
    ...dayPanels,
    mood,
    seals: buildSealsProgress(play),
    quests: buildQuestProgress(play),
    ...(leads.length > 0 ? { leads } : {}),
    virtue: outcome ? null : buildVirtue(state),
    event: outcome ? null : buildEvent(state),
    battle: ending ? null : buildBattle(state),
    tomb: ending ? null : buildTomb(state),
    tower: ending ? null : towerSceneOf(play, state.loops.stack, (id) => heroName(state, id)),
    ...(lastChoice ? { lastChoice } : {}),
    party: outcome ? null : buildParty(state),
    ...(!outcome && (play.standingFoes?.length ?? 0) > 0
      ? {
          standingFoes: (play.standingFoes ?? []).map((foe) => ({
            foeId: foe.id,
            name: foeEntry(foe.level).name,
            level: foe.level,
            spaceId: foe.spaceId,
            spaceName: board.spaceById.get(foe.spaceId)?.name ?? foe.spaceId,
          })),
        }
      : {}),
    building: outcome ? null : buildBuilding(state),
    chapterBeat: outcome
      ? null
      : buildChapterBeat(play, state.loops.stack.at(-1)?.loopId, state.towerLinked),
    skullsNote,
    skullCue: skullCue(state),
    ...(skullsNote ? { skullsFell: fallenNames(board, clock?.nightFallen ?? []) } : {}),
    fallenPick: outcome
      ? null
      : fallenPick(
          play,
          shownActions(state)
            .filter((action) => action.actionId === "record" && action.open)
            .map((action) => action.promptId),
        ),
    outcome,
    ...(state.unconfirmedPieces.length > 0
      ? { unconfirmedPieces: state.unconfirmedPieces.length }
      : {}),
    health: partyHealth(play),
    purse: partyPurse(play),
    actingGroup: actingName,
    actingHeroId,
    // A battle with no group turn left under it (after the move's event, or at the day's close) is
    // fought with the moves spent (#673).
    movesLeft:
      movesLeft ??
      (state.loops.stack.some((frame) => frame.loopId === "battle")
        ? DAY_CLOSE_CONTEXT.movesLeft
        : null),
    moveRoll: rolled ?? null,
    modifier: "none",
    // The no-tower skull lines sit in the skull panel (PT-07), not in a second waiting box.
    // Nor in a box over the groups card (CU/04) or the outcome scene (C3/16): both sit centred.
    waitingFor:
      waiting && actingName && !ending && !onSkullSim(state) && !dayPanels.groupsCard
        ? `${actingName} is choosing`
        : null,
    groups: play.groups.map((group) => {
      const id = group.heroIds[0] ?? group.id;
      const space = board.spaceById.get(group.spaceId);
      const kingdom = space?.kingdom ?? "N";
      const kingdomRow = board.kingdoms.find((row) => row.id === kingdom);
      return {
        heroId: id,
        heroName: heroName(state, id),
        kingdom,
        kingdomLabel: kingdomRow?.label ?? kingdom,
        spaceId: group.spaceId,
        spaceName: space?.name ?? group.spaceId,
        building: space?.building ?? null,
        inside: group.insideBuilding,
        alone: group.heroIds.length === 1,
        ...(space?.building && isFallen(play, group.spaceId) && !openQuestAt(play, group.spaceId)
          ? { fallen: true }
          : {}),
        heroes: group.heroIds.map((heroId) => {
          const sheet = clock ? heroSheet(clock, heroId) : null;
          const hp = sheet?.hp ? { hp: sheet.hp.hp, max: sheet.hp.max } : null;
          return {
            heroId,
            heroName: heroName(state, heroId),
            hp,
            out: hp !== null && hp.hp === 0,
            corruptions: sheet?.corruptions ?? 0,
          };
        }),
      };
    }),
  };
};

const buildPlace = (state: ShellState): PlaceStill | null => {
  const play = state.play;
  if (!play || (state.screen !== "play" && state.screen !== "pause")) return null;
  if (isOnOutcome(state.loops.stack)) return null;
  // A quest's battle hands the board from the building's picture to the battle (C4/14).
  if (state.loops.stack.some((frame) => frame.loopId === "battle")) return null;
  // The Tomb's map and view take the whole board (C4/12), and so do the Tower's (C5/07).
  if (
    state.loops.stack.some(
      (frame) => frame.loopId === TOMB_LOOP_ID || frame.loopId === TOWER_LOOP_ID,
    )
  )
    return null;
  const inside = play.groups.find((group) => group.insideBuilding);
  if (!inside) return null;
  const building = play.content.board.spaceById.get(inside.spaceId)?.building;
  if (!isPlaceBuilding(building)) return null;
  const waits = openQuestAt(play, inside.spaceId);
  return {
    building,
    stillId: PLACE_STILL_ID[building],
    caption: (waits && QUEST_WAITS_CAPTION[waits]) || PLACE_CAPTION[building],
  };
};

/** The first-time hint on the board (CU/09). Under a place's art it is a caption, never a Scroll. */
const buildHint = (state: ShellState): HintView | null => {
  if (!state.hint || state.screen !== "play") return null;
  const text = HINT_TEXT[state.hint];
  if (!text) return null;
  return {
    id: state.hint,
    text,
    caption: buildPlace(state) !== null,
    holdMs: AUTO_ADVANCE_MS,
    // TODO(CU/09): the narrator clips (Charon) are not recorded yet; `voiceId` stays null until
    // asset-studio packs one per hint id, then it carries the hint id for the board to play.
    voiceId: null,
  };
};

const JOIN_LINE = "Scan with each iPad. Then pick who this iPad speaks for at the table.";
/** SCR-022: the approved mockup wording, one line per step. */
export const BASE_BOARD_STEPS = [
  "Set the tower on the board.",
  "Lay out the board, kingdom edges matched.",
  "Sort the pieces: heroes, foes, skulls.",
] as const;
const TOWER_QUESTION = "Wake the tower, or play tonight without it?";
const TOWER_FAILED_LINE = "The tower did not answer. Try again, or play without it.";

const LEVEL_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const SKULL_COUNT_LINE = "How many skulls are on each building?";

const STEP_NAME: Record<ShellState["screen"], string> = {
  "table-join": "Join",
  "base-board": "Base board",
  "tower-choice": "Tower",
  "tower-wake": "Tower",
  "pick-story": "Pick Story",
  "game-settings": "Game settings",
  "claim-heroes": "Party Join",
  setup: "Setup",
  "piece-check": "Piece check",
  play: "Play",
  pause: "Paused",
  session: "Session",
  "session-over": "Session over",
  "not-playable": "Not playable yet",
};

/** R2-01 words. A session that never connected is "no tower", not a lost link. */
const towerStrip = (state: ShellState): string => {
  if (towerReady(state.tower)) return "connected";
  if (state.tower.connection === "connected" || state.tower.connection === "connecting") {
    return "calibrating";
  }
  return state.towerLinked ? "lost" : "no tower";
};

const chosenOrBound = (state: ShellState): ShellStory | undefined =>
  state.stories.find((entry) => entry.card.id === (state.chosenStoryId ?? state.boundStoryId));

const playerLine = (story: ShellStory): string => {
  const players = story.card.players;
  if (!players) return "";
  const { min, max } = players;
  return min === max ? `${max} players` : `${min}\u2013${max} players`;
};

const doorLevel = (story: ShellStory, focused: boolean): LoopLevel | null => {
  const id = `door-${story.card.id}`;
  if (!LEVEL_ID.test(id)) return null;
  const tagline = (story.card.tagline ?? "A story door.").replaceAll("\n", " ");
  const lines = [
    focused ? "In focus" : "A door",
    tagline,
    playerLine(story),
    story.card.playable ? "Playable" : "Not playable yet",
  ];
  if (story.card.cover) lines.push(story.card.cover);
  return {
    id,
    label: story.card.title,
    shows: lines.join("\n"),
  };
};

/** The engine's own rows come first in every story (DEC-639); the story's own follow. */
const ENGINE_SETTING_IDS = ["length", "difficulty", "party-size"];

const HINTS_ROW: StorySetting = {
  id: HINTS_SETTING_ID,
  label: HINTS_COPY.label,
  options: [
    { id: HINTS_ON, label: HINTS_COPY.on },
    { id: HINTS_OFF, label: HINTS_COPY.off },
  ],
  default: HINTS_ON,
};

/** Game settings rows in order: the engine's rows, then Hints, then the story's own (CU/09). */
export const settingRows = (story: ShellStory | undefined): StorySetting[] => {
  if (!story) return [];
  const rows = storySettings(story);
  const engine = rows.filter((row) => ENGINE_SETTING_IDS.includes(row.id));
  const own = rows.filter((row) => !ENGINE_SETTING_IDS.includes(row.id));
  return [...engine, HINTS_ROW, ...own];
};

/** Room for the engine's three rows, Hints and one of the story's own on the board. */
const SETTING_LEVEL_CAP = 5;

const settingLevels = (state: ShellState, story: ShellStory | undefined): LoopLevel[] => {
  const levels: LoopLevel[] = [];
  for (const setting of settingRows(story)) {
    const id = `setting-${setting.id}`;
    if (!LEVEL_ID.test(id)) continue;
    const chosen = state.settingValues[setting.id] ?? setting.default;
    const option = setting.options.find((row) => row.id === chosen);
    levels.push({ id, label: setting.label, shows: option?.label ?? chosen });
    if (levels.length === SETTING_LEVEL_CAP) break;
  }
  return levels;
};

const statusLevel = (state: ShellState): LoopLevel => ({
  id: "table-status",
  label: "Status",
  shows: `tower: ${towerStrip(state)}\ndevices: ${state.devices.size}\nstep: ${STEP_NAME[state.screen]}`,
});

/**
 * The grey-stair line is play-screen narration only. Quit leaves `openingIndex` active,
 * and session / goodbye must keep their own shows (including the W8 tower phrase).
 */
const openingMomentId = (state: ShellState): string | null => {
  if (state.screen !== "play") return null;
  if (!openingActiveIndex(state.openingIndex)) return null;
  return OPENING_MOMENTS[state.openingIndex] ?? null;
};

const showsFor = (state: ShellState, title: string, story: ShellStory | undefined): string => {
  if (openingMomentId(state)) {
    if (story?.card.id !== "ruined-keep") return OPENING_PLACEHOLDER;
    return (
      [
        "Every seventh morning a cart leaves Greyford. Raiders wait on the forest road. Only the horse comes home.",
        "In the north, at Egan’s End, Tomas the herald waits by the well. Tomorrow is the seventh morning.",
        "Listen to the Keeper.",
        partySize(state) === 1
          ? "Your hero stands at the citadel gate. Tomas is at Egan’s End, in the north. Go and find him."
          : "Your heroes stand at their citadel gates. Tomas is at Egan’s End, in the north. Who can reach him first?",
      ][state.openingIndex] ?? OPENING_PLACEHOLDER
    );
  }
  if (state.screen === "pause" && state.pause?.cause === "tower-lost") return TOWER_LOST;
  // The disconnect pause counts the seated heroes picked, as the Pick screen does (DEC-953).
  if (state.screen === "pause" && state.pause?.cause === "disconnect") {
    const seated = partyHeroIds(state);
    if (!seated) return `${heldCount(state)} of ${partySize(state)} picked`;
    const held = seated.filter((heroId) => state.holdings[heroId] != null).length;
    return `${held} of ${seated.length} picked`;
  }
  if ((state.screen === "play" || state.screen === "pause") && state.play) {
    return `Day ${state.play.dayNumber}`;
  }
  if (state.screen === "table-join") return JOIN_LINE;
  if (state.screen === "base-board") return BASE_BOARD_STEPS.join("\n");
  if (state.screen === "tower-choice") {
    return state.enter?.failed ? TOWER_FAILED_LINE : TOWER_QUESTION;
  }
  if (state.screen === "tower-wake") {
    const facing = facingLine(state);
    if (facing) return facing;
    if (state.reconnect) {
      return state.reconnect.step === "calibrate"
        ? "The tower is awake. Calibrate it from an iPad."
        : "Calling the tower back...";
    }
    if (state.enter?.step === "calibrate") return "The tower is awake. Calibrate it from an iPad.";
    if (state.enter?.step === "calibrating") return "Calibrating the tower...";
    return "Waking the tower...";
  }
  if (state.screen === "pick-story") return title;
  if (state.screen === "not-playable") {
    const focused = state.stories.find((entry) => entry.card.id === state.focusStoryId);
    return focused?.card.title ?? title;
  }
  if (state.screen === "game-settings") {
    if (!story) return "Nothing to set.";
    return settingRows(story)
      .map((setting) => {
        const chosen = state.settingValues[setting.id] ?? setting.default;
        const option = setting.options.find((row) => row.id === chosen);
        return `${setting.label}: ${option?.label ?? chosen}`;
      })
      .join("\n");
  }
  if (state.screen === "claim-heroes") {
    const roster = story?.heroes ?? [];
    const held = roster.filter((hero) => state.holdings[hero.id]).length;
    return `${held} of ${partySize(state)} picked`;
  }
  if (state.screen === "setup") {
    return (
      state.setupSteps[state.setupAt]?.label ??
      "Lay the board out on the table and face each kingdom."
    );
  }
  if (state.screen === "piece-check" && state.pieceCheck) {
    const stepId = pieceCheckCurrentStep(state.pieceCheck);
    if (stepId === "drums") return PIECE_CHECK_COPY.drumsTitle;
    if (stepId === "trapped-skulls") {
      return PIECE_CHECK_COPY.trappedSkulls(state.pieceCheck.trappedSkulls);
    }
    if (stepId) return PIECE_CHECK_COPY[stepId];
    return "Piece check";
  }
  // The session screen's line is the tower's state, or the question while one is asked (SCR-021).
  if (state.screen === "session") {
    if (state.confirm === "new-game") return REPLACE_SAVE_LINE;
    if (state.confirm === "play-again") return `${PLAY_AGAIN_LINE}\n${REPLACE_SAVE_LINE}`;
    if (state.confirm === "done") return DONE_LINE;
    if (state.statsGame !== null) return `Game ${state.statsGame}`;
    return towerLine(state);
  }
  if (state.screen === "session-over") return SESSION_OVER_LINE;
  return title;
};

/**
 * Public lines the Story board paints. The screen line stays last so an iPad's
 * `shows` text stays that line. Join is added later and must keep the total at 8.
 */
/**
 * The ratings in seat order, one per iPad that held a hero when the game ended (Q-C3-21). An iPad
 * that rated without holding a hero comes last, so no rating is dropped.
 */
const seatRatings = (game: TonightGame): (number | null)[] => {
  const seats = [...new Set(Object.values(game.holdings))];
  const spare = Object.keys(game.ratings).filter((deviceId) => !seats.includes(deviceId));
  return [...seats, ...spare].map((deviceId) => game.ratings[deviceId] ?? null);
};

const sessionLevels = (state: ShellState, stats: GameStatsInput | null): LoopLevel[] => {
  const levels: LoopLevel[] = [];
  if (state.confirm) {
    const asked = {
      done: { label: "Done for tonight", shows: DONE_LINE },
      "new-game": { label: "New game", shows: REPLACE_SAVE_LINE },
      "play-again": {
        label: PLAY_AGAIN_TITLE,
        shows: `${PLAY_AGAIN_LINE}\n${REPLACE_SAVE_LINE}`,
      },
    }[state.confirm];
    levels.push({ id: "session-confirm", ...asked });
    return levels;
  }
  const open = state.statsGame === null ? undefined : state.games[state.statsGame - 1];
  if (open && state.statsGame !== null) {
    const title = state.stories.find((story) => story.card.id === open.storyId)?.card.title;
    levels.push({
      id: "game-stats",
      label: `Game ${state.statsGame}`,
      // A finished game shows its stored stats (C3/17); a quit game keeps the C2 read-out.
      shows: (stats
        ? gameStatsLines(stats, seatRatings(open))
        : statsLines(open, title ?? open.storyId)
      ).join("\n"),
    });
    // The last iPad leaving still brings the join QR (DEC-712).
    if (state.devices.size === 0)
      levels.push({ id: "session-dropped", label: "Join", shows: JOIN_LINE });
    return levels;
  }
  if (canContinue(state)) {
    levels.push({ id: "session-continue", label: "Continue", shows: "A saved game can continue." });
  }
  // Newest first, each marked by how it ended.
  const rows = state.games.map((game, index) => `Game ${index + 1} ${game.outcome}`).reverse();
  levels.push({
    id: "session-games",
    label: "Tonight's games",
    shows: rows.length > 0 ? rows.join("\n") : EMPTY_GAMES_LINE,
  });
  // Every iPad dropped between games: the board shows the join QR until one joins (DEC-712).
  if (state.devices.size === 0) {
    levels.push({ id: "session-dropped", label: "Join", shows: JOIN_LINE });
  }
  return levels;
};

const startupLevels = (
  state: ShellState,
  story: ShellStory | undefined,
  stats: GameStatsInput | null,
): LoopLevel[] => {
  if (state.screen === "play" || state.screen === "pause") return [];
  const leading: LoopLevel[] = [];
  if (state.screen === "session") leading.push(...sessionLevels(state, stats));
  if (state.screen === "pick-story") {
    for (const entry of state.stories.slice(0, 5)) {
      const door = doorLevel(entry, entry.card.id === state.focusStoryId);
      if (door) leading.push(door);
    }
  }
  if (soundStepOnBoard(state)) {
    // Full strength from the first view, on the connect track only (DEC-903).
    leading.push({ id: "volume-line", label: "Volume", shows: VOLUME_LINE });
  }
  if (state.screen === "game-settings") leading.push(...settingLevels(state, story));
  leading.push(statusLevel(state));
  return leading.slice(0, 7);
};

const screenLabel = (state: ShellState): string => {
  if (state.screen === "tower-choice" && state.enter?.failed) return "Tower not found";
  if (state.screen === "setup") {
    const total = state.setupSteps.length;
    if (total === 0) return "Board setup";
    const index = Math.min(state.setupAt + 1, total);
    return `Step ${index} of ${total}`;
  }
  if (state.screen === "piece-check" && state.pieceCheck) {
    const stepId = pieceCheckCurrentStep(state.pieceCheck);
    return stepId ? `Step ${pieceCheckStepNumber(stepId)}` : "Piece check";
  }
  return STEP_NAME[state.screen];
};

const helpScreenFor = (state: ShellState): string => {
  if (state.skullCount) return "skull-count";
  if (state.screen === "pause" && state.pause?.cause === "tower-lost") return "tower-lost";
  if (state.screen === "tower-wake" && facingAt(state)) return "tower-facing";
  if (onPurseStep(state)) return "starting-purse";
  // The outcome scene (C3/16, EV-10): win, loss, and summary all use outcome-scene help.
  if (state.screen === "play" && !openingMomentId(state) && isOnOutcome(state.loops.stack)) {
    return "outcome-scene";
  }
  // The chapter's beats (C3/15): Set the table has its own help (EV-21); the others share one.
  // A live seal break, through its freed skulls, has its own (C4/13 EV-08).
  const inChapter = state.screen === "play" && !openingMomentId(state);
  const topLoop = state.loops.stack.at(-1)?.loopId;
  const beat = inChapter ? buildChapterBeat(state.play, topLoop, state.towerLinked) : null;
  if ((beat && isSealBreakBeat(beat)) || (inChapter && freedSkullsLine(state.play, topLoop))) {
    return SEAL_BREAK_HELP_SCREEN;
  }
  if (beat) return beat.stage === "table" ? "set-the-table" : "chapter-card";
  if (
    state.screen === "play" &&
    !openingMomentId(state) &&
    state.loops.stack.at(-1)?.loopId === "encounter"
  ) {
    return "building-menu";
  }
  // The day on the board (C3 feature 11): once the opening is over and the day loop runs.
  if (
    state.screen === "play" &&
    !openingMomentId(state) &&
    state.loops.stack.some((frame) => frame.loopId === "day")
  ) {
    return "day-on-the-board";
  }
  // A game's stats, from tonight's games or straight after the outcome (C3/17, EV-10).
  if (state.screen === "session" && state.statsGame !== null && !state.confirm) return "game-stats";
  const mapped: Record<string, string> = {
    splash: "waiting",
    "pick-story": "pick-story",
    "game-settings": "story-settings",
    "base-board": "base-board-setup",
    "tower-choice": "tower-choice",
    "tower-wake": "connecting",
    "claim-heroes": "claim",
    setup: "base-board-setup",
    "piece-check": "piece-check",
    play: "play",
    pause: "paused",
    session: "session-screen",
    "session-over": "session-over",
    "not-playable": "pick-story",
  };
  return mapped[state.screen] ?? "play";
};

/** The Split party panel: picks against the groups after the queue, and the queue (PT-18). */
const regroupSnapshot = (state: ShellState, inGame: boolean): NonNullable<GearView["regroup"]> => {
  const play = state.play;
  if (!play || !inGame) return { open: false, picks: [], queue: [] };
  const row = (entry: { kind: "split" | "join"; heroId: string }) => ({
    kind: entry.kind,
    heroId: entry.heroId,
    name: heroName(state, entry.heroId),
  });
  const picks = regroupPicks(play).map(row);
  const queue = regroupQueue(play).map(row);
  return { open: picks.length > 0, picks, queue };
};

/** Fix my position's picks: each group by its lead hero, every space by name (CU/05). */
const fixPositionSnapshot = (state: ShellState, inGame: boolean): GearView["fixPosition"] => {
  const play = state.play;
  if (!play || !inGame) return undefined;
  return {
    groups: play.groups.flatMap((group) => {
      const lead = group.heroIds[0];
      return lead ? [{ heroId: lead, name: heroName(state, lead), spaceId: group.spaceId }] : [];
    }),
    spaces: play.content.board.spaces.map((space) => ({ id: space.id, name: space.name })),
    refusal: fixPositionRefusal(state),
  };
};

/** The heroes of the group that acts now: the only ones who may use an item (CU/13, EV-20). */
const actingHeroes = (state: ShellState): string[] => {
  const { actingId } = actingGroupOf(state);
  const group = state.play?.groups.find((row) => row.id === actingId);
  return group ? [...group.heroIds] : [];
};

/**
 * One hero on the gear's party view. HP, gold and items come from the hero's sheet; a value the
 * game does not know reads "unavailable", never 0 (root CLAUDE.md, EV-13).
 */
const partyHero = (state: ShellState, heroId: string, name: string) => {
  const clock = state.play ? peekClock(state.play) : null;
  const sheet = clock ? heroSheet(clock, heroId) : null;
  // Read held items from the existing clock. heldItems() invents a default reserve.
  const held = clock ? (sheet?.items ?? []) : null;
  // Story items a quest handed over (DEC-653) sit in the quest store. They are carried, not usable:
  // the party view shows them apart, and the "Use a potion or item" row never counts them (C3/14).
  const story = state.play ? (ensureQuests(state.play).items[heroId] ?? []) : [];
  return {
    id: heroId,
    name,
    hp: sheet?.hp ? `${sheet.hp.hp}/${sheet.hp.max}` : "unavailable",
    gold: sheet?.gold !== undefined ? String(sheet.gold) : "unavailable",
    items: held ? `${held.length + story.length} held` : "unavailable",
    corruptions: "unavailable",
    holder: state.holdings[heroId] ?? null,
    heldItems: (held ?? []).map((id) => ({
      id,
      name: itemName(id) ?? "unavailable",
    })),
    storyItems: story.map((id) => ({ id, name: questItemName(id) })),
  };
};

const gearSnapshot = (state: ShellState): GearView => {
  const story = chosenOrBound(state);
  // A tower lost while the game is being chosen pauses with no game behind it (#1195).
  const inGame =
    !isChoosing(state.pause?.returnTo) &&
    (state.screen === "play" || state.screen === "pause" || state.reconnect !== null);
  const sessionOver = state.screen === "session-over";
  const sessionScreen = state.screen === "session" || sessionOver;
  const fix = fixPositionSnapshot(state, inGame && !sessionOver);
  // DEC-978: read live from the game each time the view is built, only while the panel is open.
  const boardCheck =
    state.gearPanel === "check-the-board"
      ? checkTheBoard(state, (heroId) => heroName(state, heroId))
      : null;
  return {
    paused: state.gearPaused || state.stage === "paused",
    panel: state.gearPanel,
    owner: state.gearOwner,
    picked: state.gearPicked,
    volume: state.towerVolume,
    pieceChecks: state.gearPieceChecks,
    opens: state.gearOpens,
    card: state.gearCard,
    inGame,
    // "Connected" here means in use: after Go on without the Menu offers the Tower again (DEC-301).
    towerConnected: state.towerLinked && state.tower.connection === "connected",
    sessionScreen,
    sessionOver,
    beforeBegin: !inGame && !sessionScreen,
    partySplit: state.play ? partyIsSplit(state.play) : false,
    regroup: regroupSnapshot(state, inGame && !sessionOver),
    ...(fix ? { fixPosition: fix } : {}),
    ...(boardCheck ? { boardCheck } : {}),
    party: (story?.heroes ?? []).map((hero) => partyHero(state, hero.id, hero.name)),
    actingHeroes: actingHeroes(state),
    cards: RULES_PAGES.map((card) => ({ id: card.id, title: card.title, group: RULES_GROUP })),
    cardTitle: rulesPage(state.gearCard)?.title ?? null,
    cardPage: rulesPage(state.gearCard)?.page ?? null,
    joinUrl: null,
    setupSteps:
      state.setupSteps.length > 0
        ? state.setupSteps.map((step) => step.label)
        : [
            "Set the tower on the board.",
            "Lay out the board, kingdom edges matched.",
            "Sort the pieces: heroes, foes, skulls.",
          ],
    helpScreen: helpScreenFor(state),
    firstHero: state.gearFirstHero,
  };
};

const shownActions = (state: ShellState): ViewState["actions"] => {
  const offeredNow = state.hint && state.screen === "play" ? [] : state.offered;
  const actions: ViewState["actions"] = offeredNow.map((offer) =>
    offer.open
      ? {
          promptId: offer.promptId,
          actionId: offer.actionId,
          label: labelFor(state, offer.promptId, offer.actionId),
          ...slotFor(state, offer.promptId, offer.actionId),
          open: true,
          // C5/03: a hero's vote goes to the iPad that holds them.
          deviceId:
            offer.actionId === LAST_CHOICE_ACTION
              ? lastChoiceDevice(offer.promptId, state.holdings)
              : null,
        }
      : {
          promptId: offer.promptId,
          actionId: offer.actionId,
          label: labelFor(state, offer.promptId, offer.actionId),
          open: false,
          reason:
            offer.actionId === "build"
              ? buildingReason(state, offer.promptId)
              : offer.actionId === PIECE_CHECK_CONFIRM_ACTION &&
                  offer.promptId === "piece-check-drums"
                ? "Turn the drums first."
                : offer.actionId === PIECE_CHECK_TURN_DRUMS_ACTION && state.pieceCheck?.drumsTurning
                  ? "Turning the drums."
                  : "Already taken.",
          deviceId: null,
        },
  );
  actions.push(...soundActions(state));
  return actions;
};

/**
 * What the iPads keep showing while a hint is on the board: the table and the controls as they
 * stand now, every control closed on the wire so nothing reads one as a press to send. Cheaper
 * than a whole view, because the host asks for it before each step that might start a hint.
 */
export const captureHintHold = (state: ShellState): HintHold => {
  const story = chosenOrBound(state);
  return {
    table: buildTable(state, story?.card.title ?? "Story"),
    // The night's last control is spent once pressed: the iPad keeps the table, with no controls.
    actions: (inNightPhase(state) ? [] : shownActions(state)).map((action) => ({
      promptId: action.promptId,
      actionId: action.actionId,
      label: action.label,
      deviceId: action.deviceId,
      ...(action.open && action.slot ? { slot: action.slot } : {}),
      open: false as const,
      reason: "Wait for the hint to end.",
    })),
  };
};

/**
 * `stats` is the open finished game's stored stats, read by the host from the event log (C3/17,
 * DEC-627). The engine never reads the log, so without it the stats screen shows the C2 read-out.
 */
export const projectShellView = (
  state: ShellState,
  stats: GameStatsInput | null = null,
): ViewState => {
  const view = projectGameView(state, stats);
  const skullCount = buildSkullCountView(state);
  if (!skullCount) return view;
  // Stop for tonight (#1223) takes the whole TV and every iPad: the game waits under it, unchanged.
  return {
    ...view,
    screen: "skull-count",
    levels: [{ id: "skull-count", label: "Stop for tonight", shows: SKULL_COUNT_LINE }],
    actions: [],
    narration: null,
    table: null,
    place: null,
    hint: null,
    deviceHold: null,
    chance: null,
    pieceCheck: null,
    // A Menu panel left open waits too: over the count nobody could close it. Back brings it back.
    ...(view.gear ? { gear: { ...view.gear, panel: null } } : {}),
    skullCount,
  };
};

const projectGameView = (state: ShellState, stats: GameStatsInput | null): ViewState => {
  const story = chosenOrBound(state);
  const screen = state.screen;
  const title = story?.card.title ?? "Story";
  // The disconnect pause lists the party only (DEC-953); every other screen the roster.
  const seated =
    screen === "pause" && state.pause?.cause === "disconnect" ? partyHeroIds(state) : null;
  const heroes = (story?.heroes ?? [])
    .filter((hero) => seated === null || seated.includes(hero.id))
    .map((hero) => ({
      id: hero.id,
      name: hero.name,
      deviceId: state.holdings[hero.id] ?? null,
      ...(screen === "claim-heroes" && hero.card ? { card: hero.card } : {}),
      lines:
        isSetupScreen(screen) && screen !== "claim-heroes" && story?.card.id !== "ruined-keep"
          ? [{ id: `${screen}.private.${hero.id}`, text: `Only ${hero.name} hears this.` }]
          : [],
    }));

  // A hint is the loop's first beat: the view offers nothing until it ends. The iPads keep the
  // screen before it through `deviceHold`.
  const actions = shownActions(state);

  const screenLevel: LoopLevel = {
    id: screen,
    label: screenLabel(state),
    shows: showsFor(state, title, story),
  };
  const momentId = openingMomentId(state);

  const ratedGame = state.statsGame === null ? undefined : state.games[state.statsGame - 1];
  const settings =
    screen === "session" && ratedGame && !state.confirm
      ? [
          {
            id: RATING_SETTING,
            label: RATING_LABEL,
            // Each iPad sees its own rating pressed (Q-C3-21); the view's own value is "not rated".
            optionId: RATING_UNSET,
            byDevice: Object.fromEntries(
              Object.entries(ratedGame.ratings).map(([deviceId, rating]) => [
                deviceId,
                String(rating),
              ]),
            ),
            options: RATING_OPTIONS.map((rating) => ({ id: rating, label: rating })),
          },
        ]
      : screen === "game-settings"
        ? settingRows(story).map((setting) => {
            const optionId = state.settingValues[setting.id] ?? setting.default;
            return {
              id: setting.id,
              label: setting.label,
              optionId,
              options: setting.options.map((option) => ({ id: option.id, label: option.label })),
            };
          })
        : undefined;

  return {
    screen,
    levels: [...startupLevels(state, story, stats), screenLevel],
    heroes,
    actions,
    ...(settings && settings.length > 0 ? { settings } : {}),
    ...(screen === "game-settings" && settings
      ? {
          storyTitle: title,
          settingFocus:
            settings.find((row) => row.id === state.settingFocus)?.id ?? settings[0]?.id,
        }
      : {}),
    help: state.sharedHelp ? { screen: state.sharedHelp.screen, by: state.sharedHelp.by } : null,
    narration: momentId ? { lineId: momentId, text: screenLevel.shows } : null,
    table: momentId ? null : buildTable(state, title),
    place: momentId ? null : buildPlace(state),
    hint: momentId ? null : buildHint(state),
    deviceHold: !momentId && state.hint && state.screen === "play" ? state.hintHold : null,
    gear: gearSnapshot(state),
    chance: buildChance(state),
    pieceCheck: buildPieceCheckView(state, (id) => heroName(state, id)),
    countToStop: stopNeedsCounts(state),
  };
};
