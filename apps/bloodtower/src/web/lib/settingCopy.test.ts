import type { SettingView } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import { chosenLabel, settingAsk, settingKind, settingNote, settingUnit } from "./settingCopy.ts";

const party: SettingView = {
  id: "party-size",
  label: "Party size",
  optionId: "n-3",
  options: [2, 3].map((n) => ({ id: `n-${n}`, label: String(n) })),
};
const hints: SettingView = {
  id: "hints",
  label: "Hints",
  optionId: "off",
  options: [
    { id: "on", label: "On" },
    { id: "off", label: "Off" },
  ],
};
const own: SettingView = {
  id: "candle",
  label: "Candle colour",
  optionId: "red",
  options: [{ id: "red", label: "Red" }],
};

describe("#1180 how a setting is shown", () => {
  it("a number is a dial, on and off a switch, anything else a list", () => {
    expect([party, hints, own].map(settingKind)).toEqual(["dial", "switch", "list"]);
  });

  it("names the story's own limits, and one hero is one hero", () => {
    expect(settingNote(party)).toBe("This story takes 2 to 3.");
    expect(settingUnit(party, "1")).toBe("hero");
    expect(settingUnit(party, "3")).toBe("heroes");
    expect(chosenLabel(party)).toBe("3");
  });

  it("a row the app has no words for keeps the story's label", () => {
    expect(settingAsk(own)).toBe("Candle colour");
    expect(settingNote(own)).toBeNull();
  });
});
