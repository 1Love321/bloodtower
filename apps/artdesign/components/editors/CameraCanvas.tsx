"use client";

// The framed 16:9 painting with its camera move (#1048): the Start and End crop frames and the
// path between the keyframes, `Play Motion` on the shared stage player, and the Glow Mask overlay.
// Frames drag to pan, their corner drags to zoom; arrows and +/- do the same from the keyboard.
import type { CameraMove } from "@dark-tower/pack-core";
import { type StageErrorCode, type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import { type PointerEvent, useRef, useState } from "react";
import { packMediaUrl } from "../../lib/stage.ts";
import { asNotice, call, type Notice } from "../api.ts";
import { secondsText } from "./MediaTakesTab.tsx";

type Keyframe = CameraMove["keyframes"][number];

const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));
const round = (n: number) => Math.round(n * 1000) / 1000;

/** The part of the picture a keyframe shows, 0..1: its point stays where it is as it zooms. */
export function cropOf(frame: Keyframe): { left: number; top: number; size: number } {
  const size = 1 / frame.zoom;
  return { left: frame.x * (1 - size), top: frame.y * (1 - size), size };
}

/** The keyframe whose crop has this top-left corner and size. */
export function keyframeAt(frame: Keyframe, left: number, top: number, size: number): Keyframe {
  const width = clamp(size, 0.25, 1);
  const room = 1 - width;
  // At zoom 1 there is nothing to pan, so the point is kept.
  return {
    ...frame,
    x: room <= 0 ? frame.x : round(clamp(left / room)),
    y: room <= 0 ? frame.y : round(clamp(top / room)),
    zoom: round(1 / width),
  };
}

const finite = (frame: Keyframe) => [frame.x, frame.y, frame.zoom].every(Number.isFinite);

type Glow = { file: string; pack: string; exists: boolean };

type Drag = { index: number; corner: boolean; dx: number; dy: number };

export function CameraCanvas(props: {
  /** The painting's URL. */
  src: string;
  alt: string;
  packId: string;
  /** The asset whose move and glow mask these are. */
  id: string;
  move: CameraMove | undefined;
  /** The move is valid, so it can play. */
  playable: boolean;
  editable: boolean;
  library: StageLibrary;
  onChange: (move: CameraMove) => void;
  onLoadError: () => void;
  onError: (notice: Notice) => void;
}) {
  const { move, editable } = props;
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [playing, setPlaying] = useState(0);
  const [glowOn, setGlowOn] = useState(false);
  const [glow, setGlow] = useState<Glow | Notice | undefined>(undefined);
  const frames = move?.keyframes ?? [];
  const ends = frames.length < 2 ? [] : [0, frames.length - 1];

  const put = (index: number, next: Keyframe) => {
    if (move === undefined) return;
    props.onChange({
      ...move,
      keyframes: move.keyframes.map((frame, at) => (at === index ? next : frame)),
    });
  };
  const at = (event: PointerEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0 || rect.height === 0) return undefined;
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  };
  const start = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    const frame = frames[index];
    const point = at(event);
    if (!editable || frame === undefined || point === undefined) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const crop = cropOf(frame);
    setDrag({
      index,
      corner: (event.target as HTMLElement).dataset.corner !== undefined,
      dx: point.x - crop.left,
      dy: point.y - crop.top,
    });
  };
  const follow = (event: PointerEvent) => {
    const point = at(event);
    const frame = drag === null ? undefined : frames[drag.index];
    if (drag === null || frame === undefined || point === undefined) return;
    const crop = cropOf(frame);
    put(
      drag.index,
      drag.corner
        ? keyframeAt(frame, crop.left, crop.top, Math.max(point.x - crop.left, point.y - crop.top))
        : keyframeAt(frame, point.x - drag.dx, point.y - drag.dy, crop.size),
    );
  };
  const nudge = (key: string, big: boolean, index: number): boolean => {
    const frame = frames[index];
    if (!editable || frame === undefined) return false;
    const step = big ? 0.05 : 0.01;
    const next: Partial<Keyframe> | undefined =
      key === "ArrowLeft"
        ? { x: round(clamp(frame.x - step)) }
        : key === "ArrowRight"
          ? { x: round(clamp(frame.x + step)) }
          : key === "ArrowUp"
            ? { y: round(clamp(frame.y - step)) }
            : key === "ArrowDown"
              ? { y: round(clamp(frame.y + step)) }
              : key === "+" || key === "="
                ? { zoom: round(clamp(frame.zoom + 0.1, 1, 4)) }
                : key === "-"
                  ? { zoom: round(clamp(frame.zoom - 0.1, 1, 4)) }
                  : undefined;
    if (next === undefined) return false;
    put(index, { ...frame, ...next });
    return true;
  };

  const toggleGlow = async () => {
    const next = !glowOn;
    setGlowOn(next);
    if (!next) return;
    setGlow(undefined);
    try {
      const body = await call<{ glow: Glow }>("/api/studio", "POST", {
        pack: props.packId,
        action: "glow",
        id: props.id,
      });
      setGlow(body.glow);
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] glow mask of ${props.id}: ${notice.message}`);
      setGlow(notice);
      props.onError(notice);
    }
  };
  const report = (message: string, code: StageErrorCode) => {
    console.error(`[GF_STAGE] ${code}: ${message}`);
    props.onError({ code: "GF_STAGE", message: `${code}: ${message}` });
  };

  return (
    <div className="camera-canvas">
      <style href="artdesign-camera" precedence="medium">
        {CSS}
      </style>
      {playing > 0 && props.playable ? (
        <div className="canvas-frame" data-testid="motion-player">
          <StagePlayer
            key={playing}
            className="stage motion-stage"
            library={props.library}
            beat={{ id: "artdesign.motion", ref: props.id, key: playing }}
            cameraMoves
            onError={report}
          />
        </div>
      ) : (
        <div ref={box} className="canvas-frame" data-testid="camera-frame">
          {/* biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media. */}
          <img src={props.src} alt={props.alt} draggable={false} onError={props.onLoadError} />
          {glowOn && glow !== undefined && "exists" in glow && glow.exists && (
            // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
            <img
              className="glow-overlay"
              src={packMediaUrl(glow.pack, glow.file)}
              alt="Glow mask"
              onError={() => {
                const message = `cannot load ${glow.pack}/${glow.file}`;
                console.error(`[GF_MEDIA_LOAD] ${message}`);
                props.onError({ code: "GF_MEDIA_LOAD", message });
              }}
            />
          )}
          {ends.length > 0 && frames.every(finite) && (
            <>
              <svg
                className="motion-path"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                role="img"
                aria-label="Motion path"
              >
                <polyline
                  points={frames
                    .map((frame) => {
                      const crop = cropOf(frame);
                      return `${(crop.left + crop.size / 2) * 100},${(crop.top + crop.size / 2) * 100}`;
                    })
                    .join(" ")}
                />
              </svg>
              {ends.map((index, end) => {
                const frame = frames[index] as Keyframe;
                const crop = cropOf(frame);
                const name = end === 0 ? "Start" : "End";
                return (
                  <button
                    key={name}
                    type="button"
                    className={`crop crop-${name.toLowerCase()}`}
                    aria-label={`${name} frame: x ${frame.x}, y ${frame.y}, zoom ${frame.zoom}`}
                    disabled={!editable}
                    style={{
                      left: `${crop.left * 100}%`,
                      top: `${crop.top * 100}%`,
                      width: `${crop.size * 100}%`,
                      height: `${crop.size * 100}%`,
                    }}
                    onPointerDown={(event) => start(event, index)}
                    onPointerMove={follow}
                    onPointerUp={() => setDrag(null)}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={(event) => {
                      if (nudge(event.key, event.shiftKey, index)) event.preventDefault();
                    }}
                  >
                    <span className="crop-name">{name}</span>
                    <span className="crop-corner" data-corner="" />
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
      <div className="transport" role="toolbar" aria-label="Camera controls">
        {move !== undefined && (
          <>
            <button
              type="button"
              disabled={!props.playable}
              onClick={() => setPlaying((n) => n + 1)}
            >
              Play Motion
            </button>
            {playing > 0 && (
              <button type="button" onClick={() => setPlaying(0)}>
                Edit frames
              </button>
            )}
          </>
        )}
        <span className="muted small mono">
          {move === undefined ? "No camera move" : `Duration ${secondsText(move)}`}
        </span>
        <button type="button" aria-pressed={glowOn} onClick={() => void toggleGlow()}>
          Glow Mask
        </button>
      </div>
      {glowOn && glow !== undefined && "exists" in glow && !glow.exists && (
        <p className="muted small">No glow mask yet. Attach or render one under Media & Takes.</p>
      )}
      {glowOn && glow !== undefined && "code" in glow && (
        <p className="small" role="alert">
          <span className="code">{glow.code}</span> {glow.message}
        </p>
      )}
    </div>
  );
}

const CSS = `
.camera-canvas { display: flex; flex-direction: column; gap: 12px; }
.camera-canvas .motion-stage { position: absolute; inset: 0; height: 100%; aspect-ratio: 16 / 9; }
.camera-canvas .glow-overlay { mix-blend-mode: screen; pointer-events: none; }
.motion-path { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.motion-path polyline { fill: none; stroke: var(--text); stroke-width: 1.5px; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.camera-canvas button.crop { position: absolute; padding: 0; background: transparent; border: 2px solid var(--accent); border-radius: 2px; touch-action: none; cursor: move; opacity: 1; }
.camera-canvas button.crop-end { border-style: dashed; }
.crop-name { position: absolute; top: 2px; left: 4px; font-size: 11px; background: rgb(0 0 0 / 65%); padding: 0 4px; border-radius: 2px; }
.crop-end .crop-name { left: auto; right: 4px; }
.crop-corner { position: absolute; right: -2px; bottom: -2px; width: 12px; height: 12px; background: var(--accent); cursor: nwse-resize; }
`;
