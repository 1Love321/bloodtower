"use client";

import type { TombScene } from "bloodtower-protocols";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { questItemName } from "../../../engine/views/questItems.ts";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { ScenePainting } from "./ScenePainting.tsx";

/** Copy table, C4/12 (Loremaster 2026-11-12; the Signet rows Bob, 2026-12-03). Braces are filled in. */
export const TOMB_COPY = {
  title: "The Tomb.",
  rooms: (found: number) => `Rooms found: ${found}.`,
  undead: (advantage: number) => `Undead Advantage: ${advantage}.`,
  /** #1191: the room says how many ways lead on, so the words and the picture agree. */
  corridor: (doors: number) =>
    doors === 0
      ? "A cold corridor. No door leads on."
      : `A cold corridor. ${["One door waits", "Two doors wait", "Three doors wait"][doors - 1]}.`,
  /** What the listen's own sound is, by asset (DEC-618). It can mislead, and never names what waits. */
  heard: {
    "snd.listen-nothing": "You listen at the door. Only the dark, humming.",
    "snd.listen-trap": "You listen at the door. A breath of wind, where no wind should be.",
    "snd.listen-battle": "You listen at the door. Something shifts its weight.",
  },
  trap: "A trap.",
  battle: "Something wakes in the dark.",
  exit: "The Exit is open.",
  chooseWay: "Choose a way",
  direction: { left: "Left", ahead: "Ahead", right: "Right" },
  wall: "wall",
  listen: "Listen",
  bold: "Bold",
  guard: "On guard",
  leave: "Leave",
  /** #1191: what each press costs, in the picker's own words (DEC-492, DEC-587, DEC-497). */
  listenNote: "Listen: a hint of what waits, but then only On guard is left.",
  boldNote: "Bold: strike first, but a trap hits in full.",
  guardNote: "On guard: a trap hits softer, but a foe strikes first.",
  leaveNote: "Back to the road. The rooms you found stay found.",
  listenLine: "You listen down the corridor.",
  pitTitle: "Who takes the fall?",
  trapLine: {
    pit: "The floor gives way. Choose one hero to take the fall and lose 4 hit points.",
    "falling-rocks": "Stones crash from the ceiling. Every hero loses 2 hit points.",
  },
  exitTitle: "The Exit",
  auto: "Moves on by itself.",
  seeBoard: "See the Story board.",
  signet: "On one bony hand is a ring with the same crest: the Warden's Signet.",
  signetTitle: "Who takes the Signet?",
  /** The headings the approved mockup draws over the screens' parts (EV-05). */
  label: "The Tomb",
  trapLabel: "Trap",
  mapLabel: "Rooms found",
  entrance: "Entrance",
  room: (number: number) => `Room ${number}`,
  exitCell: "Exit",
  hitPoints: (hp: { hp: number; max: number } | null) => (hp ? `${hp.hp}/${hp.max} HP` : null),
} as const;

type TombWords = { title: string; exit: string; descent?: string; threshold?: string };

/** A pack's own words for its Tomb, by quest id (Copy rows `pack.board.*`). */
const SKINS: Record<string, TombWords> = {
  barrow: {
    title: "The barrow.",
    exit: "The way out is open.",
    threshold:
      "A sealed door, with the shield's missing crest on it. Behind it, something stands up.",
    // The Barrow's own opening (research/stories/ruined-keep/script.md).
    descent:
      "The keep's gate hangs open. Steps go down under it, and the air that comes up is cold.",
  },
};

export const tombWords = (questId: string): TombWords => SKINS[questId] ?? TOMB_COPY;

/** Visual testing (#867): the view half's states (TOMB_VIEWS in the protocol). */
export const TOMB_VISUAL_STATES = [
  "corridors",
  "threshold",
  "trap",
  "battle",
  "signet",
  "exit",
] as const;
export const TOMB_SCREEN = defineScreen({
  screen: "c4.12-tomb",
  role: "storyboard",
  variants: TOMB_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/TombBoard.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html",
});

/** A Tomb painting or item picture could not be loaded. Logged and toasted (decision 0003). */
export const TOMB_PICTURE = "tomb-picture";
/** A listen sound the board could not play. */
export const TOMB_SOUND = "tomb-listen-sound";

/** The doorway out, lit for the Exit and dark behind the Signet. */
const EXIT_PAINTING = "painting.keep-crypt~ahead-corridor.webp";

const GRID = 4;
const CELLS = Array.from({ length: GRID * GRID }, (_, index) => ({
  x: index % GRID,
  y: Math.floor(index / GRID),
}));

function TombPicture({ assetId, className }: { assetId: string; className?: string }) {
  const [failed, setFailed] = useState<string | undefined>();
  const src = packStillImageUrl(`${assetId}.webp`);
  if (failed === assetId) {
    return <p data-tomb-placeholder="">PLACEHOLDER: {assetId} did not load</p>;
  }
  return (
    // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
    <img
      className={className}
      data-tomb-art={assetId}
      src={src}
      alt=""
      onError={() => {
        setFailed(assetId);
        void reportPageLog({
          level: "error",
          code: TOMB_PICTURE,
          message: `The picture ${assetId} could not be loaded from ${src}. The placeholder shows.`,
          source: "board",
        });
      }}
    />
  );
}

/**
 * DEC-586, DEC-618: a listen plays the room kind's sound on the board's speakers, once. A page that
 * loads with a listen already made (a reload, a Continue) stays quiet. `data-cue-plays` counts.
 */
function ListenSound({ heard }: { heard: TombScene["heard"] }) {
  const seen = useRef<number | null | undefined>(undefined);
  const plays = useRef(0);
  const audio = useRef<HTMLAudioElement>(null);
  const serial = heard?.serial ?? null;
  useEffect(() => {
    const previous = seen.current;
    seen.current = serial;
    if (previous === undefined || serial === null || previous === serial) return;
    const node = audio.current;
    if (!node) return;
    plays.current += 1;
    node.setAttribute("data-cue-plays", String(plays.current));
    node.currentTime = 0;
    node.play().catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      void reportPageLog({
        level: "error",
        code: TOMB_SOUND,
        message: `The listen sound did not play: ${detail}`,
        source: "board",
      });
    });
  }, [serial]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: a one-shot sound cue has no speech to caption
    <audio
      ref={audio}
      data-tomb-cue={heard?.sound ?? ""}
      data-cue-plays="0"
      preload="none"
      src={heard ? packedFileUrl("base", heard.sound) : undefined}
    />
  );
}

/**
 * DEC-583, DEC-603: the 4×4 floor plan in the corner of the room: found rooms, the current one
 * glowing, doorways, the Exit. A room not yet found is not drawn, not even as an empty cell.
 */
function TombMap({ tomb }: { tomb: TombScene }) {
  return (
    <section className="bt-tomb-map" data-tomb-map="" aria-label={TOMB_COPY.mapLabel}>
      <div className="bt-tomb-grid">
        {CELLS.map(({ x, y }) => {
          const room = tomb.rooms.find((row) => row.x === x && row.y === y);
          const exit = tomb.exit.x === x && tomb.exit.y === y;
          const key = `${x}-${y}`;
          if (room) {
            return (
              <div
                key={key}
                className="bt-tomb-cell bt-tomb-room"
                data-cell={key}
                data-room={room.number}
                data-current={room.current ? "" : undefined}
                data-doors={room.doors.join(" ")}
              >
                <span className="bt-visually-hidden">
                  {room.number === 1 ? TOMB_COPY.entrance : TOMB_COPY.room(room.number)}
                </span>
                <span aria-hidden="true">{room.number}</span>
              </div>
            );
          }
          return exit ? (
            <div
              key={key}
              className="bt-tomb-cell bt-tomb-room"
              data-cell={key}
              data-exit=""
              data-current={tomb.exit.current ? "" : undefined}
            >
              {TOMB_COPY.exitCell}
            </div>
          ) : (
            <div key={key} className="bt-tomb-cell" data-cell={key} aria-hidden="true" />
          );
        })}
      </div>
    </section>
  );
}

/**
 * DEC-584: the wall in front of the party in its three parts, all in view at once (#1191), so the
 * table can point at a door and argue. An open way is lit from beyond and carries its name; a wall
 * stays dark. The one the party listened down is marked.
 */
function Corridors({ tomb }: { tomb: TombScene }) {
  return (
    <div className="bt-tomb-bays" data-tomb-bays="">
      {tomb.corridors.map((corridor) => (
        <div
          key={corridor.direction}
          className="bt-tomb-bay"
          data-bay={corridor.direction}
          data-bay-open={corridor.open ? "" : undefined}
          data-bay-heard={tomb.heard?.direction === corridor.direction ? "" : undefined}
        >
          <TombPicture
            assetId={`painting.keep-crypt~${corridor.direction}-${corridor.open ? "corridor" : "wall"}`}
          />
          {corridor.open ? (
            <p className="bt-tomb-bay__name">{TOMB_COPY.direction[corridor.direction]}</p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Trap({ trap }: { trap: NonNullable<TombScene["trap"]> }) {
  return (
    <>
      <TombPicture assetId={`painting.trap-${trap.kind}`} className="bt-tomb-still" />
      <div className="bt-tomb-words">
        <p className="bt-tomb-shout" data-tomb-line="trap">
          {TOMB_COPY.trap}
        </p>
        <p data-tomb-line="trap-result">{TOMB_COPY.trapLine[trap.kind]}</p>
        <ul className="bt-list bt-tomb-party">
          {trap.heroes.map((hero) => (
            <li key={hero.heroId} data-trap-hero={hero.heroId}>
              <span className="bt-row__title">{hero.name}</span>{" "}
              <span data-hp={hero.hp ? `${hero.hp.hp}/${hero.hp.max}` : "unavailable"}>
                {TOMB_COPY.hitPoints(hero.hp) ?? "unavailable"}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** The way down is told while the first room is the only one found, a return before that included. */
const descentLine = (tomb: TombScene): string | undefined =>
  tomb.roomsFound === 1 && !tomb.heard ? tombWords(tomb.questId).descent : undefined;

/** What the room in front of the group shows (DEC-584, DEC-592), filling the frame. */
function TombView({ tomb, battle }: { tomb: TombScene; battle: ReactNode }) {
  const descent = tomb.view === "corridors" ? descentLine(tomb) : undefined;
  return (
    <div
      className="bt-tomb-view"
      data-view={tomb.view}
      data-descent={descent === undefined ? undefined : ""}
    >
      {tomb.view === "corridors" ? (
        <>
          <Corridors tomb={tomb} />
          {tomb.heard ? (
            <div className="bt-tomb-words">
              <p data-tomb-line="listen-hint">{TOMB_COPY.heard[tomb.heard.sound]}</p>
            </div>
          ) : descent ? (
            <div className="bt-tomb-words" role="status">
              <p data-tomb-line="descent">{descent}</p>
            </div>
          ) : null}
        </>
      ) : null}
      {tomb.view === "threshold" ? (
        <>
          <TombPicture assetId="painting.keep-sealed-door" className="bt-tomb-still" />
          {tombWords(tomb.questId).threshold ? (
            <div className="bt-tomb-words" role="status">
              <p data-tomb-line="threshold">{tombWords(tomb.questId).threshold}</p>
            </div>
          ) : null}
        </>
      ) : null}
      {tomb.view === "trap" && tomb.trap ? <Trap trap={tomb.trap} /> : null}
      {/* The foe comes out of the crypt's own dark, not out of the country it is painted in. */}
      {tomb.view === "battle" ? (
        <>
          <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="crypt" />
          {battle}
        </>
      ) : null}
      {tomb.view === "signet" && tomb.signet ? (
        <>
          <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="dark" />
          <div className="bt-tomb-words" data-signet-reveal="" role="status">
            <TombPicture assetId={`item.${tomb.signet.item}`} className="bt-tomb-item" />
            <p className="bt-tomb-shout" data-reveal-item={tomb.signet.item}>
              {questItemName(tomb.signet.item)}
            </p>
            <p data-tomb-line="signet">{TOMB_COPY.signet}</p>
          </div>
        </>
      ) : null}
      {tomb.view === "exit" ? (
        <>
          <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="daylight" />
          <div className="bt-tomb-words">
            <p className="bt-tomb-shout" data-tomb-line="exit">
              {tombWords(tomb.questId).exit}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** One line along the foot: rooms found, the Advantage and, in a corridor, the room. */
function TombState({ tomb }: { tomb: TombScene }) {
  return (
    <p className="bt-tomb-state">
      <span data-tomb-line="title">
        {tombWords(tomb.questId).title}{" "}
        <span className="bt-tomb-rooms">{TOMB_COPY.rooms(tomb.roomsFound)}</span>
      </span>{" "}
      <span
        className={tomb.advantage === 0 ? "bt-visually-hidden" : undefined}
        data-undead-advantage={tomb.advantage}
      >
        {TOMB_COPY.undead(tomb.advantage)}
      </span>
      {tomb.view === "corridors" ? (
        <>
          {" "}
          <span data-tomb-line="corridor">
            {TOMB_COPY.corridor(tomb.corridors.filter((corridor) => corridor.open).length)}
          </span>
        </>
      ) : null}
      {tomb.view === "battle" ? (
        <>
          {" "}
          <span data-tomb-line="battle">{TOMB_COPY.battle}</span>
        </>
      ) : null}
    </p>
  );
}

/**
 * The Tomb on the TV (C4/12, #1191): the room the party stands in fills the frame, and its floor
 * plan sits in the corner through every view, a trap and a battle too, so nobody loses their place
 * (DEC-583, DEC-592). Display only: every choice is on the iPads.
 */
export function TombBoard({ tomb, battle }: { tomb: TombScene; battle: ReactNode }) {
  return (
    <section
      {...screenMark(TOMB_SCREEN, tomb.view, {
        questId: tomb.questId,
        roomsFound: tomb.roomsFound,
        trap: tomb.trap?.kind,
        heard: tomb.heard?.sound,
      })}
      className="bt-crypt"
      data-tomb={tomb.questId}
      data-tomb-state={tomb.view}
      data-trap-line={tomb.trap?.wait?.lineId ?? undefined}
    >
      <ListenSound heard={tomb.heard} />
      <TombView tomb={tomb} battle={battle} />
      <TombMap tomb={tomb} />
      <TombState tomb={tomb} />
    </section>
  );
}
