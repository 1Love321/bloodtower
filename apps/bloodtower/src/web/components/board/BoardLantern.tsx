"use client";

import { useEffect, useState } from "react";
import { reportPageLog } from "../../lib/pageLog.ts";
import { pageServerOrigin } from "../../lib/serverOrigin.ts";

/** Base-pack lantern asset IDs (#1053, packs/fixture/base/pack.json). */
export const LANTERN_LIT_ASSET_ID = "board.lantern";
export const LANTERN_EXTINGUISHED_ASSET_ID = "board.lantern~extinguished";

const FLARE_DURATION_MS = 900;
const FLARE_MIN_DELAY_MS = 4000;
const FLARE_JITTER_MS = 9000;

/** Host URL for the Base-pack lantern asset by id (lit or extinguished). */
export const lanternAssetUrl = (lit: boolean, origin: string = pageServerOrigin()): string =>
  `${origin}/packs/base/by-id/${encodeURIComponent(
    lit ? LANTERN_LIT_ASSET_ID : LANTERN_EXTINGUISHED_ASSET_ID,
  )}`;

/**
 * Bottom-left animated lantern for the Story board v4.1 shell (#1056, game-look.md §4b).
 *
 * - Lit during play, OutcomeVote, and Win: strong irregular flicker + random idle flare (not tied
 *   to game state).
 * - Extinguished on Loss: dark glass, no glow, no animation.
 * - `prefers-reduced-motion: reduce`: steady warm glow, no flicker or flare.
 * - Loads Base-pack lantern art by id when present (rendered via CSS background-image so no extra
 *   `<img>` enters the board tree), falling back cleanly to the drawn SVG/CSS lantern until
 *   Illusionist's Base-pack art lands.
 */
export function BoardLantern({ lit }: { lit: boolean }) {
  const [flaring, setFlaring] = useState(false);
  const [packArtUrl, setPackArtUrl] = useState<string | null>(null);

  // Probe the Base-pack lantern asset by id; fall back to SVG/CSS if absent.
  useEffect(() => {
    let active = true;
    const url = lanternAssetUrl(lit);
    setPackArtUrl(null);
    const probe = new Image();
    probe.onload = () => {
      if (active) setPackArtUrl(url);
    };
    probe.onerror = () => {
      if (!active) return;
      setPackArtUrl(null);
      // Expected while Base-pack lantern art is absent; fully recovered with SVG/CSS fallback (decision 0003).
      void reportPageLog({
        level: "debug",
        code: "lantern-art-fallback",
        message: `Base-pack lantern art unavailable at ${url}; using SVG/CSS fallback.`,
        source: "board",
      });
    };
    probe.src = url;
    return () => {
      active = false;
      probe.onload = null;
      probe.onerror = null;
    };
  }, [lit]);

  // Random idle flare when lit, never tied to game state, suppressed under reduced motion.
  useEffect(() => {
    if (!lit) {
      setFlaring(false);
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let flareTimer: number | null = null;
    let resetTimer: number | null = null;
    let active = true;

    const schedule = () => {
      if (!active) return;
      const delay = FLARE_MIN_DELAY_MS + Math.random() * FLARE_JITTER_MS;
      flareTimer = window.setTimeout(() => {
        if (!active) return;
        if (!reduced.matches) {
          setFlaring(true);
          resetTimer = window.setTimeout(() => {
            if (active) setFlaring(false);
          }, FLARE_DURATION_MS);
        }
        schedule();
      }, delay);
    };

    schedule();
    return () => {
      active = false;
      if (flareTimer !== null) window.clearTimeout(flareTimer);
      if (resetTimer !== null) window.clearTimeout(resetTimer);
    };
  }, [lit]);

  const classes = ["bt-v4-lantern", lit ? "is-lit" : "is-off", lit && flaring ? "is-flare" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={classes}
      data-board-lantern=""
      data-lantern-state={lit ? "lit" : "extinguished"}
      data-lantern-source={packArtUrl ? "pack" : "fallback"}
      aria-hidden="true"
    >
      {packArtUrl ? (
        <div className="bt-v4-lantern-art" style={{ backgroundImage: `url("${packArtUrl}")` }}>
          {lit ? <div className="bt-v4-lantern-halo" /> : null}
        </div>
      ) : (
        <svg className="bt-v4-lantern-svg" viewBox="0 0 60 129" aria-hidden="true">
          {/* A hexagonal storm lantern: ring, vented dome, three leaded panes, a weighted foot. The
              light is widest at the flame and is gone before the frame and the captions. */}
          <defs>
            <radialGradient id="bt-v4-lantern-halo">
              <stop offset="0" stopColor="#ffd98a" stopOpacity=".7" />
              <stop offset=".3" stopColor="#f0a03c" stopOpacity=".32" />
              <stop offset=".65" stopColor="#e8892b" stopOpacity=".1" />
              <stop offset="1" stopColor="#e8892b" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="bt-v4-lantern-iron" x1="0" x2="1">
              <stop offset="0" stopColor="#1c130b" />
              <stop offset=".45" stopColor="#8a6537" />
              <stop offset=".6" stopColor="#5a3f22" />
              <stop offset="1" stopColor="#140d07" />
            </linearGradient>
            <radialGradient id="bt-v4-lantern-pane" cx=".5" cy=".62" r=".62">
              <stop offset="0" stopColor="#ffcf73" stopOpacity=".75" />
              <stop offset=".55" stopColor="#a8571a" stopOpacity=".5" />
              <stop offset="1" stopColor="#1a0f08" stopOpacity=".85" />
            </radialGradient>
          </defs>
          <circle
            className="bt-v4-lantern-glow"
            cx="30"
            cy="80"
            r="72"
            fill="url(#bt-v4-lantern-halo)"
          />
          <path
            d="M30 3 a8 8 0 1 1 -.01 0 Z M30 19 v7"
            fill="none"
            stroke="#8a6537"
            strokeWidth="2.6"
          />
          <path
            d="M27 26 h6 l2 5 q12 5 15 15 h-40 q3 -10 15 -15 Z"
            fill="url(#bt-v4-lantern-iron)"
            stroke="#a9814a"
            strokeWidth=".8"
          />
          <path d="M19 40 h5 M27.5 38 h5 M36 40 h5" stroke="#0b0806" strokeWidth="2" />
          <path d="M6 46 h48 l-3 6 h-42 Z" fill="url(#bt-v4-lantern-iron)" />
          <path d="M11 52 h38 l-4 56 h-30 Z" fill="#120b06" />
          <g className="bt-v4-lantern-glow">
            <path d="M11 52 h38 l-4 56 h-30 Z" fill="url(#bt-v4-lantern-pane)" />
          </g>
          <g className="bt-v4-lantern-flame">
            <path
              d="M30 64 C 39 78 41 87 37 95 C 34 101 26 101 23 95 C 19 87 24 79 30 64 Z"
              fill="#e8892b"
            />
            <path
              d="M30 77 C 35 86 35 92 32.5 96 C 31 98 29 98 27.5 96 C 25 92 26 86 30 77 Z"
              fill="#fff0c0"
            />
          </g>
          <path
            d="M11 52 l4 56 M49 52 l-4 56 M22 52 l1.5 56 M38 52 l-1.5 56 M27 108 v-8 h6 v8"
            fill="none"
            stroke="#4a3218"
            strokeWidth="2.2"
          />
          <path
            d="M12 108 h36 l5 8 h-46 Z M7 116 h46 v5 h-46 Z M14 121 h32 l2 6 h-36 Z"
            fill="url(#bt-v4-lantern-iron)"
            stroke="#a9814a"
            strokeWidth=".6"
          />
        </svg>
      )}
    </div>
  );
}
