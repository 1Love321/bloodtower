/** React render failure. The mist card shows this same code. */
export const PAGE_ERROR_CODE = "page-error";

/** `window.onerror`. Logged, and shown when the page did not recover. */
export const WINDOW_ERROR_CODE = "window-error";

/** `unhandledrejection`. A promise nobody caught. */
export const UNHANDLED_REJECTION_CODE = "unhandled-rejection";

/** `console.error` that nothing else logged. */
export const CONSOLE_ERROR_CODE = "console-error";

/** `console.warn` that nothing else logged. */
export const CONSOLE_WARN_CODE = "console-warn";

/** The browser refused the screen wake lock (DEC-712). Shown on that iPad. */
export const WAKE_LOCK_REFUSED = "wake-lock-refused";

/** This browser has no Screen Wake Lock API (DEC-712). Shown on that iPad. */
export const WAKE_LOCK_UNAVAILABLE = "wake-lock-unavailable";
