// Opening a recording: its samples, its waveform and how loud it is. The file is only read.
import { integratedLufs, peaks } from "../../../lib/audio.ts";
import { type MediaTrouble, refusal } from "../../MediaProblem.tsx";

export type Recording = {
  buffer: AudioBuffer;
  peaks: number[];
  /** Undefined when it is too short or too quiet to measure. */
  lufs: number | undefined;
  seconds: number;
};

/** Why a recording did not open, in the terms `useMediaProblem` shows. */
export class Unopened extends Error {
  readonly code: string;
  readonly known: Parameters<MediaTrouble["fail"]>[2];
  constructor(code: string, message: string, known: Parameters<MediaTrouble["fail"]>[2]) {
    super(message);
    this.code = code;
    this.known = known;
  }
}

export const canDecode = (): boolean => typeof globalThis.AudioContext === "function";

export async function decodeBytes(data: ArrayBuffer, buckets = 240): Promise<Recording> {
  // Closed after each file, so they never pile up. An OfflineAudioContext may have left WebKit on
  // Linux waiting for ever on a damaged file (#1270).
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(data);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
      buffer.getChannelData(i),
    );
    return {
      buffer,
      peaks: peaks(channels, buckets),
      lufs: integratedLufs(channels, buffer.sampleRate),
      seconds: buffer.duration,
    };
  } catch (error) {
    throw new Unopened("GF_MEDIA_DECODE", "cannot decode recording", {
      cause: "damaged",
      detail: String(error),
    });
  } finally {
    await ctx.close().catch((error: unknown) => {
      console.error(`[GF_MEDIA_DECODE] cannot close the audio context: ${String(error)}`);
    });
  }
}

export async function decode(url: string, buckets?: number): Promise<Recording> {
  let data: ArrayBuffer;
  try {
    const response = await fetch(url);
    if (!response.ok)
      throw new Unopened("GF_MEDIA_LOAD", "cannot load recording", await refusal(response));
    data = await response.arrayBuffer();
  } catch (error) {
    if (error instanceof Unopened) throw error;
    throw new Unopened("GF_MEDIA_LOAD", "cannot load recording", {
      cause: "stopped",
      detail: String(error),
    });
  }
  return decodeBytes(data, buckets);
}
