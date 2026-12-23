"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Channel } from "../../lib/audio/levels.ts";
import { macPointer } from "../../lib/audio/macPointer.ts";
import { useOpenBoard, useStoryAudio } from "../../lib/audio/storyAudio.tsx";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { ScreenMarkBadge } from "../../lib/ScreenMarkBadge.tsx";
import { WINDOW_GLOWS } from "../board/boardWindowMask.ts";
import { SoundDialog } from "../board/SoundDialog.tsx";
import "../../styles/title-screen.css";
import { BLOOD_TOWER_BANNER_SRC } from "./banner.ts";
import { InkBats } from "./InkBats.tsx";
import { INTRO_CAPTIONS_URL, INTRO_MOVIE_URL, WINDOW_SILHOUETTE_URL } from "./introMovie.ts";
import { TitleMist } from "./TitleMist.tsx";

type IntroState = "idle" | "playing" | "paused" | "error";

/** Visual testing (#867): the landing, with the intro movie open, or with the Sound dialog. */
export const TITLE_VISUAL_STATES = ["landing", "intro", "sound"] as const;
export type TitleVariant = (typeof TITLE_VISUAL_STATES)[number];
export const TITLE_SCREEN = defineScreen({
  screen: "shell.title",
  role: "storyboard",
  variants: TITLE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/title/TitleScreen.tsx",
});

/** The intro draws over the Sound dialog when both are open. */
export const titleVariant = (introOpen: boolean, soundOpen: boolean): TitleVariant =>
  introOpen ? "intro" : soundOpen ? "sound" : "landing";

const isLinkTarget = (event: Event) => {
  const active = document.activeElement;
  if (active instanceof Element && active.closest("a")) return true;
  return event.target instanceof Element && Boolean(event.target.closest("a"));
};

const isIntroControlTarget = (event: Event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest('[data-action="intro-play"], [data-action="intro-close"], [data-intro-popover]')
  ) {
    return true;
  }
  return Boolean(document.querySelector("[data-intro-popover]"));
};

/**
 * A click anywhere on the screen ID badge (#883). Its ID and padding take no pointer events, so a
 * click there targets what is behind the badge and only the spot tells. A key on its Copy button
 * clicks at (0, 0), so the target tells that one.
 */
const isScreenBadgeClick = (event: MouseEvent) => {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("[data-screen-badge]")) return true;
  const box = document.querySelector("[data-screen-badge]")?.getBoundingClientRect();
  if (!box) return false;
  return (
    event.clientX >= box.left &&
    event.clientX <= box.right &&
    event.clientY >= box.top &&
    event.clientY <= box.bottom
  );
};

/**
 * A click on the landing screen opens the Story board on a Mac (a fine pointer).
 * That open stays in this document, so the audio context keeps playing.
 * Links, Sound, the intro movie controls, and the screen ID badge keep their own job.
 * A key unlocks audio and stays on `/`.
 */
const opensBoard = (event: Event) => {
  if (!event.isTrusted || !macPointer()) return false;
  if (!(event instanceof MouseEvent)) return false;
  if (isLinkTarget(event)) return false;
  if (isIntroControlTarget(event)) return false;
  if (isScreenBadgeClick(event)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest(
      '[data-action="sound"], [data-action="sound-toggle"], [data-sound-dialog], .bt-sound-backdrop',
    )
  ) {
    return false;
  }
  return true;
};

const unlocksAudio = (event: Event) => {
  if (!macPointer()) return false;
  if (isIntroControlTarget(event)) return false;
  if (event instanceof KeyboardEvent) {
    if (event.key === "Tab" || event.metaKey || event.ctrlKey) return false;
    if (isLinkTarget(event)) return false;
    return true;
  }
  if (event instanceof MouseEvent) {
    if (isLinkTarget(event)) return false;
    return true;
  }
  return false;
};

/** Opening title. The banner box stays open until Illusionist records a lockup path. */
export function TitleScreen() {
  const audio = useStoryAudio();
  const openBoard = useOpenBoard();
  const [soundOpen, setSoundOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);
  const [introState, setIntroState] = useState<IntroState>("idle");
  const [introError, setIntroError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const introButtonRef = useRef<HTMLButtonElement | null>(null);
  // Only the Mac at the TV plays sound, so only it draws the switch.
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(macPointer()), []);

  const unlockMac = () => {
    if (!macPointer()) return;
    audio.unlock();
  };
  const unlockRef = useRef(unlockMac);
  unlockRef.current = unlockMac;
  const openRef = useRef(openBoard);
  openRef.current = openBoard;

  const playMovie = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setIntroError(null);
    video.play().catch((error: unknown) => {
      // Skip leaves the page while the movie is still starting.
      if (error instanceof DOMException && error.name === "AbortError") return;
      void reportPageLog({
        level: "error",
        code: "intro-play",
        message: `Intro movie playback failed. ${error instanceof Error ? error.message : String(error)}`,
        source: "board",
        screen: "title",
      });
      setIntroState("error");
      setIntroError("Could not start the intro movie (BT-INTRO-PLAY).");
    });
  }, []);

  /** The movie has the room to itself: the landing's sound steps out, and comes back with it. */
  const openIntro = () => {
    audio.duck(0);
    if (!audio.muted) unlockMac();
    setIntroError(null);
    setIntroOpen(true);
  };

  const duckRef = useRef(audio.duck);
  duckRef.current = audio.duck;
  // Leaving the page with the intro open still gives the sound back to the board.
  useEffect(() => () => duckRef.current(1), []);
  const closeIntro = useCallback(() => {
    videoRef.current?.pause();
    duckRef.current(1);
    setIntroOpen(false);
    setIntroState("idle");
    setIntroError(null);
    introButtonRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (introOpen) playMovie();
  }, [introOpen, playMovie]);

  useEffect(() => {
    const onClick = (event: Event) => {
      if (unlocksAudio(event)) unlockRef.current();
      if (opensBoard(event)) openRef.current();
    };
    const onKey = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === "Escape" && introOpen) {
        event.preventDefault();
        closeIntro();
        return;
      }
      if (unlocksAudio(event)) unlockRef.current();
    };
    window.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [introOpen, closeIntro]);

  const openSound = () => {
    audio.reload();
    setSoundOpen(true);
    unlockMac();
  };

  const soundLabel = audio.muted ? "Sound off" : audio.running ? "Sound on" : "Start sound";
  const toggleSound = () => {
    if (audio.muted) {
      audio.setMuted(false);
      unlockMac();
    } else if (audio.running) audio.setMuted(true);
    else unlockMac();
  };

  const onLevelChange = (channel: Channel, level: number) => {
    audio.setLevel(channel, level);
  };

  return (
    <div
      {...screenMark(TITLE_SCREEN, titleVariant(introOpen, soundOpen), { intro: introState })}
      className="bt-title-page"
      data-screen="title"
    >
      <div className="bt-title-backdrop" aria-hidden="true">
        <TitleMist />
        <img
          className="bt-title-window-silhouette"
          src={WINDOW_SILHOUETTE_URL}
          alt=""
          aria-hidden="true"
          data-window-silhouette=""
        />
        <InkBats />
        {WINDOW_GLOWS.map((glow) => (
          <div
            key={glow.group}
            className="bt-title-window-glow"
            data-group={glow.group}
            aria-hidden="true"
            style={{
              backgroundImage: `url("${glow.url}")`,
              animationDuration: `${glow.durationS}s`,
              animationDelay: `${glow.delayS}s`,
            }}
          />
        ))}
      </div>
      <div className="bt-title-shell bt-ink-in">
        <p className="bt-title-kicker">Return to Dark Tower</p>
        <div className="bt-title-seal">
          <BloodTowerBanner />
          <img src="/avatars/keeper/portrait.png" alt="The Keeper" width={64} height={64} />
        </div>
        <p className="bt-title-omen">
          “We left a light in the window.
          <br />
          Something on the hill lit one too.”
        </p>
        <nav className="bt-title-actions" aria-label="Choose where to play">
          <a
            className="bt-title-action"
            href="/board"
            onClick={(event) => {
              if (!macPointer()) return;
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              unlockMac();
              openBoard();
            }}
          >
            <span className="bt-title-action-label">Story board</span>
            <p className="bt-title-action-hint">Open the tale on the TV</p>
          </a>
          <a className="bt-title-action" href="/join">
            <span className="bt-title-action-label">Hunter</span>
            <p className="bt-title-action-hint">Join on an iPad</p>
          </a>
        </nav>
        <div className="bt-title-controls">
          {/* @bt-visual-ignore: device capability (only the Mac at the TV plays sound), not screen state */}
          {mac ? (
            <button
              type="button"
              className="bt-title-sound bt-title-toggle"
              data-action="sound-toggle"
              data-sound={audio.muted ? "off" : audio.running ? "on" : "waiting"}
              onClick={toggleSound}
            >
              {soundLabel}
            </button>
          ) : null}
          <button
            type="button"
            ref={introButtonRef}
            className="bt-title-sound"
            data-action="intro-play"
            onClick={openIntro}
          >
            Play intro
          </button>
          <button type="button" className="bt-title-sound" data-action="sound" onClick={openSound}>
            Levels
          </button>
        </div>
      </div>
      {introOpen ? (
        <div
          className="bt-intro-popover"
          data-intro-popover=""
          data-intro-state={introState}
          role="dialog"
          aria-modal="true"
          aria-label="Blood Tower intro movie"
        >
          <video
            ref={videoRef}
            className="bt-intro-video"
            src={INTRO_MOVIE_URL}
            muted={audio.muted}
            playsInline
            preload="auto"
            onPlay={() => setIntroState("playing")}
            onPause={(event) => {
              if (!event.currentTarget.ended) setIntroState("paused");
            }}
            onEnded={closeIntro}
            onError={(event) => {
              void reportPageLog({
                level: "error",
                code: "intro-load",
                message: `Intro movie failed to load. ${
                  event.currentTarget.error?.message ?? "The media element reported no message."
                }`,
                source: "board",
                screen: "title",
              });
              setIntroState("error");
              setIntroError("Intro movie could not be loaded (BT-INTRO-LOAD).");
            }}
          >
            <track kind="captions" src={INTRO_CAPTIONS_URL} srcLang="en" label="English" />
          </video>
          {/* A click anywhere on the movie skips it. Skip is the one the keyboard reaches. */}
          <button
            type="button"
            className="bt-intro-scrim"
            aria-hidden="true"
            tabIndex={-1}
            onClick={closeIntro}
          />
          {introError ? (
            <p className="bt-intro-error" role="alert">
              {introError}
            </p>
          ) : null}
          <div className="bt-intro-controls">
            {introState === "paused" ? (
              <button
                type="button"
                className="bt-intro-control"
                data-action="intro-play"
                onClick={playMovie}
              >
                Play
              </button>
            ) : null}
            <button
              type="button"
              className="bt-intro-control"
              data-action="intro-close"
              onClick={closeIntro}
            >
              {introError ? "Back" : "Skip"}
            </button>
          </div>
        </div>
      ) : null}
      {soundOpen ? (
        <SoundDialog
          levels={audio.levels}
          onLevelChange={onLevelChange}
          onTest={(channel) => {
            if (!macPointer()) return;
            unlockMac();
            audio.test(channel);
          }}
          onContinue={() => setSoundOpen(false)}
        />
      ) : null}
      <ScreenMarkBadge />
    </div>
  );
}

function BloodTowerBanner() {
  if (BLOOD_TOWER_BANNER_SRC) {
    return (
      <img
        className="bt-title-banner"
        data-banner=""
        data-banner-src={BLOOD_TOWER_BANNER_SRC}
        src={BLOOD_TOWER_BANNER_SRC}
        alt="Blood Tower"
      />
    );
  }
  return (
    <svg
      className="bt-title-banner"
      data-banner=""
      data-banner-src=""
      role="img"
      aria-label="Blood Tower"
      viewBox="0 0 320 16"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M0 8 138 7 147 8 138 9ZM150 8 160 1 170 8 160 15ZM173 8 182 7 320 8 182 9Z"
      />
    </svg>
  );
}
