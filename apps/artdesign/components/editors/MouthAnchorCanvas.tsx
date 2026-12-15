"use client";

// The framed portrait with its Mouth Anchor crosshair (#1047): drag it, or nudge it with the arrow
// keys (Shift for bigger steps). It only reports the point; the editor's footer saves it.
import { type PointerEvent, useRef, useState } from "react";
import type { Anchor } from "../../lib/authoring.ts";

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 1000) / 1000;

const STEPS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** `x 0.510 · y 0.500 · 33 × 32 px`; anything unknown reads as unavailable, never as zero. */
export function anchorReadout(
  point: Anchor | undefined,
  size: { w: number; h: number } | undefined,
): string {
  if (point === undefined) return "x unavailable · y unavailable · pixels unavailable";
  const px =
    size && size.w > 0 && size.h > 0
      ? `${Math.round(point.x * size.w)} × ${Math.round(point.y * size.h)} px`
      : "pixels unavailable";
  return `x ${point.x.toFixed(3)} · y ${point.y.toFixed(3)} · ${px}`;
}

export function MouthAnchorCanvas(props: {
  src: string;
  alt?: string | undefined;
  anchor: Anchor | undefined;
  /** The crosshair is showing (the `Mouth Anchor` toggle). */
  show: boolean;
  editable: boolean;
  onChange: (anchor: Anchor) => void;
  onLoadError: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | undefined>(undefined);
  const { anchor: point, show } = props;
  const editable = show && props.editable;

  const at = (event: PointerEvent<HTMLDivElement>): Anchor | undefined => {
    const rect = box.current?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0 || rect.height === 0) return undefined;
    return {
      x: round(clamp((event.clientX - rect.left) / rect.width)),
      y: round(clamp((event.clientY - rect.top) / rect.height)),
    };
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const next = at(event);
    if (next) props.onChange(next);
  };
  const image = (
    // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
    <img
      src={props.src}
      alt={props.alt ?? "Portrait"}
      draggable={false}
      onLoad={(event) =>
        setSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })
      }
      onError={props.onLoadError}
    />
  );

  return (
    <div className="anchor-stage">
      <style href="artdesign-anchor" precedence="medium">
        {CSS}
      </style>
      {show ? (
        <div
          ref={box}
          className={`anchor-box ${editable ? "editable" : ""}`}
          role="slider"
          aria-label="Mouth anchor"
          aria-disabled={!editable}
          aria-valuetext={point ? `x ${point.x}, y ${point.y}` : "not set"}
          aria-valuenow={point?.x}
          tabIndex={editable ? 0 : -1}
          onPointerDown={(event) => {
            if (!editable) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            setDragging(true);
            drag(event);
          }}
          onPointerMove={(event) => {
            if (dragging) drag(event);
          }}
          onPointerUp={(event) => {
            if (!dragging) return;
            setDragging(false);
            drag(event);
          }}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={(event) => {
            const move = STEPS[event.key];
            if (!editable || move === undefined) return;
            event.preventDefault();
            const step = event.shiftKey ? 0.05 : 0.01;
            const from = point ?? { x: 0.5, y: 0.5 };
            props.onChange({
              x: round(clamp(from.x + move[0] * step)),
              y: round(clamp(from.y + move[1] * step)),
            });
          }}
        >
          {image}
          {point && (
            <>
              <span className="crosshair-x" style={{ top: `${point.y * 100}%` }} />
              <span className="crosshair-y" style={{ left: `${point.x * 100}%` }} />
              <span
                className="anchor-dot"
                data-testid="anchor-dot"
                style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
              />
            </>
          )}
        </div>
      ) : (
        <div className="anchor-box">{image}</div>
      )}
      <p className="mono small anchor-readout" aria-live="polite">
        {anchorReadout(point, size)}
      </p>
    </div>
  );
}

const CSS = `
.anchor-stage { display: flex; flex-direction: column; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
.anchor-stage .anchor-box img { max-height: 46vh; min-width: 160px; }
.crosshair-x, .crosshair-y { position: absolute; background: var(--accent); opacity: 0.7; pointer-events: none; }
.crosshair-x { left: 0; right: 0; height: 1px; }
.crosshair-y { top: 0; bottom: 0; width: 1px; }
.anchor-readout { color: var(--secondary); margin: 0; }
`;
