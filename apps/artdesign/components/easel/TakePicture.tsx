"use client";

// One take, as large as its frame allows. A picture that does not open says why and what to do.
import { freshUrl, hearFailure, MediaProblem, useMediaProblem } from "../MediaProblem.tsx";

export function TakePicture(props: {
  url: string;
  alt: string;
  className?: string | undefined;
  onReady?: ((img: HTMLImageElement) => void) | undefined;
}) {
  const trouble = useMediaProblem(props.url);
  if (trouble.problem) return <MediaProblem trouble={trouble} what="picture" />;
  const ready = (img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) props.onReady?.(img);
  };
  return (
    // biome-ignore lint/performance/noImgElement: the take at its own resolution, served locally
    <img
      className={props.className ?? "fit"}
      src={freshUrl(props.url, trouble.tries)}
      alt={props.alt}
      ref={(img) => {
        hearFailure(img);
      }}
      onLoad={(event) => ready(event.currentTarget)}
      onError={() => trouble.fail("GF_MEDIA_LOAD", "cannot load picture")}
    />
  );
}
