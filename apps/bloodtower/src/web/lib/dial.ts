/** The party dial's geometry (#1180), shared by the TV's picture of it and the iPad's control. */

/** The face is a half circle: the first stop lies left, the last right. In the 200 by 116 drawing. */
export const DIAL = { width: 200, height: 116, cx: 100, cy: 100, rim: 92, stops: 74, needle: 52 };

/** Degrees from straight up, clockwise. One stop alone stands at the top. */
export const stopAngle = (index: number, count: number): number =>
  count <= 1 ? 0 : -75 + (150 * index) / (count - 1);

export const stopPoint = (index: number, count: number, radius: number) => {
  const turn = (stopAngle(index, count) * Math.PI) / 180;
  return { x: DIAL.cx + radius * Math.sin(turn), y: DIAL.cy - radius * Math.cos(turn) };
};

/** The stop nearest a point given from the dial's centre: x to the right, y down. */
export const nearestStop = (x: number, y: number, count: number): number => {
  const angle = (Math.atan2(x, -y) * 180) / Math.PI;
  let best = 0;
  for (let index = 1; index < count; index += 1) {
    if (Math.abs(stopAngle(index, count) - angle) < Math.abs(stopAngle(best, count) - angle)) {
      best = index;
    }
  }
  return best;
};

/** Where a key takes the dial, or null for a key it does not answer. It stops at both ends. */
export const stopForKey = (key: string, index: number, count: number): number | null => {
  const last = count - 1;
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(last, index + 1);
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(0, index - 1);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
};
