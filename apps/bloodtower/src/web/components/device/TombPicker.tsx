"use client";

import type { DeviceView, TombScene } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { TOMB_COPY } from "../board/TombBoard.tsx";
import { FightHeading } from "./TowerMark.tsx";

type Offered = DeviceView["actions"][number];

/** Visual testing (#867): what the Tomb looks like on an iPad. A battle draws its own picker. */
export const TOMB_PICKER_VISUAL_STATES = [
  "see-board",
  "see-board-auto",
  "pit",
  "signet",
  "exit",
  "corridors",
  "threshold",
] as const;
export const TOMB_PICKER_SCREEN = defineScreen({
  screen: "c4.12-tomb-picker",
  role: "device",
  variants: TOMB_PICKER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/TombPicker.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html",
});

/** Every Tomb button rides the one action id: the prompt id says which. */
export const TOMB_ACTION_ID = "tomb";

export const isTombButton = (action: Offered): boolean => action.actionId === TOMB_ACTION_ID;

/** The Tomb on the iPad, when this iPad is playing and a group is in one. */
export const tombSceneFor = (view: DeviceView): TombScene | null =>
  view.screen === "play" ? (view.table?.tomb ?? null) : null;

const holdsOne = (view: DeviceView, tomb: TombScene): boolean =>
  view.heroes.some((hero) => tomb.heroIds.includes(hero.id));

/**
 * DEC-591 on the acting group's iPad: three corridor cards with Listen, Bold and On guard, and
 * Leave; the Pit's and the Signet's one-hero pick. A battle brings its own buttons (C4/10).
 * The buttons are the host's offered actions, so a press the host did not offer cannot be sent.
 */
export function TombPicker({
  view,
  tomb,
  live,
  onAct,
}: {
  view: DeviceView;
  tomb: TombScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = holdsOne(view, tomb);
  const meta = { view: tomb.view, holdsOne: mine, heroes: view.heroes.length };
  const press = (promptId: string | null, label: string, kind: string, primary = false) => {
    const action = view.actions.find((row) => row.promptId === promptId);
    if (!action) return null;
    return (
      <button
        key={kind}
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        data-tomb-press={kind}
        data-prompt-id={action.promptId}
        data-action-id={action.actionId}
        data-action={action.actionId}
        disabled={!live || !action.open}
        onClick={() => onAct(action.promptId, action.actionId)}
      >
        {label}
      </button>
    );
  };
  /** The head the fight screens share: the screen's name, the tower, the title (mockup, EV-05). */
  const head = (title: string, label: string = TOMB_COPY.label) => (
    <FightHeading label={label}>
      <h2 className="bt-title" data-fight-title="" data-tomb-title="">
        {title}
      </h2>
    </FightHeading>
  );
  const seeBoard = (auto: boolean) => (
    <section
      {...screenMark(TOMB_PICKER_SCREEN, auto ? "see-board-auto" : "see-board", meta)}
      className="bt-tomb-picker"
      data-tomb-picker="board"
    >
      <FightHeading label={auto ? "" : TOMB_COPY.label}>
        <h2 className="bt-title" data-fight-title="" data-see-board="">
          {TOMB_COPY.seeBoard}
        </h2>
      </FightHeading>
      {auto ? (
        <p className="text-center" data-tick-auto="">
          {TOMB_COPY.auto}
        </p>
      ) : null}
    </section>
  );

  // The battle's picker draws itself; between its states this one stays out of the way.
  if (tomb.view === "battle") return null;
  if (!mine) return seeBoard(false);

  if (tomb.view === "trap") {
    const victims = tomb.trap?.victims ?? [];
    if (victims.length === 0) return seeBoard(true);
    return (
      <section
        {...screenMark(TOMB_PICKER_SCREEN, "pit", meta)}
        className="bt-tomb-picker"
        data-tomb-picker="pit"
      >
        {head(TOMB_COPY.pitTitle, TOMB_COPY.trapLabel)}
        <p className="text-center" data-tomb-pit-line="">
          {TOMB_COPY.trapLine.pit}
        </p>
        {victims.map((pick) => press(pick.promptId, pick.name, `victim-${pick.heroId}`))}
      </section>
    );
  }
  if (tomb.view === "signet") {
    return (
      <section
        {...screenMark(TOMB_PICKER_SCREEN, "signet", meta)}
        className="bt-tomb-picker"
        data-tomb-picker="signet"
      >
        {head(TOMB_COPY.signetTitle)}
        {tomb.signet?.picks.map((pick) => press(pick.promptId, pick.name, `signet-${pick.heroId}`))}
      </section>
    );
  }
  if (tomb.view === "exit") {
    return (
      <section
        {...screenMark(TOMB_PICKER_SCREEN, "exit", meta)}
        className="bt-tomb-picker"
        data-tomb-picker="exit"
      >
        {head(TOMB_COPY.exitTitle)}
        {press(tomb.leave, TOMB_COPY.leave, "leave", true)}
      </section>
    );
  }
  // At the guardian's door only that corridor is asked about (DEC-620).
  const threshold = tomb.view === "threshold";
  const cards = threshold ? tomb.corridors.filter((corridor) => corridor.open) : tomb.corridors;
  return (
    <section
      {...screenMark(TOMB_PICKER_SCREEN, tomb.view, meta)}
      className="bt-tomb-picker"
      data-tomb-picker={tomb.view}
    >
      {head(TOMB_COPY.chooseWay)}
      {/* @bt-visual-ignore: the listen line is optional copy after a listen; "heard" is in meta */}
      {tomb.heard ? (
        <p className="text-center" data-tomb-listen-line="">
          {TOMB_COPY.listenLine}
        </p>
      ) : null}
      <ul className="bt-tomb-notes" data-tomb-notes="">
        {/* @bt-visual-ignore: a note per kind of press on offer; the cards show the same presses */}
        {cards.some((corridor) => corridor.listen) ? <li>{TOMB_COPY.listenNote}</li> : null}
        {/* @bt-visual-ignore: as above, for Bold */}
        {cards.some((corridor) => corridor.bold && (threshold || !corridor.listened)) ? (
          <li>{TOMB_COPY.boldNote}</li>
        ) : null}
        {/* @bt-visual-ignore: as above, for On guard */}
        {cards.some((corridor) => corridor.guard) ? <li>{TOMB_COPY.guardNote}</li> : null}
      </ul>
      {cards.map((corridor) => {
        const name = TOMB_COPY.direction[corridor.direction];
        if (!corridor.open) {
          return (
            <div
              key={corridor.direction}
              className="bt-tomb-wall"
              data-corridor={corridor.direction}
              data-open="false"
            >
              <p className="bt-tomb-wall__side">{name}</p>
              <p className="bt-tomb-wall__word" data-tomb-wall="">
                {TOMB_COPY.wall}
              </p>
            </div>
          );
        }
        return (
          <div
            key={corridor.direction}
            className="bt-tomb-card"
            data-corridor={corridor.direction}
            data-open="true"
          >
            <p className="bt-label">{name}</p>
            <div className="bt-tomb-card__presses">
              {press(corridor.listen, TOMB_COPY.listen, "listen")}
              {corridor.listened && !threshold ? (
                <button type="button" className="bt-secondary" disabled data-tomb-struck="">
                  <s>{TOMB_COPY.bold}</s>
                </button>
              ) : (
                press(corridor.bold, TOMB_COPY.bold, "bold")
              )}
              {press(corridor.guard, TOMB_COPY.guard, "guard")}
            </div>
          </div>
        );
      })}
      {/* @bt-visual-ignore: Leave shows once a room can be left; the same look otherwise */}
      {tomb.leave ? (
        <div className="bt-tomb-leave">
          {press(tomb.leave, TOMB_COPY.leave, "leave")}
          <p className="bt-fight-note">{TOMB_COPY.leaveNote}</p>
        </div>
      ) : null}
    </section>
  );
}
