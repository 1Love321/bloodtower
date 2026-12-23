"use client";

// One player for every take of a sound (#1252). Changing the take keeps the moment, and the gain is
// set on the way to the speakers, so no file is touched.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Recording } from "./decode.ts";
import { gainOf } from "./levels.ts";

type Running = { source: AudioBufferSourceNode; gain: GainNode; started: number };

export function usePlayer(
  recording: Recording | null,
  decibels: number,
  onError: (detail: string) => void,
) {
  const context = useRef<AudioContext | null>(null);
  const running = useRef<Running | null>(null);
  /** The author pressed play. It stays true while the next take is still opening. */
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const place = useRef(0);
  const level = useRef(decibels);
  level.current = decibels;
  const failed = useRef(onError);
  failed.current = onError;

  const now = useCallback(() => {
    const run = running.current;
    return run && context.current ? context.current.currentTime - run.started : place.current;
  }, []);
  const halt = useCallback(() => {
    const run = running.current;
    if (!run) return;
    place.current = now();
    running.current = null;
    run.source.onended = null;
    run.source.stop();
    run.source.disconnect();
    run.gain.disconnect();
  }, [now]);

  const begin = useCallback(
    (take: Recording) => {
      halt();
      context.current ??= new AudioContext();
      const ctx = context.current;
      const from = place.current < take.seconds - 0.02 ? Math.max(0, place.current) : 0;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = take.buffer;
      gain.gain.value = gainOf(level.current);
      source.connect(gain).connect(ctx.destination);
      source.onended = () => {
        if (running.current?.source !== source) return;
        running.current = null;
        place.current = 0;
        setAt(0);
        setPlaying(false);
      };
      const run = { source, gain, started: ctx.currentTime - from };
      running.current = run;
      source.start(0, from);
      ctx.resume().catch((error: unknown) => {
        if (running.current !== run) return;
        halt();
        setPlaying(false);
        failed.current(String(error));
      });
    },
    [halt],
  );

  // The next take starts at the moment this one had reached.
  useEffect(() => {
    if (playing && recording) begin(recording);
    else halt();
    return halt;
  }, [playing, recording, begin, halt]);
  useEffect(() => {
    if (running.current) running.current.gain.gain.value = gainOf(decibels);
  }, [decibels]);
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      setAt(now());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, now]);
  useEffect(
    () => () => {
      const ctx = context.current;
      context.current = null;
      ctx?.close().catch((error: unknown) => {
        console.error(`[GF_MEDIA_PLAY] cannot close the player: ${String(error)}`);
      });
    },
    [],
  );

  const stop = useCallback(() => setPlaying(false), []);
  return {
    playing,
    at,
    stop,
    toggle: () => setPlaying((on) => !on),
    seek: (to: number) => {
      halt();
      place.current = to;
      setAt(to);
      if (playing && recording) begin(recording);
    },
  };
}
