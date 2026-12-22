import type { SettingView } from "bloodtower-protocols";

/** How a Game settings row is worked: a stepped dial, a two-way switch, or a list (#1180). */
export type SettingKind = "dial" | "switch" | "list";

export const settingKind = (setting: SettingView): SettingKind => {
  const ids = setting.options.map((option) => option.id);
  if (ids.length === 2 && ids.includes("on") && ids.includes("off")) return "switch";
  if (setting.options.every((option) => /^[1-9]\d?$/.test(option.label))) return "dial";
  return "list";
};

export const chosenIndex = (setting: SettingView): number =>
  Math.max(
    0,
    setting.options.findIndex((option) => option.id === setting.optionId),
  );

export const chosenLabel = (setting: SettingView): string =>
  setting.options.find((option) => option.id === setting.optionId)?.label ?? setting.optionId;

/** The question the TV puts to the table. A row the app has no words for shows its own label. */
const ASK: Record<string, string> = {
  "party-size": "How many heroes ride out?",
  length: "How long a game tonight?",
  hints: "Shall the game teach as you play?",
};

export const settingAsk = (setting: SettingView): string => ASK[setting.id] ?? setting.label;

/** The word after a dial's number: "4 heroes". Empty for a row the app has no word for. */
export const settingUnit = (setting: SettingView, label: string): string =>
  setting.id === "party-size" ? (label === "1" ? "hero" : "heroes") : "";

/** One line under the value: what this choice means. Null when there is nothing to add. */
export const settingNote = (setting: SettingView): string | null => {
  if (setting.id === "hints") {
    return setting.optionId === "off"
      ? "No teaching. The rules stay in the Menu, under Look up."
      : "The TV explains each new thing the first time you meet it.";
  }
  if (setting.id === "party-size" && setting.options.length > 1) {
    return `This story takes ${setting.options[0]?.label} to ${setting.options.at(-1)?.label}.`;
  }
  return null;
};
