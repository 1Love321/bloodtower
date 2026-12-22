import { describe, expect, it } from "vitest";
import { readSoundOn, SOUND_ON_KEY, writeSoundOn } from "./soundOn.ts";

describe("the landing's sound switch", () => {
  it("is on until this Mac turns it off, and remembers", () => {
    const rows = new Map<string, string>();
    const store = {
      getItem: (key: string) => rows.get(key) ?? null,
      setItem: (key: string, value: string) => void rows.set(key, value),
    };
    expect(readSoundOn(store)).toBe(true);
    writeSoundOn(store, false);
    expect(rows.get(SOUND_ON_KEY)).toBe("off");
    expect(readSoundOn(store)).toBe(false);
    writeSoundOn(store, true);
    expect(readSoundOn(store)).toBe(true);
  });

  it("works for the visit when the browser blocks the store", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readSoundOn(blocked)).toBe(true);
    expect(() => writeSoundOn(blocked, false)).not.toThrow();
  });
});
