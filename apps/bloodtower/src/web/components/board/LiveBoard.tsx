"use client";

import {
  type BoardView,
  isOpeningMomentId,
  OPENING_PLACEHOLDER,
  type ViewScreen,
} from "bloodtower-protocols";
import { useEffect, useRef, useState } from "react";
import { AUDIO_START_REFUSED, bindStoryBoardAudioErrors } from "../../lib/audio/audioError.ts";
import { audioPackId, isVisualMoment, pickLayers } from "../../lib/audio/layers.ts";
import { type PackedLine, playOnView, type SeenPlay } from "../../lib/audio/packedLine.ts";
import { useStoryAudio } from "../../lib/audio/storyAudio.tsx";
import { moodFile } from "../../lib/audio/tracks.ts";
import { waitingStoryboard } from "../../lib/boardView";
import { type ErrorToast, pushErrorToast, visibleErrorToasts } from "../../lib/errorToasts.ts";
import {
  pageLogContext,
  reconnectLog,
  reportPageLog,
  setPageLogContext,
  setPageLogSocket,
} from "../../lib/pageLog.ts";
import { ScreenMarkBadge } from "../../lib/ScreenMarkBadge.tsx";
import { openSession, type SessionClient, sessionUrl, storyboardHello } from "../../lib/session";
import { CoreStoryBoard } from "./CoreStoryBoard";
import { PackedLineScene } from "./PackedLineScene.tsx";
import { StageLayer } from "./StageLayer.tsx";
import { StoryToasts } from "./StoryToasts.tsx";

/** The story board for a live session. Display only (protocol v2 `boardView`). */
export function LiveBoard() {
  const audio = useStoryAudio();
  const voice = audio.muted ? 0 : audio.levels.voice;
  const [state, setState] = useState<BoardView>(waitingStoryboard());
  const [notice, setNotice] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ErrorToast[]>([]);
  const [debug, setDebug] = useState(false);
  const client = useRef<SessionClient | null>(null);
  const screen = useRef<ViewScreen>(state.screen);
  // The demo's packed line (A1-8b-2): played only when this page sees a new play start.
  const seenPlay = useRef<SeenPlay>(undefined);
  const [packedLine, setPackedLine] = useState<PackedLine | null>(null);

  useEffect(() => {
    const opening =
      state.narration &&
      isOpeningMomentId(state.narration.lineId) &&
      state.narration.text !== OPENING_PLACEHOLDER;
    const night = opening && moodFile("test", "night-1");
    audio.update(
      night
        ? { ambient: night, music: null }
        : pickLayers({
            screen: state.screen,
            packId: audioPackId(state),
            visual: isVisualMoment(state.narration),
          }),
    );
  }, [audio, state]);

  useEffect(() => {
    return bindStoryBoardAudioErrors((entry) => {
      const now = Date.now();
      setToasts((current) => pushErrorToast(visibleErrorToasts(current, now), entry, now));
    });
  }, []);

  useEffect(() => {
    setDebug(new URLSearchParams(window.location.search).get("debug") === "1");
    const clearContext = setPageLogContext(() => ({
      source: "board",
      device: null,
      session: null,
      screen: screen.current,
    }));
    const clearSocket = setPageLogSocket((entry) => client.current?.sendLog(entry) ?? false);
    const session = openSession({
      url: sessionUrl(window.location, process.env.NEXT_PUBLIC_WS_URL),
      hello: storyboardHello(),
      onLive: () => undefined,
      onWelcome: () => undefined,
      onReconnect: () => {
        void reportPageLog({ ...reconnectLog(), source: "board" });
      },
      onLogged: (entry) => {
        // The audio player already toasted this refusal. The host echo would count it twice.
        if (entry.code === AUDIO_START_REFUSED) return;
        const now = Date.now();
        setToasts((current) => pushErrorToast(visibleErrorToasts(current, now), entry, now));
      },
      onBoardView: (next) => {
        screen.current = next.screen;
        const played = playOnView(seenPlay.current, next.packedLine);
        seenPlay.current = played.seen;
        if (played.start) setPackedLine(played.start);
        setNotice(null);
        setState(next);
      },
      onDeviceView: () => undefined,
      onError: (error) => setNotice(`${error.code}: ${error.message}`),
      onLocalError: (error) => {
        const context = pageLogContext();
        void reportPageLog({
          level: "error",
          code: error.code,
          message: error.message,
          source: "board",
          screen: context.screen,
        });
        setNotice(`${error.code}: ${error.message}`);
      },
    });
    client.current = session;
    return () => {
      session.close();
      clearSocket();
      clearContext();
    };
  }, []);

  useEffect(() => {
    if (toasts.length === 0) return;
    const delay = Math.max(0, Math.min(...toasts.map((toast) => toast.until - Date.now())));
    const timer = setTimeout(() => {
      setToasts((current) => visibleErrorToasts(current, Date.now()));
    }, delay);
    return () => clearTimeout(timer);
  }, [toasts]);

  return (
    <>
      <StageLayer stage={state.stage ?? null} muted={voice === 0} />
      <StoryToasts toasts={toasts} />
      {notice ? (
        <p className="bt-board-notice" role="status">
          {notice}
        </p>
      ) : null}
      <CoreStoryBoard
        view={state}
        debug={debug}
        voiceVolume={voice}
        onNarrationEnd={(lineId) => client.current?.sendNarrationEnded(lineId) ?? false}
      />
      {packedLine ? (
        <PackedLineScene
          key={packedLine.play}
          line={packedLine}
          volume={voice}
          onDone={() => setPackedLine(null)}
        />
      ) : null}
      <ScreenMarkBadge />
    </>
  );
}
