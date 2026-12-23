// A recording the browser never answers for still ends in a reason (#1270).
import { afterEach, expect, it, vi } from "vitest";
import { DECODE_MS, decodeBytes } from "./decode.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const browser = (answer: () => Promise<AudioBuffer>) => {
  const close = vi.fn(async () => {});
  vi.stubGlobal(
    "AudioContext",
    class {
      decodeAudioData = answer;
      close = close;
    },
  );
  return close;
};

it("gives up on a decoder that never answers, and closes it", async () => {
  vi.useFakeTimers();
  const close = browser(() => new Promise(() => {}));
  const opened = expect(decodeBytes(new ArrayBuffer(20))).rejects.toMatchObject({
    code: "GF_MEDIA_DECODE",
    known: { cause: "unknown" },
  });
  await vi.advanceTimersByTimeAsync(DECODE_MS);
  await opened;
  expect(close).toHaveBeenCalledOnce();
});

it("calls a refused file damaged, and leaves no timer behind", async () => {
  vi.useFakeTimers();
  const close = browser(() => Promise.reject(new Error("no")));
  await expect(decodeBytes(new ArrayBuffer(20))).rejects.toMatchObject({
    known: { cause: "damaged" },
  });
  expect(vi.getTimerCount()).toBe(0);
  expect(close).toHaveBeenCalledOnce();
});
