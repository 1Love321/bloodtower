type WaitTimer = (fire: () => void, ms: number, waitId: string) => () => void;

const realTimer: WaitTimer = (fire, ms) => {
  const handle = setTimeout(fire, ms);
  return () => clearTimeout(handle);
};

/** TEST ONLY: a wait clock on which the day's moves are read at once, and every other wait is `other`'s. */
export const movesAtOnce =
  (other: WaitTimer = realTimer): WaitTimer =>
  (fire, ms, waitId) => {
    if (!waitId.startsWith("moves-day-")) return other(fire, ms, waitId);
    fire();
    return () => {};
  };
