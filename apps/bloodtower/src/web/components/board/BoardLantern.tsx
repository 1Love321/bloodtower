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
          <defs>
            <radialGradient id="bt-v4-lantern-halo">
              <stop offset="0" stopColor="#f5c451" stopOpacity=".75" />
              <stop offset=".45" stopColor="#e8892b" stopOpacity=".35" />
              <stop offset="1" stopColor="#e8892b" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle
            className="bt-v4-lantern-glow"
            cx="30"
            cy="78"
            r="62"
            fill="url(#bt-v4-lantern-halo)"
          />
          <g fill="none" stroke="#a9814a" strokeWidth="3">
            <circle cx="30" cy="10" r="8" />
            <path d="M30 18 V26" />
          </g>
          <path
            d="M14 42 L30 26 L46 42 Z M8 42 H52 V50 H8 Z M8 112 H52 V121 H8 Z M16 121 H44 V127 H16 Z"
            fill="#6b4a26"
            stroke="#a9814a"
            strokeWidth="1.5"
          />
          <rect
            x="13"
            y="50"
            width="34"
            height="62"
            fill="#1a1310"
            fillOpacity=".7"
            stroke="#6b4a26"
            strokeWidth="3"
          />
          <g className="bt-v4-lantern-flame">
            <path
              d="M30 62 C 41 78 43 88 38 96 C 34 103 26 103 22 96 C 17 88 21 80 30 62 Z"
              fill="#e8892b"
            />
            <path
              d="M30 78 C 36 87 36 93 33 97 C 31 100 28 100 26 97 C 23 92 25 87 30 78 Z"
              fill="#f5c451"
            />
          </g>
          <path
            d="M30 100 V112 M13 50 L47 112 M47 50 L13 112"
            stroke="#6b4a26"
            strokeWidth="1"
            opacity=".5"
          />
        </svg>
      )}
    </div>
  );
}
