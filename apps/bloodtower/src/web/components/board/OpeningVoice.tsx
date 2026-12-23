"use client";

import type { RuntimePack } from "@dark-tower/pack-core";
import { useEffect, useState } from "react";
import { DEFAULT_PACK_ID } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { pageServerOrigin } from "../../lib/serverOrigin.ts";
import { BoardLineCue } from "./BoardLineCue.tsx";

/** The pack's list of takes could not be read, so the opening shows its captions only. */
export const OPENING_VOICE_LOAD = "opening-voice-load";

type Assets = RuntimePack["assets"];

/**
 * The Keeper's take for an opening moment (#1196): the moment's voice asset whose caption is the
 * line on the TV, word for word. The match picks the one-hero or the party take, and a take of an
 * older wording stays silent. None packed: null, and the caption shows alone.
 */
export const openingTake = (assets: Assets, momentId: string, text: string): string | null =>
  Object.keys(assets).find((id) => {
    const [asset, caption] = [assets[id], assets[`${id}.caption`]];
    return (
      id.startsWith(momentId) &&
      asset?.type === "atomic" &&
      asset.kind === "voice" &&
      caption?.type === "atomic" &&
      caption.text === text
    );
  }) ?? null;

/** The Keeper's voice over the opening's captions. Mounted all the time, silent off the opening. */
export function OpeningVoice({
  moment,
  hold,
  volume,
}: {
  /** The opening moment on the TV and its caption, or null. */
  moment: { lineId: string; text: string } | null;
  hold: boolean;
  /** The board's voice level, 0 to 1. */
  volume: number;
}) {
  const [assets, setAssets] = useState<Assets | null>(null);
  const wanted = moment !== null;
  useEffect(() => {
    if (!wanted || assets) return;
    let live = true;
    const url = `${pageServerOrigin()}/packs/${encodeURIComponent(DEFAULT_PACK_ID)}/manifest.json`;
    fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        const manifest = (await response.json()) as RuntimePack;
        if (live) setAssets(manifest.assets);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        void reportPageLog({
          level: "error",
          code: OPENING_VOICE_LOAD,
          message: `The Keeper's opening lines could not be found: ${message}. Their captions show.`,
          source: "board",
        });
      });
    return () => {
      live = false;
    };
  }, [wanted, assets]);
  const lineId = assets && moment ? openingTake(assets, moment.lineId, moment.text) : null;
  return <BoardLineCue cue={lineId ? { key: lineId, lineId } : null} hold={hold} volume={volume} />;
}
