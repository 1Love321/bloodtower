"use client";

import type { BoardView } from "bloodtower-protocols";
import { type CSSProperties, type ReactNode, useState } from "react";
import { questItemName } from "../../../engine/views/questItems.ts";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { DialogFrame } from "./DialogFrame";
import { OutcomeVoice } from "./OutcomeVoice.tsx";

type Table = NonNullable<BoardView["table"]>;
type Building = NonNullable<Table["building"]>;
type Quest = NonNullable<Building["quest"]>;

/** Visual testing (#867): the quest's phases, and the item Reveal that replaces the painting. */
export const QUEST_VISUAL_STATES = ["choose", "hero", "rewards", "end", "reveal"] as const;
export type QuestVariant = (typeof QUEST_VISUAL_STATES)[number];
export const QUEST_SCREEN = defineScreen({
  screen: "c3.14-quest",
  role: "storyboard",
  variants: QUEST_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/QuestScene.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C3/14-quest-scene/mockup.html",
});

export const questVariant = (quest: Quest): QuestVariant => (quest.reveal ? "reveal" : quest.phase);

type QuestCopy = {
  title: string;
  opening: string[];
  /** The line after the option, by option id (rewards step). */
  outcome: Record<string, string>;
  /** The Ambush only: the toll when the purse was short. */
  outcomeShort?: string;
  endHook: string;
};

/** Copy table, C3/14 (Loremaster 2026-11-12), by quest id. Words in braces are filled in by the app. */
export const QUEST_COPY: Record<string, QuestCopy> = {
  herald: {
    title: "The Herald",
    opening: [
      'Tomas the herald meets you at the well. "They take a cart a week now. Will you go?"',
    ],
    outcome: {
      "take-the-job":
        'Tomas hands you a map of the keep\'s old ways. "My father drew it. Bring it back if you can."',
      "ask-pay-first": "Tomas counts ten gold out of the village box. It doesn't take long.",
    },
    endHook: '"The forest road," Tomas says. "That\'s where they wait."',
  },
  ambush: {
    title: "The Ambush",
    opening: [
      "Felled trees block the forest road. Men step out from behind them, bows drawn.",
      "Their shields have had a crest scratched off.",
    ],
    outcome: {
      // The Fight win (#850, script.md `the ambush, fight won`): the battle's effects apply, the option stays `fight`.
      fight: "The last raider runs. Every scratched crest on their shields was the same shape.",
      "pay-the-toll": '"Ten gold, and you walk." You pay, and they melt back into the trees.',
    },
    outcomeShort: "You don't have ten. They take what you have, and a beating for the rest.",
    endHook: "The road is clear. Past the trees, the old keep stands on its hill.",
  },
  // The Barrow reaches this scene only when its Tomb is won: the rewards and the end hook
  // (research/stories/ruined-keep/script.md).
  barrow: {
    title: "The Barrow",
    opening: [
      "The keep's gate hangs open. Steps go down under it, and the air that comes up is cold.",
    ],
    outcome: {
      guardian:
        "The last of the garrison falls. Its shield bears the crest the raiders scratched off: the Warden's.",
    },
    endHook: "You climb back into the daylight. The raiders were never only raiders.",
  },
  // The Shrine, The Lock and The Last Stand: research/stories/ruined-keep/script.md. The Last Stand
  // has no end hook in the script.
  shrine: {
    title: "The Shrine",
    opening: [
      "The shrine stands by the road, its altar cracked. An oath is cut into the stone, with the Warden's name under it.",
    ],
    outcome: {
      "pray-at-the-altar": "You pray. Under the altar stone lies a blade, the one he swore on.",
      "leave-the-shrine":
        "You sleep beside the altar. You wake with your wounds closed, and the stone gone cold.",
    },
    endHook: "Whatever he swore here, he didn't keep it.",
  },
  lock: {
    title: "The Lock",
    opening: [
      "The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring.",
    ],
    outcome: {
      "turn-the-signet": "The ring turns in the lock. The gate opens without a sound.",
      // Walk away (Bob 2026-12-04, DEC-654; Loremaster's line). It replaced Force it (dropped, DEC-674).
      "walk-away": "The gate stays shut. Whatever fits that hollow, you don't have it yet.",
    },
    endHook: "The Tower road is open.",
  },
  "last-stand": {
    title: "The Last Stand",
    opening: [
      "On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now.",
    ],
    outcome: {
      "hold-the-gate":
        "The last of his guard goes down in the grass. Nothing stands between you and the Tower.",
      "rally-the-guard": "You give ground. They don't follow. They don't need to.",
    },
    endHook: "",
  },
  // C4/14 Copy `plain.scene` (Loremaster): the test plain scene, which has no later lines.
  road: {
    title: "Scene",
    opening: ["Shapes move on the road ahead. They have seen you."],
    outcome: {},
    endHook: "",
  },
};

export const QUEST_SCENE_COPY = {
  corruptionPick: "Who takes the corruption?",
  itemPick: "Who takes the reward?",
  rewardsLine: (reward: string) => `You gain: ${reward}`,
  badgeGold: (n: number) => `+${n}`,
  badgeQuestGold: (n: number) => `quest +${n}`,
  /** DEC-827 (BE-03): the quest pays the group once. Loremaster line (`quest.gold`). */
  questGold: (n: number) => `${n} gold shared by the group`,
  auto: "Moves on by itself.",
  /** Copy table `choice.prompt` (Loremaster): the question over the options. */
  choicePrompt: "Will you help?",
} as const;

/** The quest's words for this step, one line each (SCR-014: every story line shows on the board). */
export function questWords(quest: Quest): string[] {
  const copy = QUEST_COPY[quest.questId];
  switch (quest.phase) {
    case "choose":
      return copy?.opening ?? [];
    case "hero":
      return [
        quest.pending === "corruption"
          ? QUEST_SCENE_COPY.corruptionPick
          : QUEST_SCENE_COPY.itemPick,
      ];
    case "rewards": {
      const short = quest.rewards?.tollShort === true;
      const line = short ? copy?.outcomeShort : copy?.outcome[quest.optionId ?? ""];
      return line ? [line] : [];
    }
    case "end":
      return copy?.endHook ? [copy.endHook] : [];
  }
}

/** A quest painting or item picture could not be loaded. The placeholder stands; logged and toasted. */
export const QUEST_PICTURE = "quest-picture";

/**
 * The story pack's painting for each quest, by quest id. The Lock shows the sealed door (DEC-662,
 * DEC-674). The Barrow, a Tomb, reaches this scene only once won: it shows its chapter's keep.
 */
const QUEST_PAINTINGS: Record<string, string> = {
  herald: "painting.quest-herald",
  ambush: "painting.quest-ambush",
  shrine: "painting.quest-shrine",
  "last-stand": "painting.quest-last-stand",
  lock: "painting.keep-sealed-door",
  barrow: "painting.ch2-the-keep",
};

/** The story pack's art for each quest item, by item id (UI-036). */
const ITEM_ART: Record<string, string> = {
  "tomas-map": "item.tomas-map",
  signet: "item.signet",
  "oath-blade": "item.oath-blade",
};

/** The painting's well keeps the art's 16:9 and leaves the Scroll under it on the board. */
const PAINTING_WELL: CSSProperties = {
  position: "relative",
  width: "min(100%, 80vh)",
  height: "auto",
  aspectRatio: "16 / 9",
  overflow: "hidden",
};

const PAINTING_IMAGE: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "cover",
};

/** The prompt sits at the foot of the painting, on a dark band so it reads over the art. */
const PROMPT_ON_ART: CSSProperties = {
  position: "absolute",
  right: 0,
  bottom: 0,
  left: 0,
  padding: "0.4rem 1rem",
  background: "rgb(20 16 13 / 78%)",
  textAlign: "center",
};

const ITEM_IMAGE: CSSProperties = {
  width: "min(100%, 36vh)",
  aspectRatio: "1 / 1",
  objectFit: "cover",
};

/**
 * A story pack picture by asset id (its file is `assets/<id>.webp`). With no art, or when the file
 * does not load, the placeholder stands in its place; a failed load is logged (decision 0003).
 */
function QuestPicture({
  assetId,
  style,
  placeholder,
}: {
  assetId: string | undefined;
  style: CSSProperties;
  /** `failed` is true when there is art and it did not load. */
  placeholder: (failed: boolean) => ReactNode;
}) {
  // The failure belongs to the picture that failed, so another picture gets its own try.
  const [failed, setFailed] = useState<string | undefined>();
  if (!assetId) return placeholder(false);
  if (failed === assetId) return placeholder(true);
  const src = packStillImageUrl(`${assetId}.webp`);
  return (
    // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
    <img
      data-quest-art={assetId}
      src={src}
      alt=""
      style={style}
      onError={() => {
        setFailed(assetId);
        void reportPageLog({
          level: "error",
          code: QUEST_PICTURE,
          message: `The picture ${assetId} could not be loaded from ${src}. The placeholder shows.`,
          source: "board",
        });
      }}
    />
  );
}

/** The quest track (UI-025): one dot per step, filled when done. */
function Track({ done, total }: { done: number; total: number }) {
  return (
    <p
      data-quest-track=""
      data-track-done={done}
      data-track-total={total}
      role="img"
      aria-label="Quest track"
    >
      {Array.from({ length: total }, (_, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the dots are positional, in order
          key={index}
          className="bt-quest-step"
          data-step={index < done ? "done" : "todo"}
        >
          {index < done ? "●" : "○"}
        </span>
      ))}
    </p>
  );
}

/**
 * UI-042 on the Story board: the quest's painting, its narration on a Scroll, the track (UI-025),
 * the item Reveal (UI-036) and the rewards (MEC-037 .9). Display only; the options are on the iPad.
 */
export function QuestScene({
  quest,
  holdMs = 4000,
  volume = 1,
  onLineEnd,
}: {
  quest: Quest;
  /** The building panel's hold: how long a line that cannot play holds the step. */
  holdMs?: number;
  /** The board's voice level, 0 to 1. */
  volume?: number;
  /** Sends a narration line's end to the host. False means it did not go. */
  onLineEnd?: ((lineId: string) => boolean) | undefined;
}) {
  const copy = QUEST_COPY[quest.questId];
  const painting = QUEST_PAINTINGS[quest.questId];
  const rewards = quest.rewards;
  const gains = rewards
    ? [
        ...(rewards.gold > 0 ? [`${rewards.gold} gold`] : []),
        ...rewards.items.map(questItemName),
        ...(rewards.questGold > 0 ? [QUEST_SCENE_COPY.questGold(rewards.questGold)] : []),
      ]
    : [];
  return (
    <section
      {...screenMark(QUEST_SCREEN, questVariant(quest), {
        questId: quest.questId,
        phase: quest.phase,
        option: quest.optionId,
      })}
      className="bt-quest"
      data-quest-scene={quest.questId}
      data-quest-phase={quest.phase}
      data-quest-option={quest.optionId ?? undefined}
    >
      {/* #463: the rewards step's packed result line; the host waits for its end (EV-14). */}
      {/* @bt-visual-ignore: the voice draws nothing; it only plays the clip */}
      {quest.voice?.waits ? (
        <OutcomeVoice
          key={`${quest.questId}-${quest.phase}-${quest.voice.lineId}`}
          lineId={quest.voice.lineId}
          holdMs={holdMs}
          volume={volume}
          onEnd={onLineEnd}
        />
      ) : null}
      {/* The item Reveal (UI-036): the mockup's card, the item's name over its art. */}
      {/* @bt-visual-ignore: the item card is the "reveal" variant; the painting is every other */}
      {quest.reveal ? (
        <figure className="bt-quest-card" data-reveal-card="">
          <p className="bt-quest-reveal" data-reveal="" data-reveal-item={quest.reveal}>
            {questItemName(quest.reveal)}
          </p>
          <QuestPicture
            assetId={ITEM_ART[quest.reveal]}
            style={ITEM_IMAGE}
            placeholder={(failed) => (
              <div data-item-placeholder="">
                PLACEHOLDER: item art: {failed ? "did not load" : "none"}
              </div>
            )}
          />
        </figure>
      ) : (
        <figure
          className="bt-quest-painting"
          data-quest-painting=""
          style={painting && quest.questId !== "herald" ? PAINTING_WELL : undefined}
        >
          <QuestPicture
            assetId={painting}
            style={PAINTING_IMAGE}
            placeholder={(failed) => (
              <figcaption data-quest-placeholder="">
                PLACEHOLDER: quest painting: {copy?.title ?? quest.questId} (
                {failed ? "did not load" : "no art"})
              </figcaption>
            )}
          />
          {/* A choice that offers Fight is asked by its buttons (C4/14 mockup). */}
          {quest.phase === "choose" && !quest.options.some((option) => option.fight) ? (
            <p
              data-quest-prompt=""
              style={painting && quest.questId !== "herald" ? PROMPT_ON_ART : undefined}
            >
              {QUEST_SCENE_COPY.choicePrompt}
            </p>
          ) : null}
        </figure>
      )}
      <DialogFrame
        size="compact"
        className="bt-ink-in"
        data-scroll=""
        data-quest-words=""
        role="status"
        style={{ textAlign: "center" }}
      >
        <h2 data-quest-title="" style={{ marginTop: 0 }}>
          {copy?.title ?? quest.questId}
        </h2>
        <Track done={quest.track.done} total={quest.track.total} />
        {questWords(quest).map((line) => (
          <p key={line} data-dialog-line="">
            {line}
          </p>
        ))}
        {rewards && quest.phase === "rewards" && gains.length > 0 ? (
          <div data-quest-rewards="">
            <p data-quest-rewards-line="">{QUEST_SCENE_COPY.rewardsLine(gains.join(", "))}</p>
            {rewards.gold > 0 ? (
              <span className="bt-quest-badge" data-badge="gold">
                {QUEST_SCENE_COPY.badgeGold(rewards.gold)}
              </span>
            ) : null}
            {rewards.items.map((item) => (
              <span key={item} className="bt-quest-badge bt-quest-badge--item" data-badge="item">
                {questItemName(item)}
              </span>
            ))}
            {/* DEC-827: the base pays the group once, so there is one payout badge. */}
            <span
              className="bt-quest-badge"
              data-badge="quest-gold"
              data-quest-gold={rewards.questGold}
            >
              {QUEST_SCENE_COPY.badgeQuestGold(rewards.questGold)}
            </span>
          </div>
        ) : null}
        {quest.phase === "rewards" || quest.phase === "end" ? (
          <p data-quest-tick="">{QUEST_SCENE_COPY.auto}</p>
        ) : null}
      </DialogFrame>
    </section>
  );
}
