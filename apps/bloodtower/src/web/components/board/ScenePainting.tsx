"use client";

import { useEffect, useState } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";

/** The web build's own painting: it stands in when a pack's picture is missing. */
export const FALLBACK_PAINTING = "/landing/hero.webp";

const urlOf = (file: string): string => (file.startsWith("/") ? file : packStillImageUrl(file));

/** Logs a painting the page could not load, with the scene's own code (decision 0003). */
export const reportMissingPainting = (code: string, file: string, src: string): void => {
  void reportPageLog({
    level: "error",
    code,
    message: `The painting ${file} could not be loaded from ${src}. A stand-in shows.`,
    source: "board",
  });
};

/**
 * A painting that fills the art frame behind a scene. A new one fades in over the last, so the
 * frame never goes empty between two places. One that cannot be loaded is logged with the scene's
 * own code (decision 0003), and the web build's painting takes its place.
 */
export function ScenePainting({
  file,
  code,
  grade,
  still = false,
}: {
  /** A file in the pack's `assets/`, or a path in the web build's `public/`. */
  file: string;
  /** The error code a missing picture is logged with. */
  code: string;
  /** A colour treatment, by name (`scenes.css`). */
  grade?: string | undefined;
  /** No slow drift. */
  still?: boolean;
}) {
  const [stack, setStack] = useState<readonly string[]>([file]);
  const [failed, setFailed] = useState<readonly string[]>([]);
  useEffect(() => {
    setStack((now) => (now.at(-1) === file ? now : [...now.slice(-1), file]));
  }, [file]);
  return (
    <div
      className="bt-scene-painting"
      data-scene-painting={file}
      data-grade={grade}
      data-still={still ? "" : undefined}
      aria-hidden="true"
    >
      {stack.map((shown) => {
        const missing = failed.includes(shown);
        if (missing && shown === FALLBACK_PAINTING) return null;
        const src = missing ? FALLBACK_PAINTING : urlOf(shown);
        return (
          // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
          <img
            key={shown}
            src={src}
            alt=""
            data-stand-in={missing ? "" : undefined}
            onError={() => {
              if (missing) return;
              setFailed((now) => [...now, shown]);
              reportMissingPainting(code, shown, src);
            }}
          />
        );
      })}
    </div>
  );
}
