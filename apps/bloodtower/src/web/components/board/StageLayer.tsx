"use client";

import type { Pool, Presentation, RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";
import { type StageErrorCode, type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import type { StageBeatView } from "bloodtower-protocols";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { reportAudioStartRefused } from "../../lib/audio/audioError.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { pageServerOrigin } from "../../lib/serverOrigin.ts";

/*
 * The Story board's StagePlayer (#956): the host resolves each engine beat against the bound
 * story's compiled pack and puts it on the board view (`stage`); this plays it on the persistent
 * backdrop, ambient, music and stage channels, with transitions, bed ducking and lip-sync. The
 * pack's manifest is fetched once per pack from the host's pack route, and media resolve to
 * `/packs/<id>/media/<file>`.
 *
 * The board draws narration captions itself, so the stage's library carries no caption text (no
 * second copy on screen). A tower cue is not sent: the board is display only and nothing physical
 * happens on its own (Tower safety); the host plays tower effects from the engine. Every error is
 * logged with its code, and the host's echo toasts it (decision 0003).
 */

export const STAGE_MANIFEST_LOAD = "stage-manifest-load";

/**
 * Active v4.1 art-frame slot registered by `BoardFrame` (#1056). When present, `StageLayer`
 * portals its `StagePlayer` directly inside the 1312x738 bronze frame instead of behind the full
 * viewport, without mounting a second `StagePlayer` or interrupting audio.
 */
let stageSlot: HTMLElement | null = null;
const slotListeners = new Set<() => void>();

export function registerStageSlot(element: HTMLElement | null): void {
  if (stageSlot === element) return;
  stageSlot = element;
  for (const listener of slotListeners) listener();
}

export function unregisterStageSlot(element: HTMLElement | null): void {
  if (!element || stageSlot !== element) return;
  stageSlot = null;
  for (const listener of slotListeners) listener();
}

const subscribeStageSlot = (listener: () => void) => {
  slotListeners.add(listener);
  return () => {
    slotListeners.delete(listener);
  };
};
const getStageSlot = () => stageSlot;
const getServerStageSlot = () => null;

type Loaded = { packId: string; manifest: RuntimePack } | null;

const withoutCaptionText = (
  assets: Readonly<Record<string, RuntimeAsset>>,
): Record<string, RuntimeAsset> =>
  Object.fromEntries(
    Object.entries(assets).map(([id, asset]) => [
      id,
      asset.type === "atomic" && asset.kind === "caption" ? { ...asset, text: undefined } : asset,
    ]),
  );

/** The library a compiled pack gives the StagePlayer, with its media on the host's pack route. */
export const stageLibraryFor = (
  packId: string,
  manifest: RuntimePack,
  origin: string = pageServerOrigin(),
): StageLibrary => ({
  assets: withoutCaptionText(manifest.assets),
  characters: manifest.characters,
  resolveUrl: (file) =>
    `${origin}/packs/${encodeURIComponent(packId)}/media/${file
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`,
});

/** A pool that can only give `ref` (or nothing, for an empty draw). */
const onlyPool = (ref: string | null, base?: Pool): Pool => ({
  type: "pool",
  refs: ref ? [ref] : [],
  mode: base?.mode ?? "shuffle-bag",
  replace: base?.replace ?? false,
});

/**
 * The library with the host's draws pinned (ADR 0005): each pool the host drew for this beat
 * holds only the variant it gave, and each speaker's portrait, mouth set and anchor only the ones
 * it chose for their mood. The StagePlayer then plays exactly the host's picks; it never draws
 * from a fresh bag, so a pool cycles on screen as it does on the host.
 */
export const pinnedStageLibrary = (
  library: StageLibrary,
  picks: StageBeatView["picks"],
): StageLibrary => {
  const assets: Record<string, RuntimeAsset> = { ...library.assets };
  for (const [poolId, ref] of Object.entries(picks.assets)) {
    const pool = Object.hasOwn(assets, poolId) ? assets[poolId] : undefined;
    if (pool?.type === "pool") assets[poolId] = onlyPool(ref, pool);
  }
  const characters: Record<string, { presentation: Presentation }> = {
    ...(library.characters ?? {}),
  };
  for (const [id, chosen] of Object.entries(picks.characters)) {
    const character = Object.hasOwn(characters, id) ? characters[id] : undefined;
    if (!character) continue;
    const original = character.presentation;
    const slots = {
      portrait: onlyPool(chosen.portrait, original.default.portrait),
      mouths: onlyPool(chosen.mouths, original.default.mouths),
      anchor: onlyPool(chosen.anchor, original.default.anchor),
    };
    // A mood with its own portrait stays a mood (so the player does not mark it fallen back).
    const ownMood =
      chosen.mood !== null &&
      Object.hasOwn(original.moods, chosen.mood) &&
      original.moods[chosen.mood]?.portrait !== undefined;
    characters[id] = {
      ...character,
      presentation: {
        default: slots,
        moods: ownMood && chosen.mood !== null ? { [chosen.mood]: slots } : {},
      },
    };
  }
  return { ...library, assets, characters };
};

const logStageError = (message: string, code: StageErrorCode | typeof STAGE_MANIFEST_LOAD) => {
  // The next beat took a sound off the stage before it started: the player already moved on, so
  // nothing is lost (decision 0003: an expected, fully recovered outcome is a debug line).
  if (code === "STAGE_MEDIA_PLAY" && /removed from the document/i.test(message)) {
    void reportPageLog({ level: "debug", code: "stage-media-replaced", message, source: "board" });
    return;
  }
  // A blocked autoplay is the board's audio-start refusal: one code, one toast, one log line.
  if (code === "STAGE_MEDIA_PLAY") {
    reportAudioStartRefused(new Error(message));
    return;
  }
  void reportPageLog({
    level: "error",
    code: code.toLowerCase().replaceAll("_", "-"),
    message,
    source: "board",
  });
};

export function StageLayer({ stage, muted }: { stage: StageBeatView | null; muted?: boolean }) {
  const packId = stage?.packId ?? null;
  const [loaded, setLoaded] = useState<Loaded>(null);

  useEffect(() => {
    if (!packId || loaded?.packId === packId) return;
    let live = true;
    const url = `${pageServerOrigin()}/packs/${encodeURIComponent(packId)}/manifest.json`;
    fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        const manifest = (await response.json()) as RuntimePack;
        if (live) setLoaded({ packId, manifest });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        logStageError(`The stage could not load pack ${packId}: ${message}`, STAGE_MANIFEST_LOAD);
      });
    return () => {
      live = false;
    };
  }, [packId, loaded?.packId]);

  const library = useMemo(
    () => (loaded ? stageLibraryFor(loaded.packId, loaded.manifest) : null),
    [loaded],
  );

  // One library per beat, stable while that beat shows (a new library replays the beat).
  const seq = stage?.seq ?? null;
  const picks = stage?.picks ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seq` names the beat; `picks` is its data.
  const pinned = useMemo(
    () => (library && picks ? pinnedStageLibrary(library, picks) : null),
    [library, seq],
  );

  const slot = useSyncExternalStore(subscribeStageSlot, getStageSlot, getServerStageSlot);

  if (!stage || !pinned || loaded?.packId !== stage.packId) return null;
  const layer = (
    <div
      className={slot ? "bt-stage-layer bt-stage-layer--framed" : "bt-stage-layer"}
      data-beat={stage.beat}
      data-binding={stage.binding ?? ""}
    >
      <StagePlayer
        library={pinned}
        beat={{ id: stage.beat, ref: stage.ref ?? undefined, key: stage.seq }}
        seed={`${stage.packId}:${stage.seq}`}
        variant={0}
        muted={muted}
        onError={logStageError}
        onTowerCue={(cue) => {
          void reportPageLog({
            level: "debug",
            code: "stage-tower-cue",
            message: `Beat ${stage.beat} asked for tower cue ${cue}; the board does not drive the tower.`,
            source: "board",
          });
        }}
      />
    </div>
  );
  return slot ? createPortal(layer, slot) : layer;
}
