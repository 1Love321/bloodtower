import type { StageLibrary } from "@dark-tower/stage-player";
import type { BoardView } from "bloodtower-protocols";
import { setPageLogSocket } from "../../lib/pageLog.ts";

/** `players`: the live TV's own layers. `painting`: the place's picture hidden, to judge the art. */
export type ArrivalView = "players" | "painting";
export const isArrivalView = (value: unknown): value is ArrivalView =>
  value === "players" || value === "painting";

/** Says this build can show both views, so ArtDesign never labels a view it did not get. */
export const ARRIVAL_READY = { type: "bt-arrival-ready", views: ["players", "painting"] } as const;

export type Arrival = { caption: string; image: Blob; expires: number; view: ArrivalView };
export function validArrival(value: unknown, now: number): value is Arrival {
  const item = value as Partial<Arrival> | null;
  return (
    !!item &&
    isArrivalView(item.view) &&
    typeof item.caption === "string" &&
    !!item.caption.trim() &&
    Array.from(item.caption).length <= 120 &&
    item.image instanceof Blob &&
    item.image.size > 0 &&
    item.image.size <= 16 * 1024 * 1024 &&
    ["image/png", "image/jpeg", "image/webp"].includes(item.image.type) &&
    typeof item.expires === "number" &&
    item.expires > now &&
    item.expires <= now + 300000
  );
}

// A display-only Day 1 fixture. No session, command handlers or audio channels.
export function firstArrival(caption: string): BoardView {
  return {
    screen: "play",
    levels: [{ id: "play", label: "Day", shows: "Day 1" }],
    heroes: [],
    actions: [],
    narration: null,
    table: {
      chapter: "The Roads",
      day: 1,
      phase: "turn",
      mood: "watching",
      health: "unavailable",
      purse: "unavailable",
      actingGroup: "Party",
      actingHeroId: "hero-a",
      movesLeft: null,
      moveRoll: null,
      modifier: "none",
      waitingFor: null,
      groups: [
        {
          heroId: "hero-a",
          heroName: "Party",
          kingdom: "N",
          kingdomLabel: "Arisilon (N)",
          spaceId: "N-egans-end",
          spaceName: "Egan’s End",
          // As the Board prints it: live play shows this building's picture behind the party.
          building: "village",
          inside: false,
          alone: true,
        },
      ],
    },
    stage: {
      seq: 1,
      packId: "ruined-keep",
      beat: "space.arrive",
      ref: "seq.egans-end.first",
      layer: "story",
      binding: "egans-end-first",
      context: { space: "N-egans-end", first_visit: true },
      backdrop: null,
      ambient: null,
      music: null,
      stage: {
        speaker: null,
        portrait: null,
        voice: null,
        sfx: null,
        captions: [caption],
        towerCue: null,
      },
      transitions: ["fade", "wait"],
      picks: { assets: {}, characters: {} },
    },
  };
}
export function arrivalLibrary(url: string): StageLibrary {
  return {
    assets: {
      "bd.egans-end": { type: "atomic", kind: "image", file: "candidate.webp" },
      "seq.egans-end.first": {
        type: "chain",
        steps: [{ ref: "bd.egans-end", transition: "fade" }],
      },
    },
    resolveUrl: () => url,
  };
}

export function isolatePreviewLog() {
  // The iframe has its own pageLog instance. Keep missing pack diagnostics
  // local so its HTTP fallback cannot write to the live session or toast the TV.
  return setPageLogSocket((entry) => {
    const detail = `[TV preview] ${entry.code}: ${entry.message}`;
    if (entry.level === "error") console.error(detail);
    else console.debug(detail);
    return true;
  });
}
