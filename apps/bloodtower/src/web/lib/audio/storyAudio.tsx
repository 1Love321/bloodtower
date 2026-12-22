"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BoardAudio, installBtAudioHook } from "./boardAudio.ts";
import type { Layers } from "./layers.ts";
import { type Channel, DEFAULT_LEVELS, type Levels, readLevels, writeLevels } from "./levels.ts";
import { macPointer } from "./macPointer.ts";
import { readSoundOn, writeSoundOn } from "./soundOn.ts";

/** Landing page and Story board. iPad routes (`/device`, `/join`) are not here. */
export const isStoryAudioRoute = (pathname: string): boolean => {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return path === "/" || path === "/board";
};

let singleton: BoardAudio | null = null;

/** One player for the document. A remount reuses it, so a screen change cannot stop the bed. */
export const storyBoardAudio = (levels: Levels): BoardAudio => {
  if (!singleton) singleton = new BoardAudio(levels);
  return singleton;
};

/** Test isolation. Production never calls this. */
export const resetStoryBoardAudioForTests = (): void => {
  singleton = null;
};

export let storyAudioProviderRenders = 0;

/** Test isolation. Production never calls this. */
export const resetStoryAudioProviderRenders = (): void => {
  storyAudioProviderRenders = 0;
};

const OpenBoardContext = createContext<(() => void) | null>(null);

/** Opens `/board` without a new document when the shell provides it. */
export const useOpenBoard = (): (() => void) => {
  const open = useContext(OpenBoardContext);
  return (
    open ??
    (() => {
      window.location.assign("/board");
    })
  );
};

const LeaveBoardContext = createContext<(() => void) | null>(null);

/** Goes back from the Story board to the landing, on the same page, so the sound carries on. */
export const useLeaveBoard = (): (() => void) => {
  const leave = useContext(LeaveBoardContext);
  return leave ?? (() => window.location.assign("/"));
};

export function OpenBoard({
  open,
  leave,
  children,
}: {
  open: () => void;
  leave: () => void;
  children: ReactNode;
}) {
  return (
    <LeaveBoardContext.Provider value={leave}>
      <OpenBoardContext.Provider value={open}>{children}</OpenBoardContext.Provider>
    </LeaveBoardContext.Provider>
  );
}

export interface StoryAudioApi {
  levels: Levels;
  /** The sound switch is off. Every sound this page makes obeys it, not only the shared player. */
  muted: boolean;
  /** The player is running. False with the switch on means the browser wants a click first. */
  running: boolean;
  setMuted: (muted: boolean) => void;
  /** Lowers the whole mix (1 is none), as the intro movie does to have the room to itself. */
  duck: (level: number) => void;
  reload: () => void;
  setLevel: (channel: Channel, level: number) => void;
  unlock: () => void;
  test: (channel: Channel) => void;
  update: (layers: Layers) => void;
}

const StoryAudioContext = createContext<StoryAudioApi | null>(null);

export const useStoryAudio = (): StoryAudioApi => {
  const api = useContext(StoryAudioContext);
  if (!api) throw new Error("Story audio is only on the landing page and the Story board.");
  return api;
};

function AudioProvider({ board, children }: { board: boolean; children: ReactNode }) {
  storyAudioProviderRenders += 1;
  const [levels, setLevels] = useState<Levels>(DEFAULT_LEVELS);
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const [muted, setMutedState] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const saved = readLevels(window.localStorage);
    levelsRef.current = saved;
    setLevels(saved);
    const audio = storyBoardAudio(saved);
    audio.setLevels(saved);
    installBtAudioHook(audio);
    const on = readSoundOn(window.localStorage);
    audio.setMuted(!on);
    setMutedState(!on);
    audio.onState(() => setRunning(audio.running));
    if (on && macPointer()) audio.tryStart();
    setRunning(audio.running);
    return () => audio.onState(null);
  }, []);

  // A TV that reloads on `/board` has no landing click to start from: its first click or key does it.
  useEffect(() => {
    if (!board || muted || running || !macPointer()) return;
    const start = (event: Event) => {
      if (event.isTrusted) storyBoardAudio(levelsRef.current).unlock();
    };
    window.addEventListener("click", start);
    window.addEventListener("keydown", start);
    return () => {
      window.removeEventListener("click", start);
      window.removeEventListener("keydown", start);
    };
  }, [board, muted, running]);

  const api = useMemo<StoryAudioApi>(
    () => ({
      levels,
      muted,
      running,
      setMuted: (next) => {
        writeSoundOn(window.localStorage, !next);
        setMutedState(next);
        const audio = storyBoardAudio(levelsRef.current);
        audio.setMuted(next);
        installBtAudioHook(audio);
      },
      duck: (level) => {
        storyBoardAudio(levelsRef.current).setDuck(level);
      },
      reload: () => {
        const saved = readLevels(window.localStorage);
        levelsRef.current = saved;
        setLevels(saved);
        const audio = storyBoardAudio(saved);
        audio.setLevels(saved);
        installBtAudioHook(audio);
      },
      setLevel: (channel, level) => {
        const next = { ...levelsRef.current, [channel]: level };
        levelsRef.current = next;
        setLevels(next);
        writeLevels(window.localStorage, next);
        const audio = storyBoardAudio(next);
        audio.setLevels(next);
        installBtAudioHook(audio);
      },
      unlock: () => {
        const audio = storyBoardAudio(levelsRef.current);
        audio.setLevels(levelsRef.current);
        installBtAudioHook(audio);
        audio.unlock();
      },
      test: (channel) => {
        storyBoardAudio(levelsRef.current).test(channel);
      },
      update: (layers) => {
        storyBoardAudio(levelsRef.current).update(layers);
      },
    }),
    [levels, muted, running],
  );

  return <StoryAudioContext.Provider value={api}>{children}</StoryAudioContext.Provider>;
}

/**
 * Mounts the shared player on the landing page and the Story board only.
 * `/device` and `/join` render their pages with no player.
 */
export function StoryAudioFrame({
  pathname,
  children,
}: {
  pathname: string;
  children?: ReactNode;
}) {
  if (!isStoryAudioRoute(pathname)) return children;
  const board = pathname.startsWith("/board");
  return <AudioProvider board={board}>{children}</AudioProvider>;
}
