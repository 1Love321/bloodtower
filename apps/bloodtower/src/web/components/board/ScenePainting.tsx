"use client";

import { useEffect, useState } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";

/** The web build's own painting: it stands in when a pack's picture is missing. */
export const FALLBACK_PAINTING = "/landing/hero.webp";

const urlOf = (file: string): string =>
  /^(\/|https?:|blob:)/.test(file) ? file : packStillImageUrl(file);

/** The image to show for a painting, or null when it and the stand-in both failed. */
export const paintingSrc = (failed: readonly string[], file: string): string | null => {
  if (!failed.includes(file)) return urlOf(file);
  return failed.includes(FALLBACK_PAINTING) ? null : FALLBACK_PAINTING;
};

/** What this page has already logged: a scene that comes back does not say it again. */
const reported = new Set<string>();

/**
 * Records the image that just failed for `file`, and logs it once with the scene's own code
 * (decision 0003). The stand-in can fail too: that is a second error, and nothing shows.
 */
export const failPainting = (
  code: string,
  failed: readonly string[],
  file: string,
  /** What shows in its place, when that is not the stand-in. */
  instead?: string,
): readonly string[] => {
  const lost = failed.includes(file) ? FALLBACK_PAINTING : file;
  if (failed.includes(lost)) return failed;
  if (!reported.has(`${code} ${lost}`)) {
    reported.add(`${code} ${lost}`);
    const then =
      lost === FALLBACK_PAINTING ? "No picture shows." : (instead ?? "A stand-in shows.");
    void reportPageLog({
      level: "error",
      code,
      message: `The painting ${lost} could not be loaded from ${urlOf(lost)}. ${then}`,
      source: "board",
    });
  }
  return [...failed, lost];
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
  onLost,
}: {
  /** A file in the pack's `assets/`, or a path in the web build's `public/`. */
  file: string;
  /** The error code a missing picture is logged with. */
  code: string;
  /** A colour treatment, by name (`scenes.css`). */
  grade?: string | undefined;
  /** No slow drift. */
  still?: boolean;
  /** The scene has a better picture than the stand-in: it is told, and gives another `file`. */
  onLost?: ((file: string) => void) | undefined;
}) {
  const [stack, setStack] = useState<readonly string[]>([file]);
  const [failed, setFailed] = useState<readonly string[]>([]);
  /** Handed back to the scene, which gives another file: no stand-in for these. */
  const [gone, setGone] = useState<readonly string[]>([]);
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
        const src = gone.includes(shown) ? null : paintingSrc(failed, shown);
        return src === null ? null : (
          // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
          <img
            key={shown}
            src={src}
            alt=""
            data-stand-in={failed.includes(shown) ? "" : undefined}
            onError={() => {
              if (onLost && shown === file) {
                failPainting(code, [], shown, "The place's own picture shows.");
                setGone((now) => [...now, shown]);
                onLost(shown);
                return;
              }
              const lost = failPainting(code, failed, shown);
              setFailed((now) => [...new Set([...now, ...lost])]);
            }}
          />
        );
      })}
    </div>
  );
}
