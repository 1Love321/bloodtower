import { randomBytes } from "node:crypto";
import type { ControlPress } from "bloodtower-protocols";
import { HINTS_SETTING_ID } from "../../engine/hints/copy.ts";
import { holdBattleSilence, openBattleSilence } from "../../engine/loops/battle/play.ts";
import { openChapterWait } from "../../engine/loops/chapter/chapters.ts";
import type { PlayContent, PlayState } from "../../engine/loops/chapter/playState.ts";
import { openDayWait, openPlaceWait } from "../../engine/loops/day/wait.ts";
import {
  type GameLocal,
  isOnOutcome,
  openOpeningWait,
  openOutcomeWait,
} from "../../engine/loops/game/loop.ts";
import {
  PURSE_STEP_ID,
  setupBackPrompt,
  setupDonePrompt,
} from "../../engine/loops/game/setupFlow.ts";
import { seatOnContinue } from "../../engine/loops/session/continueSeats.ts";
import { type ShellEffect, shellEffectSchema } from "../../engine/loops/session/effects.ts";
import { waitingForTv } from "../../engine/loops/session/enter.ts";
import {
  type ShellEvent,
  sharedHelpEventV1,
  skullCountEventV1,
} from "../../engine/loops/session/events.ts";
import { facingAt, lightsASide } from "../../engine/loops/session/facing.ts";
import type { ShellStory } from "../../engine/loops/session/pack.ts";
import {
  DRUM_ORDER,
  type DrumSideIndex,
  dropTowerStepsFromPieceCheck,
  ensurePieceCheckOffers,
  trappedAtContinue,
} from "../../engine/loops/session/pieceCheck.ts";
import { pauseQuitPrompt } from "../../engine/loops/session/reconnect.ts";
import { isChoosing } from "../../engine/loops/session/screens.ts";
import { skullDropRefusal } from "../../engine/loops/session/skullDrops.ts";
import {
  initialShellState,
  SHELL_ENGINE_VERSION,
  type ShellState,
} from "../../engine/loops/session/state.ts";
import {
  eventPressDeviceRefusal,
  refreshOffersAfterRestore,
  stepShell,
} from "../../engine/loops/session/stepShell.ts";
import { towerReady } from "../../engine/loops/session/tower.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { holdVoteSilence, openVoteSilence } from "../../engine/loops/tower/loop.ts";
import { project } from "../../engine/views/project.ts";
import type { GameStatsInput } from "../../engine/views/stats.ts";
import type {
  BoardView,
  DeviceView,
  ErrorCode,
  NightSave,
  PackedLine,
  StageBeatView,
} from "../../protocols/v2/index.ts";
import { AUTO_ADVANCE_MS } from "../../protocols/v2/views.ts";
import { projectGameStats } from "../events/gameStats.ts";
import { type PressKind, parseHostPayload } from "../events/kinds.ts";
import type { EventStore } from "../events/store.ts";
import type { HostLogger } from "../log/hostLog.ts";
import { resolvePackId } from "../pack/aliases.ts";
import type { CompiledPack } from "../pack/runtime.ts";
import type { Clock } from "../timing/clock.ts";
import type { BloodtowerTower } from "../tower/host.ts";
import {
  DEMO_GLOW,
  DEMO_LINE_ENV,
  DEMO_PAINTING,
  DEMO_PROMPT_ID,
  demoLineFromEnv,
  demoNarrateEffect,
  isDemoAction,
  packMediaFor,
} from "./demoLine.ts";
import { runShellEffects } from "./effects.ts";
import { runNarrate } from "./narrate.ts";
import { readNightSave, watchSaves } from "./nightSave.ts";
import { shellCheckpointFromState } from "./shellCheckpoint.ts";
import {
  continueShellFromCheckpoint,
  LOBBY_RESUME,
  readSessionResume,
  SaveUnreadableError,
} from "./shellContinue.ts";
import { createBeatResolver } from "./stageBeat.ts";

export const GRACE_MS = 60_000;

/** An iPad that joined before the TV opened (#1195). */
export const TV_WAIT_LINE = "Waiting for the TV";
/** What an iPad hears when it presses something else while the table counts the skulls (#1223). */
export const COUNT_HOLDS_LINE =
  "The table is counting the skulls. Finish the count, or go back to the game.";

type DeviceRecord = {
  id: string;
  token: string;
  formFactor: "ipad" | "phone";
  grace?: ReturnType<typeof setTimeout>;
};

export type CoreSessionOptions = {
  sessionId: string;
  seed: string;
  stories: ShellStory[];
  playContent: PlayContent | null;
  packVersion: string;
  store: EventStore;
  tower: BloodtowerTower;
  clock: Clock;
  log: HostLogger;
  onChange: () => void;
  /** A press from `deviceId` finished without broadcasting a full view; send that device its updated `acked` view (CU/17). */
  onDeviceAck?: (deviceId: string) => void;
  /** Holding grace after a socket drop. Tests pass a short value. */
  graceMs?: number;
  /** A tower command the pressing iPad asked for failed. The hub shows it on that iPad. */
  onDeviceError?: (deviceId: string, code: ErrorCode, message: string) => void;
  /**
   * The line the demo entry plays (A1-8b-2, D49), or null when the entry is off. Omitted, it is
   * read from `BLOODTOWER_DEMO_LINE`.
   */
  demoLine?: string | null;
  /**
   * How the effects wait's 4 s are timed (C3/20). Omitted, `setTimeout`. A test passes its own
   * so it can move the time; the engine never sees a clock. `waitId` names the wait it times.
   * Returns a function that cancels.
   */
  waitTimer?: (fire: () => void, ms: number, waitId: string) => () => void;
  /** How long the TV has the starting purse to itself (#1185). Omitted, no time: the host sets it. */
  purseRevealMs?: number;
  /**
   * TEST ONLY (C3/20): lets `applyTestSeed` change the running game. Production never sets it,
   * and no protocol message reaches it.
   */
  allowTestSeed?: boolean;
  /**
   * The compiled packs (#952): the bound story's runtime pack resolves the engine's beats for the
   * Story board's StagePlayer. Omitted (a test with a built-in story): no beat is resolved.
   */
  packs?: () => readonly CompiledPack[];
};

export type CoreSession = {
  state: () => ShellState;
  join: (input: {
    joinCode: string;
    formFactor: "ipad" | "phone";
  }) => { ok: true; deviceId: string; token: string } | { ok: false };
  rejoin: (token: string) => { ok: true; deviceId: string } | { ok: false };
  disconnect: (deviceId: string) => void;
  act: (
    deviceId: string,
    promptId: string,
    actionId: string,
    args: Record<string, unknown>,
  ) => void;
  projectBoard: (join: { code: string; url: string; reachable: boolean }) => BoardView;
  projectDevice: (deviceId: string) => DeviceView;
  /** Number of presses from `deviceId` this session has finished handling (CU/17). */
  ackedFor: (deviceId: string) => number;
  channelsFor: (deviceId: string) => string[];
  roster: () => { devices: { id: string; token: string; formFactor: "ipad" | "phone" }[] };
  restoreDevices: (
    rows: readonly { deviceId: string; token: string; formFactor: "ipad" | "phone" }[],
  ) => void;
  resumeAutosave: () => boolean;
  /**
   * Call once the host is built. After a restart that came after the Enter, the session resumes
   * with tonight's tower choice and no Enter (Bob 2026-10-31); otherwise the Enter starts at the join.
   * It sends no tower command.
   */
  resumeSession: () => Promise<boolean>;
  /** DEC-208: keep the autosave row visible for Continue without resuming play yet. */
  rememberAutosave: (row: { gameId: string; packId: string; day: number }) => void;
  syncTowerSnapshot: () => void;
  /** The Tower sensed this many skulls. One that must not count now is refused before it is logged. */
  skullsSensed: (count: number) => void;
  /** The Story board opened on the TV, or the last one closed. Only the join waits for it (#1195). */
  storyBoard: (open: boolean) => void;
  /**
   * A rescan of PACKS_DIR found other stories (#952): they replace the list, but only while no
   * game is under way (Pick story and before). Returns whether they were taken.
   */
  replaceStories: (stories: ShellStory[], playContent: PlayContent | null) => boolean;
  /**
   * The board says the narration line `lineId` ended. It ends the effects wait only when that line
   * is the wait's own; any other id is ignored with a debug line.
   */
  narrationEnded: (lineId: string) => void;
  /**
   * TEST ONLY: set the test-seed markers on the running game (skulls, kingdom, sheets, ...).
   * Refused, logged as an error and thrown, unless the host was built with `allowTestSeed`.
   */
  applyTestSeed: (markers: string) => Promise<void>;
  /**
   * The host was stopped on purpose (#1195): the next start is a new night, from the join. A saved
   * game stays saved. A host that goes away without this call resumes where the table was.
   */
  endNight: () => Promise<void>;
  /** Wait until queued shell applies and effects have finished. */
  whenIdle: () => Promise<void>;
  /** Cancel holding-grace timers so shutdown does not record a drop on the saved game. */
  cancelDisconnects: () => Promise<void>;
  /** Active game id for the event log, when the session has started. */
  currentGameId: () => string | null;
};

/**
 * Play and pause log on the autosave game. A restarted lobby still has that row
 * so Continue can find it, and its own splash must not be appended onto the saved log.
 */
const gameIdOf = (state: ShellState) => {
  // A tower lost before play pauses a game that has not begun: the saved one is not in it (#1195).
  const from = state.pause?.returnTo;
  const inSavedGame =
    state.screen === "play" ||
    (state.screen === "pause" && from !== "setup" && !isChoosing(from)) ||
    state.screen === "piece-check" ||
    state.resumedFromAutosave;
  if (inSavedGame && state.autosave) return state.autosave.gameId;
  return state.activeGameId;
};

const migrateSavedPackIds = (saved: ShellState, liveStories: readonly ShellStory[]): ShellState => {
  const known = new Set(liveStories.map((story) => story.card.id));
  const mapId = (id: string) => resolvePackId(id, known);
  const boundStoryId = mapId(saved.boundStoryId);
  const focusStoryId = mapId(saved.focusStoryId);
  const chosenStoryId = saved.chosenStoryId ? mapId(saved.chosenStoryId) : null;
  const autosave = saved.autosave
    ? { ...saved.autosave, packId: mapId(saved.autosave.packId) }
    : null;
  const games = saved.games.map((game) => ({ ...game, storyId: mapId(game.storyId) }));
  return {
    ...saved,
    stories: liveStories.length > 0 ? [...liveStories] : saved.stories,
    boundStoryId,
    focusStoryId,
    chosenStoryId,
    autosave,
    games,
  };
};

/** The highest `game-<n>` in the store, or 0 for a new one. */
const lastGameNumber = (store: EventStore): number =>
  store.listGameIds().reduce((highest, id) => {
    const number = Number(/^game-(\d+)$/.exec(id)?.[1] ?? 0);
    return Math.max(highest, number);
  }, 0);

export const createCoreSession = (input: CoreSessionOptions): CoreSession => {
  const saves = watchSaves(input.store);
  const options: CoreSessionOptions = { ...input, store: saves.store };
  const graceMs = options.graceMs ?? GRACE_MS;
  let state = initialShellState({
    sessionId: options.sessionId,
    seed: options.seed,
    stories: options.stories,
  });
  if (options.playContent) state = { ...state, playContent: options.playContent };
  // A game is named by the event it starts on, and two nights start with the same presses. Counting
  // on from the last stored game keeps a new night out of an old game's log (#1195).
  state = { ...state, eventSeq: lastGameNumber(options.store) };

  const devices = new Map<string, DeviceRecord>();
  const ackedByDevice = new Map<string, number>();
  const bumpAcked = (deviceId: string): void => {
    ackedByDevice.set(deviceId, (ackedByDevice.get(deviceId) ?? 0) + 1);
  };
  const ackImmediate = (deviceId: string): void => {
    bumpAcked(deviceId);
    options.onDeviceAck?.(deviceId);
  };

  // The controlled once-only demo entry (A1-8b-2). Held here, not in the engine state: it is no
  // gameplay event, so no checkpoint or replay carries it and a restore never plays it again.
  let demoLineId: string | null;
  if (options.demoLine !== undefined) demoLineId = options.demoLine;
  else {
    const fromEnv = demoLineFromEnv(process.env);
    if (fromEnv.error) options.log.error("demo-line-env", fromEnv.error);
    demoLineId = fromEnv.lineId;
  }
  let packedLine: PackedLine | null = null;
  // The Story board's StagePlayer beat (#952), resolved from the engine's `beat` effects.
  let stageBeat: StageBeatView | null = null;
  let beatResolver = createBeatResolver(options.seed);
  let unplacedLogged: PlayState | null = null;
  const resolveBeats = (effects: readonly ShellEffect[]) => {
    const manifest = options.packs?.().find((pack) => pack.id === state.boundStoryId)?.manifest;
    for (const effect of effects) {
      if (effect.kind !== "beat") continue;
      if (!manifest) {
        options.log.debug(
          "stage-beat",
          `${effect.beat}: story ${state.boundStoryId} has no compiled pack.`,
        );
        continue;
      }
      try {
        const { view, issues } = beatResolver.resolve(manifest, {
          beat: effect.beat,
          context: effect.context,
        });
        stageBeat = view;
        for (const issue of issues) {
          options.log.error(
            "stage-beat-asset",
            `${effect.beat} (${view.binding ?? "no binding"}): ${issue}`,
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        options.log.error("stage-beat", `${effect.beat}: ${message}`);
      }
    }
    // A randomly placed quest that found no space is a pack problem: say so once a game.
    const play = state.play;
    if (play?.unplaced && play.unplaced.length > 0 && unplacedLogged !== play) {
      unplacedLogged = play;
      options.log.error(
        "quest-unplaced",
        `No free space fits quest ${play.unplaced.join(", ")}: check its place kingdom and terrain.`,
      );
    }
  };
  let demoPlays = 0;

  const meta = {
    seed: options.seed,
    packVersion: options.packVersion,
    engineVersion: SHELL_ENGINE_VERSION,
  };

  const adoptLobby = (lobby: ShellState, live: ShellState): ShellState => ({
    ...lobby,
    stories: live.stories,
    playContent: live.playContent ?? lobby.playContent,
    sessionId: live.sessionId,
    tower: live.tower,
    towerLinked: lobby.towerLinked,
  });

  const lobbySignature = (current: ShellState) =>
    JSON.stringify({
      screen: current.screen,
      holdings: current.holdings,
      settingValues: current.settingValues,
      chosenStoryId: current.chosenStoryId,
      setupAt: current.setupAt,
      boundStoryId: current.boundStoryId,
      // The spin changes nothing else: without it the purse would never reach a checkpoint (CU/15).
      startingPurse: current.startingPurse,
    });

  let savedLobbySignature = "";

  const persistLobbyCheckpoint = () => {
    if (state.autosave) return;
    const screen = state.screen;
    if (
      screen !== "pick-story" &&
      screen !== "game-settings" &&
      screen !== "claim-heroes" &&
      screen !== "setup"
    ) {
      return;
    }
    const gameId = state.activeGameId;
    if (!gameId) return;
    const signature = lobbySignature(state);
    if (signature === savedLobbySignature) return;
    const afterSeq = options.store.nextSeq(gameId) - 1;
    options.store.writeCheckpoint({
      gameId,
      day: 0,
      afterEventSeq: Math.max(0, afterSeq),
      stateJson: JSON.stringify(shellCheckpointFromState(state)),
      atMonoMs: options.clock.monoMs(),
      atWall: options.clock.wall(),
      seed: state.seed,
      packVersion: meta.packVersion,
      engineVersion: meta.engineVersion,
    });
    savedLobbySignature = signature;
  };

  let savedMarker = "";

  const writeStateCheckpoint = (from: ShellState = state) => {
    const gameId = state.activeGameId;
    if (!gameId) return;
    const afterSeq = options.store.nextSeq(gameId) - 1;
    options.store.writeCheckpoint({
      gameId,
      day: 0,
      afterEventSeq: Math.max(0, afterSeq),
      stateJson: JSON.stringify(shellCheckpointFromState(from)),
      atMonoMs: options.clock.monoMs(),
      atWall: options.clock.wall(),
      seed: state.seed,
      packVersion: meta.packVersion,
      engineVersion: meta.engineVersion,
    });
  };

  /**
   * Marks that the Enter finished, where the evening stands (the session screen or not, how many
   * games tonight, the focused Pick story door, the kingdom the Tower last faced), and that the evening ended. A host restart
   * reads the latest checkpoint: after the Enter it resumes without one, after Done for tonight
   * it starts a new one.
   */
  const persistSessionMarker = () => {
    const marker = state.sessionEnded
      ? "ended"
      : state.enter === null && state.towerChoice !== "undecided"
        ? `entered-${state.towerChoice}-${state.games.length}-${state.games.map((game) => `${game.outcome}:${JSON.stringify(game.ratings)}`).join("")}-${isOnOutcome(state.loops.stack) ? "outcome" : state.screen === "session" ? "session" : "game"}-${state.focusStoryId}-${state.facing.kingdom}`
        : "";
    if (marker === "" || marker === savedMarker) return;
    writeStateCheckpoint();
    savedMarker = marker;
  };

  /** Stats reads that already failed and were logged, keyed by game id and message (#637). */
  const statsReadFailed = new Set<string>();

  /**
   * Finished games' stats by game id. A finished game's log does not change, but its best and
   * average do when another game under its key ends, so any game record clears the whole cache.
   * A failed or empty read is never kept.
   */
  const statsCache = new Map<string, GameStatsInput>();

  /**
   * The stored stats of the finished game open on the stats screen (C3/17, DEC-627), read from the
   * event log: the record, its key moments, and the best and average under its key. A quit game
   * keeps the C2 read-out. When the log cannot be read the error is logged and the C2 read-out
   * shows, so the screen is never blank.
   */
  const openGameStats = (): GameStatsInput | null => {
    if (state.screen !== "session" || state.confirm || state.statsGame === null) return null;
    const game = state.games[state.statsGame - 1];
    if (!game || game.outcome === "quit") return null;
    const cached = statsCache.get(game.gameId);
    if (cached) return cached;
    try {
      const stats = projectGameStats(options.store, game.gameId);
      if (!stats || stats.outcome === "quit") return null;
      const read: GameStatsInput = { ...stats, outcome: stats.outcome };
      statsCache.set(game.gameId, read);
      return read;
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      const message = detail.trim() === "" ? "The game's stats could not be read." : detail;
      // The board is projected on every change: say each failure once, not once per frame.
      const key = `${game.gameId}\n${message}`;
      if (!statsReadFailed.has(key)) {
        statsReadFailed.add(key);
        options.log.error("game-stats", message);
      }
      return null;
    }
  };

  const effectsCtx = () => ({
    store: options.store,
    tower: options.tower,
    log: options.log,
    sessionId: options.sessionId,
    clock: options.clock,
    meta,
    onViewRefresh: options.onChange,
  });

  const appendShell = (event: ShellEvent, deviceId: string | null) => {
    const gameId = gameIdOf(state);
    if (!gameId) return;
    options.store.append({
      gameId,
      kind: "shell",
      payload: { v: 1, event },
      atMonoMs: options.clock.monoMs(),
      atWall: options.clock.wall(),
      deviceId,
      ...meta,
    });
  };

  const logPress = (press: ControlPress, kind: PressKind, day: number) => {
    const gameId = gameIdOf(state);
    if (!gameId) return;
    options.store.append({
      gameId,
      kind: "control-press",
      // The kind and the day let the tap counts come from the log alone (PT-10).
      payload: { v: 1, press, kind, day },
      atMonoMs: options.clock.monoMs(),
      atWall: options.clock.wall(),
      deviceId: press.deviceId,
      ...meta,
    });
  };

  // The game clock: it runs while the game is played and stops for a pause, a quit or the end.
  // Each change is a logged row, so the active length survives a restart (DEC-107, PT-10).
  const clockLogged = new Map<string, boolean>();
  const playClockRunning = (): boolean =>
    state.screen === "play" && state.stage === "playing" && !isOnOutcome(state.loops.stack);
  const syncPlayClock = () => {
    const gameId = gameIdOf(state);
    if (!gameId) return;
    // The log is the truth; the map only saves reading it on every event.
    let logged = clockLogged.get(gameId);
    if (logged === undefined) {
      logged = false;
      for (const row of options.store.listEvents(gameId)) {
        if (row.kind === "play-clock") logged = parseHostPayload("play-clock", row.payload).running;
      }
    }
    const running = playClockRunning();
    clockLogged.set(gameId, running);
    if (running === logged) return;
    options.store.append({
      gameId,
      kind: "play-clock",
      payload: { v: 1, running },
      atMonoMs: options.clock.monoMs(),
      atWall: options.clock.wall(),
      deviceId: null,
      ...meta,
    });
  };

  type PressAck = {
    bump: () => void;
    forward: () => string | undefined;
  };

  /** What the iPads say about the save once the night is over (#1189), or null before it is. */
  let nightSave: NightSave | null = null;
  /** Done for tonight reached the store. When it did not, `endNight` tries once more. */
  let endRecorded = false;

  /**
   * Done for tonight: the night's last record is written before any iPad hears about it, so the
   * closing view says what the store holds. A failed write is logged, and the view says so.
   */
  const closeNight = () => {
    let written = true;
    try {
      persistSessionMarker();
      endRecorded = true;
    } catch (error: unknown) {
      written = false;
      const detail = error instanceof Error ? error.message : String(error);
      options.log.error("night-end", `The end of the night was not saved: ${detail}`);
    }
    try {
      nightSave = readNightSave(
        options.store,
        (gameId) => saves.behind(gameId) || !written,
        state.autosave?.gameId ?? null,
        (packId) => state.stories.find((story) => story.card.id === packId)?.card.title ?? null,
        (gameId) => state.games.findLast((game) => game.gameId === gameId)?.day ?? null,
      );
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      options.log.error("night-end", `The saved game could not be read back: ${detail}`);
      nightSave = { status: "failed" };
    }
  };

  /**
   * The TV's moment for the starting purse (#1185). The roll is settled and saved on the press; this
   * only holds back the iPads' way on until the TV has shown it. It is the host's clock and no part of
   * the game: a restart, or a log from before it, simply finds the result up and the way on open.
   */
  let purseTimer: ReturnType<typeof setTimeout> | undefined;
  const isPurseWay = (promptId: string) =>
    promptId === setupDonePrompt(PURSE_STEP_ID) || promptId === setupBackPrompt(PURSE_STEP_ID);
  const holdForPurse = () => {
    const ms = options.purseRevealMs ?? 0;
    if (ms <= 0) return;
    if (purseTimer) clearTimeout(purseTimer);
    purseTimer = setTimeout(() => {
      purseTimer = undefined;
      options.onChange();
    }, ms);
    purseTimer.unref?.();
  };
  /** Marks the roll as running and closes the way on, in a view about to go out. */
  const heldForPurse = <T extends BoardView | DeviceView>(view: T): T =>
    purseTimer && view.chance
      ? {
          ...view,
          chance: { ...view.chance, rolling: true },
          actions: view.actions.map((action) =>
            isPurseWay(action.promptId)
              ? {
                  promptId: action.promptId,
                  actionId: action.actionId,
                  label: action.label,
                  open: false as const,
                  reason: "The die is on the TV.",
                }
              : action,
          ),
        }
      : view;

  /** Set once the night's last record is written: nothing after it may write a newer one. */
  let nightOver = false;

  // Stop for tonight (#1223): while the table counts, and until the game has stopped after it, the
  // game holds still. What an iPad sends is refused before it is logged, so a replay sees the same
  // game. A timed step that ended meanwhile ends when the table goes back to the game.
  const stops = new WeakSet<ShellEvent>();
  const skips = new WeakSet<ShellEvent>();
  let stopping = false;
  let endedInCount: ShellEvent[] = [];
  const heldForCount = (event: ShellEvent, deviceId: string | null): boolean => {
    // A late "Stop without counts" after the table went back to the game stops nothing.
    if (skips.has(event)) return stopping || state.skullCount === null;
    if (stops.has(event) || (state.skullCount === null && !stopping)) return false;
    if (event.kind === "wait-end" || event.kind === "hint-end") {
      endedInCount.push(event);
      return true;
    }
    if (event.kind === "battle-silent") return true;
    if (
      event.kind !== "press" &&
      event.kind !== "gear" &&
      event.kind !== "hero-hold" &&
      event.kind !== "set-setting"
    )
      return false;
    if (deviceId) options.onDeviceError?.(deviceId, "invalid-state", COUNT_HOLDS_LINE);
    return true;
  };

  const apply = async (queued: ShellEvent, deviceId: string | null, ack?: PressAck) => {
    if (nightOver) return;
    if (heldForCount(queued, deviceId)) {
      options.log.debug("skull-count-holds", `Held a ${queued.kind} while the skulls are counted.`);
      ack?.bump();
      if (deviceId) options.onDeviceAck?.(deviceId);
      return;
    }
    if (queued.kind === "skull-sensed") {
      const refused = stopping ? "the game is being stopped" : skullDropRefusal(state);
      if (refused) {
        options.log.info("skull-not-counted", `The Tower sensed a skull while ${refused}.`);
        return;
      }
    }
    // The stop is for where the game stands now: the Tower can be lost while it waits its turn.
    const stopsNow = deviceId !== null && (stops.has(queued) || skips.has(queued));
    const raw = stopsNow ? stopPress(deviceId) : queued;
    if (stopsNow) stopping = false;
    // A tap that got in while the die is on the TV, and a setting changed after its screen closed (two
    // iPads at once), change nothing. Both are expected, so neither is an error.
    const late =
      (raw.kind === "press" && purseTimer !== undefined && isPurseWay(raw.promptId)) ||
      (raw.kind === "set-setting" &&
        raw.settingId !== HINTS_SETTING_ID &&
        state.screen !== "game-settings" &&
        state.screen !== "session");
    if (late) {
      options.log.debug("late-press", `Ignored a late ${raw.kind} on ${state.screen}.`);
      ack?.bump();
      if (deviceId) options.onDeviceAck?.(deviceId);
      return;
    }
    const before = state;
    let event = raw;
    // The Tower panel's Done carries the pick its owner confirmed, so the log (and a replay) holds it.
    if (
      event.kind === "gear" &&
      event.action === "done" &&
      before.gearPanel === "tower" &&
      before.gearOwner === event.deviceId &&
      before.gearPicked
    ) {
      event = { ...event, item: "tower", pick: before.gearPicked };
    }
    const result = stepShell(state, event);
    state = result.state;
    for (const line of result.logs ?? []) options.log.debug(line.code, line.message);
    let logged: ShellEvent = event;
    if (event.kind === "gear" && event.action === "done") {
      logged = {
        ...event,
        ...(before.gearFirstHero ? { heroId: before.gearFirstHero } : {}),
        ...(before.gearSecondHero ? { otherHeroId: before.gearSecondHero } : {}),
      };
    }
    if (event.kind === "gear" && event.action === "keep-volume") {
      const volume = event.volume ?? before.gearPreviewVolume ?? before.towerVolume;
      logged = { ...event, volume };
    }
    const countsSaved =
      event.kind === "skull-count" &&
      event.action === "done" &&
      before.skullCount !== null &&
      state.skullCount === null;
    if (event.kind === "skull-count" && countsSaved && before.skullCount) {
      logged = { ...event, counts: { ...before.skullCount.counts } };
    }
    // The counts go in the log with this event; the next one stops the game, as when no count was needed.
    if (countsSaved && deviceId) {
      stopping = true;
      const stop = stopPress(deviceId);
      stops.add(stop);
      enqueue(stop, deviceId);
    }
    if (stopsNow && state.screen !== "session") {
      options.log.error("skull-count-stop", "The game did not stop after the skull count.");
    }
    if (stopsNow || (before.skullCount !== null && state.skullCount === null)) {
      const ended = endedInCount;
      endedInCount = [];
      if (!countsSaved && !stopsNow) for (const late of ended) enqueue(late, null);
    }
    const continued = state.continueRequested && state.autosave !== null;
    let pieceCheckStartEvent: ShellEvent | null = null;
    if (continued && state.autosave) {
      const live = { ...state, continueRequested: false };
      let resumed: ReturnType<typeof continueShellFromCheckpoint> | null = null;
      try {
        resumed = continueShellFromCheckpoint(options.store, {
          gameId: state.autosave.gameId,
          packVersion: meta.packVersion,
          engineVersion: meta.engineVersion,
          meta,
          atMonoMs: options.clock.monoMs(),
          atWall: options.clock.wall(),
          log: options.log,
        });
      } catch (error) {
        // DEC-895: an unreadable save is refused (already logged with its code). The table
        // stays where it was with no saved game offered, so it starts a new one.
        if (!(error instanceof SaveUnreadableError)) throw error;
        state = { ...before, autosave: null, continueRequested: false };
      }
      if (resumed) {
        state = {
          ...migrateSavedPackIds(resumed.state, live.stories),
          tower: options.tower.snapshot(),
        };
        // A game that went on without the tower stays without it, tower or not (DEC-301).
        // Play without Tower on Continue's tower block is that choice too (DEC-711): the saved
        // link must not come back, or seating opens a tower-lost pause that still offers the
        // play button (C2/06 EV-08).
        const playWithout =
          state.towerWithout ||
          (state.towerLinked && live.towerChoice === "without" && !live.towerLinked);
        const hadTowerPause = state.pause?.cause === "tower-lost";
        if (hadTowerPause && (towerReady(state.tower) || playWithout)) {
          state = {
            ...state,
            pause: null,
            stage: "playing",
            screen: state.pieceCheck ? "piece-check" : "play",
          };
        }
        state = {
          ...state,
          resumedFromAutosave: true,
          continueRequested: false,
          // The Enter, the tower choice and tonight's games are tonight's, not the saved game's.
          enter: null,
          enterThen: null,
          confirm: null,
          sessionEnded: false,
          towerLinked: playWithout ? false : live.towerLinked || state.towerLinked,
          towerChoice: playWithout ? "without" : live.towerChoice,
          towerWithout: playWithout,
          // Tonight's answer, never the saved night's: the Tower was set out again since.
          facing: live.facing,
          games: live.games,
        };
        const hadPieceCheck = state.pieceCheck !== null;
        if (playWithout && state.pieceCheck) {
          const hadTowerPieceCheck = state.pieceCheck.towerInPlay;
          state = {
            ...state,
            pieceCheck: {
              ...state.pieceCheck,
              steps: [...state.pieceCheck.steps],
              confirmed: [...state.pieceCheck.confirmed],
              skipped: [...state.pieceCheck.skipped],
            },
          };
          dropTowerStepsFromPieceCheck(state);
          // Persist the Play-without-Tower transition on an existing mid-check save so replay
          // keeps towerWithout/towerLinked, clears tower-lost, and drops tower steps across
          // subsequent tower snapshots, quits, and host restarts.
          if (hadTowerPieceCheck || hadTowerPause || !resumed.state.towerWithout) {
            pieceCheckStartEvent = {
              kind: "piece-check-start",
              v: 1,
              towerInPlay: false,
              trapped: trappedAtContinue(state),
            };
          }
        }
        // The saved party sits on the iPads joined now: a hold stays only for one of them (DEC-952).
        state = seatOnContinue(state, live);
        // C2-11: run Continue's piece check between the tower block and the resumed chapter
        // whenever the save has reached play and a check is not already mid-progress.
        if (state.play !== null && !hadPieceCheck && !state.pieceCheck) {
          const towerInPlay =
            state.towerLinked && !state.towerWithout && state.towerChoice !== "without";
          const startEvent: ShellEvent = {
            kind: "piece-check-start",
            v: 1,
            towerInPlay,
            trapped: trappedAtContinue(state),
          };
          state = stepShell(state, startEvent).state;
          // Only persist piece-check-start once the check actually opens on screen (not while
          // Continue is still waiting in a hero re-pick or tower-lost pause, CU/16 EV-11).
          if (state.screen === "piece-check" && !state.pause) {
            pieceCheckStartEvent = startEvent;
          }
        }
      }
    }
    if (
      !pieceCheckStartEvent &&
      (before.screen === "pause" || before.screen === "tower-wake") &&
      state.screen === "piece-check" &&
      state.pieceCheck &&
      state.pieceCheck.confirmed.length === 0 &&
      state.pieceCheck.skipped.length === 0
    ) {
      pieceCheckStartEvent = {
        kind: "piece-check-start",
        v: 1,
        towerInPlay: state.pieceCheck.towerInPlay,
        ...(state.pieceCheck.looseSkulls
          ? { trapped: state.pieceCheck.trappedSkulls ?? ("unknown" as const) }
          : {}),
      };
    }
    // Finishing a piece check after a mid-check host restart seats heroes on currently joined
    // iPads (CU/16): returning tokens keep their heroes; dead pre-restart holders clear and pause.
    if (before.pieceCheck !== null && state.pieceCheck === null && state.screen === "play") {
      state = seatOnContinue(state, state);
    }
    // A Split party pick changes the play state (the queue, PT-18), and a use-item pick changes
    // a hero's items and hit points (CU/13), so a replay must see both.
    const persistGear =
      event.kind !== "gear" ||
      event.action === "keep-volume" ||
      event.action === "done" ||
      (event.action === "pick" &&
        (event.item === "split" || event.item === "items" || event.item === "fix-position"));
    // The silent seat's clock is not part of the saved game: it restarts at 0 on Continue (Bob,
    // 2026-11-14, C4/02 EV-19), so its event is never logged and a replay never sees it.
    // What the TV has in focus, and its Help, are the moment's and not the game's (#1180).
    const passing =
      event.kind === "battle-silent" ||
      event.kind === "focus-setting" ||
      event.kind === "shared-help" ||
      // The count's taps are the moment's too; only the last press, with every count, is the game's.
      (event.kind === "skull-count" && !countsSaved);
    if (persistGear && !passing) appendShell(logged, deviceId);
    if (pieceCheckStartEvent) appendShell(pieceCheckStartEvent, null);
    if (event.kind === "press") {
      const open =
        before.offered.find(
          (offer) =>
            offer.promptId === event.promptId && offer.actionId === event.actionId && offer.open,
        ) != null;
      logPress(
        {
          deviceId: event.deviceId,
          promptId: event.promptId,
          action: event.actionId as ControlPress["action"],
          atMonoMs: options.clock.monoMs(),
          atWall: options.clock.wall(),
          winner: open,
          screen: before.screen,
          nextScreen: open && before.screen !== state.screen ? state.screen : null,
        },
        event.promptId.startsWith("menu-") ? "menu" : "flow-button",
        before.play?.dayNumber ?? 0,
      );
    } else if (event.kind === "gear" && event.action === "open" && event.item) {
      // Opening the Menu or the help panel is an iPad control-press too (PT-10).
      logPress(
        {
          deviceId: event.deviceId,
          promptId: `gear-open-${event.item}`.slice(0, 64),
          action: "pick",
          atMonoMs: options.clock.monoMs(),
          atWall: options.clock.wall(),
          winner: before.gearPanel === null,
          screen: before.screen,
          nextScreen: null,
        },
        event.item === "look-up" ? "help" : "menu",
        before.play?.dayNumber ?? 0,
      );
    }
    syncPlayClock();
    const shellEffects: ShellEffect[] = [];
    for (const effect of result.effects) {
      const parsed = shellEffectSchema.safeParse(effect);
      if (parsed.success) shellEffects.push(parsed.data);
    }
    resolveBeats(shellEffects);
    if (continued && (state.screen === "play" || state.screen === "pause")) {
      for (const effect of refreshOffersAfterRestore(state)) {
        const parsed = shellEffectSchema.safeParse(effect);
        if (parsed.success) shellEffects.push(parsed.data);
      }
    } else if (continued && state.screen === "piece-check") {
      ensurePieceCheckOffers(state);
    }
    // Before the effects: the tower settling to idle already shows the goodbye.
    if (state.sessionEnded && nightSave === null) closeNight();
    if (!continued && state.purseCue > before.purseCue) {
      holdForPurse();
      // The TV rolls on the press. It never waits for the Tower to answer, or to fail.
      options.onChange();
    }
    let outcomes: Awaited<ReturnType<typeof runShellEffects>>;
    try {
      outcomes = await runShellEffects(
        state,
        shellEffects.filter((effect) => effect.kind !== "view-refresh"),
        effectsCtx(),
      );
    } finally {
      // A game finished, was quit or was continued: every cached best and average may be out of
      // date (#637, PT-03). Cleared after the effects, so a read made while they ran is not kept,
      // and also when an effect after the record write throws: the record is saved then, so the
      // cache must not keep the old best and average (#689). The error still reaches the caller,
      // which logs it.
      if (continued || shellEffects.some((effect) => effect.kind === "game-record")) {
        statsCache.clear();
      }
    }
    const tellDevice = (
      message: string,
      code: ErrorCode = "tower-command-failed",
      target: string | null = deviceId,
    ) => {
      if (!target) return;
      // After the result: the iPad changes screen when the choice comes back, and a change of
      // screen clears its banner. The message must land on the screen that asks again.
      applyQueue = applyQueue
        .then(() => options.onDeviceError?.(target, code, message))
        .catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          options.log.error(
            "core-apply",
            detail.trim() === "" ? "The iPad error could not be sent." : detail,
          );
        });
    };
    for (const effect of shellEffects) {
      if (effect.kind !== "press-error") continue;
      // A press that could not be honoured: the log line toasts the board, the pressing iPad
      // shows the message with its code.
      // A queued Split or Rejoin is told to the iPad that queued it, not the one that pressed.
      const target = effect.deviceId ?? deviceId;
      options.log.error(effect.code, effect.message, { device: target });
      // The iPad's error codes are a fixed set; a code of the engine's own rides in the text.
      if (effect.code === "invalid-state") tellDevice(effect.message, effect.code, target);
      else tellDevice(`${effect.message} (${effect.code})`, "invalid-state", target);
    }
    // Contract (#664, #828): a press owns one ack. The first forwarding outcome (volume-result,
    // piece-check-drum-result or tower-result) takes it and `forward()` marks it settled, so any
    // later follow-up in the same apply carries none.
    // Tested in `acked.test.ts`: a single forwarded follow-up (`tower-result`) bumps `acked`
    // exactly once, even when that follow-up throws.
    // Not tested: two forwarding outcomes in one `apply()` — no public `CoreSession` flow emits
    // more than one today.
    let forwardedAck = false;
    const forwardAck = (): string | undefined => {
      const next = ack?.forward();
      if (next !== undefined) forwardedAck = true;
      return next;
    };
    for (const outcome of outcomes) {
      const ok = outcome.result === "ok";
      if (outcome.capabilityId === "sound.play-stateful" && event.kind === "volume-play") {
        // Only the volume step waits on this sound; Keep opens once the tower has played it.
        enqueue(
          { kind: "volume-result", v: 1, deviceId: event.deviceId, level: event.level, ok },
          null,
          forwardAck(),
        );
        if (!ok) tellDevice("The tower did not play that volume. Nothing was retried.");
        continue;
      }
      if (outcome.capabilityId === "lighting.sequence") {
        // The starting purse's Spin (CU/15) or the defeat light (CUE-003, C3/16): the game state
        // stays set whatever the lights did, and any failure is told to the iPad (decision 0003).
        if (!ok) {
          tellDevice(
            state.screen === "setup"
              ? "The tower did not run the light chase. The purse is set. Nothing was retried."
              : "The tower did not run the light sequence. Nothing was retried.",
          );
        }
        continue;
      }
      if (outcome.capabilityId === "mechanics.rotate-drum") {
        const rawIndex = outcome.params.drumIndex;
        const rawPos = outcome.params.position;
        const drumIndex = rawIndex === 0 || rawIndex === 1 || rawIndex === 2 ? rawIndex : 0;
        const position: DrumSideIndex =
          rawPos === 0 || rawPos === 1 || rawPos === 2 || rawPos === 3 ? rawPos : 0;
        const pressingDevice =
          event.kind === "piece-check-drum-result" ? (event.deviceId ?? deviceId) : deviceId;
        if (!ok) {
          const level = DRUM_ORDER.find((row) => row.index === drumIndex)?.level ?? "top";
          tellDevice(
            `The tower did not turn the ${level} drum. Nothing was retried.`,
            "tower-command-failed",
            pressingDevice,
          );
        }
        enqueue(
          {
            kind: "piece-check-drum-result",
            v: 1,
            drumIndex,
            position,
            ok,
            ...(pressingDevice ? { deviceId: pressingDevice } : {}),
          },
          pressingDevice,
          forwardAck(),
        );
        continue;
      }
      // Leaving the facing question after a light that failed turns the Tower dark (#1184). At the
      // night's end the same command goes out as the iPads leave: the log and the TV's toast have it.
      if (outcome.capabilityId === "lighting.all-off") {
        if (!ok && !state.sessionEnded) {
          tellDevice("The Tower's lights did not go out. Nothing was retried.");
        }
        continue;
      }
      if (
        outcome.capabilityId !== "tower.connect" &&
        outcome.capabilityId !== "tower.calibrate" &&
        outcome.capabilityId !== "lighting.set"
      ) {
        continue;
      }
      // Putting the lit side out waits on nothing. A failure is told; the answer stands.
      if (outcome.capabilityId === "lighting.set" && facingAt(state)?.step !== "lighting") {
        if (!ok) {
          tellDevice(
            lightsASide(outcome.params)
              ? "The Tower did not light. Nothing was retried."
              : "The Tower's light did not go out. Nothing was retried.",
          );
        }
        continue;
      }
      // Only the Enter and a Reconnect wait on these.
      if (!state.enter && !state.reconnect) continue;
      enqueue(
        {
          kind: "tower-result",
          v: 1,
          capabilityId: outcome.capabilityId,
          ok,
          // Every calibration asks which way the Tower stands (DEC-1007).
          ...(outcome.capabilityId === "tower.calibrate" && ok ? { askFacing: true as const } : {}),
        },
        null,
        forwardAck(),
      );
      if (!ok) {
        tellDevice(
          outcome.capabilityId === "tower.connect"
            ? "The tower did not answer. Nothing was retried."
            : outcome.capabilityId === "lighting.set"
              ? "The Tower did not light. Nothing was retried."
              : "The tower did not calibrate. Nothing was retried.",
        );
      }
    }
    if (!forwardedAck) ack?.bump();
    options.onChange();
    persistLobbyCheckpoint();
    if (!state.sessionEnded) persistSessionMarker();
    scheduleHintEnd();
    scheduleEffectsWait();
    scheduleBattleSilence();
  };

  // The day loop's effects wait (C3/20). The engine names it; this runs it. With a narration line
  // the wait ends on the line's audio end only. With none it ends after `maxMs`. A paused game
  // does not count down; the full time runs again when play goes on. The end is an event, so a
  // replay or a restart sees the same game.
  let waitCancel: (() => void) | undefined;
  let waitTimerFor: string | null = null;
  const startWaitTimer =
    options.waitTimer ??
    ((fire: () => void, ms: number) => {
      const handle = setTimeout(fire, ms);
      return () => clearTimeout(handle);
    });
  const scheduleEffectsWait = (): void => {
    const outcomeWait = openOutcomeWait(state.loops.stack);
    const wait =
      openDayWait(state.loops.stack) ??
      openChapterWait(state.loops.stack, state.play) ??
      outcomeWait ??
      openOpeningWait(state);
    // Outcome beats never count down while a hint holds the board (C3/16).
    const running =
      wait !== null &&
      wait.lineId === null &&
      state.screen === "play" &&
      state.stage === "playing" &&
      state.pause === null &&
      state.skullCount === null &&
      !state.gearPaused &&
      // Nor does the table's time to put the night's skulls on the Board (DEC-1004).
      ((outcomeWait === null && openPlaceWait(state.loops.stack) === null) || state.hint === null);
    const key = running && wait ? wait.id : null;
    if (key === waitTimerFor) return;
    waitCancel?.();
    waitCancel = undefined;
    waitTimerFor = key;
    if (!key || !wait) return;
    waitCancel = startWaitTimer(
      () => {
        waitCancel = undefined;
        enqueue({ kind: "wait-end", v: 1, waitId: key, cause: "timeout" }, null);
      },
      wait.maxMs,
      key,
    );
  };

  // PT-20 (C4/02): a battle action step silent for the tuned seconds draws "Pick for <hero>", and a
  // round of the last choice draws "Vote for <hero>" (DEC-954). The engine names the step and its
  // seconds; this runs the clock and sends `battle-silent`. The clock runs only while play does (no
  // pause, no open gear panel) and starts at 0 for each step and again after a Continue (Bob,
  // 2026-11-14). A pause or a gear panel holds the count where it stands (DEC-154, C4/02
  // EV-16(c)): the time run so far goes to the engine's clock.
  let silenceCancel: (() => void) | undefined;
  let silenceFor: string | null = null;
  let silenceSinceMs = 0;
  const openSeatSilence = () =>
    openBattleSilence(state.loops.stack) ?? openVoteSilence(state.loops.stack);
  const scheduleBattleSilence = (): void => {
    const running =
      openSeatSilence() !== null &&
      state.screen === "play" &&
      state.stage === "playing" &&
      state.pause === null &&
      state.skullCount === null &&
      !state.gearPaused;
    const key = running ? (openSeatSilence()?.key ?? null) : null;
    if (key === silenceFor) return;
    // A timer still pending is stopped partway: what it ran counts. One that fired is counted.
    if (silenceCancel && silenceFor) {
      silenceCancel();
      const ran = (options.clock.monoMs() - silenceSinceMs) / 1000;
      holdBattleSilence(state.loops.stack, silenceFor, ran);
      holdVoteSilence(state.loops.stack, silenceFor, ran);
    }
    silenceCancel = undefined;
    silenceFor = key;
    const open = openSeatSilence();
    if (!key || !open) return;
    silenceSinceMs = options.clock.monoMs();
    silenceCancel = startWaitTimer(
      () => {
        silenceCancel = undefined;
        enqueue({ kind: "battle-silent", v: 1, key }, null);
      },
      open.seconds * 1000,
      key,
    );
  };

  // A first-time hint ends after the engine's one auto-advance time (CU/09). The timer only asks:
  // the end is an event, so a replay or a restart sees the same game.
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  let hintTimerFor: string | null = null;
  const scheduleHintEnd = (): void => {
    if (state.hint === hintTimerFor) return;
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = undefined;
    hintTimerFor = state.hint;
    const hintId = state.hint;
    if (!hintId) return;
    hintTimer = setTimeout(() => {
      hintTimer = undefined;
      enqueue({ kind: "hint-end", v: 1, hintId }, null);
    }, AUTO_ADVANCE_MS);
  };

  let applyQueue: Promise<void> = Promise.resolve();
  /** The press that stops the running game, for where it stands now: in play, or in a pause. */
  const stopPress = (deviceId: string): ShellEvent => ({
    kind: "press",
    v: 1,
    deviceId,
    promptId: state.pause ? pauseQuitPrompt(state.pauseSerial) : "menu-quit",
    actionId: "quit-story",
  });

  const enqueue = (event: ShellEvent, deviceId: string | null, ackDeviceId?: string): void => {
    let settled = false;
    const ack: PressAck | undefined = ackDeviceId
      ? {
          bump: () => {
            if (settled) return;
            settled = true;
            bumpAcked(ackDeviceId);
          },
          forward: () => {
            if (settled) return undefined;
            settled = true;
            return ackDeviceId;
          },
        }
      : undefined;
    applyQueue = applyQueue
      .then(() => apply(event, deviceId, ack))
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        options.log.error(
          "core-apply",
          detail.trim() === "" ? "Core session apply failed." : detail,
        );
        if (ackDeviceId && !settled) {
          settled = true;
          ackImmediate(ackDeviceId);
        }
      });
  };

  const playDemoLine = (deviceId: string, actionId: string): boolean => {
    if (!isDemoAction(actionId)) {
      options.log.error("demo-line-act", `Unknown demo action "${actionId}".`, {
        device: deviceId,
      });
      return false;
    }
    if (demoLineId === null) {
      options.log.warn(
        "demo-line-off",
        `The demo entry is off. Start the host with ${DEMO_LINE_ENV}=<line id> to use it.`,
        { device: deviceId },
      );
      return false;
    }
    if (actionId === "play" && demoPlays > 0) {
      options.log.warn(
        "demo-line-once",
        `${demoLineId} has played once. The explicit replay is action "replay".`,
        { device: deviceId },
      );
      return false;
    }
    if (actionId === "replay" && demoPlays === 0) {
      options.log.warn("demo-line-replay", `${demoLineId} has not played yet; nothing to replay.`, {
        device: deviceId,
      });
      return false;
    }
    const story = options.stories.find((entry) => entry.card.id === state.boundStoryId);
    const media = story ? packMediaFor(story) : undefined;
    const effect = media ? demoNarrateEffect(media, demoLineId) : undefined;
    if (!media || !effect) {
      options.log.error(
        "demo-line-missing",
        `Story ${state.boundStoryId} has no line asset ${demoLineId} with a speaker and text.`,
        { device: deviceId },
      );
      return false;
    }
    const result = runNarrate(effect, media, {
      play: demoPlays + 1,
      painting: DEMO_PAINTING,
      glow: DEMO_GLOW,
    });
    if (!result.ok) {
      options.log.error("demo-line-narrate", result.message, { device: deviceId });
      return false;
    }
    if (result.line.audio === null) {
      // Caption only: the line's file is not packed or not on disk. Unavailable, not a failure.
      options.log.warn(
        "demo-line-audio",
        `${demoLineId} has no packed audio on this host; the board shows the caption only.`,
        { device: deviceId },
      );
    }
    demoPlays += 1;
    packedLine = result.line;
    options.log.info(
      "demo-line",
      `${actionId === "play" ? "Played" : "Replayed"} ${demoLineId} (play ${demoPlays}).${
        result.unavailable.length > 0 ? ` Not packed: ${result.unavailable.join(", ")}.` : ""
      }`,
      { device: deviceId },
    );
    bumpAcked(deviceId);
    options.onChange();
    return true;
  };

  const queueDemoLine = (deviceId: string, actionId: string) => {
    applyQueue = applyQueue
      .then(() => {
        if (!playDemoLine(deviceId, actionId)) ackImmediate(deviceId);
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        options.log.error("demo-line", detail.trim() === "" ? "The demo line failed." : detail, {
          device: deviceId,
        });
        ackImmediate(deviceId);
      });
  };

  enqueue({ kind: "start-session", v: 1, sessionId: options.sessionId, seed: options.seed }, null);
  enqueue({ kind: "tower-snapshot", v: 1, tower: options.tower.snapshot() }, null);

  const heldHeroes = (deviceId: string) =>
    Object.entries(state.holdings)
      .filter(([, holder]) => holder === deviceId)
      .map(([heroId]) => heroId);

  return {
    state: () => state,
    join: ({ formFactor }) => {
      const deviceId = `device-${randomBytes(4).toString("hex")}`;
      const token = randomBytes(16).toString("base64url");
      devices.set(deviceId, { id: deviceId, token, formFactor });
      enqueue({ kind: "device-join", v: 1, deviceId }, deviceId);
      return { ok: true, deviceId, token };
    },
    rejoin: (token) => {
      const device = [...devices.values()].find((entry) => entry.token === token);
      if (!device) return { ok: false };
      // A socket that came back inside the grace keeps its seat; the earlier drop must not fire.
      if (device.grace) {
        clearTimeout(device.grace);
        device.grace = undefined;
      }
      enqueue({ kind: "device-join", v: 1, deviceId: device.id }, device.id);
      return { ok: true, deviceId: device.id };
    },
    disconnect: (deviceId) => {
      const record = devices.get(deviceId);
      if (!record) return;
      if (record.grace) clearTimeout(record.grace);
      record.grace = setTimeout(() => {
        enqueue({ kind: "device-drop", v: 1, deviceId }, deviceId);
      }, graceMs);
      record.grace.unref?.();
    },
    act: (deviceId, promptId, actionId, args) => {
      // C3/12, DEC-019: only an iPad holding a present hero may pick at an event. The refusal is
      // asked before the press is logged, so a Continue replays only presses that were taken.
      const eventRefusal = eventPressDeviceRefusal(state, deviceId, promptId, actionId);
      if (eventRefusal) {
        options.log.error("event-press-refused", eventRefusal);
        options.onDeviceError?.(deviceId, "invalid-state", eventRefusal);
        ackImmediate(deviceId);
        return;
      }
      if (
        promptId === "hero-hold" &&
        (actionId === "take" || actionId === "release" || actionId === "swap")
      ) {
        const heroId = args.heroId;
        if (typeof heroId !== "string") {
          ackImmediate(deviceId);
          return;
        }
        enqueue(
          { kind: "hero-hold", v: 1, deviceId, heroId, action: actionId },
          deviceId,
          deviceId,
        );
        return;
      }
      if (promptId === "focus-story" && actionId === "focus") {
        const storyId = args.storyId;
        if (typeof storyId !== "string") {
          ackImmediate(deviceId);
          return;
        }
        enqueue({ kind: "focus-story", v: 1, deviceId, storyId }, deviceId, deviceId);
        return;
      }
      if (actionId === "volume-play" && /^volume-[012]$/.test(promptId)) {
        const level = Number(promptId.slice("volume-".length));
        enqueue({ kind: "volume-play", v: 1, deviceId, level }, deviceId, deviceId);
        return;
      }
      if (promptId === "volume-keep" && actionId === "volume-keep") {
        enqueue({ kind: "volume-answer", v: 1, deviceId, answer: "keep" }, deviceId, deviceId);
        return;
      }
      if (promptId === "volume-again" && actionId === "volume-again") {
        enqueue({ kind: "volume-answer", v: 1, deviceId, answer: "again" }, deviceId, deviceId);
        return;
      }
      if (promptId === "set-setting" && actionId === "set") {
        const settingId = args.settingId;
        const optionId = args.optionId;
        if (typeof settingId !== "string" || typeof optionId !== "string") {
          ackImmediate(deviceId);
          return;
        }
        enqueue({ kind: "set-setting", v: 1, deviceId, settingId, optionId }, deviceId, deviceId);
        return;
      }
      if (promptId === "focus-setting" && actionId === "focus") {
        const settingId = args.settingId;
        if (typeof settingId !== "string" || settingId === "" || settingId.length > 64) {
          options.log.error("focus-setting", "An iPad touched a setting the TV cannot show.", {
            device: deviceId,
          });
          ackImmediate(deviceId);
          return;
        }
        enqueue({ kind: "focus-setting", v: 1, deviceId, settingId }, deviceId, deviceId);
        return;
      }
      if (promptId === "shared-help" && (actionId === "open" || actionId === "close")) {
        const screen = actionId === "open" ? args.screen : null;
        const parsed = sharedHelpEventV1.safeParse({
          kind: "shared-help",
          v: 1,
          deviceId,
          screen,
        });
        if (!parsed.success) {
          options.log.error("shared-help", "An iPad asked for help the TV cannot show.", {
            device: deviceId,
          });
          ackImmediate(deviceId);
          return;
        }
        enqueue(parsed.data, deviceId, deviceId);
        return;
      }
      if (promptId === "skull-count" && actionId === "skip") {
        // Stop without counts: Continue then says that they are unavailable.
        const skip = stopPress(deviceId);
        skips.add(skip);
        enqueue(skip, deviceId, deviceId);
        return;
      }
      if (promptId === "skull-count") {
        const parsed = skullCountEventV1.safeParse({
          kind: "skull-count",
          v: 1,
          deviceId,
          action: actionId,
          ...(actionId === "set" ? { spaceId: args.spaceId, count: args.count } : {}),
        });
        if (!parsed.success) {
          options.log.error("skull-count", "An iPad sent a skull count that cannot be read.", {
            device: deviceId,
          });
          ackImmediate(deviceId);
          return;
        }
        enqueue(parsed.data, deviceId, deviceId);
        return;
      }
      if (promptId === DEMO_PROMPT_ID) {
        queueDemoLine(deviceId, actionId);
        return;
      }
      if (promptId === "gear") {
        const action = actionId;
        if (
          action !== "open" &&
          action !== "pick" &&
          action !== "done" &&
          action !== "keep-volume" &&
          action !== "try-another" &&
          action !== "step-back"
        ) {
          options.log.error("gear-act", `Unknown gear action "${action}".`);
          ackImmediate(deviceId);
          return;
        }
        const item = typeof args.item === "string" ? args.item : undefined;
        const pick = typeof args.pick === "string" ? args.pick : undefined;
        const heroId = typeof args.heroId === "string" ? args.heroId : undefined;
        const otherHeroId = typeof args.otherHeroId === "string" ? args.otherHeroId : undefined;
        const volume = typeof args.volume === "number" ? args.volume : undefined;
        enqueue(
          {
            kind: "gear",
            v: 1,
            deviceId,
            action,
            ...(item ? { item } : {}),
            ...(pick ? { pick } : {}),
            ...(heroId ? { heroId } : {}),
            ...(otherHeroId ? { otherHeroId } : {}),
            ...(volume === 0 || volume === 1 || volume === 2 ? { volume } : {}),
          },
          deviceId,
          deviceId,
        );
        return;
      }
      enqueue({ kind: "press", v: 1, deviceId, promptId, actionId }, deviceId, deviceId);
    },
    projectBoard: (join) => {
      const view = projectShellView(state, openGameStats());
      const board = heldForPurse(project(view, { kind: "board" }));
      return {
        ...board,
        ...(board.gear ? { gear: { ...board.gear, joinUrl: join.url } } : {}),
        ...(packedLine ? { packedLine } : {}),
        ...(stageBeat ? { stage: stageBeat } : {}),
        levels: [
          {
            id: "join",
            label: "Join",
            shows: `Code ${join.code} — ${join.url}${join.reachable ? "" : " (unreachable)"}`,
          },
          ...board.levels,
        ],
      };
    },
    projectDevice: (deviceId) => {
      const view = heldForPurse(project(projectShellView(state), { kind: "device", deviceId }));
      // The TV is not open yet: the iPad waits for it, as the TV waits for the first iPad (#1195).
      if (waitingForTv(state)) return { ...view, screen: "splash", shows: TV_WAIT_LINE };
      return nightSave ? { ...view, nightSave } : view;
    },
    storyBoard: (open) => {
      if (state.enter?.step !== "join") return;
      enqueue({ kind: "story-board", v: 1, open }, null);
    },
    ackedFor: (deviceId) => ackedByDevice.get(deviceId) ?? 0,
    channelsFor: (deviceId) => heldHeroes(deviceId).map((hero) => `ipad:${hero}`),
    roster: () => ({
      devices: [...devices.values()].map((device) => ({
        id: device.id,
        token: device.token,
        formFactor: device.formFactor,
      })),
    }),
    replaceStories: (stories, playContent) => {
      const game = state.loops.stack.find((frame) => frame.loopId === "game")?.local as
        | { phase?: string }
        | undefined;
      const choosing = state.play === null && (game === undefined || game.phase === "pick-story");
      if (!choosing) return false;
      const bound = stories.find((story) => story.card.playable) ?? stories[0];
      const boundId = stories.some((story) => story.card.id === state.boundStoryId)
        ? state.boundStoryId
        : (bound?.card.id ?? state.boundStoryId);
      state = {
        ...state,
        stories,
        playContent: playContent ?? state.playContent,
        boundStoryId: boundId,
        focusStoryId: stories.some((story) => story.card.id === state.focusStoryId)
          ? state.focusStoryId
          : boundId,
      };
      beatResolver = createBeatResolver(options.seed);
      stageBeat = null;
      options.onChange();
      return true;
    },
    restoreDevices: (rows) => {
      for (const row of rows) {
        devices.set(row.deviceId, {
          id: row.deviceId,
          token: row.token,
          formFactor: row.formFactor,
        });
      }
    },
    resumeSession: async () => {
      await applyQueue;
      let saved: ShellState | null = null;
      try {
        saved = readSessionResume(options.store);
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : String(error);
        options.log.error(
          "session-resume",
          detail.trim() === "" ? "The last session could not be read." : detail,
        );
      }
      if (!saved) {
        // A restart during this Enter starts it again; this row says the last Enter was not finished.
        writeStateCheckpoint();
        savedMarker = "";
        return false;
      }
      const resumed = saved;
      applyQueue = applyQueue.then(async () => {
        // C2-11 (EV-12, EV-24): if the autosave has an unfinished piece check in its event log,
        // resume directly on that step with earlier confirmations intact.
        const savedRow = options.store.getAutosave();
        let midCheck: ShellState | null = null;
        if (savedRow && options.store.lastCheckpoint(savedRow.gameId)) {
          try {
            const rebuilt = continueShellFromCheckpoint(options.store, {
              gameId: savedRow.gameId,
              packVersion: meta.packVersion,
              engineVersion: meta.engineVersion,
              meta,
              atMonoMs: options.clock.monoMs(),
              atWall: options.clock.wall(),
              log: options.log,
            });
            if (rebuilt.state.pieceCheck && rebuilt.state.screen === "piece-check") {
              midCheck = rebuilt.state;
            }
          } catch (error) {
            if (!(error instanceof SaveUnreadableError)) {
              options.log.error(
                "piece-check-resume",
                error instanceof Error ? error.message : String(error),
              );
            }
          }
        }
        const migratedResumed = migrateSavedPackIds(resumed, state.stories);
        const lobby =
          LOBBY_RESUME.has(migratedResumed.screen) && !migratedResumed.autosave && !state.autosave;
        if (midCheck && savedRow && midCheck.pieceCheck) {
          const migratedCheck = migrateSavedPackIds(midCheck, state.stories);
          const playWithout =
            migratedCheck.towerWithout ||
            midCheck.pieceCheck.towerInPlay === false ||
            migratedResumed.towerChoice === "without";
          const candidate: ShellState = {
            ...migratedCheck,
            devices: new Set(state.devices),
            stories: state.stories,
            playContent: state.playContent ?? migratedCheck.playContent,
            sessionId: state.sessionId,
            tower: options.tower.snapshot(),
            enter: null,
            enterThen: null,
            confirm: null,
            sessionEnded: false,
            resumedFromAutosave: true,
            continueRequested: false,
            pause: null,
            screen: "piece-check",
            stage: "playing",
            towerLinked: playWithout ? false : migratedCheck.towerLinked,
            towerWithout: playWithout
              ? migratedCheck.towerWithout || migratedCheck.towerLinked
              : false,
            towerChoice: playWithout ? "without" : migratedResumed.towerChoice,
            // Tonight's last answer, to be confirmed again: the replay above would call it known.
            facing: { ...migratedResumed.facing, confirmed: false },
            games: migratedResumed.games,
            pieceCheck: {
              ...midCheck.pieceCheck,
              steps: [...midCheck.pieceCheck.steps],
              confirmed: [...midCheck.pieceCheck.confirmed],
              skipped: [...midCheck.pieceCheck.skipped],
              drumsTurning: false,
              drumsTurned: midCheck.pieceCheck.drumsTurning
                ? false
                : midCheck.pieceCheck.drumsTurned,
            },
            autosave: {
              gameId: savedRow.gameId,
              packId: resolvePackId(
                savedRow.packId,
                new Set(state.stories.map((story) => story.card.id)),
              ),
              seed: midCheck.seed,
              day: midCheck.play?.dayNumber ?? 1,
            },
          };
          if (playWithout && candidate.pieceCheck?.towerInPlay) {
            dropTowerStepsFromPieceCheck(candidate);
          }
          // Only resume directly into an active piece check. If dropping tower steps finished
          // the check, fall through to the normal pick-story/session restore so iPads join and
          // Continue runs seatOnContinue (never booting into play with dead holdings).
          if (candidate.pieceCheck && candidate.screen === "piece-check") {
            state = candidate;
            ensurePieceCheckOffers(state);
            options.onChange();
            persistSessionMarker();
            return;
          }
        }
        if (lobby) {
          state = {
            ...adoptLobby(migratedResumed, state),
            devices: new Set(),
            towerLinked: migratedResumed.towerChoice === "connect",
          };
          for (const frame of state.loops.stack) {
            if (frame.loopId !== "game") continue;
            const local = frame.local as GameLocal;
            frame.local = { ...local, awaitingPress: false };
          }
          state = { ...state, offered: [] };
          savedLobbySignature = lobbySignature(state);
        } else {
          const frame = state.loops.stack.find((row) => row.loopId === "session");
          if (frame)
            frame.local = { ...(frame.local as object), phase: "hub", awaitingPress: false };
          // Back to the session screen if that is where the evening stood (or if the host
          // restarted on the outcome scene, EV-14), else Pick story.
          const landSession = resumed.screen === "session" || isOnOutcome(resumed.loops.stack);
          state = {
            ...state,
            enter: null,
            towerChoice: migratedResumed.towerChoice,
            towerLinked: migratedResumed.towerChoice === "connect",
            facing: migratedResumed.facing,
            games: migratedResumed.games,
            screen: landSession ? "session" : "pick-story",
            // The focused door comes back if that story is still loaded, else the default.
            focusStoryId: state.stories.some(
              (story) => story.card.id === migratedResumed.focusStoryId,
            )
              ? migratedResumed.focusStoryId
              : state.focusStoryId,
          };
        }
        const shellEffects: ShellEffect[] = [];
        for (const effect of refreshOffersAfterRestore(state)) {
          const parsed = shellEffectSchema.safeParse(effect);
          if (parsed.success) shellEffects.push(parsed.data);
        }
        await runShellEffects(state, shellEffects, effectsCtx());
        options.onChange();
        persistSessionMarker();
      });
      await applyQueue;
      // The restart let go of a tower the table chose. While the game is being chosen that is asked
      // about at once, as any lost tower is (#1195); nothing connects without a press.
      if (isChoosing(state.screen) || state.screen === "setup") {
        enqueue({ kind: "tower-snapshot", v: 1, tower: options.tower.snapshot() }, null);
        await applyQueue;
      }
      return true;
    },
    syncTowerSnapshot: () => {
      enqueue({ kind: "tower-snapshot", v: 1, tower: options.tower.snapshot() }, null);
    },
    skullsSensed: (count) => {
      enqueue({ kind: "skull-sensed", v: 1, count }, null);
    },
    rememberAutosave: (row) => {
      const known = new Set(state.stories.map((story) => story.card.id));
      state = {
        ...state,
        autosave: {
          gameId: row.gameId,
          packId: resolvePackId(row.packId, known),
          // The game's own seed: Play again gives a game one that differs from the session's.
          seed: options.store.lastCheckpoint(row.gameId)?.seed ?? options.seed,
          day: row.day,
        },
      };
      options.onChange();
    },
    resumeAutosave: () => {
      const row = options.store.getAutosave();
      if (!row || row.sessionId !== options.sessionId) return false;
      try {
        const resumed = continueShellFromCheckpoint(options.store, {
          gameId: row.gameId,
          packVersion: meta.packVersion,
          engineVersion: meta.engineVersion,
          meta,
          atMonoMs: options.clock.monoMs(),
          atWall: options.clock.wall(),
          log: options.log,
        });
        state = seatOnContinue(migrateSavedPackIds(resumed.state, state.stories), state);
        options.onChange();
        return true;
      } catch (error) {
        // The refusal is already logged with its code by Continue; any other failure is logged here.
        if (!(error instanceof SaveUnreadableError)) {
          options.log.error(
            "resume-autosave",
            error instanceof Error ? error.message : String(error),
          );
        }
        return false;
      }
    },
    narrationEnded: (lineId) => {
      applyQueue = applyQueue
        .then(async () => {
          if (state.screen !== "play") {
            options.log.debug(
              "narration-ended-ignored",
              `Ignored the end of "${lineId}": screen is "${state.screen}", not play.`,
            );
            return;
          }
          const wait =
            openDayWait(state.loops.stack) ??
            openChapterWait(state.loops.stack, state.play) ??
            openOutcomeWait(state.loops.stack);
          if (!wait || wait.lineId !== lineId) {
            options.log.debug(
              "narration-ended-ignored",
              `Ignored the end of "${lineId}": no open wait is waiting on that line.`,
            );
            return;
          }
          await apply({ kind: "wait-end", v: 1, waitId: wait.id, cause: "audio-end" }, null);
        })
        .catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          options.log.error(
            "core-apply",
            detail.trim() === "" ? "Core session apply failed." : detail,
          );
        });
    },
    applyTestSeed: async (markers) => {
      if (!options.allowTestSeed) {
        const message = "The test seed is off on this host. It is for tests only.";
        options.log.error("test-seed-refused", message);
        throw new Error(message);
      }
      let failure: unknown = null;
      // The event is logged, so a replay (Continue) sets the same seed once.
      applyQueue = applyQueue.then(async () => {
        try {
          await apply({ kind: "test-seed", v: 1, markers }, null);
        } catch (error) {
          failure = error;
          const detail = error instanceof Error ? error.message : String(error);
          options.log.error("test-seed-failed", detail.trim() === "" ? "The seed failed." : detail);
        }
      });
      await applyQueue;
      if (failure) throw failure;
    },
    endNight: async () => {
      const ending = applyQueue.then(() => {
        nightOver = true;
        if (!state.sessionEnded || !endRecorded) {
          writeStateCheckpoint({ ...state, sessionEnded: true });
          endRecorded = true;
        }
      });
      // The caller gets a failure through `ending`; the queue itself stays usable.
      applyQueue = ending.catch(() => undefined);
      await ending;
    },
    whenIdle: async () => {
      while (true) {
        const current = applyQueue;
        await current;
        if (applyQueue === current) return;
      }
    },
    cancelDisconnects: () => {
      waitCancel?.();
      waitCancel = undefined;
      waitTimerFor = null;
      silenceCancel?.();
      silenceCancel = undefined;
      silenceFor = null;
      if (hintTimer) clearTimeout(hintTimer);
      hintTimer = undefined;
      if (purseTimer) clearTimeout(purseTimer);
      purseTimer = undefined;
      for (const record of devices.values()) {
        if (!record.grace) continue;
        clearTimeout(record.grace);
        record.grace = undefined;
      }
      return applyQueue;
    },
    currentGameId: () => gameIdOf(state),
  };
};
