import { WAKE_LOCK_REFUSED, WAKE_LOCK_UNAVAILABLE } from "./pageLogCodes.ts";

/** The notice over the bottom bar (DEC-712, #1181): one line, and where the answer is. */
export const WAKE_LOCK_NOTICE = "This iPad may go to sleep. The Menu shows how to keep it awake.";

/**
 * What this page knows about its own keep-awake request. `held` is said only while the browser
 * holds the lock: a refusal, a missing API and a lock the browser took back are each their own.
 */
export type WakeStatus = "asking" | "held" | "released" | "refused" | "unavailable";

const AUTO_LOCK =
  "To stop it, open the iPad's own Settings app, then Display & Brightness, Auto-Lock, Never.";

/** The Menu's keep-awake row, by status. Auto-Lock is the iPad's own setting: no page can read it. */
export const WAKE_STATUS_COPY: Record<WakeStatus, { title: string; detail: string }> = {
  asking: { title: "Asking to stay awake", detail: "The browser has not answered yet." },
  held: {
    title: "This iPad stays awake",
    detail: "The browser keeps the screen on while this page is open.",
  },
  released: {
    title: "This iPad may go to sleep",
    detail: `The browser stopped keeping the screen on. This page asks again when you come back to it. ${AUTO_LOCK}`,
  },
  refused: {
    title: "This iPad may go to sleep",
    detail: `The browser refused to keep the screen on. Low Power Mode can cause that. ${AUTO_LOCK}`,
  },
  unavailable: {
    title: "This iPad may go to sleep",
    detail: `This browser cannot keep the screen on for this page. ${AUTO_LOCK}`,
  },
};

export interface ScreenWakeSentinel {
  readonly released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
}

export interface WakeLockHost {
  wakeLock?: {
    request: (type: "screen") => Promise<ScreenWakeSentinel>;
  };
}

export type WakeLockOutcome =
  | { ok: true; sentinel: ScreenWakeSentinel }
  | { ok: false; code: typeof WAKE_LOCK_REFUSED | typeof WAKE_LOCK_UNAVAILABLE };

/**
 * Asks the browser to keep the screen on. A missing API and a rejected request are
 * results the page shows; neither throws.
 */
export const requestScreenWakeLock = async (
  host: WakeLockHost | undefined,
): Promise<WakeLockOutcome> => {
  const api = host?.wakeLock;
  if (api == null || typeof api.request !== "function") {
    return { ok: false, code: WAKE_LOCK_UNAVAILABLE };
  }
  try {
    const sentinel = await api.request("screen");
    return { ok: true, sentinel };
  } catch (error) {
    // A throw is the refusal itself (NotAllowedError, or any other rejection). The page
    // logs and shows it. Re-throw only when there is no error value to recover from.
    if (error === undefined) throw error;
    return { ok: false, code: WAKE_LOCK_REFUSED };
  }
};

/**
 * Lets the screen sleep again. LiveDevice calls this when the iPad leaves or the
 * session is over. A sentinel the browser already released is left alone.
 */
export const releaseScreenWakeLock = async (sentinel: ScreenWakeSentinel | null): Promise<void> => {
  if (!sentinel || sentinel.released) return;
  try {
    await sentinel.release();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(detail.trim() === "" ? "The screen wake lock could not be released." : detail);
  }
};
