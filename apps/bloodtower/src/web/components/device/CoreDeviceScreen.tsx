"use client";

import {
  type DeviceView,
  type GearView,
  type OfferedAction,
  OPENING_SKIP_PROMPT,
  type PieceCheckView,
} from "bloodtower-protocols";
import { Fragment, useState } from "react";
import { leadAt } from "../../lib/questLeads.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { SKULL_COUNT_PROMPT } from "../../lib/skullCount.ts";
import { VOLUME_LINE } from "../../lib/volumeTest.ts";
import type { WakeStatus } from "../../lib/wakeLock.ts";
import { VOTE_COPY } from "../board/OutcomeVote.tsx";
import { ITEMS_EMPTY } from "../board/PartyItemsPanel.tsx";
import { SetTheTableDevice } from "../board/SetTheTable.tsx";
import { DeviceErrorBanner, type DeviceErrorBannerModel } from "../errors/DeviceErrorBanner.tsx";
import { ChromeBar } from "./ChromeBar.tsx";
import { EventChoices, eventSceneFor, isEventChoice, isFightEvent } from "./EventChoices.tsx";
import { FallenPicker } from "./FallenPicker.tsx";
import { helpScreenFor, type MenuContext } from "./gearMenu.ts";
import { FallenNote, PlaceMenu } from "./PlaceMenu.tsx";
import { EndTick, RewardTaker, showsBattleEnd, showsRewardTaker } from "./RewardTaker.tsx";
import { battleHelpFor, battleSceneFor, isBattleButton, RoundPicker } from "./RoundPicker.tsx";
import { SettingsPicker } from "./SettingsPicker.tsx";
import { SkullCount } from "./SkullCount.tsx";
import { isSkullButton, isSkullPress, SKULL_TOO_MANY, SkullPresses } from "./SkullPresses.tsx";
import { Standby } from "./Standby.tsx";
import { isTombButton, TombPicker, tombSceneFor } from "./TombPicker.tsx";
import { FightTowerMark, TowerMark } from "./TowerMark.tsx";
import { TOWER_ACTION_ID, TowerPicker, towerSceneFor } from "./TowerPicker.tsx";
import { LAST_CHOICE_ACTION_ID, lastChoiceFor, Vote } from "./Vote.tsx";

/**
 * Visual testing (#867): one look per device screen (`viewScreenSchema` in the protocol), and
 * Pick story's volume step. The part of the screen on show (a gear panel, the outcome, a chapter
 * beat) is diagnostic meta; the Tomb picker stamps itself.
 */
export const DEVICE_VISUAL_STATES = [
  "pick-story",
  "pick-story-sound",
  "game-settings",
  "claim-heroes",
  "setup",
  "splash",
  "table-join",
  "base-board",
  "tower-choice",
  "tower-wake",
  "piece-check",
  "skull-count",
  "play",
  "pause",
  "session",
  "session-over",
  "not-playable",
] as const;
export const DEVICE_SCREEN = defineScreen({
  screen: "shell.device",
  role: "device",
  variants: DEVICE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/CoreDeviceScreen.tsx",
});

/** The starting purse on an iPad (#1185). It never tells the total before the TV has. */
const purseState = (chance: NonNullable<DeviceView["chance"]>) =>
  chance.rolling ? "rolling" : chance.amount === null ? "waiting" : "result";
const purseLine = (chance: NonNullable<DeviceView["chance"]>): string => {
  if (chance.rolling) return "Look up. The die is on the TV.";
  if (chance.amount === null) return "The party starts with what the die shows. Roll it on the TV.";
  return chance.line ?? "The party’s gold is unavailable.";
};

const openActions = (actions: OfferedAction[]) => actions.filter((action) => action.open);

/** The controls to draw. A held screen (a hint is on the board) draws its closed ones, greyed. */
const drawnActions = (view: DeviceView) => (view.held ? view.actions : openActions(view.actions));

/** [COPY: split-party-help] and [COPY: queued-confirm]: Loremaster slots (step 45). */
const SPLIT_HELP = "[COPY: split-party-help]";
const QUEUED_NOTE = "[COPY: queued-confirm] Queued: takes effect at the next day.";

const SCREEN_TITLE: Record<string, string> = {
  splash: "Blood Tower",
  "pick-story": "Pick a story",
  "game-settings": "Game settings",
  "table-join": "Join",
  "base-board": "Base board",
  "tower-choice": "The tower",
  "tower-wake": "The tower",
  "claim-heroes": "Who will you play?",
  setup: "Board setup",
  "piece-check": "Piece check",
  "skull-count": "Stop for tonight",
  play: "The move",
  pause: "Paused",
  session: "Session",
  "session-over": "Tonight",
  "not-playable": "Not playable yet",
};

/** Existing step names (view.ts STEP_NAME). Shown as context; the instruction stays `shows`. */
const STEP_CONTEXT: Record<string, string> = {
  splash: "Splash",
  "table-join": "Join",
  "base-board": "Base board",
  "tower-choice": "Tower",
  "tower-wake": "Tower",
  "pick-story": "Pick Story",
  "game-settings": "Game settings",
  "claim-heroes": "Party Join",
  setup: "Setup",
  "piece-check": "Piece check",
  "skull-count": "Stop for tonight",
  play: "Play",
  pause: "Paused",
  session: "Session",
  "session-over": "Session over",
  "not-playable": "Not playable yet",
};

function StoryNav({
  doors,
  live,
  onAct,
}: {
  doors: NonNullable<DeviceView["doors"]>;
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  if (doors.length < 2) return null;
  const focusIndex = doors.findIndex((door) => door.focus);
  const ring = focusIndex >= 0 ? focusIndex : 0;
  const step = (delta: number) => doors[(ring + delta + doors.length) % doors.length];
  const previous = step(-1);
  const next = step(1);
  if (!previous || !next) return null;
  return (
    <div className="bt-story-nav">
      <button
        type="button"
        className="bt-secondary"
        data-action="story-prev"
        disabled={!live}
        onClick={() => onAct("focus-story", "focus", { storyId: previous.id })}
      >
        Previous
      </button>
      <button
        type="button"
        className="bt-secondary"
        data-action="story-next"
        disabled={!live}
        onClick={() => onAct("focus-story", "focus", { storyId: next.id })}
      >
        Next
      </button>
    </div>
  );
}

const menuContext = (view: DeviceView): MenuContext | undefined => {
  const gear = view.gear;
  if (!gear) return undefined;
  return {
    inGame: gear.inGame,
    beforeBegin: gear.beforeBegin,
    sessionScreen: gear.sessionScreen,
    sessionOver: gear.sessionOver,
    counting: view.screen === "skull-count",
    towerConnected: gear.towerConnected,
    partySplit: gear.partySplit,
    regroupOpen: gear.regroup?.open ?? false,
    itemsHeld: gear.party.some((hero) => (hero.heldItems?.length ?? 0) > 0),
    // The Split party row opens the `split` panel; Use a potion or item opens `items`.
    blockedItem:
      gear.panel && gear.owner !== view.deviceId
        ? gear.panel === "split"
          ? "split-party"
          : gear.panel === "items"
            ? "use-potion"
            : gear.panel
        : null,
  };
};

const ownsPanel = (view: DeviceView): GearView | null => {
  const gear = view.gear;
  if (!gear?.panel || gear.owner !== view.deviceId) return null;
  return gear;
};

const regroupLabel = (row: { kind: "split" | "join"; name: string }) =>
  row.kind === "split" ? `Split ${row.name} off` : `Rejoin ${row.name}`;

/**
 * Split party (PT-18, CU/04 mockup `#gear-split`): one pick per hero, Back, then the queue. A
 * pick is queued for the next day start; nothing splits now.
 */
function SplitDevicePanel({
  gear,
  live,
  onAct,
}: {
  gear: GearView;
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const regroup = gear.regroup ?? { open: false, picks: [], queue: [] };
  return (
    <section data-gear-panel="split">
      <p className="bt-kicker" data-see-board="">
        See the Story board
      </p>
      <h2>{gear.partySplit ? "Rejoin party" : "Split party"}</h2>
      <p data-copy="split-party-help">{SPLIT_HELP}</p>
      <div className="mt-6 flex flex-col gap-3">
        {regroup.picks.map((pick) => (
          <button
            key={`${pick.kind}-${pick.heroId}`}
            type="button"
            className="bt-secondary"
            data-regroup-pick={pick.kind}
            data-hero={pick.heroId}
            disabled={!live}
            onClick={() =>
              onAct("gear", "pick", { item: "split", pick: pick.kind, heroId: pick.heroId })
            }
          >
            {regroupLabel(pick)}
          </button>
        ))}
        <button
          type="button"
          className="bt-secondary"
          data-gear-back=""
          disabled={!live}
          onClick={() => onAct("gear", "done")}
        >
          Back
        </button>
      </div>
      <div className="mt-6" data-regroup-queued="">
        <p data-copy="queued-confirm">{QUEUED_NOTE}</p>
        {regroup.queue.length > 0 ? (
          <ol data-regroup-queue="">
            {regroup.queue.map((row) => (
              <li key={`${row.kind}-${row.heroId}`} data-queued={row.kind} data-hero={row.heroId}>
                {regroupLabel(row)}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </section>
  );
}

const FIX_POSITION_HELP =
  "Use this if a piece was moved by mistake. Pick whose group it is and where it really stands. It costs no moves and nothing starts.";
const FIX_POSITION_NOT_NOW = "Only on the move map or between loops.";

/**
 * Fix my position (CU/05, Q5.3): pick whose group and where it really stands. One press sends the
 * correction; it costs no move and starts nothing. Greyed with its reason in a battle or a scene.
 */
type FixPick = { open: boolean; heroId: string; spaceId: string };

function FixPositionControl({
  gear,
  live,
  pick,
  setPick,
}: {
  gear: GearView;
  live: boolean;
  pick: FixPick;
  setPick: (next: FixPick) => void;
}) {
  const fix = gear.fixPosition;
  if (!fix || fix.groups.length === 0) return null;
  const blocked = fix.refusal !== null;
  const group = pick.heroId || fix.groups[0]?.heroId || "";
  const space =
    pick.spaceId ||
    fix.groups.find((row) => row.heroId === group)?.spaceId ||
    fix.spaces[0]?.id ||
    "";
  return (
    <div className="mt-6 flex flex-col gap-3" data-fix-position="">
      <button
        type="button"
        className="bt-secondary"
        data-fix-position-open=""
        disabled={!live || blocked}
        onClick={() => setPick({ ...pick, open: !pick.open })}
      >
        Fix my position
      </button>
      {blocked ? <p data-copy="fix-position-not-now">{FIX_POSITION_NOT_NOW}</p> : null}
      {pick.open && !blocked ? (
        <>
          <p data-copy="fix-position-help">{FIX_POSITION_HELP}</p>
          <label>
            <span data-copy="fix-position-group-label">Whose group?</span>
            <select
              data-fix-position-group=""
              value={group}
              disabled={!live}
              onChange={(event) => setPick({ ...pick, heroId: event.target.value })}
            >
              {fix.groups.map((row) => (
                <option key={row.heroId} value={row.heroId}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span data-copy="fix-position-space-label">Where does it stand?</span>
            <select
              data-fix-position-space=""
              value={space}
              disabled={!live}
              onChange={(event) => setPick({ ...pick, spaceId: event.target.value })}
            >
              {fix.spaces.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : null}
    </div>
  );
}

/** Keys for a hero's items: two of the same item get their own, in the order held. */
const itemKeys = (items: { id: string; name: string }[]) => {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const nth = (seen.get(item.id) ?? 0) + 1;
    seen.set(item.id, nth);
    return { key: `${item.id}-${nth}`, item };
  });
};

/**
 * Use a potion or item (Q7.2, Q7.3): pick a hero of the acting group, then an item, then Done.
 * This is the one route to using an item; the Story board only shows what the party carries.
 */
function ItemsDevicePanel({
  gear,
  live,
  onAct,
}: {
  gear: GearView;
  live: boolean;
  onAct: (actionId: string, args?: Record<string, unknown>) => void;
}) {
  const acting = new Set(gear.actingHeroes ?? []);
  const holders = gear.party.filter(
    (hero) => acting.has(hero.id) && (hero.heldItems?.length ?? 0) > 0,
  );
  const chosen = gear.party.find((hero) => hero.id === gear.firstHero);
  return (
    <div className="mt-6 flex flex-col gap-3" data-items-flow>
      {gear.picked ? <p data-items-used>{gear.picked}</p> : null}
      {chosen ? (
        itemKeys(chosen.heldItems ?? []).map(({ key, item }) => (
          <button
            key={key}
            type="button"
            className="bt-secondary"
            data-use-item={item.id}
            disabled={!live}
            onClick={() => onAct("pick", { item: "items", pick: item.id, heroId: chosen.id })}
          >
            {item.name}
          </button>
        ))
      ) : holders.length > 0 ? (
        holders.map((hero) => (
          <button
            key={hero.id}
            type="button"
            className="bt-secondary"
            data-items-hero={hero.id}
            disabled={!live}
            onClick={() => onAct("pick", { pick: hero.name, heroId: hero.id })}
          >
            {hero.name}
          </button>
        ))
      ) : (
        <p data-items-empty>{ITEMS_EMPTY}</p>
      )}
    </div>
  );
}

function GearDevicePanel({
  gear,
  live,
  onAct,
}: {
  gear: GearView;
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const [fixPick, setFixPick] = useState<FixPick>({ open: false, heroId: "", spaceId: "" });
  if (gear.panel === "split") return <SplitDevicePanel gear={gear} live={live} onAct={onAct} />;
  const send = (actionId: string, args?: Record<string, unknown>) => onAct("gear", actionId, args);
  const stepBack = Boolean(gear.card || gear.firstHero);
  return (
    <section data-gear-panel={gear.panel ?? ""}>
      <h2>See the Story board</h2>
      {gear.panel === "game-board-setup" ? (
        <>
          <ol data-setup-steps="">
            {gear.setupSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <FixPositionControl gear={gear} live={live} pick={fixPick} setPick={setFixPick} />
          {gear.picked ? <p data-picked={gear.picked}>{gear.picked}</p> : null}
        </>
      ) : null}
      {gear.panel === "volume" ? (
        <div className="mt-6 flex flex-col gap-3">
          {([0, 1, 2] as const).map((level) => (
            <button
              key={level}
              type="button"
              className="bt-secondary"
              disabled={!live}
              onClick={() => send("pick", { pick: `Volume ${level}`, volume: level })}
            >
              {`Volume ${level}`}
            </button>
          ))}
          <button
            type="button"
            className="bt-secondary"
            disabled={!live}
            onClick={() => {
              const level =
                gear.picked === "Volume 0"
                  ? 0
                  : gear.picked === "Volume 1"
                    ? 1
                    : gear.picked === "Volume 2"
                      ? 2
                      : undefined;
              send(
                "keep-volume",
                level === undefined ? {} : { pick: gear.picked ?? "", volume: level },
              );
            }}
          >
            Keep
          </button>
          <button
            type="button"
            className="bt-secondary"
            disabled={!live}
            onClick={() => send("try-another")}
          >
            Try another
          </button>
        </div>
      ) : null}
      {gear.panel === "look-up" ? (
        <div className="mt-6 flex flex-col gap-3">
          {gear.cards.map((card, index) => (
            <Fragment key={card.id}>
              {card.group && card.group !== gear.cards[index - 1]?.group ? (
                <h3 data-lookup-group={card.group}>{card.group}</h3>
              ) : null}
              <button
                type="button"
                className="bt-secondary"
                disabled={!live}
                onClick={() => send("pick", { pick: card.id })}
              >
                {card.title}
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
      {gear.panel === "change-who-holds-whom" ? (
        <div className="mt-6 flex flex-col gap-3">
          {gear.party.map((hero) => (
            <button
              key={hero.id}
              type="button"
              className="bt-secondary"
              disabled={!live}
              onClick={() => send("pick", { pick: hero.name, heroId: hero.id })}
            >
              {hero.name}
            </button>
          ))}
        </div>
      ) : null}
      {gear.panel === "items" ? <ItemsDevicePanel gear={gear} live={live} onAct={send} /> : null}
      {gear.panel === "tower" ? (
        gear.picked === "Reconnect" || gear.picked === "Go on without" ? (
          <div className="mt-6 flex flex-col gap-3" data-tower-confirm={gear.picked}>
            <p>Are you sure?</p>
            <button
              type="button"
              className="bt-primary"
              disabled={!live}
              onClick={() => send("done")}
            >
              Yes
            </button>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-3">
            {(["Reconnect", "Go on without"] as const).map((pick) => (
              <button
                key={pick}
                type="button"
                className="bt-secondary"
                data-tower-pick={pick}
                disabled={!live}
                onClick={() => send("pick", { pick })}
              >
                {pick}
              </button>
            ))}
          </div>
        )
      ) : null}
      {stepBack || (gear.panel === "tower" && gear.picked) ? (
        <button
          type="button"
          className="bt-secondary mt-6"
          disabled={!live}
          onClick={() => send("step-back")}
        >
          Back
        </button>
      ) : null}
      {gear.panel === "tower" && gear.picked ? null : (
        <button
          type="button"
          className="bt-primary mt-6"
          disabled={!live}
          onClick={() => {
            // Done carries a pending Fix my position pick first (CU/05 Copy: no extra button).
            const fix = gear.fixPosition;
            if (gear.panel === "game-board-setup" && fixPick.open && fix && !fix.refusal) {
              send("pick", {
                item: "fix-position",
                heroId: fixPick.heroId || fix.groups[0]?.heroId || "",
                pick:
                  fixPick.spaceId ||
                  fix.groups.find((row) => row.heroId === (fixPick.heroId || fix.groups[0]?.heroId))
                    ?.spaceId ||
                  fix.spaces[0]?.id ||
                  "",
              });
            }
            send("done");
          }}
        >
          {gear.panel === "check-the-board" ? "Close" : "Done"}
        </button>
      )}
    </section>
  );
}

const TOWER_LOST_CAPTION = "The tower has gone quiet. The game waits.";
const QUIT_CONFIRM_LINE = "Stop for tonight? The game will be saved.";

/**
 * Continue's piece check on the iPad (C2-11, SCR-011, mockup.html):
 * Steps 1-4, 4a, 6: Done (primary) and Skip (secondary).
 * Step 5 (drums): Turn the drums (primary), then Done and Skip side by side (Done disabled until pressed).
 */
function PieceCheckDevice({
  pieceCheck,
  actions,
  live,
  onAct,
}: {
  pieceCheck: PieceCheckView;
  actions: OfferedAction[];
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const find = (actionId: string) => actions.find((action) => action.actionId === actionId);
  const done = find("confirm");
  const skip = find("skip");
  const turn = find("turn-drums");

  if (pieceCheck.stepId === "drums") {
    return (
      <div className="mt-2" data-piece-check-device="drums">
        <TowerMark />
        <h2 className="bt-title" data-step-instruction="">
          {pieceCheck.title}
        </h2>
        <div className="mt-5 flex flex-col gap-3">
          {turn ? (
            <button
              type="button"
              className="bt-primary"
              data-prompt-id={turn.promptId}
              data-action-id={turn.actionId}
              data-action={turn.actionId}
              disabled={!live || !turn.open}
              onClick={() => onAct(turn.promptId, turn.actionId)}
            >
              {turn.label}
            </button>
          ) : null}
        </div>
        <div className="mt-5 flex gap-3">
          {done ? (
            <button
              type="button"
              className="bt-secondary"
              data-prompt-id={done.promptId}
              data-action-id={done.actionId}
              data-action={done.actionId}
              disabled={!live || !done.open}
              onClick={() => onAct(done.promptId, done.actionId)}
            >
              {done.label}
            </button>
          ) : null}
          {skip ? (
            <button
              type="button"
              className="bt-secondary"
              data-prompt-id={skip.promptId}
              data-action-id={skip.actionId}
              data-action={skip.actionId}
              disabled={!live || !skip.open}
              onClick={() => onAct(skip.promptId, skip.actionId)}
            >
              {skip.label}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2" data-piece-check-device={pieceCheck.stepId}>
      <TowerMark />
      <p className="bt-caption" data-step-instruction="">
        {pieceCheck.line}
      </p>
      <div className="mt-5 flex flex-col gap-3">
        {done ? (
          <button
            type="button"
            className="bt-primary"
            data-prompt-id={done.promptId}
            data-action-id={done.actionId}
            data-action={done.actionId}
            disabled={!live || !done.open}
            onClick={() => onAct(done.promptId, done.actionId)}
          >
            {done.label}
          </button>
        ) : null}
        {skip ? (
          <button
            type="button"
            className="bt-secondary"
            data-prompt-id={skip.promptId}
            data-action-id={skip.actionId}
            data-action={skip.actionId}
            disabled={!live || !skip.open}
            onClick={() => onAct(skip.promptId, skip.actionId)}
          >
            {skip.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A tower lost mid-game (DEC-301, mockup "Paused, tower lost"): Reconnect, Go on without, Quit.
 * Go on without and Quit each ask first; the question is this iPad's, nothing is sent until Yes.
 */
function TowerLostPause({
  view,
  live,
  onAct,
}: {
  view: DeviceView;
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const [asking, setAsking] = useState<"go-on-without" | "quit-story" | null>(null);
  const find = (actionId: string) =>
    drawnActions(view).find((action) => action.actionId === actionId);
  const reconnect = find("reconnect");
  const goWithout = find("go-on-without");
  const quit = find("quit-story");
  const press = (action: OfferedAction | undefined, primary: boolean, label?: string) =>
    action ? (
      <button
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        data-prompt-id={action.promptId}
        data-action-id={action.actionId}
        data-action={action.actionId}
        disabled={!live}
        onClick={() => {
          setAsking(null);
          onAct(action.promptId, action.actionId);
        }}
      >
        {label ?? action.label}
      </button>
    ) : null;
  const ask = (action: OfferedAction | undefined, kind: "go-on-without" | "quit-story") =>
    action ? (
      <button
        type="button"
        className="bt-secondary"
        data-pause-ask={kind}
        disabled={!live}
        onClick={() => setAsking(kind)}
      >
        {action.label}
      </button>
    ) : null;
  const back = (
    <button
      type="button"
      className="bt-secondary"
      data-pause-back=""
      onClick={() => setAsking(null)}
    >
      Back
    </button>
  );
  return (
    <div className="mt-2" data-pause-tower-lost={asking ?? "pause"}>
      <TowerMark />
      {asking === "go-on-without" ? (
        <>
          <h2 className="bt-title" data-pause-title="">
            Go on without
          </h2>
          <p className="bt-caption" data-step-instruction="">
            Are you sure?
          </p>
          <div className="mt-6 flex flex-col gap-3">
            {press(goWithout, true)}
            {back}
          </div>
        </>
      ) : asking === "quit-story" ? (
        <>
          <p className="bt-caption" data-step-instruction="">
            {QUIT_CONFIRM_LINE}
          </p>
          <div className="mt-6 flex flex-col gap-3">
            {view.countToStop && quit ? (
              <button
                type="button"
                className="bt-primary"
                data-count-open=""
                disabled={!live}
                onClick={() => {
                  setAsking(null);
                  onAct(SKULL_COUNT_PROMPT, "open");
                }}
              >
                Count the skulls
              </button>
            ) : (
              press(quit, true, "Leave")
            )}
            {back}
          </div>
        </>
      ) : (
        <>
          <p className="bt-caption" data-step-instruction="">
            {TOWER_LOST_CAPTION}
          </p>
          <div className="mt-6 flex flex-col gap-3">
            {press(reconnect, true)}
            {ask(goWithout, "go-on-without")}
            {ask(quit, "quit-story")}
          </div>
        </>
      )}
    </div>
  );
}

const iconFor = (actionId: string): string => {
  if (actionId === "walk") return "→";
  if (actionId === "enter") return "⌂";
  if (actionId === "leave") return "↩";
  if (actionId === "end-turn") return "■";
  return "";
};

/** The volume step's own buttons: the three volumes, Keep and Try another. */
const isSoundAction = (action: OfferedAction) =>
  action.actionId === "volume-play" ||
  action.actionId === "volume-keep" ||
  action.actionId === "volume-again";

/** The saved game's Continue on Pick story. It sits above the stories, never pinned with Choose. */
const SAVED_CONTINUE_PROMPT = "continue-saved-game";
/** The stats screen's Play again (SCR-019): the iPad shows a game's buttons and its rating there. */
const STATS_PLAY_AGAIN_PROMPT = "stats-play-again";

/**
 * SCR-021 on the iPad, top to bottom: Continue (only while an autosave exists), New game,
 * Tonight's games (each a pressable row, newest first), Done for tonight. A question replaces them.
 */
function SessionButtons({
  view,
  live,
  onAct,
}: {
  view: DeviceView;
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const open = drawnActions(view);
  const find = (actionId: string) => open.find((action) => action.actionId === actionId);
  const button = (action: OfferedAction, primary = false) => (
    <button
      key={`${action.promptId}:${action.actionId}`}
      type="button"
      className={primary ? "bt-primary" : "bt-secondary"}
      data-prompt-id={action.promptId}
      data-action-id={action.actionId}
      data-action={action.actionId}
      disabled={!live}
      onClick={() => onAct(action.promptId, action.actionId)}
    >
      {action.label}
    </button>
  );
  const back = find("back");
  const statsAgain = open.find((action) => action.promptId === STATS_PLAY_AGAIN_PROMPT);
  if (back && statsAgain) {
    const rating = view.settings?.find((setting) => setting.id === "fun-rating");
    return (
      <div className="mt-6 flex flex-col gap-3" data-game-stats="">
        {button(statsAgain, true)}
        {button(back)}
        {rating ? (
          <div className="mt-4 flex flex-col gap-2" data-rating="">
            <p className="bt-label" data-rating-label="">
              {rating.label}
            </p>
            <div className="flex gap-2">
              {rating.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="bt-secondary"
                  data-rating-option={option.id}
                  aria-pressed={option.id === rating.optionId}
                  disabled={!live}
                  onClick={() =>
                    onAct("set-setting", "set", { settingId: rating.id, optionId: option.id })
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }
  if (back) {
    const done = open.find((action) => action.promptId === "session-done-confirm");
    const again = open.find((action) => action.promptId === "session-play-again-confirm");
    const yes = done ?? again ?? find("new-game");
    const kind = done ? "done" : again ? "play-again" : "new-game";
    return (
      <div className="mt-6 flex flex-col gap-3" data-session-confirm={kind}>
        {done ? <h2 className="text-xl font-semibold">Done for tonight</h2> : null}
        {again ? <h2 className="text-xl font-semibold">Play again?</h2> : null}
        {yes ? button(yes, true) : null}
        {button(back)}
      </div>
    );
  }
  const games = open.filter((action) => action.actionId === "open-game");
  const cont = find("continue");
  const fresh = find("new-game");
  const done = find("done-for-tonight");
  return (
    <div className="mt-6 flex flex-col gap-3" data-session-buttons="">
      {cont ? button(cont, true) : null}
      {fresh ? button(fresh) : null}
      <h2 className="bt-session-games-label" data-games-label="">
        Tonight's games
      </h2>
      {games.length === 0 ? <p data-games-empty="">No games yet tonight.</p> : null}
      {games.map((game) => (
        <button
          key={game.promptId}
          type="button"
          className="bt-secondary"
          data-prompt-id={game.promptId}
          data-action-id={game.actionId}
          data-action={game.actionId}
          data-game-row=""
          disabled={!live}
          onClick={() => onAct(game.promptId, game.actionId)}
        >
          {gameRowParts(game.label).title}{" "}
          <span className="bt-quit-mark" data-game-outcome={gameRowParts(game.label).mark}>
            {gameRowParts(game.label).mark}
          </span>
        </button>
      ))}
      {done ? button(done) : null}
    </div>
  );
}

/** "Game 2 lost" → title "Game 2", mark "lost": the host's row label says how the game ended. */
const gameRowParts = (label: string): { title: string; mark: string } => {
  const match = /^(Game \d+) (quit|won|lost)$/.exec(label);
  if (!match?.[1] || !match[2]) {
    // An older host sent no outcome. Show the label as it came rather than guess one.
    return { title: label, mark: "" };
  }
  return { title: match[1], mark: match[2] };
};

const inMenu = (action: OfferedAction) =>
  action.promptId === "menu-quit" || action.promptId === "menu-abandon";

/** A virtue option rides the `record` action under a `virtue-choice--` prompt id (group-turn loop). */
const isVirtueOption = (action: OfferedAction) =>
  action.actionId === "record" && action.promptId.startsWith("virtue-choice--");

/** The pending virtue choice when this iPad holds a hero of the acting group, else null. */
const virtueChoiceFor = (view: DeviceView) => {
  const virtue = view.table?.virtue;
  if (view.screen !== "play" || !virtue?.choice) return null;
  const holds = view.heroes.some((hero) => virtue.heroIds.includes(hero.id));
  return holds ? virtue.choice : null;
};

/** Walk, Enter, and End turn. Leave stays outside this region (DEC-220). */
const MOVE_CONTROLS = new Set(["walk", "enter", "end-turn"]);

/** The count an Enter press answers with (DEC-1003), or null: a ruin or a wild quest asks none. */
const enterCount = (action: OfferedAction): string | null =>
  action.actionId === "enter" ? (action.promptId.split("--")[3] ?? null) : null;
const asksSkulls = (action: OfferedAction): boolean => enterCount(action) !== null;

/** Entering a building: the skulls the table sees there are the press, one button for each count. */
function EnterCounts({
  actions,
  lead,
  live,
  onAct,
}: {
  actions: OfferedAction[];
  lead: ReturnType<typeof leadAt>;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const place = actions[0]?.label.split(",")[0];
  return (
    <fieldset className="mt-3 w-full" data-enter-counts="">
      <legend className="w-full text-center text-lg">
        {place}: how many skulls are here?
        {lead ? (
          <span className="bt-lead-name" data-lead={lead.questId}>
            {lead.name}
          </span>
        ) : null}
      </legend>
      <div className="mt-2 grid grid-cols-4 gap-3">
        {actions.map((action) => (
          <button
            key={action.promptId}
            type="button"
            className="bt-primary"
            data-prompt-id={action.promptId}
            data-action-id={action.actionId}
            data-action={action.actionId}
            aria-label={action.label}
            disabled={!live}
            onClick={() => onAct(action.promptId, action.actionId)}
          >
            {enterCount(action)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** The eight fixed slots, clockwise from the tower-up point (UI-023). Slot ids are data only. */
const COMPASS_SLOTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** Slot centre as a share of the square compass (0-100). */
const SLOT_POINT: Record<(typeof COMPASS_SLOTS)[number], { x: number; y: number }> = {
  N: { x: 50, y: 11 },
  NE: { x: 83, y: 22 },
  E: { x: 89, y: 50 },
  SE: { x: 83, y: 78 },
  S: { x: 50, y: 89 },
  SW: { x: 17, y: 78 },
  W: { x: 11, y: 50 },
  NW: { x: 17, y: 22 },
};

/** What this iPad may still do about the party: how many are missing, or how to change a pick. */
const pickHelp = (left: number, party: number, mine: number): string => {
  if (left > 0) {
    if (party === 1) return "Choose the one hero who plays.";
    return left === 1 ? "1 more hero to choose." : `${left} more heroes to choose.`;
  }
  if (mine === 1) return "The party is ready. Tap another hero to change yours.";
  if (mine > 1) return "The party is ready. Put a hero back to change it.";
  return "The party is ready.";
};

/** One hero's pick button. A button that can do nothing says why instead of only greying out. */
function HeroPick({
  hero,
  live,
  partyFull,
  canSwap,
  onHold,
}: {
  hero: DeviceView["heroes"][number];
  live: boolean;
  partyFull: boolean;
  canSwap: boolean;
  onHold: (heroId: string, action: "take" | "release" | "swap") => void;
}) {
  const yours = hero.claim === "yours";
  const taken = hero.claim === "taken";
  const swap = !yours && !taken && partyFull && canSwap;
  const action = yours ? "release" : swap ? "swap" : "take";
  const label = yours
    ? `Put back ${hero.name}`
    : taken
      ? `${hero.name} is taken`
      : swap
        ? `Switch to ${hero.name}`
        : `Pick ${hero.name}`;
  return (
    <button
      type="button"
      className={taken ? "bt-ghost bt-claim-taken mt-2" : "bt-secondary mt-2"}
      data-hunter={hero.id}
      data-action="take"
      data-hold={action}
      data-claim={hero.claim ?? "open"}
      aria-pressed={yours}
      disabled={!live || taken || (partyFull && !yours && !swap)}
      onClick={() => onHold(hero.id, action)}
    >
      {label}
    </button>
  );
}

/** v2 device UI: text and icon controls. Place stills stay on the Story board. */
export function CoreDeviceScreen({
  live: connected,
  view,
  errorBanner,
  wake,
  onAct,
  onHold,
}: {
  live: boolean;
  view: DeviceView;
  errorBanner?: DeviceErrorBannerModel | null;
  /** This page's keep-awake request (DEC-712), for the Menu's status row. */
  wake?: WakeStatus | undefined;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
  onHold?: (heroId: string, action: "take" | "release" | "swap") => void;
}) {
  // A hint is on the Story board: this iPad keeps its prior screen, every control greyed (CU/09).
  const live = connected && !view.held;
  /** The step "A building fell" was opened on, its day and Done press; null while it is closed. */
  const [fellStep, setFellStep] = useState<string | null>(null);
  if (fellStep !== null && !view.table?.fallenPick) setFellStep(null);
  const volumes = view.actions.filter((action) => action.actionId === "volume-play");
  const keep = view.actions.find((action) => action.actionId === "volume-keep");
  const tryAnother = view.actions.find((action) => action.actionId === "volume-again");
  const soundStep = view.screen === "pick-story" && volumes.length > 0;
  const actions = drawnActions(view).filter((action) => !isSoundAction(action));
  const onSessionScreen = view.screen === "session";
  // The session screen draws its own Back inside the question; Pick story's Continue has its own place.
  const back = onSessionScreen ? undefined : actions.find((action) => action.actionId === "back");
  const savedContinue = onSessionScreen
    ? undefined
    : actions.find((action) => action.promptId === SAVED_CONTINUE_PROMPT);
  const body = actions.filter(
    (action) =>
      action.actionId !== "back" &&
      !inMenu(action) &&
      action.promptId !== SAVED_CONTINUE_PROMPT &&
      !isVirtueOption(action) &&
      !isEventChoice(action) &&
      !isBattleButton(action) &&
      !isTombButton(action) &&
      // The Tower's presses are its own screen's; Enter the Tower, outside it, stays in the list.
      !(towerSceneFor(view) && action.actionId === TOWER_ACTION_ID) &&
      action.actionId !== LAST_CHOICE_ACTION_ID &&
      action.actionId !== "build" &&
      !action.promptId.startsWith("table-done--") &&
      !action.promptId.startsWith("table-seal--") &&
      !isSkullPress(action),
  );
  // The chapter's beats (C3/15): no Next on the card, stamp, close or Reveal; Set the table has Done.
  const beat = view.screen === "play" ? (view.table?.chapterBeat ?? null) : null;
  // The outcome scene (C3/16): no Next; tower mark + progress tick; bottom toolbar stays live.
  const outcome = view.screen === "play" ? (view.table?.outcome ?? null) : null;
  // A virtue that asks (CU/14, EV-03): the acting group's iPads get one button per option, whatever
  // the virtue. Another group's iPad holds none of its heroes, so it draws no list.
  const virtueAsk = virtueChoiceFor(view);
  const eventScene = eventSceneFor(view);
  // The battle (C4/10): the round picker draws its own buttons, and its help is the picker's while
  // this iPad has a choice to make, the board's while a result shows.
  const battleScene = battleSceneFor(view);
  // The Tomb (C4/12): its own presses, and the words and hero lines of the move step aside.
  const tombScene = tombSceneFor(view);
  // The Tower (C5/07) draws its own page, as the Tomb does.
  const towerScene = towerSceneFor(view);
  // The last choice (C5/09) is a page of its own too.
  const lastChoice = lastChoiceFor(view);
  const battleHelp = battleScene ? battleHelpFor(view, battleScene) : null;
  const quit =
    actions.find((action) => action.promptId === "menu-quit") ??
    actions.find((action) => action.actionId === "quit-story");
  const abandon = actions.find((action) => action.promptId === "menu-abandon" && action.open);
  const isPinned = (action: OfferedAction) =>
    action.actionId === "continue" || action.label.trim().toLowerCase() === "cancel";
  const pinned = body.filter(isPinned);
  const acting = view.table?.groups.find((group) => group.heroId === view.table?.actingHeroId);
  const inside = acting?.inside === true;
  const skullActions = view.screen === "play" ? actions.filter(isSkullButton) : [];
  const skullCue = view.screen === "play" ? (view.table?.skullCue ?? null) : null;
  // The Tower's skull ends the last turn (DEC-1004), so its map can stand with no press at all.
  const showMoveMap =
    view.screen === "play" &&
    !inside &&
    (skullCue?.state === "ready" || body.some((action) => MOVE_CONTROLS.has(action.actionId)));
  const inMoveMap = (action: OfferedAction) => showMoveMap && MOVE_CONTROLS.has(action.actionId);
  const mapActions = body.filter(inMoveMap);
  const walks = mapActions.filter((action) => action.actionId === "walk");
  const enterCounts = mapActions.filter(asksSkulls);
  const mapExtras = mapActions.filter(
    (action) => action.actionId !== "walk" && !asksSkulls(action),
  );
  const scrolling = body.filter((action) => !isPinned(action) && !inMoveMap(action));
  // The disconnect pause picks as the Pick screen does (DEC-953); its line is "N of N picked",
  // the tower-lost pause's is not (DEC-301).
  const picking =
    view.screen === "claim-heroes" ||
    (view.screen === "pause" && /^\d+ of \d+ picked$/.test(view.shows));
  const pickMatch = picking ? /^(\d+) of (\d+) picked$/.exec(view.shows) : null;
  const seated = pickMatch ? Number(pickMatch[1]) : 0;
  const party = pickMatch ? Number(pickMatch[2]) : 0;
  const partyFull = pickMatch != null && party > 0 && seated >= party;
  const towerRoll = body.find((action) => action.promptId.startsWith("tower-spin-"));
  const renderAction = (action: OfferedAction) => {
    const icon = action.actionId === "walk" ? "" : iconFor(action.actionId);
    // #1192: a space with a quest on it says which, on the way there and at its door.
    const lead =
      action.actionId === "walk" || action.actionId === "enter"
        ? leadAt(view.table?.leads, action.actionId === "walk" ? action.label : acting?.spaceName)
        : null;
    const connectChoice = body.some(
      (row) => row.actionId === "play-without-tower" || row.actionId === "tower-light-side",
    );
    // The facing question: its answers lead, and lighting the side leads while it has none.
    const answered = body.some((row) => /^tower-facing-(?!light)/.test(row.promptId));
    const primary = connectChoice
      ? action.actionId !== "play-without-tower" &&
        !(action.actionId === "tower-light-side" && answered)
      : action.promptId !== OPENING_SKIP_PROMPT &&
        // With the Tower on the table its roll leads; the TV's own stands beside it, as good.
        !(towerRoll && action.actionId === "spin" && action.promptId !== towerRoll.promptId);
    return (
      <button
        key={`${action.promptId}:${action.actionId}`}
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        data-prompt-id={action.promptId}
        data-action-id={action.actionId}
        data-action={action.actionId}
        data-primary={connectChoice ? (primary ? "true" : "false") : undefined}
        disabled={!live || (picking && action.actionId === "continue" && !partyFull)}
        onClick={() => onAct(action.promptId, action.actionId)}
      >
        {icon ? (
          <span className="bt-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        {action.label}
        {lead ? (
          <span className="bt-lead-name" data-lead={lead.questId}>
            {lead.name}
          </span>
        ) : null}
      </button>
    );
  };
  // The opening plays on the TV by itself (#1186): the iPad sends the eyes there, and can end it.
  const opening =
    view.screen === "play" && body.some((action) => action.promptId === OPENING_SKIP_PROMPT);
  const pickParty = view.screen === "claim-heroes";
  const mine = view.heroes.filter((hero) => hero.claim === "yours").length;
  // The starting-purse step offers Spin first, then Continue (CU/15): either names the step.
  const setupPrompt = view.actions.find(
    (action) =>
      action.promptId.startsWith("continue-setup-") || action.promptId.startsWith("spin-setup-"),
  );
  const setupStep =
    view.screen === "setup" && setupPrompt
      ? setupPrompt.promptId.replace(/^(continue|spin)-setup-/, "")
      : undefined;
  const sessionOver = view.screen === "session-over";
  // A game's stats take its name for the title; the rows are on the Story board.
  const onStats =
    onSessionScreen && view.actions.some((action) => action.promptId === STATS_PLAY_AGAIN_PROMPT);
  // The steps are on the Story board; the iPad shows only its one button (SCR-022).
  const stepsOnBoard = view.screen === "base-board";

  if (view.screen === "splash" || sessionOver) {
    // Nothing to press before the night or after it: the painting, and what the table waits for.
    return (
      <main
        {...screenMark(DEVICE_SCREEN, view.screen, { save: view.nightSave?.status })}
        className="bt-device"
        data-screen={view.screen}
        data-view-seq={view.seq ?? undefined}
        data-acked={view.acked ?? undefined}
      >
        <Standby
          kind={sessionOver ? "farewell" : view.deviceId === "pending" ? "joining" : "waiting-tv"}
          save={view.nightSave}
        >
          {/* @bt-visual-ignore: the error banner is an overlay on any look; it has its own code */}
          {errorBanner ? <DeviceErrorBanner {...errorBanner} /> : null}
        </Standby>
        {/* @bt-visual-ignore: the splash has no controls yet; the bar comes with the night */}
        {sessionOver ? (
          <ChromeBar
            wake={wake}
            live={live}
            onAct={onAct}
            helpScreen="session-over"
            menu={menuContext(view)}
            help={view.help}
            deviceId={view.deviceId}
          />
        ) : null}
      </main>
    );
  }

  if (soundStep) {
    // Pick story opens on the volume step on the connect track (DEC-903). No iPad plays sound.
    return (
      <main
        {...screenMark(DEVICE_SCREEN, "pick-story-sound", { volumes: volumes.length })}
        className="bt-device"
        data-screen={view.screen}
        data-sound-step="levels"
        data-view-seq={view.seq ?? undefined}
        data-acked={view.acked ?? undefined}
      >
        <div className="bt-scroll">
          {/* @bt-visual-ignore: the error banner is an overlay on any look; it has its own code */}
          {errorBanner ? <DeviceErrorBanner {...errorBanner} /> : null}
          <>
            <p className="mt-2 text-lg" data-step-instruction="">
              {VOLUME_LINE}
            </p>
            <div className="mt-6 flex flex-col gap-3">
              {volumes.map((action) => (
                <button
                  key={action.promptId}
                  type="button"
                  className="bt-secondary"
                  data-prompt-id={action.promptId}
                  data-action-id={action.actionId}
                  data-action={action.actionId}
                  disabled={!live}
                  onClick={() => onAct(action.promptId, action.actionId)}
                >
                  {action.label}
                </button>
              ))}
            </div>
            <div className="mt-6 flex gap-3">
              {/* @bt-visual-ignore: Keep and Try another are the host's offered buttons */}
              {keep ? (
                <button
                  type="button"
                  className="bt-primary"
                  data-prompt-id={keep.promptId}
                  data-action-id={keep.actionId}
                  data-action={keep.actionId}
                  disabled={!live || !keep.open}
                  onClick={() => onAct(keep.promptId, keep.actionId)}
                >
                  {keep.label}
                </button>
              ) : null}
              {/* @bt-visual-ignore: Keep and Try another are the host's offered buttons */}
              {tryAnother ? (
                <button
                  type="button"
                  className="bt-secondary"
                  data-prompt-id={tryAnother.promptId}
                  data-action-id={tryAnother.actionId}
                  data-action={tryAnother.actionId}
                  disabled={!live}
                  onClick={() => onAct(tryAnother.promptId, tryAnother.actionId)}
                >
                  {tryAnother.label}
                </button>
              ) : null}
            </div>
          </>
        </div>
        <ChromeBar
          wake={wake}
          live={live}
          back={back}
          quit={quit}
          abandon={abandon}
          countToStop={view.countToStop === true}
          onAct={onAct}
          helpScreen={helpScreenFor(view, eventScene !== null, battleHelp)}
          menu={menuContext(view)}
          help={view.help}
          deviceId={view.deviceId}
        />
      </main>
    );
  }

  // The building menu is the whole screen (UI-043): the move heading, roster and hero lines step aside.
  const inBuilding = view.screen === "play" && Boolean(view.table?.building);
  // An event that offers Fight draws its own head, so the same lines step aside for it (C4/14).
  // While skulls are placed the table can say that a building fell (DEC-1003). The list belongs to
  // the step it was opened on, and closes with the offer, so it never opens by itself later.
  const fallenPick = view.screen === "play" ? (view.table?.fallenPick ?? null) : null;
  const skullStep = `${view.table?.day ?? ""}:${pinned[0]?.promptId ?? ""}`;
  const reportingFall = fallenPick !== null && fellStep === skullStep;
  // The iPad says it only where it has a press for it, or End turn's place to fill.
  const skullLine =
    skullCue?.state === "extra"
      ? SKULL_TOO_MANY
      : skullCue?.state === "ready" && showMoveMap
        ? skullCue.text
        : null;
  const skullNote =
    view.screen === "play" ? (view.table?.skullsNote ?? view.table?.skull?.note ?? null) : null;
  // The last seal break's card is its own head too (C4/13 mockup `#final-seal`).
  const finalSeal = beat?.seal?.heading != null;
  // Set the table draws its own head too (C4/13 mockup `#set-table-seal`).
  const setTable = Boolean(beat?.table);
  // A battle's picker draws its own head too (C4/10 mockup `#choice`).
  const ownHead =
    inBuilding ||
    tombScene !== null ||
    towerScene !== null ||
    lastChoice !== null ||
    battleScene !== null ||
    isFightEvent(view) ||
    reportingFall ||
    view.screen === "skull-count" ||
    setTable ||
    finalSeal;
  const panel = ownsPanel(view);
  const towerLostPause =
    view.screen === "pause" && actions.some((action) => action.actionId === "reconnect");

  const skullCount = view.screen === "skull-count" ? (view.skullCount ?? null) : null;
  const pieceCheck = view.screen === "piece-check" ? (view.pieceCheck ?? null) : null;
  // Diagnostic only (#867): which part of the screen is on show, in the order the body picks it.
  const part = panel
    ? "gear-panel"
    : towerLostPause
      ? "tower-lost"
      : outcome
        ? "outcome"
        : skullCount
          ? "skull-count"
          : pieceCheck
            ? "piece-check"
            : beat
              ? beat.table
                ? "set-the-table"
                : "chapter-beat"
              : "steps";

  return (
    <main
      {...screenMark(DEVICE_SCREEN, view.screen, {
        part,
        heroes: view.heroes.length,
        held: view.held === true,
        setupStep,
      })}
      className="bt-device"
      data-screen={view.screen}
      data-view-seq={view.seq ?? undefined}
      data-acked={view.acked ?? undefined}
      data-setup-step={setupStep}
      data-piece-check-step={pieceCheck?.stepId ?? undefined}
      data-piece-check-number={pieceCheck?.stepNumber ?? undefined}
      data-chapter-stage={beat?.stage ?? undefined}
      data-outcome-stage={outcome?.stage ?? undefined}
      data-outcome-scene={outcome?.sceneId ?? undefined}
      data-paused={view.gear?.paused ? "true" : "false"}
      data-volume={view.gear?.volume ?? undefined}
    >
      <div className="bt-scroll">
        <div
          className="bt-kicker"
          data-step-context
          hidden={ownHead || Boolean(outcome) || view.screen === "game-settings"}
        >
          {STEP_CONTEXT[view.screen] ?? view.screen}
        </div>
        <h1
          className="text-2xl font-semibold text-[var(--bt-accent)]"
          hidden={ownHead || Boolean(outcome)}
        >
          {onStats
            ? view.shows
            : opening
              ? "The story begins"
              : view.chance
                ? view.chance.title
                : (SCREEN_TITLE[view.screen] ?? view.screen)}
        </h1>
        {/* @bt-visual-ignore: the error banner is an overlay on any look; it has its own code */}
        {errorBanner ? <DeviceErrorBanner {...errorBanner} /> : null}
        {/* @bt-visual-ignore: the screen's part (gear panel, outcome, beat) is `part` in meta */}
        {panel ? (
          <GearDevicePanel gear={panel} live={live} onAct={onAct} />
        ) : towerLostPause ? (
          <TowerLostPause view={view} live={live} onAct={onAct} />
        ) : outcome ? (
          <section
            className="mt-12 flex flex-col items-center justify-center gap-4 text-center"
            data-outcome-scene={outcome.sceneId}
            data-outcome-stage={outcome.stage}
            data-outcome={outcome.outcome}
          >
            <div className="flex justify-center">
              {outcome.stage === "drawn" || outcome.lead ? <FightTowerMark /> : <TowerMark />}
            </div>
            {outcome.stage === "drawn" || outcome.lead ? (
              <div data-fight-heading="">
                <h2 className="bt-title" data-fight-title="" data-see-board="">
                  {VOTE_COPY.seeBoard}
                </h2>
              </div>
            ) : null}
            <div
              className="flex items-center justify-center gap-2 text-[var(--bt-muted)]"
              data-outcome-tick=""
            >
              <span aria-hidden="true" className="inline-flex items-center gap-2">
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: "50%",
                    background: "#c9a85a",
                    display: "inline-block",
                  }}
                />
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: "50%",
                    background: (outcome.dots ?? 1) >= 2 ? "#c9a85a" : "none",
                    border: "2px solid #c9a85a",
                    display: "inline-block",
                  }}
                />
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: "50%",
                    background: (outcome.dots ?? 1) >= 3 ? "#c9a85a" : "none",
                    border: "2px solid #c9a85a",
                    display: "inline-block",
                  }}
                />
              </span>
              <span data-tick-auto="">{outcome.tick}</span>
            </div>
          </section>
        ) : skullCount ? (
          <SkullCount count={skullCount} live={live} onAct={onAct} />
        ) : pieceCheck ? (
          <PieceCheckDevice
            pieceCheck={pieceCheck}
            actions={view.actions}
            live={live}
            onAct={onAct}
          />
        ) : beat ? (
          beat.seal?.heading ? (
            // A game's last seal break (C4/08 EV-07): the tower, one line, and Continue below.
            <section
              className="mt-12 flex flex-col items-center gap-4 text-center"
              data-chapter-beat={beat.stage}
              data-chapter={beat.chapter}
            >
              <div className="flex justify-center">
                <TowerMark />
              </div>
              <h1 className="text-2xl font-semibold" data-seal-heading="">
                {beat.seal.heading}
              </h1>
            </section>
          ) : beat.table ? (
            <SetTheTableDevice
              table={beat.table}
              live={live}
              offered={view.actions.some(
                (action) => action.promptId === beat.table?.promptId && action.open,
              )}
              onAct={onAct}
            />
          ) : (
            <section className="mt-4" data-chapter-beat={beat.stage} data-chapter={beat.chapter}>
              <p className="bt-label" data-chapter-label="">
                {beat.label}
              </p>
              {beat.seal ? (
                <>
                  <h2 className="text-xl font-semibold" data-seal-name="">
                    {beat.seal.name}
                  </h2>
                  {beat.seal.boon ? (
                    <p className="mt-2 text-lg" data-seal-boon="">
                      {beat.seal.boon}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  {beat.name ? (
                    <h2 className="text-xl font-semibold" data-chapter-name="">
                      {beat.name}
                    </h2>
                  ) : null}
                  {beat.stamp ? <p data-chapter-stamp="">{beat.stamp}</p> : null}
                  {beat.close ? (
                    <p className="mt-2 text-lg" data-chapter-close="">
                      {beat.close}
                    </p>
                  ) : beat.goal ? (
                    <p className="mt-2 text-lg" data-chapter-goal="">
                      {beat.goal}
                    </p>
                  ) : null}
                </>
              )}
              {beat.tick ? (
                <p className="mt-4 text-[var(--bt-muted)]" data-tick-auto="">
                  {beat.tick}
                </p>
              ) : null}
            </section>
          )
        ) : fallenPick && reportingFall ? (
          <FallenPicker
            pick={fallenPick}
            live={live}
            onAct={onAct}
            onClose={() => setFellStep(null)}
          />
        ) : onSessionScreen ? (
          <>
            <p
              className={onStats ? "sr-only" : "mt-2 whitespace-pre-line text-lg"}
              data-step-instruction=""
            >
              {view.shows}
            </p>
            <SessionButtons view={view} live={live} onAct={onAct} />
          </>
        ) : (
          <>
            <p
              className={
                stepsOnBoard || ownHead || view.screen === "game-settings"
                  ? "sr-only"
                  : "mt-2 text-lg"
              }
              data-step-instruction=""
              data-day={view.table?.day}
              data-moves={view.table?.movesLeft ?? undefined}
              data-roll={view.table?.moveRoll ?? undefined}
              data-modifier={view.table?.modifier}
              data-acting-hero={view.table?.actingHeroId ?? undefined}
              data-space={acting?.spaceId}
              data-space-name={acting?.spaceName}
              data-building={acting?.building ?? ""}
              data-inside={acting?.inside ? "true" : "false"}
              data-pick-status={picking ? view.shows : undefined}
              data-opening={opening ? "true" : undefined}
              data-purse={view.chance ? purseState(view.chance) : undefined}
            >
              {opening
                ? "Look up. The story is on the TV."
                : view.chance
                  ? purseLine(view.chance)
                  : view.shows}
            </p>
            {skullNote ? (
              <p className="mt-2 text-lg" data-day-step="skull">
                {skullNote}
              </p>
            ) : null}
            {pickParty ? (
              <p className="mt-2 text-[var(--bt-muted)]" data-pick-help="">
                {pickHelp(party - seated, party, mine)}
              </p>
            ) : null}
            {savedContinue ? (
              <div className="mt-4 flex flex-col gap-3">
                <button
                  type="button"
                  className="bt-secondary"
                  data-prompt-id={savedContinue.promptId}
                  data-action-id={savedContinue.actionId}
                  data-action={savedContinue.actionId}
                  data-saved-continue=""
                  disabled={!live}
                  onClick={() => onAct(savedContinue.promptId, savedContinue.actionId)}
                >
                  {savedContinue.label}
                </button>
              </div>
            ) : null}
            {/* @bt-visual-ignore: the settings are the "game-settings" look */}
            {view.screen === "game-settings" && view.settings ? (
              <SettingsPicker view={view} live={live} onAct={onAct} />
            ) : null}
            {acting?.fallen && showMoveMap ? <FallenNote building={acting.building} /> : null}
            {view.table ? (
              <ul className="mt-4" data-roster hidden={ownHead}>
                {view.table.groups.map((group) => (
                  <li
                    key={group.heroId}
                    data-hero-place={group.heroId}
                    data-kingdom={group.kingdomLabel}
                    data-space-name={group.spaceName}
                    data-alone={group.alone ? "true" : "false"}
                  >
                    {group.heroName} · {group.kingdomLabel} · {group.spaceName}
                    {group.alone ? " · alone" : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            {view.heroes.map((hero) => (
              <section
                key={hero.id}
                className="mt-4"
                data-hero-panel={hero.id}
                hidden={ownHead || view.chance?.rolling === true}
              >
                <h2 className="text-lg font-medium">{hero.name}</h2>
                {picking ? (
                  <p className="text-[var(--bt-muted)]" data-claim-state={hero.claim ?? "open"}>
                    {hero.claim === "yours"
                      ? "this iPad"
                      : hero.claim === "taken"
                        ? "another iPad"
                        : "unclaimed"}
                  </p>
                ) : null}
                {hero.lines.map((line) => (
                  <p key={line.id} className="text-[var(--bt-muted)]" data-private-line={line.id}>
                    {line.text}
                  </p>
                ))}
                {onHold && picking ? (
                  <HeroPick
                    hero={hero}
                    live={live}
                    partyFull={partyFull}
                    // With one hero here and the party full, another hero takes its place.
                    canSwap={pickParty && mine === 1}
                    onHold={onHold}
                  />
                ) : null}
              </section>
            ))}
            {view.screen === "play" && view.table?.building ? (
              <PlaceMenu
                building={view.table.building}
                lead={leadAt(view.table.leads, acting?.spaceName)?.name}
                heldHeroIds={view.heroes.map((hero) => hero.id)}
                live={live}
                offered={view.actions.some(
                  (a) => (a.actionId === "build" || a.actionId === "leave") && a.open,
                )}
                onAct={onAct}
              />
            ) : null}
            {eventScene ? (
              <EventChoices view={view} scene={eventScene} live={live} onAct={onAct} />
            ) : null}
            {tombScene ? (
              <TombPicker view={view} tomb={tombScene} live={live} onAct={onAct} />
            ) : null}
            {towerScene ? (
              <TowerPicker view={view} tower={towerScene} live={live} onAct={onAct} />
            ) : null}
            {lastChoice ? <Vote view={view} choice={lastChoice} live={live} onAct={onAct} /> : null}
            {battleScene && showsRewardTaker(battleScene) ? (
              <RewardTaker view={view} scene={battleScene} live={live} onAct={onAct} />
            ) : battleScene ? (
              <RoundPicker view={view} scene={battleScene} live={live} onAct={onAct} />
            ) : null}
            {battleScene && showsBattleEnd(battleScene) && !showsRewardTaker(battleScene) ? (
              <EndTick />
            ) : null}
            {virtueAsk ? (
              <section className="mt-4" data-virtue-choice={virtueAsk.virtueId}>
                <h2 className="text-lg font-medium" data-virtue-prompt="">
                  {virtueAsk.prompt}
                </h2>
                <div className="mt-3 flex flex-col gap-3">
                  {virtueAsk.options.map((option) => {
                    const action = view.actions.find(
                      (row) => row.promptId === option.promptId && row.open,
                    );
                    return (
                      <button
                        key={option.promptId}
                        type="button"
                        className="bt-secondary"
                        data-prompt-id={option.promptId}
                        data-action-id="record"
                        data-action="record"
                        data-virtue-option=""
                        disabled={!live || !option.enabled || !action}
                        onClick={() => onAct(option.promptId, "record")}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
            {showMoveMap ? (
              <section className="bt-move-map" data-move-map aria-label="Move">
                <p className="bt-tower-up" data-tower-up>
                  <span aria-hidden="true">▲</span> The Tower
                </p>
                <div className="bt-compass">
                  <svg
                    className="bt-compass-svg"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <circle cx="50" cy="50" r="38" />
                    <circle cx="50" cy="50" r="17" />
                    {COMPASS_SLOTS.map((slot) => (
                      <line
                        key={slot}
                        x1="50"
                        y1="50"
                        x2={SLOT_POINT[slot].x}
                        y2={SLOT_POINT[slot].y}
                      />
                    ))}
                  </svg>
                  <div className="bt-compass-you" data-you>
                    <span className="bt-compass-name">{acting?.spaceName}</span>
                    <span className="bt-compass-badge">YOU</span>
                  </div>
                  {COMPASS_SLOTS.map((slot) => {
                    const walk = walks.find((action) => action.slot === slot);
                    return (
                      <div
                        key={slot}
                        className="bt-compass-slot"
                        data-slot={slot}
                        style={{ left: `${SLOT_POINT[slot].x}%`, top: `${SLOT_POINT[slot].y}%` }}
                      >
                        {walk ? renderAction(walk) : null}
                      </div>
                    );
                  })}
                </div>
                {view.table?.movesLeft != null ? (
                  <p className="bt-moves-left" data-moves-left>
                    Moves left: {view.table.movesLeft}
                  </p>
                ) : null}
                {enterCounts.length > 0 ? (
                  <EnterCounts
                    actions={enterCounts}
                    lead={leadAt(view.table?.leads, acting?.spaceName)}
                    live={live}
                    onAct={onAct}
                  />
                ) : null}
                {mapExtras.map(renderAction)}
              </section>
            ) : null}
            {view.screen === "pick-story" && view.doors && view.doors.length > 1 ? (
              <StoryNav doors={view.doors} live={live} onAct={onAct} />
            ) : null}
            {scrolling.length > 0 ? (
              <div className="mt-6 flex flex-col gap-3">{scrolling.map(renderAction)}</div>
            ) : null}
            <SkullPresses
              actions={skullActions}
              line={skullLine}
              fell={fallenPick !== null}
              live={live}
              onAct={onAct}
              onFell={() => setFellStep(skullStep)}
            />
          </>
        )}
      </div>
      {/* @bt-visual-ignore: the pinned buttons follow the screen's part, `part` in meta */}
      {panel || outcome || onSessionScreen || reportingFall || pinned.length === 0 ? null : (
        <div className="bt-pinned flex flex-col gap-3">{pinned.map(renderAction)}</div>
      )}
      <ChromeBar
        wake={wake}
        live={live}
        back={back}
        quit={quit}
        abandon={abandon}
        countToStop={view.countToStop === true}
        onAct={onAct}
        helpScreen={helpScreenFor(view, eventScene !== null, battleHelp)}
        menu={menuContext(view)}
        help={view.help}
        deviceId={view.deviceId}
      />
    </main>
  );
}
