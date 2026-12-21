import type { BoardView } from "bloodtower-protocols";
import { eventTuningFrom } from "../../../engine/loops/event/rules.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { DialogFrame } from "./DialogFrame";

type Table = NonNullable<BoardView["table"]>;
type Scene = NonNullable<Table["event"]>;
type Result = NonNullable<Scene["result"]>;

/** Copy table, C3/12 (Loremaster 2026-11-12). Words in braces are filled in by the app. */
export const EVENT_COPY = {
  quiet: "The road is still. Nothing comes.",
  windfall: (reward: string) => `Fortune smiles. You find ${reward}.`,
  gain: (n: number) => `+${n} gold`,
  hazard: (effect: string) => `Trouble on the road. ${effect}.`,
  saved: (counter: string) => `${counter} saved you. Nothing is lost.`,
  hitPointsLabel: (n: number) => `Lose ${n} hit points`,
  hitPointsEach: (n: number) => `−${n} hit points each`,
  foes: "Foes block the way. Stand fast or turn back.",
  // C4/14 Copy `board.foes` and `board.choice` (Loremaster): the road with Fight on it.
  road: "Foes block the road.",
  roadChoice: "Foes block the road. Fight, or find another way.",
  rumour: "A stranger leans close.",
  trick: (effect: string) => `A stranger smiles too wide. You've been tricked: ${effect}.`,
  auto: "Moves on by itself.",
} as const;

/** The event's words, or null while there is nothing to say yet (a windfall before its result). */
export function eventWords(scene: Scene): string | null {
  const result: Result | null = scene.result;
  const hit = Math.abs(eventTuningFrom().hazardHitPoints);
  switch (scene.type) {
    case "quiet":
      return EVENT_COPY.quiet;
    case "windfall":
      return result?.kind === "windfall" ? EVENT_COPY.windfall(`${result.gold} gold`) : null;
    case "hazard":
      return result?.kind === "saved"
        ? EVENT_COPY.saved(result.counterName)
        : EVENT_COPY.hazard(EVENT_COPY.hitPointsLabel(hit));
    case "foes":
    case "disaster":
      if (scene.options.some((option) => option.optionId === "fight")) return EVENT_COPY.roadChoice;
      return scene.stage === "result" ? EVENT_COPY.road : EVENT_COPY.foes;
    case "people":
      return scene.offer === "trick"
        ? EVENT_COPY.trick(EVENT_COPY.hitPointsLabel(hit))
        : EVENT_COPY.rumour;
  }
}

/** Visual testing (#867): what the event scene can look like. */
export const EVENT_VISUAL_STATES = [
  "quiet",
  "windfall",
  "windfall-reveal",
  "hazard",
  "hazard-saved",
  "hazard-cost",
  "foes",
  "disaster",
  "people",
  "people-trick",
] as const;
export type EventVariant = (typeof EVENT_VISUAL_STATES)[number];
export const EVENT_SCREEN = defineScreen({
  screen: "c3.12-event",
  role: "storyboard",
  variants: EVENT_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/EventScene.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C3/12-event-scene/mockup.html",
});

export function eventVariant(scene: Scene): EventVariant {
  const result = scene.result?.kind ?? null;
  switch (scene.type) {
    case "windfall":
      return result === "windfall" ? "windfall-reveal" : "windfall";
    case "hazard":
      return result === "saved"
        ? "hazard-saved"
        : result === "hit-points"
          ? "hazard-cost"
          : "hazard";
    case "people":
      return scene.offer === "trick" ? "people-trick" : "people";
    case "quiet":
    case "foes":
    case "disaster":
      return scene.type;
  }
}

/** The cost line after a hit-point pick (Copy row hazard.cost.hp), or null. */
const costLine = (result: Result | null): string | null =>
  result?.kind === "hit-points" ? EVENT_COPY.hitPointsEach(Math.abs(result.amount)) : null;

/**
 * UI-041 on the Story board: the event's words on a Scroll (UI-035), Quiet, the windfall Reveal, the
 * saved line and the cost line. Display only; the choices are on the iPad.
 * No art exists for events yet: they happen on the road the TV already shows (`TravelScene`).
 */
export function EventScene({ scene }: { scene: Scene }) {
  const words = eventWords(scene);
  const result = scene.result;
  const cost = costLine(result);
  return (
    <section
      {...screenMark(EVENT_SCREEN, eventVariant(scene), {
        stage: scene.stage,
        hazard: scene.hazard,
        heroes: scene.heroes.length,
      })}
      className="bt-event"
      data-event-scene={scene.type}
      data-event-stage={scene.stage}
      data-event-result={result?.kind ?? undefined}
      data-event-hazard={scene.hazard ?? undefined}
    >
      <DialogFrame
        size="compact"
        className="bt-ink-in"
        data-scroll=""
        data-event-words=""
        role="status"
        style={{ textAlign: "center" }}
      >
        {/* @bt-visual-ignore: the words are absent only on "windfall" before its result */}
        {words ? <p data-dialog-line="">{words}</p> : null}
        {result?.kind === "windfall" ? (
          <p className="bt-event-reveal" data-reveal="" data-reveal-gold={result.gold}>
            {EVENT_COPY.gain(result.gold)}
          </p>
        ) : null}
        {/* @bt-visual-ignore: the cost line is the "hazard-cost" variant (and a trick's cost) */}
        {cost ? <p data-event-cost="">{cost}</p> : null}
        {/* @bt-visual-ignore: the auto tick shows on every result stage; the stage is in meta */}
        {scene.stage === "result" ? <p data-event-tick="">{EVENT_COPY.auto}</p> : null}
      </DialogFrame>
    </section>
  );
}
