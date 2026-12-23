import { tryChapters } from "../../engine/loops/chapter/chapters.ts";
import { isFallen, peekClock } from "../../engine/loops/day/clock.ts";
import type { DayLocal } from "../../engine/loops/day/loop.ts";
import { withRolledMoves } from "../../engine/loops/day/roll.ts";
import { withPressedDrops, withRecordedLandings } from "../../engine/loops/day/skull.ts";
import { movesWaitFor } from "../../engine/loops/day/wait.ts";
import { withStoredSkullEvents } from "../../engine/loops/event/state.ts";
import { enterPromptId } from "../../engine/loops/group-turn/loop.ts";
import type { ShellEvent } from "../../engine/loops/session/events.ts";
import {
  ensurePieceCheckOffers,
  PIECE_CHECK_PROMPT_PREFIX,
} from "../../engine/loops/session/pieceCheck.ts";
import { goOnWithout } from "../../engine/loops/session/reconnect.ts";
import type { ShellState } from "../../engine/loops/session/state.ts";
import {
  PRESSED_DROPS_VERSIONS,
  RECORDED_LANDINGS_VERSIONS,
  ROLLED_MOVES_VERSIONS,
  SHELL_ENGINE_VERSION,
  UNASKED_SKULLS_VERSIONS,
} from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../../engine/loops/session/stepShell.ts";
import { parseHostPayload } from "../events/kinds.ts";
import type { AppendEventInput, EventStore, GameMeta } from "../events/store.ts";
import type { HostLogger } from "../log/hostLog.ts";
import { parseShellCheckpoint } from "./shellCheckpoint.ts";

export type ShellContinueInput = {
  gameId: string;
  packVersion: string;
  engineVersion: string;
  meta: GameMeta;
  atMonoMs: number;
  atWall: string;
  /** Where a refused save is logged as an error. Optional so a caller with no log still throws. */
  log?: HostLogger;
};

/** The checkpoint cannot be read: an older save format, or damage. Continue offers a new game. */
export class SaveUnreadableError extends Error {
  readonly code = "save-unreadable";
  readonly gameId: string;
  constructor(gameId: string, detail: string) {
    super(`The save for game ${gameId} cannot be read: ${detail}`);
    this.name = "SaveUnreadableError";
    this.gameId = gameId;
  }
}

export type ShellContinueResult = {
  state: ShellState;
  versionChangedLogged: boolean;
};

/** A log from before #1221: its Enter had no count, so it reads as the count that engine had stored. */
const enterWithStoredSkulls = (state: ShellState, event: ShellEvent): ShellEvent => {
  if (event.kind !== "press" || event.actionId !== "enter" || !state.play) return event;
  const [, groupId = "", spaceId = "", asked] = event.promptId.split("--");
  const building = state.play.content.board.spaceById.get(spaceId)?.building;
  if (asked !== undefined || !building || isFallen(state.play, spaceId)) return event;
  const skulls = peekClock(state.play)?.skulls[spaceId] ?? 0;
  return { ...event, promptId: enterPromptId(groupId, spaceId, skulls) };
};

/** A log from before #1222 can stop while the table records where its skulls landed. */
const stillRecording = (state: ShellState): boolean => {
  const day = state.loops.stack.find((frame) => frame.loopId === "day")?.local as
    | DayLocal
    | undefined;
  return (
    day?.phase === "skull-place" ||
    Boolean(state.play && (tryChapters(state.play)?.skullsToPlace ?? 0) > 0)
  );
};

/** A log from before #1188 can stop at the night's step: its presses are gone, and it has no wait. */
const stillPressing = (state: ShellState): boolean => {
  const day = state.loops.stack.find((frame) => frame.loopId === "day")?.local as
    | DayLocal
    | undefined;
  if (day?.phase === "skull-put") return !day.wait;
  const night = state.play ? peekClock(state.play)?.night : undefined;
  return day?.phase === "skull-prompt" && night?.due === null;
};

/** Steps one logged event the way the engine that wrote it did: older ones had other rules. */
export const stepLoggedEvent = (state: ShellState, event: ShellEvent, engineVersion: string) => {
  const unasked = UNASKED_SKULLS_VERSIONS.includes(engineVersion);
  const read = readLoggedEvent(state, unasked ? enterWithStoredSkulls(state, event) : event);
  const recorded = RECORDED_LANDINGS_VERSIONS.includes(engineVersion);
  // The host refreshed the offers when it continued that game, which moved it on to this rule.
  const pressed = PRESSED_DROPS_VERSIONS.includes(engineVersion);
  if (!recorded && stillRecording(state)) {
    if (pressed) withPressedDrops(() => refreshOffersAfterRestore(state));
    else refreshOffersAfterRestore(state);
  }
  if (!pressed && stillPressing(state)) refreshOffersAfterRestore(state);
  const stepped = () => stepShell(state, read);
  const landed = recorded ? () => withRecordedLandings(stepped) : stepped;
  const step = pressed ? () => withPressedDrops(landed) : landed;
  const drawn = unasked ? () => withStoredSkullEvents(step) : step;
  return ROLLED_MOVES_VERSIONS.includes(engineVersion) ? withRolledMoves(drawn) : drawn();
};

type LoggedEvent = { event: ShellEvent; engineVersion: string };

const shellEventsAfter = (store: EventStore, gameId: string, afterSeq: number): LoggedEvent[] => {
  const rows = store.listEvents(gameId, afterSeq);
  const out: LoggedEvent[] = [];
  for (const row of rows) {
    if (row.kind !== "shell") continue;
    const payload = parseHostPayload("shell", row.payload);
    out.push({ event: payload.event, engineVersion: row.engineVersion });
  }
  return out;
};

const endsSittingReplay = (event: ShellEvent): boolean =>
  event.kind === "press" &&
  (event.actionId === "quit-story" ||
    (event.promptId === "session-done-confirm" && event.actionId === "done-for-tonight"));

/** A save from when the opening waited for a press per moment: that press reads as the clock's end. */
export const openingPressAsWait = (event: ShellEvent): ShellEvent =>
  event.kind === "press" && event.promptId.startsWith("continue-opening-")
    ? {
        kind: "wait-end",
        v: 1,
        waitId: event.promptId.slice("continue-".length),
        cause: "timeout",
      }
    : event;

/** A log from when the day's moves waited for a press (before #1220): it reads as the wait's end. */
export const rollPressAsWait = (event: ShellEvent): ShellEvent => {
  const day =
    event.kind === "press" ? /^day-(\d+)-roll-done$/.exec(event.promptId)?.[1] : undefined;
  return day === undefined
    ? event
    : { kind: "wait-end", v: 1, waitId: movesWaitFor(Number(day), false).id, cause: "timeout" };
};

/**
 * A log from when Begin had its own screen. A save taken there now waits on the last setup step, so
 * the Begin press that followed it reads as that step's Done.
 */
const oldBeginAsSetupDone = (state: ShellState, event: ShellEvent): ShellEvent => {
  if (event.kind !== "press" || event.promptId !== "continue-begin") return event;
  const step = state.screen === "setup" ? state.setupSteps[state.setupAt] : undefined;
  return step ? { ...event, promptId: `continue-setup-${step.id}` } : event;
};

/** A logged event as this version reads it, for a log written before #1186 or #1220. */
export const readLoggedEvent = (state: ShellState, event: ShellEvent): ShellEvent =>
  oldBeginAsSetupDone(state, rollPressAsWait(openingPressAsWait(event)));

const applyShellEvents = (start: ShellState, logged: readonly LoggedEvent[]): ShellState => {
  const events = logged.map((row) => row.event);
  let state = start;
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    if (!event) continue;
    if (endsSittingReplay(event)) {
      // If a later Continue started a piece check in this same game log (C2-11), reset transient
      // sitting state (pause, abandoned piece check) and keep replaying into the next sitting.
      // If this quit/done is terminal and abandoned an active piece check, clear that check so
      // a subsequent restart or Continue returns to play and starts a fresh piece check.
      const resumedLater = events.slice(i + 1).some((later) => later.kind === "piece-check-start");
      if (resumedLater) {
        state = {
          ...state,
          pieceCheck: null,
          pause: null,
          reconnect: null,
          screen: "play",
          stage: "playing",
        };
        continue;
      }
      if (state.pieceCheck !== null) {
        state = {
          ...state,
          pieceCheck: null,
          pause: null,
          reconnect: null,
          screen: "play",
          stage: "playing",
        };
      }
      break;
    }
    if (
      event.kind === "press" &&
      event.promptId === "continue-saved-game" &&
      event.actionId === "continue"
    ) {
      // If an explicit piece-check-start follows Continue (e.g. Play-without-Tower recovery),
      // let that event apply the tower/pause transition cleanly. Otherwise, if Continue resumed
      // a mid-check tower-lost pause with the tower ready (the next press is a piece-check step
      // rather than a pause-* resolution), clear the saved pause so later confirmations replay.
      if (
        events[i + 1]?.kind !== "piece-check-start" &&
        state.pause?.cause === "tower-lost" &&
        state.pieceCheck !== null
      ) {
        const nextPress = events.slice(i + 1).find((later) => later.kind === "press");
        if (nextPress?.promptId.startsWith(PIECE_CHECK_PROMPT_PREFIX)) {
          state = {
            ...state,
            pause: null,
            stage: "playing",
            screen: "piece-check",
          };
          ensurePieceCheckOffers(state);
        }
      }
      continue;
    }
    if (
      event.kind === "press" &&
      event.promptId === "play-without-tower" &&
      event.actionId === "play-without-tower" &&
      state.enter === null &&
      state.pause?.cause === "tower-lost"
    ) {
      state = {
        ...state,
        ...(state.pieceCheck
          ? {
              pieceCheck: {
                ...state.pieceCheck,
                steps: [...state.pieceCheck.steps],
                confirmed: [...state.pieceCheck.confirmed],
                skipped: [...state.pieceCheck.skipped],
              },
            }
          : {}),
      };
      goOnWithout(state);
      if (state.screen === "piece-check") ensurePieceCheckOffers(state);
      continue;
    }
    state = stepLoggedEvent(state, event, logged[i]?.engineVersion ?? SHELL_ENGINE_VERSION).state;
  }
  return state;
};

/** DEC-208: load the last checkpoint, optionally log version-changed, replay later shell events. */
export const continueShellFromCheckpoint = (
  store: EventStore,
  input: ShellContinueInput,
): ShellContinueResult => {
  const checkpoint = store.lastCheckpoint(input.gameId);
  if (!checkpoint) {
    throw new Error(`No checkpoint for game ${input.gameId}.`);
  }

  // DEC-895: a save from before named corruptions is refused, never migrated or backfilled.
  let state: ShellState;
  try {
    state = parseShellCheckpoint(JSON.parse(checkpoint.stateJson) as unknown);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    input.log?.error(
      "save-unreadable",
      `Game ${input.gameId} has a save Continue cannot read (engine ${checkpoint.engineVersion}): ${detail}`,
    );
    throw new SaveUnreadableError(input.gameId, detail);
  }

  const versionsDiffer =
    checkpoint.engineVersion !== input.engineVersion ||
    checkpoint.packVersion !== input.packVersion;

  let versionChangedLogged = false;
  if (versionsDiffer) {
    const append: AppendEventInput = {
      gameId: input.gameId,
      kind: "version-changed",
      payload: {
        v: 1,
        fromEngineVersion: checkpoint.engineVersion,
        toEngineVersion: input.engineVersion,
        fromPackVersion: checkpoint.packVersion,
        toPackVersion: input.packVersion,
      },
      atMonoMs: input.atMonoMs,
      atWall: input.atWall,
      deviceId: null,
      seed: input.meta.seed,
      packVersion: input.packVersion,
      engineVersion: input.engineVersion,
    };
    store.append(append);
    versionChangedLogged = true;
  }

  const pending = shellEventsAfter(store, input.gameId, checkpoint.afterEventSeq);
  state = applyShellEvents(state, pending);
  if (state.pieceCheck) {
    // An in-flight drum rotate never survives a restart: never deadlock step 5 or auto-resend.
    if (state.pieceCheck.drumsTurning) {
      state = {
        ...state,
        pieceCheck: { ...state.pieceCheck, drumsTurning: false, drumsTurned: false },
      };
    }
    if (state.screen === "piece-check") {
      ensurePieceCheckOffers(state);
    }
  }
  return { state, versionChangedLogged };
};

export const LOBBY_RESUME = new Set(["game-settings", "claim-heroes", "setup"]);

/**
 * The state the last session left, when its Enter had finished and the evening had not ended.
 * A checkpoint from before C2/05 has no Enter state, so it is not one (the Enter runs again).
 * A party setup saved before play comes back with it (W4).
 */
export const readSessionResume = (store: EventStore): ShellState | null => {
  const row = store.latestCheckpoint();
  if (!row) return null;
  const raw = JSON.parse(row.stateJson) as { enter?: unknown };
  if (raw.enter !== null) return null;
  const saved = parseShellCheckpoint(raw);
  if (saved.sessionEnded || saved.towerChoice === "undecided") return null;
  return saved;
};

/** The last night was ended on purpose, so nothing of it is seated again: not even its iPads (#1195). */
export const lastNightEnded = (store: EventStore): boolean => {
  const row = store.latestCheckpoint();
  if (!row) return false;
  return (JSON.parse(row.stateJson) as { sessionEnded?: unknown }).sessionEnded === true;
};

export const shellEngineVersion = () => SHELL_ENGINE_VERSION;
