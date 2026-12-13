"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { BoardLantern } from "./BoardLantern.tsx";
import { registerStageSlot, unregisterStageSlot } from "./StageLayer.tsx";

/**
 * Faded map + fog + dark-corners backdrop for all v4.1 play screens (#1056, game-look.md §4b).
 * No red map circles and no circles on the bottom corners. Startup screens keep `BoardBackdrop`.
 */
export function BoardBackdropV4() {
  return (
    <div className="bt-board-backdrop bt-v4-backdrop" aria-hidden="true">
      <svg
        className="bt-v4-map"
        viewBox="0 0 1920 1080"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <g fill="none" stroke="#c9b182" strokeWidth="3">
          <path d="M-20 260 C 260 180 340 420 620 340 S 980 120 1260 240 S 1680 400 1940 300" />
          <path d="M-20 760 C 220 690 420 880 700 800 S 1080 640 1380 780 S 1760 940 1940 820" />
          <path d="M300 -20 C 380 200 240 380 330 560 S 200 900 280 1100" />
          <path d="M1600 -20 C 1520 220 1720 440 1640 660 S 1780 920 1700 1100" />
          <path
            strokeDasharray="14 16"
            d="M90 940 L 300 700 L 160 520 L 260 300 M 1660 190 L 1810 470 L 1700 690 L 1850 900"
          />
        </g>
        <g fill="none" stroke="#c9b182" strokeWidth="2">
          <path d="M70 140 l34 -52 34 52 M120 160 l28 -42 28 42 M1760 110 l34 -52 34 52 M1810 140 l28 -42 28 42 M120 860 l30 -46 30 46 M1780 800 l30 -46 30 46" />
          <path d="M180 640 v-70 h14 v14 h14 v-14 h14 v70 z M1740 380 v-70 h14 v14 h14 v-14 h14 v70 z" />
        </g>
      </svg>
      <div className="bt-v4-fog" aria-hidden="true" />
      <div className="bt-v4-corners" aria-hidden="true" />
    </div>
  );
}

/**
 * Story board v4.1 bronze 1312x738 ornate frame shell (#1056, game-look.md §4b).
 *
 * - Mounts pack-v3 `StageLayer` inside the 1312x738 art area via the registered stage slot.
 * - Renders play scene overlays inside the art area without shrinking or obscuring the frame.
 * - Keeps the dedicated bottom caption band (2 lines max, >= 28px at 1080p) strictly below the
 *   bronze frame.
 * - Places the animated bottom-left lantern (60x129) and bottom-right flourish (130x90) in the
 *   stage corners, clear of the top-aligned side-border ledger.
 */
export function BoardFrame({
  lanternLit,
  captions,
  captionHint,
  children,
}: {
  lanternLit: boolean;
  /** Up to 2 caption lines shown in the dedicated bottom caption band. */
  captions: readonly string[];
  /** Optional first-time hint metadata when a caption hint is shown in the band. */
  captionHint?: { id: string; holdMs: number } | null;
  children: ReactNode;
}) {
  const stageSlotRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = stageSlotRef.current;
    if (!node) return;
    registerStageSlot(node);
    return () => unregisterStageSlot(node);
  }, []);

  const visibleCaptions = captions.filter((line) => line.trim().length > 0).slice(0, 2);

  return (
    <div className="bt-v4-stage" data-board-stage="v4.1">
      <section className="bt-v4-frame" data-board-frame="v4.1">
        <div className="bt-v4-art" data-board-art="">
          <div className="bt-v4-stage-slot" data-board-art-stage="" ref={stageSlotRef} />
          <div className="bt-v4-art-content">{children}</div>
        </div>
      </section>

      <footer
        className="bt-v4-caption-band"
        data-caption-band=""
        data-hint={captionHint?.id}
        data-hint-kind={captionHint ? "caption" : undefined}
        data-hold-ms={captionHint?.holdMs}
        role={captionHint ? "status" : undefined}
        aria-live="polite"
      >
        {visibleCaptions.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: at most two ordered caption lines
          <p key={`${index}-${line}`} className="bt-v4-caption-line" data-caption-line="">
            {line}
          </p>
        ))}
      </footer>

      <BoardLantern lit={lanternLit} />

      <svg
        className="bt-v4-flourish"
        data-board-flourish=""
        viewBox="0 0 130 90"
        aria-hidden="true"
      >
        <path
          d="M128 4 C 124 50 96 82 44 84 C 18 85 6 70 14 60 C 22 50 40 56 34 66 M128 4 C 108 34 80 44 62 34 C 50 27 56 14 68 18 M2 88 H128 M128 88 V30"
          fill="none"
          stroke="#a9814a"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
