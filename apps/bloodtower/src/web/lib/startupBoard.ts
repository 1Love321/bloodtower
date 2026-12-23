import type { BoardView, ViewScreen } from "bloodtower-protocols";

/** Screens that use the centred startup dialog. Play and pause keep the table band. */
export const STARTUP_SCREENS = new Set<ViewScreen>([
  "splash",
  "table-join",
  "base-board",
  "tower-choice",
  "tower-wake",
  "pick-story",
  "game-settings",
  "claim-heroes",
  "setup",
  "piece-check",
  "skull-count",
  "session",
  "session-over",
  "not-playable",
]);

export const isStartupScreen = (screen: ViewScreen): boolean => STARTUP_SCREENS.has(screen);

const STEP_NAME: Record<ViewScreen, string> = {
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
  "skull-count": "Skull count",
  play: "Play",
  pause: "Paused",
  session: "Session",
  "session-over": "Session over",
  "not-playable": "Not playable yet",
};

export type StoryDoor = {
  id: string;
  title: string;
  tagline: string;
  players: string;
  playable: boolean;
  focused: boolean;
  /** Served cover URL, or null when the pack has no cover file. */
  cover: string | null;
};

export type StartupStatus = {
  tower: string;
  devices: string;
  step: string;
};

const protocolDump = (shows: string) => shows.startsWith("Screen ");

const screenLevel = (view: BoardView) =>
  view.levels.find((level) => level.id === view.screen) ?? view.levels.at(-1);

/** Join code and URL from the host's join level. The raw line is not shown. */
export const joinFromBoard = (view: BoardView): { code: string; url: string } | null => {
  const join = view.levels.find((level) => level.id === "join");
  if (!join) return null;
  const match = /^Code (\d{6}) — (\S+?)(?: \(unreachable\))?$/.exec(join.shows);
  if (!match?.[1] || !match[2]) return null;
  return { code: match[1], url: match[2] };
};

export const storyDoors = (view: BoardView): StoryDoor[] => {
  const parsed = view.levels.flatMap((level): StoryDoor[] => {
    if (!level.id.startsWith("door-")) return [];
    const id = level.id.slice("door-".length);
    const lines = level.shows.split("\n");
    const mark = lines[0];
    const tagline = lines[1];
    const players = lines[2];
    const ready = lines[3];
    const coverLine = lines[4];
    if (tagline === undefined || players === undefined || ready === undefined) {
      return [
        {
          id,
          title: level.label,
          tagline: level.shows,
          players: "",
          playable: true,
          focused: false,
          cover: null,
        },
      ];
    }
    return [
      {
        id,
        title: level.label,
        tagline,
        players,
        playable: ready !== "Not playable yet",
        focused: mark === "In focus",
        cover: coverLine?.startsWith("/") ? coverLine : null,
      },
    ];
  });
  if (parsed.length > 0) {
    if (parsed.some((door) => door.focused)) return parsed;
    return parsed.map((door, index) => (index === 0 ? { ...door, focused: true } : door));
  }
  if (view.screen !== "pick-story") return [];
  const title = screenLevel(view)?.shows;
  if (!title || protocolDump(title)) return [];
  return [
    {
      id: "story",
      title,
      tagline: "A story door.",
      players: "",
      playable: true,
      focused: true,
      cover: null,
    },
  ];
};

export const doorFrame = (doors: readonly StoryDoor[]) => {
  const focusIndex = Math.max(
    0,
    doors.findIndex((door) => door.focused),
  );
  const focus = doors[focusIndex] ?? null;
  if (!focus) return { focus: null, previous: null, next: null };
  const others = doors.filter((_, index) => index !== focusIndex);
  return {
    focus,
    previous: others.length > 1 ? (others[0] ?? null) : null,
    next: others.length === 1 ? (others[0] ?? null) : (others[1] ?? null),
  };
};

/** R2-01 strip. Missing fields stay unavailable, never a guessed zero. */
export const startupStatus = (view: BoardView): StartupStatus => {
  const level = view.levels.find((row) => row.id === "table-status");
  const match = level
    ? /^tower: (connected|calibrating|lost|no tower)\ndevices: (\d+)\nstep: (.+)$/.exec(level.shows)
    : null;
  return {
    tower: match?.[1] ?? "unavailable",
    devices: match?.[2] ?? "unavailable",
    step: match?.[3] ?? STEP_NAME[view.screen],
  };
};

export const setupProgress = (view: BoardView): { label: string; instruction: string } => {
  const level = screenLevel(view);
  const label = level?.label ?? "";
  const shows = level?.shows ?? "";
  return {
    label: /^Step \d+ of \d+$/.test(label) ? label : "Board setup",
    instruction:
      !shows || protocolDump(shows)
        ? "Lay the board out on the table and face each kingdom."
        : shows,
  };
};

export const publicLine = (view: BoardView): string => {
  const shows = screenLevel(view)?.shows ?? "";
  return protocolDump(shows) ? "" : shows;
};

export const claimCount = (view: BoardView): string => {
  const shows = publicLine(view);
  if (/^\d+ of \d+ picked$/.test(shows)) return shows;
  const held = view.heroes.filter((hero) => hero.held).length;
  return `${held} of ${view.heroes.length} picked`;
};

/**
 * What the TV asks of the table while the party picks (#1182): the party the setup chose, how many
 * heroes are still to pick, and one plain line when nobody is missing.
 */
export const claimAsk = (view: BoardView): { title: string; left: number } => {
  const match = /^(\d+) of (\d+) picked$/.exec(claimCount(view));
  const picked = match ? Number(match[1]) : 0;
  const party = match ? Number(match[2]) : 0;
  const left = Math.max(0, party - picked);
  if (left === 0) return { title: "The party is ready", left };
  if (picked === 0) {
    return { title: party === 1 ? "Choose your hero" : `Choose ${party} heroes`, left };
  }
  return { title: left === 1 ? "Choose 1 more hero" : `Choose ${left} more heroes`, left };
};

/** One row of Tonight's games: "Game 2" and how it ended (SCR-021). */
export type SessionGameRow = { label: string; mark: string };

export type SessionBoard = {
  hasContinue: boolean;
  games: SessionGameRow[];
  /** The tower line: "tower: in play", "without the tower" or "Tower lost". */
  tower: string;
  confirm: { title: string; line: string } | null;
  /** Every iPad dropped between games: the join QR shows until one joins (DEC-712). */
  // The join line shown with the QR, or null while an iPad is joined.
  dropped: string | null;
};

export const EMPTY_GAMES_LINE = "No games yet tonight.";

/** What the session screen paints, read from the board view's public levels. */
export const sessionBoard = (view: BoardView): SessionBoard => {
  const level = (id: string) => view.levels.find((row) => row.id === id);
  const games: SessionGameRow[] = (level("session-games")?.shows ?? "")
    .split("\n")
    .flatMap((line) => {
      const match = /^(Game \d+) (\S+)$/.exec(line);
      return match?.[1] && match[2] ? [{ label: match[1], mark: match[2] }] : [];
    });
  const confirm = level("session-confirm");
  return {
    hasContinue: level("session-continue") !== undefined,
    games,
    tower: publicLine(view),
    confirm: confirm ? { title: confirm.label, line: confirm.shows } : null,
    dropped: level("session-dropped")?.shows ?? null,
  };
};

type Offers = { actions: readonly { open: boolean; promptId: string }[] };

/** The Tower's facing question waits for people, not for the Tower (#1184). */
export const asksFacing = (view: Offers): boolean =>
  view.actions.some((action) => action.open && action.promptId.startsWith("tower-facing-"));

/** A side is lit and the kingdoms are offered. */
export const asksKingdom = (view: Offers): boolean =>
  view.actions.some((action) => action.open && /^tower-facing-[NESW]$/.test(action.promptId));

/** R2-115: what the table is waiting for. Not a control. */
export const waitingFor = (view: BoardView): string => {
  switch (view.screen) {
    case "splash":
      return joinFromBoard(view)
        ? "Waiting for an iPad to press Play."
        : "Waiting for the hall to open.";
    case "table-join":
      return "Waiting for the first iPad to join.";
    case "base-board":
      return "Waiting for an iPad to say the board is set up.";
    case "tower-choice":
      return "Waiting for an iPad to connect the tower, or to play without it.";
    case "tower-wake":
      if (asksKingdom(view)) return "Waiting for an iPad to name the kingdom.";
      return asksFacing(view) ? "Waiting for an iPad to light one side." : "Waiting for the tower.";
    case "pick-story":
      return "Waiting for an iPad to choose a story.";
    case "game-settings":
      return "Set it on any iPad.";
    case "claim-heroes": {
      const match = /^(\d+) of (\d+) picked$/.exec(publicLine(view));
      if (match && Number(match[2]) > 0 && Number(match[1]) >= Number(match[2])) {
        return "Waiting for an iPad to set up the board.";
      }
      return "Waiting for an iPad to pick the party.";
    }
    case "setup":
      return "Waiting for an iPad to mark this step done.";
    case "piece-check":
      return "Waiting for an iPad to confirm or skip this step.";
    case "skull-count":
      return "Waiting for an iPad to count the skulls.";
    case "session": {
      const session = sessionBoard(view);
      if (session.dropped !== null) return "Waiting for an iPad to join.";
      if (session.confirm) return "Waiting for an iPad to answer.";
      return "Waiting for an iPad to go on, start a new game, or be done for tonight.";
    }
    case "session-over":
      return "";
    default:
      return "Waiting.";
  }
};

/** SCR-022: the base board setup steps, one per line on the screen level. */
export const baseBoardSteps = (view: BoardView): string[] =>
  publicLine(view)
    .split("\n")
    .filter((line) => line.trim() !== "");

/**
 * Pick story starts with the volume step on the connect track (DEC-903). The line is at full
 * strength from the first view (`live` stays for the panel and is always true). Null on Play
 * without Tower and once an iPad has kept a volume: the story list shows.
 */
export const volumeLine = (view: BoardView): { line: string; live: true } | null => {
  if (view.screen !== "pick-story") return null;
  const level = view.levels.find((row) => row.id === "volume-line");
  return level ? { line: level.shows, live: true } : null;
};

/** A failed connect or calibrate shows this status above the tower question (MEC-039 .11). */
export const towerChoiceStatus = (view: BoardView): string | null => {
  const label = screenLevel(view)?.label ?? "";
  return label === "Tower not found" ? label : null;
};

/** The corner QR stays on the board from the first join until the party picks heroes (DEC-274). */
export const CORNER_QR_SCREENS = new Set<ViewScreen>([
  "base-board",
  "tower-choice",
  "tower-wake",
  "pick-story",
  "game-settings",
]);
