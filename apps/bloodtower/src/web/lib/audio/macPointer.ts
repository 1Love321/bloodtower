/**
 * The Mac that drives the TV: a fine pointer with no touch points. Playwright's phone and iPad
 * projects set `hasTouch`, which keeps `(pointer: fine)` and still must not play or open the board.
 */
export const macPointer = (): boolean =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(pointer: fine)").matches &&
  navigator.maxTouchPoints === 0;
