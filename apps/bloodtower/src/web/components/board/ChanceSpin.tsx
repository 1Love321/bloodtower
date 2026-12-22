"use client";

import { type BoardView, PURSE_ROLL_MS } from "bloodtower-protocols";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { playCoinCue, playDieCue } from "../../lib/audio/coinCue.ts";
import { joinWarning } from "../../lib/boardView";
import { prefersReducedMotion } from "../../lib/cameraTrack.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { setupProgress } from "../../lib/startupBoard";
import { BoardBackdrop } from "./BoardBackdrop.tsx";
import { DialogFrame } from "./DialogFrame";
import { GearBoardPanel } from "./GearBoardPanel.tsx";
import { LongDie } from "./LongDie.tsx";
import { SharedHelp } from "./SharedHelp.tsx";

type Chance = NonNullable<BoardView["chance"]>;

/** Visual testing (#867): before the roll, the roll, and its result. */
export const CHANCE_VISUAL_STATES = ["waiting", "rolling", "result"] as const;
export const CHANCE_SCREEN = defineScreen({
  screen: "cu.15-purse-spin",
  role: "storyboard",
  variants: CHANCE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/ChanceSpin.tsx",
});

/** What the board shows for the amount: the number, or "unavailable". Never a zero for a missing value (EV-13). */
export const chanceAmountText = (amount: Chance["amount"]): string | null =>
  amount === null ? null : amount === "unavailable" ? "unavailable" : String(amount);

/**
 * True while this TV rolls the die. It rolls only when it sees the roll count go up: a TV that opens,
 * reloads or reconnects afterwards finds the die at rest, and stays silent (EV-15). With reduced
 * motion nothing tumbles; the total and its coin come at once.
 */
export function useDieRoll(cue: number): boolean {
  const [seen, setSeen] = useState(cue);
  const [rolling, setRolling] = useState(false);
  // While rendering, not in an effect, so the total never shows for a frame before the roll.
  if (cue !== seen) {
    setSeen(cue);
    setRolling(cue > seen && !prefersReducedMotion());
  }
  const played = useRef(cue);
  useEffect(() => {
    const rose = cue > played.current;
    played.current = cue;
    if (!rose) return;
    if (prefersReducedMotion()) {
      playCoinCue();
      return;
    }
    playDieCue();
    const landing = setTimeout(() => {
      setRolling(false);
      playCoinCue();
    }, PURSE_ROLL_MS);
    return () => clearTimeout(landing);
  }, [cue]);
  return rolling;
}

const list = (sides: readonly number[]): string =>
  sides.length < 2 ? sides.join("") : `${sides.slice(0, -1).join(", ")} or ${sides.at(-1)}`;

/** The line under the TV's dialog. Empty while the die or its total has the room. */
export const promptFor = (rolled: boolean, held: boolean): string =>
  held ? "" : rolled ? "Continue on an iPad." : "Roll from any iPad.";

/**
 * UI-045: the starting purse on the TV (#1185). One bone die with four long sides, one for each
 * purse the rules can draw, so what the table sees has the odds the game has. The host has already
 * drawn the amount; the die only shows it. An iPad asks for the roll, and none can move on before the
 * total has been up long enough to read. The Tower's lights, if a player asks for them, are its own.
 */
export function ChanceSpin({ view, chance }: { view: BoardView; chance: Chance }) {
  const rolling = useDieRoll(chance.cue);
  const warning = joinWarning(view);
  const progress = setupProgress(view);
  const amount = chanceAmountText(chance.amount);
  const state = rolling ? "rolling" : amount === null ? "waiting" : "result";
  const prompt = promptFor(amount !== null, rolling || chance.rolling);
  return (
    <main
      {...screenMark(CHANCE_SCREEN, state, {
        screen: view.screen,
        amount: rolling ? null : amount,
      })}
      className="bt-board"
      data-board-mode="startup"
      data-board-layer="startup"
      data-screen={view.screen}
      data-setup-step="starting-purse"
      data-paused={view.gear?.paused ? "true" : "false"}
      data-gear-opens={view.gear?.opens ?? 0}
      data-volume={view.gear?.volume ?? undefined}
    >
      <BoardBackdrop towerConnected={Boolean(view.gear?.towerConnected)} />
      {/* @bt-visual-ignore: the join warning is an overlay on any look; it is in its own text */}
      {warning ? (
        <p className="bt-board-warning" role="status">
          {warning}
        </p>
      ) : null}
      {/* @bt-visual-ignore: the gear panel is an overlay on any look */}
      {view.gear ? <GearBoardPanel gear={view.gear} /> : null}
      <div className="bt-startup-stage">
        <DialogFrame
          className="bt-ink-in"
          id="chance"
          data-startup-dialog=""
          data-panel="chance"
          data-chance={state}
        >
          <div data-startup-panel="setup">
            <p className="bt-startup-progress" data-setup-progress="">
              {progress.label}
            </p>
            <h1 className="bt-startup-title" data-chance-title="">
              {chance.title}
            </h1>
            <div className="bt-tray" style={{ "--bt-roll": `${PURSE_ROLL_MS}ms` } as CSSProperties}>
              <LongDie sides={chance.sides} amount={chance.amount} state={state} />
            </div>
            {/* One slot in every state, so nothing on the TV jumps as the die lands. */}
            <div className="bt-purse-total" role="status">
              {state === "result" ? (
                <p data-chance-result={amount} data-chance-amount={amount}>
                  <b aria-hidden="true">
                    {amount}
                    {chance.amount === "unavailable" ? null : <span> gold</span>}
                  </b>
                  <span className="bt-visually-hidden">{chance.line ?? amount}</span>
                </p>
              ) : state === "waiting" ? (
                <p className="bt-startup-cue" data-chance-odds="">
                  {list(chance.sides)} gold for the party.
                </p>
              ) : null}
            </div>
          </div>
        </DialogFrame>
        <p
          className="bt-next"
          data-next-prompt=""
          data-quiet={prompt === "" ? "true" : undefined}
          data-len={prompt.length > 42 ? "mid" : undefined}
          role="status"
          aria-label="Waiting"
        >
          <b>{prompt}</b>
        </p>
      </div>
      {/* @bt-visual-ignore: shared Help is an overlay on any look */}
      <SharedHelp help={view.help} />
    </main>
  );
}
