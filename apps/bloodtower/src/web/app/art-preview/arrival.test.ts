import { readFileSync } from "node:fs";
import { CAPTION_MAX } from "@dark-tower/pack-core";
import { planAsset } from "@dark-tower/stage-player";
import { boardViewPayloadSchema } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import boardJson from "../../../engine/board/spaces.json" with { type: "json" };
import { CoreStoryBoard } from "../../components/board/CoreStoryBoard.tsx";
import { reportPageLog, setPageLogSocket } from "../../lib/pageLog.ts";
import { travelPainting } from "../../lib/travelScene.ts";
import { arrivalLibrary, firstArrival, isolatePreviewLog, validArrival } from "./arrival.ts";

it("renders first arrival with real TV framing, captions and overlay, without actions or Tower cues", () => {
  const view = firstArrival("At the well");
  expect(boardViewPayloadSchema.parse(view).actions).toEqual([]);
  expect(view.stage?.stage.towerCue).toBeNull();
  const html = renderToStaticMarkup(createElement(CoreStoryBoard, { view }));
  for (const text of [
    "shell.story-board",
    "data-board-art-stage",
    "data-caption-line",
    "At the well",
    "data-travel-plate",
    "Egan’s End",
  ])
    expect(html).toContain(text);
  for (const url of ["blob:A", "blob:B"]) {
    const library = arrivalLibrary(url);
    const plan = planAsset(library, "seq.egans-end.first", { seed: "preview", variant: 0 });
    expect(plan.issues).toEqual([]);
    expect(plan.steps[0]?.backdrop?.id).toBe("bd.egans-end");
    expect(library.resolveUrl?.("candidate.webp")).toBe(url);
    expect(plan.steps.some((step) => !!step.towerCue)).toBe(false);
  }
});
it("stands where the Board says, so the same picture covers the stage as in live play", () => {
  const group = firstArrival("At the well").table?.groups[0];
  const space = boardJson.spaces.find((item) => item.id === "N-egans-end");
  // The live view takes each of these from the Board (engine/loops/session/view.ts).
  expect(group).toMatchObject({
    spaceId: space?.id,
    spaceName: space?.name,
    building: space?.building,
    kingdom: space?.kingdom,
  });
  expect(group && travelPainting(group)).toEqual({ file: "place-village.jpg" });
  const html = renderToStaticMarkup(
    createElement(CoreStoryBoard, { view: firstArrival("At the well") }),
  );
  expect(html).toContain('data-scene-painting="place-village.jpg"');
});
it("hides the place's picture only for the painting alone", () => {
  const css = readFileSync(new URL("./preview.css", import.meta.url), "utf8");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g) ?? [];
  expect(rules.length).toBeGreaterThan(0);
  for (const rule of rules) expect(rule).toContain('[data-view="painting"]');
});
it("rejects missing, expired, overlong and non-image previews", () => {
  const data = {
    caption: "Well",
    image: new Blob(["fixture"], { type: "image/png" }),
    expires: 300001,
    view: "players",
  };
  expect(validArrival({ ...data, caption: "🎨".repeat(CAPTION_MAX) }, 1)).toBe(true);
  for (const value of [
    null,
    {},
    { ...data, expires: 1 },
    { ...data, caption: " ".repeat(5) },
    { ...data, caption: "x".repeat(CAPTION_MAX + 1) },
    { ...data, image: "https://example.org" },
    { ...data, expires: 999999 },
    { ...data, view: undefined },
    { ...data, view: "live" },
  ])
    expect(validArrival(value, 1)).toBe(false);
});

it("keeps missing painting errors local and restores the prior logger on unmount", async () => {
  const live = vi.fn(() => true);
  const reset = setPageLogSocket(live);
  const local = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const entry = { level: "error" as const, code: "travel-painting", message: "Missing painting" };
  try {
    const restore = isolatePreviewLog();
    try {
      expect(await reportPageLog(entry)).toBe("socket");
      expect(local).toHaveBeenCalledWith("[TV preview] travel-painting: Missing painting");
      expect(live).not.toHaveBeenCalled();
    } finally {
      restore();
    }
    await reportPageLog(entry);
    expect(live).toHaveBeenCalledOnce();
  } finally {
    reset();
    local.mockRestore();
  }
});
