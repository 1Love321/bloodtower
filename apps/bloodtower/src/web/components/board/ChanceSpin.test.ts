import { PURSE_REVEAL_MS, PURSE_ROLL_MS } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import { COIN_NOTES, DIE_KNOCKS } from "../../lib/audio/coinCue.ts";
import { chanceAmountText, promptFor } from "./ChanceSpin.tsx";

describe("the game of chance on the board", () => {
  it("shows the amount as a number, nothing before the spin", () => {
    expect(chanceAmountText(30)).toBe("30");
    expect(chanceAmountText(null)).toBeNull();
  });

  it("EV-13: an amount that is missing reads unavailable, never 0 or empty", () => {
    expect(chanceAmountText("unavailable")).toBe("unavailable");
    expect(chanceAmountText("unavailable")).not.toBe("0");
  });

  it("#1185: the die knocks on the tray and is still before the total shows", () => {
    expect(DIE_KNOCKS.every((knock) => knock.at > 0 && knock.at < 0.9)).toBe(true);
    expect(PURSE_REVEAL_MS - PURSE_ROLL_MS).toBeGreaterThanOrEqual(4_000);
  });

  it("#1185: the TV sends nobody to an iPad while the iPads' way on is closed", () => {
    expect(promptFor(false, false)).toBe("Roll from any iPad.");
    expect(promptFor(true, true)).toBe("");
    expect(promptFor(true, false)).toBe("Continue on an iPad.");
  });

  it("the coin cue is two short notes, the second ringing longer", () => {
    expect(COIN_NOTES).toHaveLength(2);
    expect(COIN_NOTES[1]?.seconds).toBeGreaterThan(COIN_NOTES[0]?.seconds ?? 0);
  });
});
