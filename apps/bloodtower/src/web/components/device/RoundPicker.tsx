"use client";

import type { BattleScene, DeviceView } from "bloodtower-protocols";
import { type ReactNode, useEffect, useState } from "react";
import { BATTLE_TICK_COPY, isEndBeat } from "../../lib/battleEnd.ts";
import { REWARD_HELP_SCREEN, showsBattleEnd } from "./RewardTaker.tsx";
import { FightTowerMark } from "./TowerMark.tsx";

/** How long a newly asked hero's buttons hold, so a double tap cannot pick for them. */
const PICK_GUARD_MS = 500;

type Offered = DeviceView["actions"][number];
type BattleHeroView = BattleScene["heroes"][number];

/** Copy table, C4/10 (Loremaster 2026-11-12; rows 29 and 30 filled 2026-11-15). Braces are filled in. */
export const ROUND_COPY = {
  round: (n: number) => `Round ${n}`,
  warden: "The Warden",
  prompt: "Fight or Retreat?",
  fight: "Fight",
  retreat: "Retreat",
  attack: "Attack",
  cast: "Cast a spell",
  advantage: "Spend an Advantage",
  potion: "Drink a potion",
  guard: "Guard",
  changePick: "Change pick",
  /** #1192: why an action is shut, under its name. */
  why: {
    cast: "No spells",
    castSpent: "Spells spent",
    advantage: "Nothing to spend",
    potion: "No potions",
    guard: "Needs the Guard virtue",
  },
  back: "Back",
  summary: (hero: string, action: string) => `${hero}: ${action}`,
  /** #1190: the stakes over the choice, and what each way costs (DEC-703, DEC-313). */
  stakes: (foe: string, left: number) => `${foe}: strength ${left}`,
  heroStakes: (hero: string, hp: number, max: number) => `${hero}: ${hp} of ${max} hit points`,
  fightNote: "Win the round to cut its strength. Lose it and the foe hits back.",
  retreatNote: "The foe strikes once more as you go, and may be stronger when you meet again.",
  sittingOut: "You are sitting out this battle. Watch the board.",
  groupChoseRetreat: "The group chose Retreat.",
  seeBoard: "See the Story board.",
  pickFor: (hero: string) => `Pick for ${hero}`,
  pickForNote: "Sets Guard, or a normal attack if they cannot Guard.",
  // DEC-680: `ipad.cover.prompt` (packs/base/COPY-battle-and-quest.md).
  coverPrompt: (hero: string) => `Does ${hero} cover the retreat?`,
  // C4/10 mockup `#spend` (DEC-461): the Spend list's row, its button and the round total.
  spend: "Spend",
  spendWild: (wild: number) => `+${wild} Wild this round`,
  roundTotal: "Round total",
  total: (fight: number, wild: number) => `${fight} + ${wild} Wild`,
} as const;

/** Every battle button rides the one action id (C4/10): the prompt id says which. */
export const BATTLE_ACTION_ID = "battle";

export const isBattleButton = (action: Offered): boolean => action.actionId === BATTLE_ACTION_ID;

/** The battle on the iPad, when this iPad is playing and a battle runs. */
export const battleSceneFor = (view: DeviceView): BattleScene | null =>
  view.screen === "play" ? (view.table?.battle ?? null) : null;

/** The iPad holds this hero of the battle (DEC-019: only a holder answers for them). */
const heldHeroes = (view: DeviceView, scene: BattleScene): BattleHeroView[] =>
  scene.heroes.filter((hero) => view.heroes.some((held) => held.id === hero.heroId));

/** True when this iPad shows the round picker's own states, not the beat's "See the Story board." */
export const showsRoundPicker = (view: DeviceView, scene: BattleScene): boolean =>
  scene.beat === null && scene.stage !== "closed" && heldHeroes(view, scene).length > 0;

/** C5/08: the help sheet of every state of The Warden's battle (Copy `help.boss-screen`). */
export const BOSS_HELP_SCREEN = "boss-screen";

/**
 * The help sheet of the battle on this iPad: C4/11's for its close, The Warden's own for every other
 * state of his battle (C5/08), else the picker's while this iPad has a choice, the board's after.
 */
export const battleHelpFor = (view: DeviceView, scene: BattleScene): string =>
  showsBattleEnd(scene)
    ? REWARD_HELP_SCREEN
    : scene.foe.boss
      ? BOSS_HELP_SCREEN
      : showsRoundPicker(view, scene)
        ? "round-picker"
        : "battle-board";

const find = (view: DeviceView, suffix: string): Offered | undefined =>
  view.actions.find((action) => isBattleButton(action) && action.promptId.endsWith(suffix));

/**
 * UI-027 on the iPad (C4/10). Step 1, the group: Fight or Retreat, the first press from any present
 * iPad decides. Step 2, each hero this iPad holds: Attack, Cast a spell, Spend an Advantage, Drink a
 * potion, Guard, all at once with the other iPads (Q-C4-16), and Change pick until the last hero has
 * picked (Q-C4-18). A hero sat out at 0 has no buttons. PT-20: after the silent seat's seconds, "Pick for
 * <hero>" for a hero who has not picked, on every other iPad of the group, round pick only.
 * The buttons are the host's offered actions, so a press the host did not offer cannot be sent.
 */
export function RoundPicker({
  view,
  scene,
  live,
  onAct,
}: {
  view: DeviceView;
  scene: BattleScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const [casting, setCasting] = useState<string | null>(null);
  /** The hero whose Spend list is open. */
  const [spending, setSpending] = useState<string | null>(null);
  const mine = heldHeroes(view, scene);
  const current = mine.find((hero) => !hero.out && !hero.picked);
  // #673: the next hero's buttons take the place of the last one's, so they hold for a moment and
  // a second tap meant for the hero before picks nobody.
  const asked = current?.heroId ?? null;
  const [armedFor, setArmedFor] = useState(asked);
  useEffect(() => {
    if (armedFor === asked) return;
    const timer = setTimeout(() => setArmedFor(asked), PICK_GUARD_MS);
    return () => clearTimeout(timer);
  }, [armedFor, asked]);
  const ready = live && armedFor === asked;
  // The total is the spender's to see (DEC-410, DEC-461); the board shows it to the table.
  const total = mine.some((hero) => scene.spendTotal?.heroIds.includes(hero.heroId))
    ? scene.spendTotal
    : undefined;
  const press = (action: Offered, primary = false, enabled = live) => (
    <button
      key={action.promptId}
      type="button"
      className={primary ? "bt-primary" : "bt-secondary"}
      data-prompt-id={action.promptId}
      data-action-id={action.actionId}
      data-action={action.actionId}
      disabled={!enabled || !action.open}
      onClick={() => onAct(action.promptId, action.actionId)}
    >
      {action.label}
    </button>
  );
  const dead = (label: string, key: string, why?: string) => (
    <button key={key} type="button" className="bt-secondary" disabled data-battle-disabled={key}>
      {label}
      {why ? (
        <span className="bt-why" data-battle-why="">
          {why}
        </span>
      ) : null}
    </button>
  );

  /**
   * The head the mockups draw: the round, the tower, then the state's title. `See the Story board.`
   * over a result has no round: the mockups' label is empty there.
   */
  const head = (round: number | null, title?: ReactNode) => (
    <div className="flex flex-col items-center gap-2 text-center" data-fight-heading="">
      {round === null ? (
        <p className="bt-label" data-fight-label="" aria-hidden="true" />
      ) : scene.foe.boss ? (
        // C5/08 Copy `ipad.warden`: his battle is headed with his name, not the round.
        <p className="bt-label" data-fight-label="">
          {ROUND_COPY.warden}
        </p>
      ) : (
        <p className="bt-label" data-round-label="" data-fight-label="">
          {ROUND_COPY.round(round)}
        </p>
      )}
      <FightTowerMark />
      {title}
    </div>
  );
  const seeBoard = (
    <h2 className="bt-title" data-fight-title="" data-see-board="">
      {ROUND_COPY.seeBoard}
    </h2>
  );
  const board = (
    <section className="bt-round-picker" data-round-picker="board">
      {head(Math.max(1, scene.round), seeBoard)}
    </section>
  );

  if (scene.beat !== null || scene.stage === "closed") {
    // A result shows on the board and moves on by itself: no choice to make (Copy `ipad.see-board`).
    // EV-05: an iPad whose press lost the race sees both buttons off and who won.
    const retreated = scene.choice === "retreat" && mine.length > 0;
    // A result moves on by itself and says so (mockup `#round-won`); a C4/11 close has its own tick.
    const movesOn = !retreated && scene.beat !== null && !isEndBeat(scene.beat.kind);
    return (
      <section className="bt-round-picker" data-round-picker="beat">
        {head(movesOn ? null : Math.max(1, scene.beat?.round ?? scene.round), seeBoard)}
        {movesOn ? (
          <div className="bt-round-tick">
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" className="bt-round-tick__next" />
            <span data-battle-tick="">{BATTLE_TICK_COPY}</span>
          </div>
        ) : null}
        {retreated ? (
          <>
            {dead(ROUND_COPY.fight, "fight")}
            {dead(ROUND_COPY.retreat, "retreat")}
            <p data-group-chose="retreat">{ROUND_COPY.groupChoseRetreat}</p>
          </>
        ) : null}
      </section>
    );
  }
  if (mine.length === 0) return board;

  const pickFor = scene.pickFor.filter((offer) =>
    offer.shownTo.some((heroId) => mine.some((hero) => hero.heroId === heroId)),
  );
  const pickForButtons =
    pickFor.length > 0 ? (
      <div className="bt-round-pickfor" data-pick-for-list="">
        {pickFor.map((offer) => {
          const action = view.actions.find((row) => row.promptId === offer.promptId);
          return (
            <div key={offer.promptId}>
              <button
                type="button"
                className="bt-primary"
                data-pick-for={offer.heroId}
                data-prompt-id={offer.promptId}
                data-action-id={BATTLE_ACTION_ID}
                data-action={BATTLE_ACTION_ID}
                disabled={!live || !action?.open}
                onClick={() => onAct(offer.promptId, BATTLE_ACTION_ID)}
              >
                {ROUND_COPY.pickFor(offer.name)}
              </button>
              <p data-pick-note="">{ROUND_COPY.pickForNote}</p>
            </div>
          );
        })}
      </div>
    ) : null;

  if (scene.stage === "retreat-guard") {
    // DEC-680, UI-027: the guard is asked, on their own iPad, before the retreat result.
    const guard = scene.heroes.find((hero) => hero.heroId === scene.guard);
    if (!guard || !mine.some((hero) => hero.heroId === guard.heroId)) return board;
    const yes = find(view, "--yes");
    const no = find(view, "--no");
    return (
      <section className="bt-round-picker" data-round-picker="retreat-guard">
        {head(
          Math.max(1, scene.round),
          <h2
            className="bt-title"
            data-fight-title=""
            data-round-prompt=""
            data-retreat-guard={guard.heroId}
          >
            {ROUND_COPY.coverPrompt(guard.name)}
          </h2>,
        )}
        {yes ? press(yes, true) : null}
        {no ? press(no) : null}
      </section>
    );
  }

  if (scene.stage === "choice") {
    const retreated = scene.choice === "retreat";
    const fight = find(view, "--fight");
    const retreat = find(view, "--retreat");
    return (
      <section className="bt-round-picker" data-round-picker="choice">
        {head(
          scene.round + 1,
          <h2 className="bt-title" data-fight-title="" data-round-prompt="">
            {ROUND_COPY.prompt}
          </h2>,
        )}
        {retreated ? (
          <>
            {dead(ROUND_COPY.fight, "fight")}
            {dead(ROUND_COPY.retreat, "retreat")}
            <p data-group-chose="retreat">{ROUND_COPY.groupChoseRetreat}</p>
          </>
        ) : (
          <>
            <ul className="bt-fight-stakes" data-fight-stakes="">
              <li>{ROUND_COPY.stakes(scene.foe.name, scene.foe.wounds)}</li>
              {mine.map((hero) => (
                <li key={hero.heroId}>
                  {ROUND_COPY.heroStakes(hero.name, hero.hp.hp, hero.hp.max)}
                </li>
              ))}
            </ul>
            {fight ? press(fight, true) : dead(ROUND_COPY.fight, "fight")}
            <p className="bt-fight-note">{ROUND_COPY.fightNote}</p>
            {scene.canRetreat ? (
              <>
                {retreat ? press(retreat) : dead(ROUND_COPY.retreat, "retreat")}
                <p className="bt-fight-note">{ROUND_COPY.retreatNote}</p>
              </>
            ) : null}
          </>
        )}
      </section>
    );
  }

  const changeOf = (heroId: string) =>
    view.actions.find((row) => row.promptId === `battle-change--${heroId}--r${scene.round}`);
  /** One hero's actions: the mockup asks one hero at a time, so no button is pushed off screen. */
  const actionsOf = (hero: BattleHeroView) => {
    const prefix = `battle-act--${hero.heroId}--r${scene.round}--`;
    const act = (name: string) => view.actions.find((row) => row.promptId === `${prefix}${name}`);
    const attack = act("attack");
    const guard = act("guard");
    // DEC-461, DEC-922: the one-use cards the host offers this hero to spend, as a list.
    const cards = (hero.spendable ?? []).flatMap((card) => {
      const action = act(`spend-${card.id}`);
      return action ? [{ card, action }] : [];
    });
    const spells = hero.spells
      .filter((spell) => !spell.used)
      .map((spell) => ({ spell, action: act(`spell-${spell.id}`) }));
    return (
      <div key={hero.heroId} className="bt-round-hero" data-hero-picker={hero.heroId}>
        <h2 className="bt-title" data-fight-title="">
          {hero.name}
        </h2>
        {attack ? press(attack, true, ready) : dead(ROUND_COPY.attack, "attack")}
        {casting === hero.heroId ? (
          <div className="bt-round-hero" data-spell-list="">
            {spells.map(({ spell, action }) =>
              action ? press(action, false, ready) : dead(spell.label, spell.id),
            )}
            <button type="button" className="bt-secondary" onClick={() => setCasting(null)}>
              {ROUND_COPY.back}
            </button>
          </div>
        ) : spells.length > 0 ? (
          <button
            type="button"
            className="bt-secondary"
            data-battle-cast=""
            disabled={!ready}
            onClick={() => setCasting(hero.heroId)}
          >
            {ROUND_COPY.cast}
          </button>
        ) : (
          dead(
            ROUND_COPY.cast,
            "cast",
            hero.spells.length > 0 ? ROUND_COPY.why.castSpent : ROUND_COPY.why.cast,
          )
        )}
        {cards.length === 0 ? (
          dead(ROUND_COPY.advantage, "advantage", ROUND_COPY.why.advantage)
        ) : spending === hero.heroId ? (
          <div className="bt-round-hero" data-spend-list="">
            <p className="bt-label">{ROUND_COPY.advantage}</p>
            {cards.map(({ card, action }) => (
              <div key={card.id} data-spend-row={card.id}>
                <p data-spend-name="">{card.name}</p>
                <p data-spend-wild="">{ROUND_COPY.spendWild(card.wild)}</p>
                <button
                  type="button"
                  className="bt-primary"
                  data-prompt-id={action.promptId}
                  data-action-id={action.actionId}
                  data-action={action.actionId}
                  disabled={!live || !action.open}
                  onClick={() => {
                    setSpending(null);
                    onAct(action.promptId, action.actionId);
                  }}
                >
                  {ROUND_COPY.spend}
                </button>
              </div>
            ))}
            <button type="button" className="bt-secondary" onClick={() => setSpending(null)}>
              {ROUND_COPY.back}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="bt-secondary"
            data-battle-advantage=""
            disabled={!ready}
            onClick={() => setSpending(hero.heroId)}
          >
            {ROUND_COPY.advantage}
          </button>
        )}
        {dead(ROUND_COPY.potion, "potion", ROUND_COPY.why.potion)}
        {guard
          ? press(guard, false, ready)
          : dead(ROUND_COPY.guard, "guard", hero.canGuard ? undefined : ROUND_COPY.why.guard)}
      </div>
    );
  };
  const picked = mine.filter((hero) => !hero.out && hero.picked);
  const sittingOut = mine.filter((hero) => hero.out);
  // With nobody left to ask here, each pick is a title, as the mockup's `#pick-for` draws "Hero A: Attack".
  const alone = !current && picked.length > 0;

  return (
    <section className="bt-round-picker" data-round-picker="actions">
      {head(scene.round)}
      {current ? actionsOf(current) : null}
      {picked.map((hero) => {
        const change = changeOf(hero.heroId);
        return (
          <div
            key={hero.heroId}
            className={alone ? "bt-round-hero" : "bt-round-picked"}
            data-hero-picker={hero.heroId}
            data-picked="true"
          >
            <p
              className={alone ? "bt-title text-center" : undefined}
              data-fight-title={alone ? "" : undefined}
              data-pick-summary=""
            >
              {ROUND_COPY.summary(hero.name, hero.pickLabel ?? "")}
            </p>
            {change ? press(change) : null}
          </div>
        );
      })}
      {sittingOut.map((hero) => {
        const only = !current && picked.length === 0 && sittingOut.length === 1;
        return (
          <div key={hero.heroId} data-sitting-out={hero.heroId}>
            <p
              className={only ? "bt-title text-center" : "text-center"}
              data-fight-title={only ? "" : undefined}
              data-ipad-sitting-out=""
            >
              {ROUND_COPY.sittingOut}
            </p>
          </div>
        );
      })}
      {total ? (
        <div data-round-total="">
          <p className="bt-label">{ROUND_COPY.roundTotal}</p>
          <p>{ROUND_COPY.total(total.fight, total.wild)}</p>
        </div>
      ) : null}
      {pickForButtons}
    </section>
  );
}

/** The sat-out hero's iPad still shows Pick for (EV-13): the buttons draw under the sitting-out line. */
export const pickForOnly = (view: DeviceView, scene: BattleScene): boolean =>
  heldHeroes(view, scene).every((hero) => hero.out);
