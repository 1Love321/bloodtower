"use client";

import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { reportPageLog } from "../../lib/pageLog.ts";
import {
  ANCHOR_X,
  ANCHOR_Y,
  animationName,
  BATS_CONFIG_URL,
  type BatsConfig,
  buildPathCss,
  createBatScheduler,
  FLAP_FRAMES,
  type Flight,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  HERO_HEIGHT,
  HERO_WIDTH,
  parseBatsConfig,
  passesBehindTower,
  TOWER_MASK_URL,
} from "./inkBats.ts";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** A bat failure goes to the host log (decision 0003). The console hook records nothing extra. */
const logBatError = (code: "bats-load" | "bats-art", message: string) => {
  void reportPageLog({ level: "error", code, message });
};

/**
 * Ink bats over the title painting (#877). One bat crosses the sky now and then. The flight is
 * CSS `@keyframes` on SVG groups, so React renders twice per flight (take off, land) and never per
 * frame. Paths come from `/landing/bats.json`, in hero coordinates, so they stay registered with
 * `hero.webp` (the stage in `title-screen.css` copies the backdrop's crop).
 *
 * With `prefers-reduced-motion: reduce` nothing mounts and no timer runs.
 */
export function InkBats() {
  const [motionOk, setMotionOk] = useState(false);
  const [config, setConfig] = useState<BatsConfig | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION);
    const sync = () => setMotionOk(!query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!motionOk || config) return;
    let live = true;
    fetch(BATS_CONFIG_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((raw: unknown) => {
        if (live) setConfig(parseBatsConfig(raw));
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        logBatError("bats-load", `Ink bat paths could not be loaded: ${detail}`);
      });
    return () => {
      live = false;
    };
  }, [motionOk, config]);

  // Fetch the art before the first flight, so the tower cut-out is there when a bat first needs
  // it. A sheet or mask that fails to load would otherwise fail silently.
  useEffect(() => {
    if (!config) return;
    const sheets = config.paths.map((path) => config.sprites[path.sprite]?.webp ?? "");
    for (const url of new Set([TOWER_MASK_URL, ...sheets])) {
      const probe = new Image();
      // A CSS mask is fetched in CORS mode; ask the same way so the cached copy is reused.
      if (url === TOWER_MASK_URL) probe.crossOrigin = "anonymous";
      probe.onerror = () => logBatError("bats-art", `The ink bat art ${url} could not be loaded.`);
      probe.src = url;
    }
  }, [config]);

  useEffect(() => {
    if (!motionOk || !config) return;
    const scheduler = createBatScheduler({
      config,
      rng: Math.random,
      timers: {
        set: (fn, ms) => window.setTimeout(fn, ms),
        clear: (handle) => window.clearTimeout(handle as number),
      },
      viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
      onStart: setFlight,
      onEnd: () => setFlight(null),
    });
    const onVisibility = () => {
      if (document.hidden) scheduler.stop();
      else scheduler.start();
    };
    if (!document.hidden) scheduler.start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      scheduler.stop();
    };
  }, [motionOk, config]);

  const css = useMemo(() => (config ? config.paths.map(buildPathCss).join("\n") : ""), [config]);

  if (!motionOk || !config) return null;
  return (
    <>
      <style>{css}</style>
      {flight ? <BatFlight config={config} flight={flight} /> : null}
      {flight && passesBehindTower(flight.path) ? (
        <div className="bt-title-bats-tower" data-ink-bats-tower="" />
      ) : null}
    </>
  );
}

function BatFlight({ config, flight }: { config: BatsConfig; flight: Flight }) {
  const { path, durationS, yOffset } = flight;
  const sheet = config.sprites[path.sprite]?.webp ?? "";
  const move = `${animationName(path.id, "move")} ${durationS}s linear both`;
  const fade = `${animationName(path.id, "fade")} ${durationS}s linear both`;
  const flap = `${animationName(path.id, "flap")} ${durationS}s step-end both`;
  const bob = {
    "--bt-bat-bob": `${path.bobHeroPx.amplitude}px`,
    animationDuration: `${path.bobHeroPx.periodS / 2}s`,
  } as CSSProperties;
  return (
    <div className="bt-title-bats" aria-hidden="true" data-ink-bats="" data-bat-path={path.id}>
      <div className="bt-title-bats-stage">
        <svg
          role="presentation"
          viewBox={`0 0 ${HERO_WIDTH} ${HERO_HEIGHT}`}
          preserveAspectRatio="none"
          focusable="false"
        >
          <g style={{ transform: `translateY(${yOffset}px)` }}>
            <g
              key={flight.key}
              className="bt-bat"
              data-bat={path.id}
              style={{ animation: `${move}, ${fade}` }}
            >
              <g className="bt-bat-bob" style={bob}>
                <svg
                  role="presentation"
                  x={-ANCHOR_X}
                  y={-ANCHOR_Y}
                  width={FRAME_WIDTH}
                  height={FRAME_HEIGHT}
                  viewBox={`0 0 ${FRAME_WIDTH} ${FRAME_HEIGHT}`}
                >
                  <image
                    className="bt-bat-sheet"
                    href={sheet}
                    width={FRAME_WIDTH * (FLAP_FRAMES + 1)}
                    height={FRAME_HEIGHT}
                    style={{ animation: flap }}
                  />
                </svg>
              </g>
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
