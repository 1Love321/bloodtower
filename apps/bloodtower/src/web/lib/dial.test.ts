import { describe, expect, it } from "vitest";
import { DIAL, nearestStop, stopAngle, stopForKey, stopPoint } from "./dial.ts";

describe("#1180 the party dial", () => {
  it("runs left to right, level at both ends, and one stop alone stands at the top", () => {
    expect([0, 1, 2, 3].map((at) => stopAngle(at, 4))).toEqual([-75, -25, 25, 75]);
    expect(stopAngle(0, 1)).toBe(0);
  });

  it("a finger on a stop picks that stop, for every length", () => {
    for (let count = 1; count <= 6; count += 1) {
      for (let at = 0; at < count; at += 1) {
        const point = stopPoint(at, count, DIAL.stops);
        expect(nearestStop(point.x - DIAL.cx, point.y - DIAL.cy, count)).toBe(at);
      }
    }
  });

  it("a finger that slides under the dial stays at the end it left by", () => {
    expect(nearestStop(-50, 20, 4)).toBe(0);
    expect(nearestStop(50, 20, 4)).toBe(3);
  });

  it("keys step, jump to the ends and never leave the story's limits", () => {
    expect(stopForKey("ArrowRight", 1, 4)).toBe(2);
    expect(stopForKey("ArrowDown", 1, 4)).toBe(0);
    expect(stopForKey("ArrowUp", 3, 4)).toBe(3);
    expect(stopForKey("ArrowLeft", 0, 4)).toBe(0);
    expect(stopForKey("Home", 2, 4)).toBe(0);
    expect(stopForKey("End", 1, 4)).toBe(3);
    expect(stopForKey("Tab", 1, 4)).toBeNull();
  });
});
