import { type DeviceView, deviceViewPayloadSchema } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreDeviceScreen } from "./CoreDeviceScreen.tsx";
import { helpScreenFor } from "./gearMenu.ts";

const group = {
  heroId: "hero-a",
  heroName: "Hero A",
  kingdom: "N" as const,
  kingdomLabel: "Arisilon (N)",
  spaceId: "N-radiant-mountains",
  spaceName: "Radiant Mountains",
  building: "citadel",
  inside: false,
  alone: true,
};

const table = {
  chapter: "Proving Grounds",
  day: 1,
  health: "unavailable" as const,
  purse: "unavailable" as const,
  actingGroup: "Hero A",
  actingHeroId: "hero-a",
  movesLeft: 4,
  moveRoll: 4,
  modifier: "none" as const,
  waitingFor: "Hero A is choosing",
  groups: [group],
};

const view = (actions: DeviceView["actions"], inside = false): DeviceView =>
  deviceViewPayloadSchema.parse({
    deviceId: "device-1",
    screen: "play",
    shows: "Day 1",
    heroes: [],
    actions,
    table: { ...table, groups: [{ ...group, inside }] },
  });

const html = (next: DeviceView) =>
  renderToStaticMarkup(
    createElement(CoreDeviceScreen, {
      live: true,
      view: next,
      onAct: () => undefined,
    }),
  );

const mapMarkup = (markup: string): string => {
  const start = markup.indexOf("data-move-map");
  const end = markup.indexOf("</section>", start);
  return markup.slice(start, end);
};

describe("acting iPad move map", () => {
  it("groups adjacent walks, Enter, and End turn, with no image", () => {
    const markup = html(
      view([
        {
          promptId: "day-1-roll-done",
          actionId: "continue",
          label: "Continue",
          open: true,
        },
        {
          promptId: "walk--hero-a--N-muted-forest",
          actionId: "walk",
          label: "Muted Forest",
          slot: "NE",
          open: true,
        },
        {
          promptId: "enter--hero-a--N-radiant-mountains",
          actionId: "enter",
          label: "Enter Citadel",
          open: true,
        },
        { promptId: "end-turn--hero-a", actionId: "end-turn", label: "End turn", open: true },
      ]),
    );
    expect(markup).toContain('data-screen="play"');
    const map = mapMarkup(markup);
    expect(map).toContain('data-action-id="walk"');
    expect(map).toContain("walk--hero-a--N-muted-forest");
    expect(map).toContain("Muted Forest");
    expect(map).not.toContain("Walk to");
    expect(map).toContain("data-tower-up");
    expect(map).toContain("data-you");
    expect(map).toMatch(/data-slot="NE"[^>]*><button[^>]*walk--hero-a--N-muted-forest/);
    expect(map.match(/data-slot="/g)).toHaveLength(8);
    expect(map).toContain("<svg");
    expect(map).not.toContain("Also adjacent");
    expect(map).toContain('data-action-id="enter"');
    expect(map).toContain("Enter Citadel");
    expect(map).toContain('data-action-id="end-turn"');
    expect(map).toContain("End turn");
    expect(map).not.toContain("<img");
    expect(map).not.toContain("day-1-roll-done");
    expect(markup).not.toContain("walk--hero-a--N-the-tundra");
  });

  it("asks a building's skulls with one Enter button for each count (#1221)", () => {
    const enter = (skulls: number) => ({
      promptId: `enter--hero-a--N-radiant-mountains--${skulls}`,
      actionId: "enter",
      label: `Enter Citadel, ${skulls} ${skulls === 1 ? "skull" : "skulls"}`,
      open: true as const,
    });
    const map = mapMarkup(html(view([0, 1, 2, 3].map(enter))));
    expect(map).toContain("Enter Citadel: how many skulls are here?");
    const buttons = map.match(/<button[^>]*data-action-id="enter"[^>]*>[^<]*/g) ?? [];
    expect(buttons.map((row) => row.split(">")[1])).toEqual(["0", "1", "2", "3"]);
    expect(buttons[1]).toContain('aria-label="Enter Citadel, 1 skull"');
    expect(buttons[1]).toContain('data-prompt-id="enter--hero-a--N-radiant-mountains--1"');
  });

  it("offers only Leave inside a place, with no move map", () => {
    const markup = html(
      view([{ promptId: "leave--hero-a", actionId: "leave", label: "Leave", open: true }], true),
    );
    expect(markup).not.toContain("data-move-map");
    expect(markup).toContain('data-action-id="leave"');
    expect(markup).toContain("Leave");
    expect(markup).not.toContain('data-action-id="walk"');
    expect(markup).not.toContain('data-action-id="end-turn"');
    expect(markup).not.toContain("<img");
    expect(markup).toContain('data-inside="true"');
  });
});

describe("C3/16 outcome scene on the iPad (SCR-018)", () => {
  it("EV-01, EV-08: renders TowerMark, auto-advance tick, no body buttons, and bottom toolbar", () => {
    const outcomeView = deviceViewPayloadSchema.parse({
      deviceId: "device-1",
      screen: "play",
      shows: "Chapter cleared.",
      heroes: [],
      actions: [
        { promptId: "menu-quit", actionId: "quit-story", label: "Stop for tonight", open: true },
      ],
      table: {
        ...table,
        waitingFor: null,
        outcome: {
          stage: "scene",
          outcome: "won",
          reason: null,
          sceneId: "win",
          closingId: "win-chapter-1",
          caption: "Chapter cleared.",
          summary: "1 days. 2 quests done. 0 skulls on the board.",
          tick: "Moves on by itself.",
          cue: null,
          lineId: null,
          clip: false,
          holdMs: 4000,
        },
      },
    });
    const markup = html(outcomeView);
    expect(markup).toContain('data-outcome-stage="scene"');
    expect(markup).toContain('data-outcome-scene="win"');
    expect(markup).toContain('aria-label="The Tower"');
    expect(markup).toContain('data-tick-auto=""');
    expect(markup).toContain("Moves on by itself.");
    expect(markup).toContain("bt-bar--bottom");
    expect(markup).toContain('aria-label="Help"');
    expect(markup).toContain('aria-label="Menu"');
    // Zero body buttons inside bt-scroll: only toolbar buttons exist.
    const scrollStart = markup.indexOf('class="bt-scroll"');
    const scrollEnd = markup.indexOf("<footer", scrollStart);
    expect(markup.slice(scrollStart, scrollEnd)).not.toContain("<button");
  });

  it("helpScreenFor keeps tower-lost and paused help during pause even if table.outcome is present", () => {
    const outcome = { stage: "scene" };
    expect(
      helpScreenFor(
        { screen: "play", table: { outcome }, gear: { helpScreen: "outcome-scene" } },
        false,
      ),
    ).toBe("outcome-scene");
    expect(
      helpScreenFor(
        { screen: "pause", table: { outcome }, gear: { helpScreen: "tower-lost" } },
        false,
      ),
    ).toBe("tower-lost");
    expect(
      helpScreenFor({ screen: "pause", table: { outcome }, gear: { helpScreen: "paused" } }, false),
    ).toBe("paused");
  });
});
