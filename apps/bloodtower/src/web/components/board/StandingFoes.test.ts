import type { BoardView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreStoryBoard } from "./CoreStoryBoard.tsx";
import { DayBandExtras } from "./DayPanels.tsx";
import { TravelScene } from "./TravelScene.tsx";

type Table = NonNullable<BoardView["table"]>;

const FOES = [
  { foeId: "brigands", name: "Road Raiders", level: 1, spaceId: "N-dayside", spaceName: "Dayside" },
  {
    foeId: "brigands",
    name: "Moor Raiders",
    level: 2,
    spaceId: "N-rimeweald",
    spaceName: "Rimeweald",
  },
  { foeId: "oath", name: "Tower Oathsworn", level: 4, spaceId: "E-duwani", spaceName: "Duwani" },
];
const table = {
  daysLeft: 20,
  movesLeft: 3,
  standingFoes: FOES,
  groups: [
    {
      groupId: "hero-a",
      heroName: "Halden",
      spaceId: "N-fivepint",
      spaceName: "Fivepint",
      kingdomLabel: "Arisilon (N)",
      acting: true,
    },
  ],
} as unknown as Table;

/** What is left once the parts only a screen reader gets are taken out. */
const seen = (html: string) =>
  html.replace(/<span class="bt-visually-hidden"[^>]*>[^<]*<\/span>/g, "").replace(/<[^>]+>/g, "");

/** #1192, Review B: every foe left standing is named and placed on the TV, wherever it looks. */
describe("the foes left standing", () => {
  it("are all on the road, past the second", () => {
    const road = seen(
      renderToStaticMarkup(
        createElement(TravelScene, { table, stage: null, plate: true, waiting: true }),
      ),
    );
    for (const foe of FOES)
      expect(road).toContain(`${foe.name} · level ${foe.level} · ${foe.spaceName}`);
  });

  it("are counted by the strip while the road lists them", () => {
    const strip = seen(renderToStaticMarkup(createElement(DayBandExtras, { table, listed: true })));
    expect(strip).toContain("3 foes loose");
    expect(strip).not.toContain("Duwani");
  });

  it("are named by the strip when the road is not showing", () => {
    const strip = seen(renderToStaticMarkup(createElement(DayBandExtras, { table })));
    for (const foe of FOES)
      expect(strip).toContain(`${foe.name} · level ${foe.level} · ${foe.spaceName}`);
    expect(strip).not.toContain("loose");
  });

  it("are named once on the whole TV: by the road in a turn, by the strip at dawn", () => {
    const tv = (phase: "turn" | "roll") =>
      seen(
        renderToStaticMarkup(
          createElement(CoreStoryBoard, {
            view: {
              screen: "play",
              levels: [{ id: "play", label: "play", shows: "Day 1" }],
              heroes: [],
              narration: null,
              actions: [],
              table: {
                ...table,
                chapter: "The Roads",
                day: 1,
                health: "unavailable",
                purse: "unavailable",
                actingGroup: "Halden",
                actingHeroId: "hero-a",
                moveRoll: null,
                modifier: "none",
                waitingFor: "Halden is choosing",
                phase,
              },
            } as unknown as BoardView,
          }),
        ),
      );
    for (const phase of ["turn", "roll"] as const) {
      const shown = tv(phase);
      for (const foe of FOES)
        expect(shown.split(`${foe.name} · level ${foe.level} · ${foe.spaceName}`)).toHaveLength(2);
      expect(shown.includes("3 foes loose")).toBe(phase === "turn");
    }
  });
});
