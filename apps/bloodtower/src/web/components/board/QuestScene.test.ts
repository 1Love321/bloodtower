import { readFileSync } from "node:fs";
import type { BoardView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { questPrompt } from "../../lib/questLeads.ts";
import { QuestScene, questWords } from "./QuestScene.tsx";

type Quest = NonNullable<NonNullable<NonNullable<BoardView["table"]>["building"]>["quest"]>;

const base: Quest = {
  questId: "herald",
  phase: "choose",
  track: { done: 0, total: 1 },
  optionId: null,
  options: [],
  pending: null,
  reveal: null,
  rewards: null,
};
const render = (quest: Quest) => renderToStaticMarkup(createElement(QuestScene, { quest }));

describe("#825 the quest scene's pictures", () => {
  it.each([
    ["herald", "painting.quest-herald"],
    ["ambush", "painting.quest-ambush"],
    ["shrine", "painting.quest-shrine"],
    ["last-stand", "painting.quest-last-stand"],
    ["lock", "painting.keep-sealed-door"],
  ])("shows the %s quest's painting in place of the placeholder", (questId, asset) => {
    const html = render({ ...base, questId });
    expect(html).toMatch(new RegExp(`<img[^>]* src="[^"]*/packs/test/assets/${asset}\\.webp"`));
    expect(html).not.toContain("PLACEHOLDER");
    expect(html).toContain(questPrompt(questId));
  });

  it.each([
    ["tomas-map", "item.tomas-map"],
    ["signet", "item.signet"],
    ["oath-blade", "item.oath-blade"],
  ])("shows the %s art on the item Reveal in place of the placeholder", (item, asset) => {
    const html = render({ ...base, phase: "hero", pending: "item", reveal: item });
    expect(html).toMatch(new RegExp(`<img[^>]* src="[^"]*/packs/test/assets/${asset}\\.webp"`));
    expect(html).not.toContain("PLACEHOLDER");
  });

  it("keeps the placeholder for a quest and an item with no art", () => {
    const quest = render({ ...base, questId: "curse" });
    expect(quest).toContain("PLACEHOLDER: quest painting: curse (no art)");
    expect(quest).not.toContain("<img");
    const item = render({ ...base, phase: "hero", pending: "item", reveal: "not-an-item" });
    expect(item).toContain("PLACEHOLDER: item art: none");
    expect(item).not.toContain("<img");
  });
});

describe("#842 every Ruined Keep quest has its title and the script's lines", () => {
  const pack = JSON.parse(
    readFileSync(
      new URL("../../../../../../packs/fixture/story/pack.json", import.meta.url),
      "utf8",
    ),
  ) as { chapters: Array<{ quests: Array<{ id: string }> }> };
  const ids = pack.chapters.flatMap((chapter) => chapter.quests.map((quest) => quest.id));

  it("no quest of the pack shows its id as the title", () => {
    expect(ids).toEqual(["herald", "ambush", "barrow", "shrine", "lock", "last-stand"]);
    for (const questId of ids as string[]) {
      const title = /data-quest-title=""[^>]*>([^<]*)</.exec(render({ ...base, questId }))?.[1];
      expect(title, questId).toMatch(/^The [A-Z]/);
      expect(questWords({ ...base, questId }), questId).not.toEqual([]);
    }
  });

  const rewards = { gold: 0, questGold: 10, items: [], tollShort: false };
  const words = (questId: string, phase: Quest["phase"], optionId: string | null = null) =>
    questWords({ ...base, questId, phase, optionId, rewards: optionId ? rewards : null });

  it("The Shrine: opening, both options' lines and the end hook", () => {
    expect(render({ ...base, questId: "shrine" })).toContain("The Shrine");
    expect(words("shrine", "choose")).toEqual([
      "The shrine stands by the road, its altar cracked. An oath is cut into the stone, with the Warden's name under it.",
    ]);
    expect(words("shrine", "rewards", "pray-at-the-altar")).toEqual([
      "You pray. Under the altar stone lies a blade, the one he swore on.",
    ]);
    expect(words("shrine", "rewards", "leave-the-shrine")).toEqual([
      "You sleep beside the altar. You wake with your wounds closed, and the stone gone cold.",
    ]);
    expect(words("shrine", "end")).toEqual(["Whatever he swore here, he didn't keep it."]);
  });

  it("The Lock: opening, the Signet's line and the end hook", () => {
    expect(render({ ...base, questId: "lock" })).toContain("The Lock");
    expect(words("lock", "choose")).toEqual([
      "The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring.",
    ]);
    expect(words("lock", "rewards", "turn-the-signet")).toEqual([
      "The ring turns in the lock. The gate opens without a sound.",
    ]);
    expect(words("lock", "end")).toEqual(["The Tower road is open."]);
  });

  it("#850: the Fight wins, one line each, at 120 characters or fewer", () => {
    // The Lock's Walk away line is not a Fight win, but it is held to the same 120-character cap.
    const wins = [
      [
        "lock",
        "walk-away",
        "The gate stays shut. Whatever fits that hollow, you don't have it yet.",
      ],
      [
        "last-stand",
        "hold-the-gate",
        "The last of his guard goes down in the grass. Nothing stands between you and the Tower.",
      ],
      [
        "ambush",
        "fight",
        "The last raider runs. Every scratched crest on their shields was the same shape.",
      ],
    ] as const;
    for (const [questId, optionId, line] of wins) {
      expect(words(questId, "rewards", optionId)).toEqual([line]);
      expect(line.length).toBeLessThanOrEqual(120);
    }
  });

  it("The Last Stand: opening and both options' lines", () => {
    expect(render({ ...base, questId: "last-stand" })).toContain("The Last Stand");
    expect(words("last-stand", "choose")).toEqual([
      "On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now.",
    ]);
    expect(words("last-stand", "rewards", "hold-the-gate")).toEqual([
      "The last of his guard goes down in the grass. Nothing stands between you and the Tower.",
    ]);
    expect(words("last-stand", "rewards", "rally-the-guard")).toEqual([
      "You give ground. They don't follow. They don't need to.",
    ]);
  });
});

describe("C3/14 the quest scene's words (Copy table)", () => {
  it("EV-01: the Herald's opening, with one step to come (EV-08)", () => {
    const html = render(base);
    expect(questWords(base)).toEqual([
      'Tomas the herald meets you at the well. "They take a cart a week now. Will you go?"',
    ]);
    expect(html).toContain("The Herald");
    expect(html).toContain('data-track-done="0"');
    expect(html).toContain('data-track-total="1"');
  });

  it("EV-03: the hero pick shows the Reveal and the reward question", () => {
    const html = render({ ...base, phase: "hero", pending: "item", reveal: "tomas-map" });
    expect(html).toContain("Who takes the reward?");
    expect(html).toContain('data-reveal-item="tomas-map"');
    expect(html).toContain("Tomas&#x27;s Map");
    expect(render({ ...base, phase: "hero", pending: "corruption" })).toContain(
      "Who takes the corruption?",
    );
  });

  it("EV-04: the rewards step lists the quest's gold to the group once, and moves on by itself", () => {
    const html = render({
      ...base,
      phase: "rewards",
      optionId: "ask-pay-first",
      track: { done: 1, total: 1 },
      rewards: { gold: 10, questGold: 10, items: [], tollShort: false },
    });
    expect(html).toContain("Tomas counts ten gold out of the village box.");
    // DEC-827 (BE-03): the quest pays the group 10 gold, not an amount a hero.
    expect(html).toContain("You gain: 10 gold, 10 gold shared by the group");
    expect(html).not.toContain("gold each");
    expect(html.match(/data-badge="quest-gold"/g)).toHaveLength(1);
    expect(html).toContain("quest +10");
    expect(html).toContain("Moves on by itself.");
    expect(html).toContain('data-track-done="1"');
    // An item reward is a red badge naming the item.
    const item = render({
      ...base,
      phase: "rewards",
      optionId: "take-the-job",
      rewards: { gold: 0, questGold: 10, items: ["tomas-map"], tollShort: false },
    });
    expect(item).toMatch(/data-badge="item"[^>]*>Tomas&#x27;s Map</);
  });

  it("the Ambush words a paid toll and a short one apart, and ends on its hook", () => {
    const paid: Quest = {
      ...base,
      questId: "ambush",
      phase: "rewards",
      optionId: "pay-the-toll",
      rewards: { gold: 0, questGold: 10, items: [], tollShort: false },
    };
    expect(questWords(paid)[0]).toContain("Ten gold, and you walk.");
    const short = { ...paid, rewards: { ...(paid.rewards as object), tollShort: true } } as Quest;
    expect(questWords(short)[0]).toBe(
      "You don't have ten. They take what you have, and a beating for the rest.",
    );
    expect(questWords({ ...paid, phase: "end" })).toEqual([
      "The road is clear. Past the trees, the old keep stands on its hill.",
    ]);
    expect(questWords({ ...base, phase: "end" })).toEqual([
      '"The forest road," Tomas says. "That\'s where they wait."',
    ]);
  });

  it("#1192: Tomas never sends a party to a forest road it has already cleared", () => {
    expect(questWords({ ...base, phase: "end" }, true)).toEqual([
      '"So you\'ve met them on the road already," Tomas says. "Then it\'s the keep. That\'s where the carts go."',
    ]);
    // Only his line turns on the road: the Ambush keeps its own.
    expect(questWords({ ...base, questId: "ambush", phase: "end" }, true)).toEqual([
      "The road is clear. Past the trees, the old keep stands on its hill.",
    ]);
  });
});

describe("#463 the quest scene's voice", () => {
  it("plays the rewards step's packed line, whose end the host waits for", () => {
    const html = render({
      ...base,
      questId: "lock",
      phase: "rewards",
      optionId: "walk-away",
      rewards: { gold: 0, questGold: 0, items: [], tollShort: false },
      voice: { lineId: "lock.walked-away~vo-01", waits: true },
    });
    expect(html).toMatch(
      /<audio[^>]*data-outcome-audio="lock\.walked-away~vo-01"[^>]*src="[^"]*\/packs\/test\/by-id\/lock\.walked-away~vo-01"/,
    );
    expect(html).toContain(
      "The gate stays shut. Whatever fits that hollow, you don&#x27;t have it yet.",
    );
  });
  it("leaves the opening's line to the board's press-step voice: the scene draws no audio", () => {
    const html = render({
      ...base,
      questId: "lock",
      voice: { lineId: "lock.opening~vo-01", waits: false },
    });
    expect(html).not.toContain("<audio");
    expect(html).toContain("The gate on the Tower road is sealed with iron");
  });
  it("with no voice the scene has no audio", () => {
    expect(render({ ...base, questId: "lock" })).not.toContain("<audio");
  });
});
