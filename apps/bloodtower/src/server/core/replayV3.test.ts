import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ShellEffect } from "../../engine/loops/session/effects.ts";
import type { ShellEvent } from "../../engine/loops/session/events.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { stepShell } from "../../engine/loops/session/stepShell.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { openingPressAsWait } from "./shellContinue.ts";

/*
 * #952/#954: the v2 reference replay of The Ruined Keep (recorded before pack-v2 was removed)
 * replayed against the compiled pack-v3 fixture. The play state at every checkpoint matches the
 * v2 one, leaving out only what pack-v3 adds (random placements, named bosses, first visits), and
 * the replay is deterministic, beats included.
 */

type Reference = {
  seed: string;
  events: ShellEvent[];
  checkpoints: { afterEvent: number; day: number; playDigest: string }[];
};
const reference = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../engine/__fixtures__/ruined-keep-v2-replay.json"),
    "utf8",
  ),
) as Reference;

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The play state as v2 recorded it: no board content, none of pack-v3's new fields. */
const v2Shape = (state: ShellState) => {
  if (!state.play) return null;
  const { content: _content, placed, unplaced, bosses, visited, ...rest } = state.play;
  return { rest, placed, unplaced, bosses, visited };
};

const replay = () => {
  const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
  expect(catalog.issues).toEqual([]);
  let state: ShellState = {
    ...initialShellState({ sessionId: "replay", seed: reference.seed, stories: catalog.stories }),
    playContent: catalog.defaultPlay,
  };
  const beats: string[] = [];
  const checkpoints: { afterEvent: number; digest: string }[] = [];
  reference.events.forEach((event, index) => {
    const result = stepShell(state, openingPressAsWait(event));
    state = result.state;
    for (const effect of result.effects as ShellEffect[]) {
      if (effect.kind === "beat")
        beats.push(`${index}:${effect.beat}:${JSON.stringify(effect.context)}`);
      if (effect.kind === "checkpoint-write") {
        checkpoints.push({ afterEvent: index + 1, digest: digest(v2Shape(state)?.rest ?? null) });
      }
    }
  });
  return { state, beats, checkpoints };
};

describe("the v2 reference replay on the pack-v3 fixture", () => {
  const first = replay();

  it("matches every v2 checkpoint's play state", () => {
    // The story starts on the last setup press now, one event before the Begin press v2 recorded
    // (#1186), so the first save, from before the play state, is one event earlier.
    const [start = 0, ...played] = reference.checkpoints.map((row) => row.afterEvent);
    expect(first.checkpoints.map((row) => row.afterEvent)).toEqual([start - 1, ...played]);
    expect(first.checkpoints.map((row) => row.digest)).toEqual(
      reference.checkpoints.map((row) => row.playDigest),
    );
  });

  it("places the random North cave quest on a North mountain and names its boss", () => {
    const shape = v2Shape(first.state);
    const space = shape?.placed?.["lost-cairn"];
    expect(space).toMatch(/^N-/);
    expect(first.state.play?.content.board.spaceById.get(space as string)?.terrain).toBe(
      "mountains",
    );
    expect(shape?.unplaced ?? []).toEqual([]);
    expect(shape?.bosses?.["lost-cairn"]).toBe("warden");
  });

  it("emits the chapter's start, arrivals, buildings and dawns, with no venue", () => {
    const names = first.beats.map((row) => row.split(":")[1]);
    expect(names[0]).toBe("chapter.start");
    expect(names).toContain("space.arrive");
    expect(names).toContain("building.enter");
    expect(names).toContain("building.leave");
    expect(names).toContain("day.dawn");
    expect(first.beats.some((row) => row.includes("venue"))).toBe(false);
    const enter = first.beats.findIndex((row) => row.includes(":building.enter:"));
    expect(first.beats[enter - 1]).toContain(":space.arrive:");
  });

  it("is deterministic: a second replay gives the same beats and the same state", () => {
    const second = replay();
    expect(second.beats).toEqual(first.beats);
    expect(digest(v2Shape(second.state))).toBe(digest(v2Shape(first.state)));
  });
});
