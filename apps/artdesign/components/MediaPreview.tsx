"use client";

// A row's inline thumbnail or audio player. A file that fails to load is shown, logged and
// reported with its error code (decision 0003), never left as a broken image or a silent player.
import type { Media } from "../lib/rows.ts";
import { packMediaUrl } from "../lib/stage.ts";
import type { Notice } from "./api.ts";
import { freshUrl, hearFailure, MediaProblem, useMediaProblem } from "./MediaProblem.tsx";

export const mediaUrl = (media: Media): string => packMediaUrl(media.pack, media.file);

type Props = {
  onError?: ((error: Notice) => void) | undefined;
  /** Inside a button or a table row: name the problem only. Opening the piece has the action. */
  brief?: boolean | undefined;
  /** A copy at tile size, so a wall of paintings opens at once. */
  small?: boolean | undefined;
};

export function MediaPreview({ media, ...props }: Props & { media: Media | undefined }) {
  if (!media) return <span className="muted">–</span>;
  return <Preview media={media} {...props} />;
}

function Preview({ media, brief, small, onError }: Props & { media: Media }) {
  const url = mediaUrl(media);
  const trouble = useMediaProblem(url, onError);
  const { tries } = trouble;
  const fail = (cutOff = false) =>
    trouble.fail(
      "GF_MEDIA_LOAD",
      `cannot load ${media.type} ${media.pack}/${media.file}`,
      cutOff ? "cut off" : undefined,
    );

  if (trouble.problem) {
    const what = media.type === "image" ? "picture" : "recording";
    return <MediaProblem trouble={trouble} what={what} brief={brief} />;
  }
  const src = freshUrl(url, tries);
  if (media.type === "image") {
    const picture = {
      ref: hearFailure,
      src: small ? `${src}&size=small` : src,
      onError: () => fail(),
    };
    // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
    return <img className="thumb" alt="" loading="lazy" {...picture} />;
  }
  return (
    // After a retry the file is opened at once, so a player that is still broken says so.
    // biome-ignore lint/a11y/useMediaCaption: a preview of a raw voice or sound file.
    <audio
      className="audio"
      controls
      preload={tries === 0 ? "none" : "metadata"}
      src={src}
      onError={(event) => fail(event.currentTarget.error?.code === 2)}
    />
  );
}
