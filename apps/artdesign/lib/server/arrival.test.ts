import { expect, it } from "vitest";
import { arrivalPreview } from "./arrival.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks } from "./test-packs.ts";

it("refuses remote frames and packs without an active first-arrival binding", async () => {
  const packs = makeTestPacks();
  try {
    const row = "assets:bd.egans-end";
    const story = await openWorkspace(packs.config, "ruined-keep");
    const base = await openWorkspace(packs.config, "base");
    expect(() => arrivalPreview(story, row, "https://example.com:4787")).toThrow(
      /ARTDESIGN_TV_ORIGIN/,
    );
    for (const ws of [story, base])
      expect(() => arrivalPreview(ws, row, "http://localhost:4787")).toThrow(/saved binding/);
  } finally {
    packs.cleanup();
  }
});
