import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { TEST_SEAT_TOGETHER } from "../../../engine/loops/chapter/playState.ts";
import { loadConfig } from "../../../server/config.ts";
import { type SessionHost, startSessionHost } from "../../../server/hub/host.ts";
import type { HostLogger } from "../../../server/log/hostLog.ts";
import { createMockTower, type MockTower } from "../../../server/tower/mock.ts";
import { bloodtowerTowerFromMock } from "../../../server/tower/testAdapter.ts";
import { act, actByAction, actOn, readStatus } from "./device.ts";
import { watchHostErrors } from "./hostErrors.ts";
import { e2ePacksDir } from "./packs.ts";
import { turnTvOn } from "./tv.ts";

const WEB_ROOT = resolve(import.meta.dirname, "../../../web/out");

export interface AcceptanceHost {
  host: SessionHost;
  tower: MockTower;
  baseURL: string;
  databasePath: string;
  /** The next `tower.connect` waits until the returned function is called. */
  holdNextConnect: () => () => void;
  /** Present when the host was started with `fakeWait`: moves the effects wait's time (C3/20). */
  waitClock: WaitClock | null;
  /** With `holdMoves`: the day's moves have been read, so the first turn starts (#1220). */
  endMoves: () => void;
}

/** The effects wait's 4 s, moved by the test. Nothing fires until `advance` passes its time. */
export interface WaitClock {
  advance: (ms: number) => void;
  /** Timers set and not yet fired or cancelled. */
  pending: () => number;
}

const createWaitClock = () => {
  let now = 0;
  const timers = new Set<{ at: number; fire: () => void }>();
  const clock: WaitClock = {
    advance: (ms) => {
      now += ms;
      const due = [...timers].filter((timer) => timer.at <= now).sort((a, b) => a.at - b.at);
      for (const timer of due) {
        timers.delete(timer);
        timer.fire();
      }
    },
    pending: () => timers.size,
  };
  const set = (fire: () => void, ms: number) => {
    const timer = { at: now + ms, fire };
    timers.add(timer);
    return () => {
      timers.delete(timer);
    };
  };
  return { clock, set };
};

/**
 * One session host per test, in this worker, with the mock tower the test can read.
 * It serves the export the webServer step built. The SQLite file sits under `.wt.json` `dataDir`
 * (`e2e-acceptance/<project>.sqlite`, plus the repeat or retry index), outside the folder the config clears in every worker.
 */
export const startAcceptanceHost = async (
  testInfo: TestInfo,
  options?: {
    databasePath?: string;
    seed?: string;
    /**
     * TEST ONLY (C3-11 ruling 5, CU/04): seat every hero in one group on one space, so a test
     * can split and rejoin. It marks the seed; real seeds never carry the marker.
     */
    seatTogether?: boolean;
    /** The effects wait's 4 s run on `waitClock`, not real time (C3/20, the fake clock). */
    fakeWait?: boolean;
    /** The day's moves stay on the TV until `endMoves`. Omitted, they go by themselves. */
    holdMoves?: boolean;
    graceMs?: number;
    /** The TV's time with the starting purse (#1185). Omitted, too short to wait for. */
    purseRevealMs?: number;
    /** Packs folder to load instead of the repo's, so a test can edit a copy's tuning (C4-01). */
    packsDir?: string;
    /** Host logger, so a test can read what the host logged (C4-01). */
    log?: HostLogger;
    /** Join address for the story board. Undefined keeps the loopback warning. */
    lanHost?: () => string | undefined;
    /** False: no TV is on yet, so the first iPad waits for one (#1195). */
    tv?: boolean;
  },
): Promise<AcceptanceHost> => {
  const config = loadConfig({ env: {} });
  const dir = join(config.dataDir, "e2e-acceptance");
  mkdirSync(dir, { recursive: true });
  // One file per run, so repeats and retries in parallel workers never share one.
  const run = [
    testInfo.project.name,
    testInfo.title.replace(/\W+/g, "-").slice(0, 48),
    testInfo.repeatEachIndex > 0 ? `repeat${testInfo.repeatEachIndex}` : null,
    testInfo.retry > 0 ? `retry${testInfo.retry}` : null,
  ].filter(Boolean);
  const databasePath = options?.databasePath ?? join(dir, `${run.join("-")}.sqlite`);
  if (!options?.databasePath) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${databasePath}${suffix}`, { force: true });
  }
  const tower = createMockTower();
  const base = bloodtowerTowerFromMock(tower);
  let held: Promise<void> | null = null;
  const gated: typeof base = {
    ...base,
    runCapability: async (capabilityId, params, log) => {
      if (capabilityId === "tower.connect" && held) {
        const wait = held;
        held = null;
        await wait;
      }
      return base.runCapability(capabilityId, params, log);
    },
  };
  const fake = options?.fakeWait ? createWaitClock() : null;
  // The day's moves have their own wait (#1220). On the fake clock they are read at once, so a test
  // that moves the clock for another wait is not stopped at each day's start.
  const heldMoves = new Set<() => void>();
  const waitTimer = (fire: () => void, ms: number, waitId: string): (() => void) => {
    if (waitId.startsWith("moves-day-") && options?.holdMoves) {
      heldMoves.add(fire);
      return () => heldMoves.delete(fire);
    }
    if (waitId.startsWith("moves-day-") && fake) {
      fire();
      return () => {};
    }
    if (fake) return fake.set(fire, ms);
    const handle = setTimeout(fire, ms);
    return () => clearTimeout(handle);
  };
  const endMoves = () => {
    if (heldMoves.size === 0) throw new Error("The day's moves are not on the TV.");
    for (const fire of [...heldMoves]) {
      heldMoves.delete(fire);
      fire();
    }
  };
  const host = watchHostErrors(
    await startSessionHost({
      // TEST ONLY: this host is built for tests, so the live seed is allowed (C3/20).
      allowTestSeed: true,
      waitTimer,
      port: 0,
      host: "127.0.0.1",
      webRoot: WEB_ROOT,
      packsDir: options?.packsDir ?? e2ePacksDir(),
      ...(options?.log ? { log: options.log } : {}),
      databasePath,
      tower: gated,
      towerWatchMs: 50,
      // The volume test waits about 4 s between sounds; the e2e run does not.
      sleep: async () => undefined,
      seed: options?.seatTogether
        ? `${options.seed ?? "seat-together"}${TEST_SEAT_TOGETHER}`
        : options?.seed,
      graceMs: options?.graceMs ?? 100,
      purseRevealMs: options?.purseRevealMs ?? 50,
      lanHost: options?.lanHost,
    }),
    `${testInfo.project.name}-${testInfo.title}`,
    testInfo,
  );
  if (options?.tv !== false) await turnTvOn(host.port);
  const holdNextConnect = () => {
    let release = () => {};
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  };
  return {
    host,
    tower,
    baseURL: `http://127.0.0.1:${host.port}`,
    databasePath,
    holdNextConnect,
    waitClock: fake?.clock ?? null,
    endMoves,
  };
};

/**
 * C3/15: chapter 1's card shows after the opening and moves on by itself after 4 s (EV-11). On
 * the fake clock nothing moves it, so this waits for the card, moves the clock and waits for it
 * to go. A spec on real time needs none of this.
 */
export const passChapterCard = async (pad: Page, clock: Pick<WaitClock, "advance"> | null) => {
  const main = pad.locator("main.bt-device");
  if (clock) {
    await expect(main).toHaveAttribute("data-chapter-stage", "card", { timeout: 20_000 });
    clock.advance(4_000);
  }
  await expect(main).not.toHaveAttribute("data-chapter-stage", "card", { timeout: 20_000 });
};

/** Let bt-ink-in (and other finite animations) finish before board screenshots. */
export const waitForBoardAnimationsSettled = async (page: Page) => {
  await page.waitForFunction(() => {
    const finiteStillRunning = document.getAnimations().filter((animation) => {
      if (animation.playState !== "running") return false;
      const effect = animation.effect;
      if (!effect || typeof effect.getTiming !== "function") return true;
      const timing = effect.getTiming();
      const iterations = timing.iterations ?? 1;
      return iterations !== Number.POSITIVE_INFINITY;
    });
    return finiteStillRunning.length === 0;
  });
  // Every image is loaded and two frames are drawn: the screenshot sees the settled page.
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
};

/** Every text frame the page receives on any socket, from before the first navigation. */
export const captureFrames = (page: Page): string[] => {
  const frames: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framereceived", (frame) => {
      frames.push(typeof frame.payload === "string" ? frame.payload : frame.payload.toString());
    });
  });
  return frames;
};

export interface ControlGate {
  /** Hold every `control` message this page sends from now on. */
  hold: () => void;
  /** Wait until this many controls are held. */
  held: (count: number) => Promise<void>;
  /** Stop holding, and hand back the held sends without running them. */
  take: () => Array<() => void>;
  /** Every text frame the server sent this page, as it arrived. */
  received: string[];
}

/**
 * Routes the page's session socket through the test so `control` frames can be held and
 * released together, and records what the server sent. Frames are not changed.
 */
export const gateControls = async (page: Page): Promise<ControlGate> => {
  const queue: Array<() => void> = [];
  const received: string[] = [];
  let holding = false;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (typeof message === "string") received.push(message);
      socket.send(message);
    });
    socket.onMessage((message) => {
      if (holding && typeof message === "string" && JSON.parse(message).type === "act") {
        queue.push(() => server.send(message));
        return;
      }
      server.send(message);
    });
  });
  return {
    hold: () => {
      holding = true;
    },
    held: async (count) => {
      await expect.poll(() => queue.length).toBe(count);
    },
    take: () => {
      holding = false;
      return queue.splice(0);
    },
    received,
  };
};

/** Sends every held control from every gate in one synchronous loop: one tick in this process. */
export const releaseTogether = (...gates: ControlGate[]) => {
  const sends = gates.flatMap((gate) => gate.take());
  for (const send of sends) send();
  return sends.length;
};

/** The test pack's setup steps, in order (packs/test/pack.yaml `setup`). */
export const SETUP_STEPS = ["lay-out-board", "place-hunters", "ready-decks"] as const;

/** Injects a handle to the session WebSocket before navigation (see `walkFullSetup`). */
export const installSessionSocketHook = async (page: Page) => {
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    class SessionTrackingWebSocket extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes("/ws")) {
          const win = window as unknown as {
            __btSessionSocket?: WebSocket;
            __btLastDeviceView?: {
              screen: string;
              actions: { promptId: string; actionId: string; open: boolean }[];
            };
          };
          win.__btSessionSocket = this;
          this.addEventListener("message", (event) => {
            try {
              const message = JSON.parse(String(event.data)) as {
                type?: string;
                payload?: {
                  screen: string;
                  actions: { promptId: string; actionId: string; open: boolean }[];
                };
              };
              if (message.type === "deviceView" && message.payload) {
                win.__btLastDeviceView = message.payload;
              }
            } catch {
              // Ignore non-JSON frames.
            }
          });
        }
      }
    }
    window.WebSocket = SessionTrackingWebSocket;
  });
};

/**
 * Sends hero-hold on the page's live session socket (same connection as the UI), then waits until
 * the host has answered every one of the presses (`data-acked` rises by one for each).
 */
export const holdHeroesFromTest = async (page: Page, heroIds: string[]) => {
  await page.waitForFunction(
    () => {
      const socket = (window as unknown as { __btSessionSocket?: WebSocket }).__btSessionSocket;
      return socket != null && socket.readyState === WebSocket.OPEN;
    },
    { timeout: 15_000 },
  );
  const { acked } = await readStatus(page);
  if (acked === null) {
    throw new Error("holdHeroesFromTest: main.bt-device shows no data-acked yet.");
  }
  await page.evaluate((heroes) => {
    const socket = (window as unknown as { __btSessionSocket?: WebSocket }).__btSessionSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error("Session socket is not open.");
    }
    for (const heroId of heroes) {
      socket.send(
        JSON.stringify({
          v: 2,
          type: "act",
          payload: { promptId: "hero-hold", actionId: "take", args: { heroId } },
        }),
      );
    }
  }, heroIds);
  try {
    await page.waitForFunction(
      (target) => {
        const raw = document.querySelector("main.bt-device")?.getAttribute("data-acked");
        return raw != null && Number(raw) >= target;
      },
      acked + heroIds.length,
      { timeout: 20_000 },
    );
  } catch (error: unknown) {
    throw new Error(
      `holdHeroesFromTest: the host did not answer ${heroIds.length} hero-hold press(es) from acked=${acked}.`,
      { cause: error },
    );
  }
};

/**
 * From the first setup step to Begin: presses Done on each step once its dialog shows, so no
 * press lands on the step before.
 */
export const doneEverySetupStep = async (pad: Page) => {
  for (const step of SETUP_STEPS) {
    await expect(pad.locator(`[data-setup-step="${step}"]`)).toBeVisible();
    await pad.locator('button[data-action="continue"]').click();
  }
};

/**
 * The session Enter without the tower (C2/05): the first iPad has joined, so the table is on
 * base board setup. One press says the board is set up, then Play without Tower. After it the
 * iPad is on Pick story.
 */
export const enterWithoutTower = async (pad: Page) => {
  await enterWithoutTowerKeepSound(pad);
  await setSoundAndKeep(pad);
};

/**
 * Pick story on the connect track opens on the volume step (DEC-903): a volume, then Keep, and
 * the story list shows. On Play without Tower there is no volume step and the list shows at
 * once, so this only waits for Pick story. Name kept for the many callers.
 */
export const setSoundAndKeep = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await expect(main).toHaveAttribute("data-screen", "pick-story", { timeout: 20_000 });
  const volume = main.locator('button[data-prompt-id="volume-1"]');
  if ((await volume.count()) === 0) return;
  await actOn(pad, volume);
  await actOn(pad, main.locator('button[data-prompt-id="volume-keep"]'));
  await expect(main.locator('button[data-prompt-id="volume-keep"]')).toHaveCount(0);
};

/**
 * A restart before play loses the tower the table chose, and the iPad asks about it at once (#1195).
 * This answers it. Reconnect is a press, and Calibrate another.
 */
export const answerTowerAfterRestart = async (pad: Page, answer: "reconnect" | "go-on-without") => {
  const main = pad.locator("main.bt-device");
  await expect(main).toHaveAttribute("data-screen", "pause", { timeout: 20_000 });
  if (answer === "go-on-without") {
    await main.locator('button[data-pause-ask="go-on-without"]').click();
    await actByAction(pad, "go-on-without");
  } else {
    await actByAction(pad, "reconnect");
    await act(pad, "tower-calibrate", "tower-calibrate");
    await act(pad, "tower-facing-light", "tower-light-side");
    await act(pad, "tower-facing-N", "tower-facing");
  }
  await expect(main).not.toHaveAttribute("data-screen", "pause", { timeout: 20_000 });
};

/** The Enter without the tower, stopping at the first thing after the tower choice. */
export const enterWithoutTowerKeepSound = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await expect(main).toHaveAttribute("data-screen", "base-board", { timeout: 20_000 });
  await act(pad, "base-board-done", "board-set-up");
  await expect(main).toHaveAttribute("data-screen", "tower-choice", { timeout: 20_000 });
  await act(pad, "play-without-tower", "play-without-tower");
  await expect(main).not.toHaveAttribute("data-screen", "tower-choice", { timeout: 20_000 });
};

/** The Enter on the connect track, to the point where the tower is calibrated. */
export const enterWithTower = async (pad: Page) => {
  await enterWithTowerKeepSound(pad);
  await setSoundAndKeep(pad);
};

/** The Enter on the connect track, stopping at the first thing after calibrate. */
export const enterWithTowerKeepSound = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await expect(main).toHaveAttribute("data-screen", "base-board", { timeout: 20_000 });
  await act(pad, "base-board-done", "board-set-up");
  await expect(main).toHaveAttribute("data-screen", "tower-choice", { timeout: 20_000 });
  await act(pad, "tower-connect", "tower-connect");
  await act(pad, "tower-calibrate", "tower-calibrate");
  await act(pad, "tower-facing-light", "tower-light-side");
  await act(pad, "tower-facing-N", "tower-facing");
  await expect(main).not.toHaveAttribute("data-screen", "tower-wake", { timeout: 20_000 });
};

/**
 * Done for tonight from the session screen: the press, then the answer to Are you sure?
 * (DEC-713). The board is on the landing painting after it.
 */
export const finishTonight = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await act(pad, "session-done-tonight", "done-for-tonight");
  await act(pad, "session-done-confirm", "done-for-tonight");
  await expect(main).toHaveAttribute("data-screen", "session-over", { timeout: 20_000 });
};

/** The story and heroes the test pack uses. */
const TEST_STORY_ID = "test";
const TEST_HERO_IDS = ["hero-a", "hero-b", "hero-c", "hero-d"];
const TEST_SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"];

/**
 * From Pick story's story list to the first day's first turn: story, settings, four heroes held by
 * this iPad, setup, and the opening skipped. The start-of-day Tower cue goes out on the way.
 */
export const playToDayOne = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await act(pad, `continue-pick-story-${TEST_STORY_ID}`, "continue");
  await act(pad, "continue-game-settings", "continue");
  await expect(main).toHaveAttribute("data-screen", "claim-heroes", { timeout: 20_000 });
  await holdHeroesFromTest(pad, TEST_HERO_IDS);
  await act(pad, "continue-claim-heroes", "continue");
  await expect(main).toHaveAttribute("data-screen", "setup", { timeout: 20_000 });
  for (const id of TEST_SETUP_IDS) {
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await expect(main).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
  // The opening plays first, by itself: Skip goes straight to the day, which needs no press.
  const day = pad.locator('button[data-action-id="walk"]');
  await act(pad, "skip-opening", "skip");
  await expect(day.first()).toBeVisible({ timeout: 20_000 });
};

/**
 * C2-11: Continue runs the piece check between the tower block (and any hero re-pick) and the
 * resumed chapter. Clicks Done (turning drums first when offered) on each step until play resumes.
 * Safe to call when the save stopped before play (no piece check runs).
 */
/**
 * Stop for tonight's skull count (#1223): one skull on the first building with no answer and none
 * on the rest. Does nothing when the game stopped without asking, because every count was known.
 */
export const answerSkullCount = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await expect
    .poll(() => main.getAttribute("data-screen"), { timeout: 30_000 })
    .toMatch(/^(skull-count|session)$/);
  if ((await main.getAttribute("data-screen")) !== "skull-count") return;
  await pad.locator('[data-count-answer="1"]').first().click();
  await pad.locator("[data-count-rest]").click();
  await pad.locator("[data-count-done]").click();
  await expect(main).toHaveAttribute("data-screen", "session", { timeout: 30_000 });
};

export const finishPieceCheck = async (pad: Page) => {
  const main = pad.locator("main.bt-device");
  await expect
    .poll(() => main.getAttribute("data-screen"), { timeout: 20_000 })
    .toMatch(/^(piece-check|play)$/);
  for (let guard = 0; guard < 12; guard += 1) {
    const screen = await main.getAttribute("data-screen");
    if (screen !== "piece-check") return;
    const step = await main.getAttribute("data-piece-check-step");
    const turn = main.locator('button[data-action-id="turn-drums"]');
    if ((await turn.count()) > 0 && (await turn.isEnabled())) {
      await actOn(pad, turn);
      await expect(main.locator('button[data-action-id="confirm"]')).toBeEnabled({
        timeout: 20_000,
      });
    }
    await actOn(pad, main.locator('button[data-action-id="confirm"]'));
    await expect
      .poll(
        async () => {
          const nextScreen = await main.getAttribute("data-screen");
          const nextStep = await main.getAttribute("data-piece-check-step");
          return nextScreen !== "piece-check" || nextStep !== step;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
  }
};
