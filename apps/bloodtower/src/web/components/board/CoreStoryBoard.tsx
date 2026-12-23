"use client";

import { type BoardView, isOpeningMomentId, OPENING_PLACEHOLDER } from "bloodtower-protocols";
import { joinWarning, pauseText } from "../../lib/boardView";
import { packStillImageUrl, placeStillFile } from "../../lib/packAsset";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { claimCount, isStartupScreen } from "../../lib/startupBoard";
import { followedGroup } from "../../lib/travelScene.ts";
import { questGainLine } from "../device/PlaceMenu.tsx";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { AssetIdLabel } from "./AssetIdLabel";
import { BattleHorn, BattleScene } from "./BattleScene";
import { BoardBackdropV4, BoardFrame } from "./BoardFrame.tsx";
import { BoardLedger } from "./BoardLedger.tsx";
import { BoardLineCue, boardCueOf } from "./BoardLineCue";
import { BuildingBoardPanel } from "./BuildingBoardPanel";
import { ChanceSpin } from "./ChanceSpin";
import { ChapterCard } from "./ChapterCard";
import { DayBandExtras, DayPanel, ThreatBar } from "./DayPanels";
import { DialogFrame } from "./DialogFrame";
import { EventScene } from "./EventScene";
import { GearBoardPanel } from "./GearBoardPanel.tsx";
import { HintScroll } from "./HintScroll";
import { OpeningMoment } from "./OpeningMoment";
import { OpeningVoice } from "./OpeningVoice.tsx";
import { OutcomeScene } from "./OutcomeScene";
import { OutcomeVote } from "./OutcomeVote.tsx";
import { QuestScene } from "./QuestScene";
import { SealBreak } from "./SealBreak";
import { SharedHelp } from "./SharedHelp.tsx";
import { SkullCue } from "./SkullCue.tsx";
import { StartupBoard } from "./StartupBoard";
import { TombBoard } from "./TombBoard";
import { TowerBoard } from "./TowerBoard.tsx";
import { TravelScene } from "./TravelScene.tsx";
import { VirtuePanel } from "./VirtuePanel";

type DayPhase = NonNullable<NonNullable<BoardView["table"]>["phase"]>;

const DAY_PHASE_LABELS: Record<DayPhase, string> = {
  regroup: "Regroup",
  roll: "Dawn",
  turn: "Day",
  skull: "Dusk",
  "skull-sim": "Dusk",
  effects: "Night",
};

/** The mockup's tower mark, small enough that the pause dialog stays a typical frame. */
function TowerMark() {
  return (
    <div className="bt-tower-band" role="img" aria-label="The Tower">
      <svg viewBox="0 0 30 40" width="45" height="60" aria-hidden="true">
        <path d="M15 1 L18 10 L12 10 Z" fill="#2a2420" stroke="#c9a85a" strokeWidth="0.8" />
        <circle cx="15" cy="6.5" r="1.3" fill="#d4543a" />
        <path d="M10 13 L20 13 L22 37 L8 37 Z" fill="#1f1b18" stroke="#c9a85a" strokeWidth="0.9" />
        <path
          d="M13 37 v-4 a2 2 0 0 1 4 0 v4 Z"
          fill="#0e0c0a"
          stroke="#c9a85a"
          strokeWidth="0.6"
        />
      </svg>
    </div>
  );
}

/** A place still could not be loaded. Logged and toasted on the Story board (decision 0003). */
export const PLACE_STILL = "place-still";

/**
 * Visual testing (#867): the play board's layers. The scenes it shows (event, battle, Tomb, quest,
 * chapter beats, outcome) stamp themselves; the innermost mark names the screen.
 */
export const STORY_BOARD_VISUAL_STATES = ["move", "place", "pause", "hint", "moment"] as const;
export type StoryBoardVariant = (typeof STORY_BOARD_VISUAL_STATES)[number];
export const STORY_BOARD_SCREEN = defineScreen({
  screen: "shell.story-board",
  role: "storyboard",
  variants: STORY_BOARD_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/CoreStoryBoard.tsx",
});

/** A pause wins, then a hint Scroll that holds the step, then an opening moment, then the layer. */
export const storyBoardVariant = (
  paused: string | null,
  holding: boolean,
  momentId: string | null,
  layer: "place" | "move",
): StoryBoardVariant => {
  if (paused !== null) return "pause";
  if (holding) return "hint";
  if (momentId !== null && layer !== "place") return "moment";
  return layer;
};

/** v2 story board. Startup is a centred dialog. Play uses the v4.1 bronze frame shell. Display only. */
export function CoreStoryBoard({
  view,
  debug,
  voiceVolume,
  onNarrationEnd,
}: {
  view: BoardView;
  debug?: boolean;
  /** The board's voice level, 0 to 1. */
  voiceVolume?: number | undefined;
  /** Sends a narration line's end to the host (#684). False means it did not go. */
  onNarrationEnd?: ((lineId: string) => boolean) | undefined;
}) {
  // The starting-purse step has its own panel (CU/15); every other startup screen is the dialog.
  if (view.screen === "setup" && view.chance)
    return <ChanceSpin view={view} chance={view.chance} />;
  if (isStartupScreen(view.screen)) return <StartupBoard view={view} debug={debug} />;

  const warning = joinWarning(view);
  const paused = pauseText(view.screen);
  // The pause for a lost tower says so; the screen line carries "Tower lost" (DEC-301).
  const towerLost = view.levels.at(-1)?.shows === "Tower lost";
  // A drop pause shows the pick count in place of the tower line (DEC-953); its screen line is it.
  const rePick = paused !== null && /^\d+ of \d+ picked$/.test(view.levels.at(-1)?.shows ?? "");
  const table = view.table ?? null;
  const place = view.place ?? null;
  const layer = place ? "place" : "move";
  const momentId =
    view.narration && isOpeningMomentId(view.narration.lineId) ? view.narration.lineId : null;
  const prologue =
    momentId && view.narration?.text !== OPENING_PLACEHOLDER ? view.narration?.text : undefined;
  const showMove = layer === "move" && !momentId;
  // The hint is the loop's first beat: a Scroll holds the step back; under art it is a caption.
  const hint = view.hint ?? null;
  const holding = hint !== null && !hint.caption;
  // An event scene replaces the day panels while it shows (C3/12); health and purse join the band.
  const event = showMove ? (table?.event ?? null) : null;
  // A battle (C4/09) replaces the day panels and the event while it shows.
  const battle = showMove ? (table?.battle ?? null) : null;
  // The Tomb (C4/12): its map and view take the board; a battle plays in the view half.
  const tomb = showMove ? (table?.tomb ?? null) : null;
  // The Tower (C5/07) takes the board the same way.
  const tower = showMove ? (table?.tower ?? null) : null;
  // The foe panel is on the board only while play runs: not in a pause, not behind a hint Scroll.
  const foePanel = battle !== null && !table?.outcome && !paused && !holding;
  // A quest in progress replaces the building's still and panel with its own scene (C3/14), and
  // takes the board at a wild space too, which has no still.
  const quest = table?.building?.quest ?? null;
  // What the ledger knows: an event's heroes and purse, else a fight's or the Tower's (#673).
  const party = showMove && !event ? (table?.party ?? null) : null;
  const present = event?.heroes ?? party?.heroes.filter((hero) => hero.present) ?? [];
  const bandHero = (heroId: string) =>
    (event?.heroes ?? party?.heroes)?.find((hero) => hero.heroId === heroId);
  const livePurse =
    typeof table?.purse === "number" ? table.purse : ((event ?? party)?.purse ?? null);
  // The chapter's beats (C3/15) replace the day panels while one shows.
  const beat = showMove && !paused ? (table?.chapterBeat ?? null) : null;
  // The outcome scene (C3/16) replaces the play board while it shows.
  const outcome = showMove && !paused ? (table?.outcome ?? null) : null;
  // The last choice (C5/09) takes the board the same way; `ending` hides what either replaces.
  const lastChoice = showMove && !paused ? (table?.lastChoice ?? null) : null;
  const ending = outcome !== null || lastChoice !== null;
  const showHud = Boolean(table && !ending && (showMove || layer === "place"));
  const lanternLit = outcome?.outcome !== "lost";

  // The road (#1187): the acting party's country stands behind every play scene that brings no
  // painting of its own, and names the place while a party travels.
  // A chapter's or a seal's own painting is on the stage behind its card, so the road steps aside.
  const stagedBeat = beat !== null && /^(chapter|seal)\./.test(view.stage?.beat ?? "");
  const onRoad =
    showMove && table !== null && !ending && !battle && !tomb && !tower && !quest && !stagedBeat;
  // Off the road, a panel is up, and the line that says who the table waits for stands under it.
  const waiting =
    onRoad && !event && !beat && !table.virtue && !table.skullsNote && !paused && !holding;
  const travelling =
    waiting && (table.phase == null || table.phase === "turn" || table.phase === "regroup");

  const captionHint = hint?.caption && !paused ? { id: hint.id, holdMs: hint.holdMs } : null;
  const visibleQuest = !battle && !outcome && !paused ? quest : null;
  const offers =
    visibleQuest?.questId === "herald" && visibleQuest.phase === "choose"
      ? visibleQuest.options
          .map((option) => questGainLine(option)?.replace(/^\+/, ""))
          .filter(Boolean)
      : [];
  const captions: string[] = captionHint
    ? [hint?.text ?? ""]
    : offers.length === 2
      ? [`Which would serve us better — ${offers.join(" or ")}?`]
      : visibleQuest
        ? []
        : prologue && momentId !== "grey-stair.03"
          ? [prologue]
          : layer === "place" && place && !quest
            ? [place.caption]
            : view.stage?.stage.captions && view.stage.stage.captions.length > 0
              ? view.stage.stage.captions.slice(0, 2)
              : view.narration && !momentId
                ? [view.narration.text]
                : [];

  return (
    <main
      {...screenMark(STORY_BOARD_SCREEN, storyBoardVariant(paused, holding, momentId, layer), {
        screen: view.screen,
        chapter: table?.chapter,
        day: table?.day,
        place: place?.building,
        groups: table?.groups.length,
        gear: view.gear?.panel,
      })}
      className="bt-board bt-board--v4"
      data-screen={view.screen}
      data-board-mode="play"
      data-board-layer={layer}
      data-chapter-stage={beat?.stage ?? undefined}
      data-outcome-stage={outcome?.stage ?? undefined}
      data-outcome-scene={outcome?.sceneId ?? undefined}
      data-moment={momentId ?? undefined}
      data-hint-hold={holding ? "true" : undefined}
      data-paused={view.gear?.paused ? "true" : "false"}
      data-gear-opens={view.gear?.opens ?? 0}
      data-volume={view.gear?.volume ?? undefined}
    >
      <BoardBackdropV4 />
      {/* @bt-visual-ignore: the join warning is an overlay on any look; it is in its own text */}
      {warning ? (
        <p className="bt-board-warning" role="status">
          {warning}
        </p>
      ) : null}
      {/* @bt-visual-ignore: the v4.1 top strip and side rails; hidden on ending screens */}
      {showHud && table ? (
        <header
          className="bt-band bt-v4-strip"
          id={showMove ? "band" : undefined}
          data-band={showMove ? "" : undefined}
          data-hud=""
        >
          {table.chapterTitle && table.chapterTitle !== table.chapter ? (
            <>
              <b className="bt-v4-strip-chapter" data-chapter-title="">
                {table.chapterTitle}
              </b>
              <span className="bt-visually-hidden" data-chapter="">
                {table.chapter}
              </span>
            </>
          ) : (
            <b className="bt-v4-strip-chapter" data-chapter-title="" data-chapter="">
              {table.chapterTitle ?? table.chapter}
            </b>
          )}
          <span className="bt-v4-strip-item" data-day="">
            Day {table.day}
          </span>
          {table.phase ? (
            <span className="bt-v4-strip-item" data-day-phase={table.phase}>
              {DAY_PHASE_LABELS[table.phase]}
            </span>
          ) : null}
          {table.seals ? (
            <span
              className="bt-v4-strip-item"
              data-seals={`${table.seals.broken}/${table.seals.total}`}
            >
              Seals {table.seals.broken}/{table.seals.total}
            </span>
          ) : null}
          {table.quests ? (
            <span
              className="bt-v4-strip-item"
              data-quests={`${table.quests.completed}/${table.quests.total}`}
            >
              Quests {table.quests.completed}/{table.quests.total}
            </span>
          ) : null}
          {livePurse !== null ? (
            <span className="bt-v4-strip-item" data-purse={livePurse}>
              Purse {livePurse}
            </span>
          ) : (
            <span className="bt-v4-strip-item" data-purse="unavailable">
              Purse unavailable
            </span>
          )}
          <span className="bt-band-tower" data-band-tower={showMove ? "" : undefined}>
            <svg viewBox="0 0 30 40" width="18" height="24" role="img" aria-label="The Tower">
              <path d="M15 1 L18 10 L12 10 Z" fill="#2a2420" stroke="#c9a85a" strokeWidth="0.9" />
              <circle cx="15" cy="6.5" r="1.3" fill="#d4543a" />
              <path
                d="M10 13 L20 13 L22 37 L8 37 Z"
                fill="#1f1b18"
                stroke="#c9a85a"
                strokeWidth="1"
              />
            </svg>
            {(table.unconfirmedPieces ?? 0) > 0 ? (
              <span
                className="bt-badge bt-badge--outline"
                role="status"
                data-unconfirmed-badge=""
                data-unconfirmed-count={table.unconfirmedPieces}
                aria-label={`${table.unconfirmedPieces} unconfirmed`}
              >
                <svg
                  className="bt-icon"
                  viewBox="0 0 16 16"
                  width="14"
                  height="14"
                  aria-hidden="true"
                >
                  <circle
                    cx="8"
                    cy="8"
                    r="6.8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <circle cx="8" cy="4.6" r="0.9" fill="currentColor" />
                  <rect x="7.3" y="6.8" width="1.4" height="4.8" rx="0.6" fill="currentColor" />
                </svg>{" "}
                {table.unconfirmedPieces}
              </span>
            ) : null}
          </span>
          <DayBandExtras
            table={table}
            foes={!battle}
            listed={travelling && followedGroup(table) !== null}
          />
          {table.actingGroup ? (
            <span className="bt-v4-strip-meta" data-acting="">
              {table.actingGroup}
            </span>
          ) : null}
          <span
            className={table.movesLeft == null ? "bt-visually-hidden" : "bt-v4-strip-meta"}
            data-moves={table.movesLeft ?? "unavailable"}
          >
            {table.movesLeft == null ? "Moves unavailable" : `Moves ${table.movesLeft}`}
          </span>
          <BoardLedger table={table} present={present} bandHero={bandHero} foePanel={foePanel} />
        </header>
      ) : null}

      <BoardFrame lanternLit={lanternLit} captions={captions} captionHint={captionHint}>
        {/* @bt-visual-ignore: the painting is part of the "move" look */}
        {onRoad ? (
          <TravelScene table={table} stage={view.stage} plate={travelling} waiting={waiting} />
        ) : null}
        {paused ? (
          <DialogFrame size="compact" className="bt-ink-in" data-tower-quiet="" role="status">
            <TowerMark />
            {towerLost ? (
              <p className="bt-label" data-tower-lost="">
                Tower lost
              </p>
            ) : null}
            {rePick ? (
              <p className="bt-startup-cue" data-pick-status={claimCount(view)}>
                {claimCount(view)}
              </p>
            ) : (
              <p className="bt-startup-cue">The tower has gone quiet. The game waits.</p>
            )}
          </DialogFrame>
        ) : null}
        {/* @bt-visual-ignore: the threat bar is part of the "move" look, with the band */}
        {showMove && table && !ending ? <ThreatBar table={table} /> : null}
        {/* @bt-visual-ignore: the Tower's line stands over whatever the turn shows (#1188) */}
        {table?.skullCue && !ending && !beat && !paused && !holding ? (
          <SkullCue cue={table.skullCue} />
        ) : null}
        {lastChoice && !holding ? <OutcomeVote choice={lastChoice} /> : null}
        {outcome && !holding ? (
          <OutcomeScene outcome={outcome} volume={voiceVolume} onLineEnd={onNarrationEnd} />
        ) : null}
        {event && !outcome && !paused && !holding ? <EventScene scene={event} /> : null}
        {/* The Warden's battle is a card of its own, out of the Tower's halves (C5/08; Bob, 2026-12-07). */}
        {battle && !tomb && (!tower || battle.foe.boss) && !outcome && !paused && !holding ? (
          <BattleScene scene={battle} volume={voiceVolume} onLineEnd={onNarrationEnd} />
        ) : null}
        {tomb && !outcome && !paused && !holding ? (
          <TombBoard
            tomb={tomb}
            battle={
              battle ? (
                <BattleScene scene={battle} volume={voiceVolume} onLineEnd={onNarrationEnd} />
              ) : null
            }
          />
        ) : null}
        {tower && !battle?.foe.boss && !outcome && !paused && !holding ? (
          <TowerBoard
            tower={tower}
            battle={
              battle ? (
                <BattleScene
                  scene={battle}
                  framed={false}
                  volume={voiceVolume}
                  onLineEnd={onNarrationEnd}
                />
              ) : null
            }
          />
        ) : null}
        {beat && !ending && !holding ? (
          beat.stage === "reveal" || beat.stage === "seal" ? (
            <SealBreak beat={beat} volume={voiceVolume} onLineEnd={onNarrationEnd} />
          ) : (
            <ChapterCard beat={beat} />
          )
        ) : null}
        {/* @bt-visual-ignore: the card shown while freed skulls are placed (C4/13 mockup tabs 3, 4) */}
        {table?.skullsNote && !outcome && !paused && !holding ? (
          <DialogFrame className="bt-ink-in bt-freed-skulls" role="status">
            <FightTowerMark />
            <p className="bt-freed-skulls__line" data-skulls-note="" data-dialog-line="">
              {table.skullsNote}
            </p>
            {(table.skullsFell ?? []).map((name) => (
              <p key={name} className="bt-freed-skulls__line" data-fell={name}>
                {name} falls.
              </p>
            ))}
          </DialogFrame>
        ) : null}
        {showMove &&
        table &&
        !ending &&
        !event &&
        !battle &&
        !tomb &&
        !tower &&
        !quest &&
        !beat &&
        !table.skullsNote &&
        !paused &&
        !holding ? (
          <DayPanel table={table} />
        ) : null}
        {showMove &&
        table?.virtue &&
        !ending &&
        !event &&
        !battle &&
        !tomb &&
        !tower &&
        !paused &&
        !holding ? (
          <VirtuePanel table={table} />
        ) : null}
        {momentId && layer !== "place" ? (
          <OpeningMoment
            key={momentId}
            momentId={momentId}
            village={Boolean(prologue)}
            voiceVolume={voiceVolume ?? 1}
          />
        ) : null}
        {layer === "place" && place && !quest ? (
          <figure className="bt-place-still" data-place={place.building} data-still={place.stillId}>
            {/* biome-ignore lint/performance/noImgElement: pack stills are static files on the session host */}
            <img
              src={packStillImageUrl(placeStillFile(place.stillId))}
              alt=""
              onError={() => {
                const src = packStillImageUrl(placeStillFile(place.stillId));
                void reportPageLog({
                  level: "error",
                  code: PLACE_STILL,
                  message: `The place still ${place.stillId} could not be loaded from ${src}.`,
                  source: "board",
                });
              }}
            />
            <figcaption className="bt-visually-hidden">{place.caption}</figcaption>
          </figure>
        ) : null}
        {visibleQuest ? (
          <QuestScene
            quest={visibleQuest}
            roadClear={!table?.leads?.some((lead) => lead.questId === "ambush")}
            holdMs={table?.building?.holdMs}
            volume={voiceVolume}
            onLineEnd={onNarrationEnd}
          />
        ) : null}
        {layer === "place" && table?.building && !quest && !paused ? (
          <BuildingBoardPanel table={table} />
        ) : null}
        {hint && !hint.caption && !paused ? <HintScroll hint={hint} /> : null}
      </BoardFrame>

      <BattleHorn battleId={battle && !paused ? battle.battleId : null} />
      {/* #463: a press step's voiced line (a quest's or the Warden's opening, the last choice). */}
      <BoardLineCue
        cue={boardCueOf({
          quest: outcome ? null : quest,
          battle: outcome ? null : battle,
          lastChoice,
        })}
        hold={paused !== null || holding}
        volume={voiceVolume ?? 1}
      />
      {/* #1196: the Keeper speaks an opening caption when the pack has his take of that line. */}
      <OpeningVoice
        moment={momentId && prologue ? { lineId: momentId, text: prologue } : null}
        hold={paused !== null}
        volume={voiceVolume ?? 1}
      />
      {layer === "place" && place && !quest ? <AssetIdLabel assetId={place.stillId} /> : null}
      {/* @bt-visual-ignore: the gear panel is an overlay on any look; its panel is in meta */}
      {view.gear ? <GearBoardPanel gear={view.gear} /> : null}
      {/* @bt-visual-ignore: shared Help is an overlay on any look */}
      <SharedHelp help={view.help} />
      {/* @bt-visual-ignore: ?debug=1 only, never in a capture */}
      {debug ? (
        <pre className="mt-4 max-h-64 overflow-auto text-xs opacity-70">
          {JSON.stringify(view, null, 2)}
        </pre>
      ) : null}
    </main>
  );
}
