import { readFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import type { BoardView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CORRUPTION_LOSS_LIMIT } from "../../../engine/loops/day/rules.ts";
import {
  LANTERN_EXTINGUISHED_ASSET_ID,
  LANTERN_LIT_ASSET_ID,
  lanternAssetUrl,
} from "./BoardLantern.tsx";
import { balanceLedgerGroups } from "./BoardLedger.tsx";
import { CoreStoryBoard } from "./CoreStoryBoard.tsx";

// CU/10 EV-03 second case: the web reads the limit through the engine module, so a mock of it
// moves the threshold. The mutable holder lets one case run with a limit of 4.
const limit = vi.hoisted(() => ({ value: 3 }));
vi.mock("../../../engine/loops/day/rules.ts", () => ({
  get CORRUPTION_LOSS_LIMIT() {
    return limit.value;
  },
}));

const join = {
  id: "join",
  label: "Join",
  shows: "Code 124285 — http://10.0.0.252:4787/join?code=124285",
};

const heroes = ["a", "b", "c", "d"].map((letter) => ({
  id: `hero-${letter}`,
  name: `Hero ${letter.toUpperCase()}`,
  held: false,
}));

const splashView = {
  screen: "splash",
  levels: [join, { id: "splash", label: "splash", shows: "Blood Tower" }],
  heroes,
  narration: null,
  actions: [
    { promptId: "splash-play", actionId: "continue", label: "Play", open: true },
    { promptId: "tower-connect", actionId: "tower-connect", label: "Connect tower", open: true },
  ],
} as BoardView;

const html = (view: BoardView, debug?: boolean) =>
  renderToStaticMarkup(createElement(CoreStoryBoard, { view, debug }));

describe("story board startup chrome", () => {
  it("draws splash as a title lobby, not the protocol dump", () => {
    const markup = html(splashView);
    expect(markup).toContain('data-board-mode="startup"');
    expect(markup).toContain('data-screen="splash"');
    expect(markup).toContain('data-illusionist-asset="dialog-frame"');
    expect(markup).toContain('data-join-code="124285"');
    expect(markup).toContain("<h1");
    expect(markup).toContain("Blood Tower");
    expect(markup).toMatch(/iPad/);
    expect(markup).toMatch(/Join/);
    expect(markup).toContain("data-next-prompt");
    expect(markup).not.toContain("Hero A — waiting");
    expect(markup).not.toContain("Code 124285 — http://");
    expect(markup).not.toContain(">splash</h2>");
    expect(markup).not.toContain(">Join</h2>");
    expect(markup).not.toMatch(/<button/i);
    expect(markup).not.toMatch(/<(?:input|textarea|select|a)\b/i);
    expect(markup).not.toContain("data-status-strip");
    expect(markup.match(/data-illusionist-asset="dialog-frame"/g)).toHaveLength(1);
  });

  it("keeps the status strip on the debug face only", () => {
    const markup = html(splashView, true);
    expect(markup).toContain("data-status-strip");
    expect(markup).toContain('data-status="tower"');
    expect(markup).toContain('data-status="devices"');
    expect(markup).toContain('data-status="step"');
    expect(markup).not.toMatch(/<button/i);
  });

  it("draws pick-story as a door, not a level heading", () => {
    const markup = html({
      ...splashView,
      screen: "pick-story",
      levels: [
        join,
        {
          id: "door-test",
          label: "Proving Grounds",
          shows: "In focus\nAREA-077 day slice\n1–4 hunters\nPlayable",
        },
        { id: "pick-story", label: "pick-story", shows: "Proving Grounds" },
      ],
    });
    expect(markup).toContain('data-board-mode="startup"');
    expect(markup).toContain('data-story-focus="test"');
    expect(markup).toContain("Proving Grounds");
    expect(markup).toContain("AREA-077 day slice");
    expect(markup).toContain("1–4 hunters");
    expect(markup).not.toContain("bt-door-motif");
    expect(markup).not.toContain("bt-carousel-cover");
    expect(markup).not.toContain(">pick-story</h2>");
    expect(markup).not.toContain("Hero A — waiting");
    expect(markup.match(/data-illusionist-asset="dialog-frame"/g)).toHaveLength(1);
  });

  it("paints a cover in place of the letter when the door names one", () => {
    const markup = html({
      ...splashView,
      screen: "pick-story",
      levels: [
        {
          id: "door-dracula",
          label: "The Count of Vellmoor",
          shows:
            "A door\nThe Count has taken Lenka. Bring her home before she's his.\n\nNot playable yet\n/packs/dracula/assets/cover.png",
        },
        {
          id: "door-test",
          label: "Proving Grounds",
          shows: "In focus\nAREA-077 day slice — Enter and Leave only.\n1–4 players\nPlayable",
        },
        { id: "pick-story", label: "Pick Story", shows: "Proving Grounds" },
      ],
    });
    expect(markup).toContain('data-story-focus="test"');
    expect(markup).toContain('data-playable="true"');
    expect(markup).toContain('data-story-peek="dracula"');
    expect(markup).toContain('data-carousel-side="next"');
    expect(markup).toContain('data-playable="false"');
    expect(markup).toContain('class="bt-carousel-cover"');
    expect(markup).toContain('src="/packs/dracula/assets/cover.png"');
    expect(markup.match(/bt-carousel-cover/g)).toHaveLength(1);
    expect(markup).not.toContain("bt-door-motif");
    expect(markup).not.toContain(">0<");
  });

  it("draws the not-ready stop with the focused title", () => {
    const markup = html({
      ...splashView,
      screen: "not-playable",
      levels: [
        {
          id: "table-status",
          label: "Status",
          shows: "tower: no tower\ndevices: 1\nstep: Not playable yet",
        },
        { id: "not-playable", label: "Not playable yet", shows: "The Count of Vellmoor" },
      ],
    });
    expect(markup).toContain('data-screen="not-playable"');
    expect(markup).toContain('data-startup-panel="not-playable"');
    expect(markup).toContain("Not playable yet");
    expect(markup).toContain("The Count of Vellmoor");
    expect(markup).not.toMatch(/<button/i);
  });

  it("draws claim-heroes as a party roster with the join code", () => {
    const markup = html({
      ...splashView,
      screen: "claim-heroes",
      levels: [join, { id: "claim-heroes", label: "claim-heroes", shows: "1 of 4 picked" }],
      heroes: heroes.map((hero, index) => ({ ...hero, held: index === 0 })),
    });
    expect(markup).toContain('data-board-mode="startup"');
    expect(markup).toContain('data-join-code="124285"');
    expect(markup).toContain("1 of 4 picked");
    expect(markup).toContain("Open");
    expect(markup).toContain("Picked");
    expect(markup).toContain('data-portrait-card="Hero B"');
    expect(markup).not.toContain("Hero A — waiting");
    expect(markup).not.toContain("data-hero-place");
  });

  describe("hero cards at Pick (CU/08)", () => {
    const pickView = (cards: BoardView["heroes"]) =>
      html({
        ...splashView,
        screen: "claim-heroes",
        levels: [join, { id: "claim-heroes", label: "claim-heroes", shows: "1 of 2 picked" }],
        heroes: cards,
      });

    it("EV-01/EV-11: shows class, fight, hit points and the pack's own line per hero", () => {
      const markup = pickView([
        {
          id: "hero-a",
          name: "Hero A",
          held: true,
          role: "fighter",
          fight: 3,
          hitPoints: 12,
          ability: "Duel",
        },
        {
          id: "hero-c",
          name: "Hero C",
          held: false,
          role: "magic-user",
          fight: 1,
          hitPoints: 8,
          ability: "Heal",
        },
      ]);
      expect(markup).toContain(">Fighter<");
      expect(markup).toContain(">Magic-user<");
      expect(markup).toContain("Fight 3");
      expect(markup).toContain("Hit points 12");
      expect(markup).toContain("Fight 1");
      expect(markup).toContain("Hit points 8");
      expect(markup).toContain(">Duel<");
      expect(markup).toContain(">Heal<");
      expect(markup).toContain('data-held="true"');
      expect(markup).toContain(">Picked<");
      expect(markup).toContain(">Open<");
    });

    it("EV-05: an unknown field reads unavailable, never 0", () => {
      const markup = pickView([{ id: "hero-f", name: "Hero F", held: false, role: "scholar" }]);
      expect(markup).toContain("Fight unavailable");
      expect(markup).toContain("Hit points unavailable");
      expect(markup).not.toMatch(/Fight 0|Hit points 0/);
      expect(markup).toContain('data-card-class="">unavailable<');
      expect(markup).toContain('data-card-line="">unavailable<');
    });

    it("EV-08: a card is display only", () => {
      const markup = pickView([
        {
          id: "hero-a",
          name: "Hero A",
          held: false,
          role: "fighter",
          fight: 3,
          hitPoints: 12,
          ability: "Duel",
        },
      ]);
      expect(markup).not.toMatch(/<button/i);
      expect(markup).not.toContain("data-action");
      expect(markup).not.toContain("waiting for a hero");
    });
  });

  it("draws setup as table instructions, not a map", () => {
    const setup = html({
      ...splashView,
      screen: "setup",
      levels: [
        join,
        {
          id: "setup",
          label: "Step 2 of 3",
          shows: "Lay out the board and orient the kingdoms.",
        },
      ],
    });
    expect(setup).toContain('data-board-mode="startup"');
    expect(setup).toContain("Step 2 of 3");
    expect(setup).toContain("Lay out the board and orient the kingdoms.");
    expect(setup).toMatch(/table/i);
    expect(setup).not.toContain("data-hero-place");
    expect(setup).not.toContain("Hero A — waiting");
    expect(setup).not.toContain(">setup</h2>");

    const thin = html({
      ...splashView,
      screen: "setup",
      levels: [join, { id: "setup", label: "setup", shows: "Screen setup" }],
    });
    expect(thin).toContain('data-board-mode="startup"');
    expect(thin).not.toContain("Screen setup");
    expect(thin).not.toContain(">setup</h2>");
  });

  it("C3/12 EV-01: an event gives every present hero of the one group a band panel with hit points", () => {
    const ids = ["hero-a", "hero-b", "hero-c", "hero-d"];
    const markup = html({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 1" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "Proving Grounds",
        day: 1,
        health: "unavailable",
        purse: "unavailable",
        actingGroup: "Hero A",
        actingHeroId: "hero-a",
        movesLeft: null,
        moveRoll: null,
        modifier: "none",
        waitingFor: null,
        groups: [
          {
            heroId: "hero-a",
            heroName: "Hero A",
            kingdom: "N",
            kingdomLabel: "Arisilon (N)",
            spaceId: "n-citadel",
            spaceName: "Radiant Mountains",
            building: "citadel",
            inside: false,
            alone: false,
          },
        ],
        event: {
          groupId: "hero-a",
          heroIds: ids,
          type: "hazard",
          hazard: "storm",
          offer: null,
          stage: "result",
          options: [],
          result: { kind: "hit-points", amount: -2 },
          line: null,
          heroes: ids.map((heroId) => ({
            heroId,
            name: `Hero ${heroId.slice(-1).toUpperCase()}`,
            hp: { hp: 7, max: 9 },
            gold: 1,
          })),
          purse: 4,
        },
      },
      place: null,
    } as BoardView);
    for (const id of ids) {
      expect(markup).toContain(`data-hero-panel="${id}"`);
    }
    expect(markup.match(/data-health="7\/9"/g)).toHaveLength(4);
  });

  it("keeps the play band and waiting pulse, and drops the roster", () => {
    const markup = html({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 1" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "Proving Grounds",
        day: 1,
        health: "unavailable",
        purse: "unavailable",
        actingGroup: "Hero A",
        actingHeroId: "hero-a",
        movesLeft: null,
        moveRoll: null,
        modifier: "none",
        waitingFor: "Hero A is choosing",
        groups: [
          {
            heroId: "hero-a",
            heroName: "Hero A",
            kingdom: "N",
            kingdomLabel: "Arisilon (N)",
            spaceId: "n-citadel",
            spaceName: "Radiant Mountains",
            building: "citadel",
            inside: false,
            alone: true,
          },
          {
            heroId: "hero-b",
            heroName: "Hero B",
            kingdom: "E",
            kingdomLabel: "Brynthia (E)",
            spaceId: "e-citadel",
            spaceName: "Inner Kinghills",
            building: "citadel",
            inside: false,
            alone: true,
          },
        ],
      },
      place: null,
    });
    expect(markup).toContain('data-board-mode="play"');
    expect(markup).toContain('data-board-layer="move"');
    expect(markup).toContain("bt-board-backdrop");
    expect(markup).toContain("data-band");
    expect(markup).toContain("data-waiting");
    expect(markup).toContain("Hero A is choosing");
    expect(markup.match(/data-health=/g)).toHaveLength(2);
    expect(markup).toContain("unavailable");
    expect(markup).toContain(">Day 1<");
    expect(markup).not.toContain("data-roster");
    expect(markup).not.toContain("data-hero-place");
    expect(markup).not.toContain("data-kingdom");
    expect(markup).not.toContain("data-space-name");
    // #1187: the acting party's place, kingdom and moves are on the TV for the whole move.
    expect(markup).toContain('data-travel="n-citadel"');
    expect(markup).toMatch(/data-travel-kingdom="">Arisilon \(N\) · Citadel</);
    expect(markup).toMatch(/data-travel-place="">Radiant Mountains</);
    expect(markup).toMatch(/data-group-place="e-citadel">Inner Kinghills, Brynthia \(E\)</);
    expect(markup).not.toContain("modifier");
    expect(markup).not.toContain(">0<");
    expect(markup).not.toContain("data-waiting-dialog");
    expect(markup).not.toContain("data-visual-layer");
    expect(markup).not.toContain("data-place");
    expect(markup).not.toContain('data-board-mode="startup"');
    expect(markup).not.toContain("Hero A — waiting");
    expect(markup).not.toContain(">play</h2>");
    expect(markup).not.toMatch(/<(?:button|input|textarea|select|a)\b/i);
  });

  it("keeps the edge band and drops the waiting line when nobody is choosing", () => {
    const markup = html({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 1" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "Proving Grounds",
        day: 1,
        health: "unavailable",
        purse: "unavailable",
        actingGroup: "Hero A",
        actingHeroId: "hero-a",
        movesLeft: 4,
        moveRoll: 4,
        modifier: "none",
        waitingFor: null,
        groups: [
          {
            heroId: "hero-a",
            heroName: "Hero A",
            kingdom: "N",
            kingdomLabel: "Arisilon (N)",
            spaceId: "n-citadel",
            spaceName: "Radiant Mountains",
            building: "citadel",
            inside: false,
            alone: true,
          },
        ],
      },
      place: null,
    });
    expect(markup).toContain("data-band");
    expect(markup).toContain("data-chapter");
    expect(markup).not.toContain("data-waiting");
    expect(markup).not.toContain("data-waiting-dialog");
    expect(markup).toMatch(/data-travel-moves="4"><b>4<\/b> <span>moves left</);
    expect(markup).not.toContain("data-still");
    expect(markup).not.toContain("data-place");
    expect(markup).not.toContain("data-roster");
  });

  it("shows the place still on its own layer and hides the band", () => {
    const markup = html({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 1" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "Proving Grounds",
        day: 1,
        health: "unavailable",
        purse: "unavailable",
        actingGroup: "Hero A",
        actingHeroId: "hero-a",
        movesLeft: 3,
        moveRoll: 4,
        modifier: "none",
        waitingFor: "Hero A is choosing",
        groups: [],
      },
      place: {
        building: "village",
        stillId: "place.village",
        caption: "Quiet roofs. A well, a few doors. Nothing stirs.",
      },
    });
    expect(markup).toContain('data-board-layer="place"');
    expect(markup).toContain('data-still="place.village"');
    expect(markup).toContain("/packs/test/assets/place-village.jpg");
    expect(markup).toContain("Quiet roofs. A well, a few doors. Nothing stirs.");
    expect(markup).not.toContain("data-band");
    expect(markup).not.toContain("data-waiting");
    expect(markup).not.toContain("data-roster");
    expect(markup).not.toContain("data-waiting-dialog");
    expect(markup).not.toContain("data-visual-layer");
  });
});

describe("session Enter board screens (C2/05)", () => {
  const enterView = (screen: string, label: string, shows: string) =>
    ({
      screen,
      levels: [join, { id: screen, label, shows }],
      heroes,
      narration: null,
      actions: [],
    }) as BoardView;

  it("draws the join as a large QR with no button", () => {
    const markup = html(enterView("table-join", "Join", "Scan with each iPad."));
    expect(markup).toContain('data-startup-panel="table-join"');
    expect(markup).toContain("bt-qr-lg");
    expect(markup).not.toContain("data-join-corner");
    expect(markup).not.toMatch(/<button/i);
  });

  it("draws the three base board steps and a corner QR, no button", () => {
    const markup = html(
      enterView(
        "base-board",
        "Base board",
        [
          "Set the tower on the board.",
          "Lay out the board, kingdom edges matched.",
          "Sort the pieces: heroes, foes, skulls.",
        ].join("\n"),
      ),
    );
    expect(markup.match(/<li/g)).toHaveLength(3);
    expect(markup).toContain("Set the tower on the board.");
    expect(markup).toContain("data-join-corner");
    expect(markup).not.toContain("bt-qr-lg");
    expect(markup).not.toMatch(/<button/i);
  });

  it("draws the tower question, and Tower not found after a failure", () => {
    const asked = html(
      enterView("tower-choice", "Tower", "Wake the tower, or play tonight without it?"),
    );
    expect(asked).toContain("Wake the tower, or play tonight without it?");
    expect(asked).not.toContain("data-tower-status");
    const failed = html(
      enterView(
        "tower-choice",
        "Tower not found",
        "The tower did not answer. Try again, or play without it.",
      ),
    );
    expect(failed).toContain("Tower not found");
    expect(failed).toContain("The tower did not answer. Try again, or play without it.");
    expect(failed).not.toMatch(/<button/i);
  });

  it("draws a progress line while the tower wakes", () => {
    const markup = html(enterView("tower-wake", "Tower", "Waking the tower..."));
    expect(markup).toContain("data-tower-progress");
    expect(markup).toContain("Waking the tower...");
    expect(markup).not.toMatch(/<button/i);
  });
});

describe("Pick story volume line (CU/11 EV-03)", () => {
  const volume = (id: string): BoardView => ({
    ...splashView,
    screen: "pick-story",
    actions: [],
    levels: [
      join,
      { id, label: "Volume", shows: "How loud should the tower be? Press one to hear it." },
      { id: "pick-story", label: "Pick Story", shows: "Proving Grounds" },
    ],
  });

  it("shows the one volume line at full strength, with no buttons", () => {
    const markup = html(volume("volume-line"));
    expect(markup.match(/How loud should the tower be\? Press one to hear it\./g)).toHaveLength(1);
    expect(markup).not.toMatch(/<button/i);
  });

  it("shows the line at full strength from the first view", () => {
    const markup = html(volume("volume-line"));
    expect(markup).toContain("How loud should the tower be? Press one to hear it.");
    expect(markup).not.toContain("bt-row--disabled");
    expect(markup).not.toContain("aria-disabled");
  });
});

// CU/10 (PT-17): the corruption mark on the band.
describe("corruption mark on the band", () => {
  const groupOf = (id: string, name: string) => ({
    heroId: id,
    heroName: name,
    kingdom: "N" as const,
    kingdomLabel: "Arisilon (N)",
    spaceId: "n-citadel",
    spaceName: "Radiant Mountains",
    building: "citadel",
    inside: false,
    alone: true,
  });
  const band = (counts?: { a?: number; b?: number }, lead: "a" | "b" = "a") =>
    html({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 1" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "Proving Grounds",
        day: 1,
        health: "unavailable",
        purse: "unavailable",
        actingGroup: "Hero A",
        actingHeroId: "hero-a",
        movesLeft: 3,
        moveRoll: 3,
        modifier: "none",
        waitingFor: null,
        groups: [groupOf("hero-a", "Hero A"), groupOf("hero-c", "Hero C")],
        ...(counts
          ? {
              corruptions: [
                {
                  heroId: "hero-a",
                  heroName: "Hero A",
                  panelHeroId: "hero-a",
                  count: counts.a ?? 0,
                },
                {
                  heroId: "hero-b",
                  heroName: "Hero B",
                  panelHeroId: lead === "a" ? "hero-a" : "hero-b",
                  count: counts.b ?? 0,
                },
              ],
            }
          : {}),
      },
      place: null,
    } as BoardView);
  const marks = (markup: string) => markup.match(/data-corruption-mark="[^"]+"/g) ?? [];

  it("EV-02: no mark at 0 or 1, one at 2", () => {
    expect(marks(band({ a: 0 }))).toEqual([]);
    expect(marks(band({ a: 1 }))).toEqual([]);
    expect(marks(band({ a: 2 }))).toEqual(['data-corruption-mark="hero-a"']);
  });

  it("EV-01: the mark is an icon with the Copy label, no words, no button", () => {
    const markup = band({ a: 2 });
    const mark = /<span class="bt-corruption-mark"[^>]*>.*?<\/span>/.exec(markup)?.[0] ?? "";
    expect(mark).toContain('role="img"');
    expect(mark).toContain('aria-label="Hero A has two corruptions. A third ends the game."');
    expect(mark).toContain("<svg");
    expect(mark.replace(/<[^>]*>/g, "")).toBe("");
    expect(mark).not.toMatch(/<button|data-action/);
  });

  it("EV-10: a non-lead hero's mark sits in the lead's span, one per hero", () => {
    const markup = band({ a: 0, b: 2 });
    expect(marks(markup)).toEqual(['data-corruption-mark="hero-b"']);
    const groupA =
      /data-hero-panel="hero-a"[\s\S]*?(?=data-hero-panel="hero-c")/.exec(markup)?.[0] ?? "";
    expect(groupA).toContain('data-corruption-mark="hero-b"');
    expect(groupA).toContain("Hero B has two corruptions");
    expect(marks(band({ a: 2, b: 2 }))).toEqual([
      'data-corruption-mark="hero-a"',
      'data-corruption-mark="hero-b"',
    ]);
  });

  it("C4/09 EV-20: in a battle the foe panel carries the mark, the band's is not drawn twice", () => {
    const heroRow = (id: string, name: string, marked: boolean) => ({
      heroId: id,
      name,
      hp: { hp: 9, max: 9 },
      out: false,
      corruptions: marked ? 2 : 0,
      picked: false,
      pickLabel: null,
      canGuard: false,
      spells: [],
      cursed: null,
      marked,
    });
    const markup = html({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 1" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "Proving Grounds",
        day: 1,
        health: "unavailable",
        purse: "unavailable",
        actingGroup: "Hero A",
        actingHeroId: "hero-a",
        movesLeft: 0,
        moveRoll: 3,
        modifier: "none",
        waitingFor: null,
        groups: [groupOf("hero-a", "Hero A")],
        corruptions: [
          { heroId: "hero-a", heroName: "Hero A", panelHeroId: "hero-a", count: 2 },
          { heroId: "hero-b", heroName: "Hero B", panelHeroId: "hero-a", count: 2 },
        ],
        battle: {
          battleId: "hero-a-day-1",
          groupId: "hero-a",
          stage: "choice",
          round: 0,
          canRetreat: true,
          guard: null,
          foe: {
            id: "f",
            name: "Road Raiders",
            level: 1,
            wounds: 7,
            start: 7,
            traits: ["Beast", "Melee"],
          },
          heroes: [heroRow("hero-a", "Hero A", true), heroRow("hero-b", "Hero B", true)],
          waiting: [],
          choice: null,
          warn: ["hero-a", "hero-b"],
          pickFor: [],
          beat: null,
          horn: true,
          lastRound: null,
          end: null,
        },
      },
      place: null,
    } as BoardView);
    expect(markup.match(/data-corruption-mark=/g)).toHaveLength(2);
    expect(markup).not.toContain('data-corruption-mark="hero-a"');
    expect(markup.match(/data-corruption-warning/g)).toHaveLength(1);
  });

  it("EV-03: the threshold is the engine's loss limit minus one", () => {
    limit.value = 3;
    expect(CORRUPTION_LOSS_LIMIT).toBe(3);
    expect(marks(band({ a: 2 }))).toHaveLength(1);
    limit.value = 4;
    expect(marks(band({ a: 2 }))).toEqual([]);
    expect(marks(band({ a: 3 }))).toHaveLength(1);
    limit.value = 3;
  });

  it("EV-08: unknown counts draw no mark and no zero", () => {
    const markup = band();
    expect(marks(markup)).toEqual([]);
    expect(markup).toContain('data-health="unavailable"');
    expect(markup).not.toMatch(/0 corruptions/);
  });
});

describe("Story board v4.1 shell (#1056)", () => {
  const mkHero = (
    heroId: string,
    heroName: string,
    hp: { hp: number; max: number } | null,
    corruptions = 0,
    out = hp !== null && hp.hp === 0,
  ) => ({
    heroId,
    heroName,
    hp,
    out,
    corruptions,
  });

  const mkGroup = (
    heroId: string,
    heroName: string,
    groupHeroes?: ReturnType<typeof mkHero>[],
  ) => ({
    heroId,
    heroName,
    kingdom: "N" as const,
    kingdomLabel: "Arisilon (N)",
    spaceId: "n-citadel",
    spaceName: "Radiant Mountains",
    building: "citadel",
    inside: false,
    alone: (groupHeroes?.length ?? 1) === 1,
    ...(groupHeroes ? { heroes: groupHeroes } : {}),
  });

  const playView = (tableOverrides: Partial<NonNullable<BoardView["table"]>> = {}): BoardView =>
    ({
      screen: "play",
      levels: [join, { id: "play", label: "play", shows: "Day 3" }],
      heroes,
      narration: null,
      actions: [],
      table: {
        chapter: "The Ruined Keep",
        chapterTitle: "Chapter 1: The Roads",
        day: 3,
        phase: "turn",
        seals: { broken: 2, total: 4 },
        quests: { completed: 1, total: 3 },
        health: { hp: 23, max: 28 },
        purse: 14,
        actingGroup: "Brutal Warlord",
        actingHeroId: "hero-a",
        movesLeft: 3,
        moveRoll: 4,
        modifier: "none",
        waitingFor: null,
        groups: [
          mkGroup("hero-a", "Brutal Warlord", [
            mkHero("hero-a", "Brutal Warlord", { hp: 7, max: 10 }, 1),
            mkHero("hero-b", "Orphaned Scion", { hp: 0, max: 9 }, 2, true),
            mkHero("hero-c", "Spymaster", null, 0, false),
            mkHero("hero-d", "Relic Hunter", { hp: 9, max: 9 }, 0),
          ]),
        ],
        ...tableOverrides,
      },
      place: null,
    }) as BoardView;

  it("steps the road aside for a chapter's own painting, and keeps it behind other beats", () => {
    const chapterBeat = {
      stage: "card",
      chapter: 1,
      chapterId: "the-roads",
      label: "Chapter 1",
      name: "The Roads",
      goal: "Hear the herald.",
      stamp: null,
      close: null,
      note: null,
      cue: null,
      tick: "Moves on by itself.",
      holdMs: 4000,
      lineId: null,
      seal: null,
      table: null,
    } as NonNullable<NonNullable<BoardView["table"]>["chapterBeat"]>;
    const staged = (beat: string) =>
      html({
        ...playView({ chapterBeat }),
        stage: { beat, stage: { captions: [] } } as unknown as BoardView["stage"],
      });
    expect(staged("chapter.start")).not.toContain("data-travel=");
    expect(staged("day.dawn")).toContain("data-travel=");
  });

  it("paints a first arrival with the story's picture, and a later visit with the place's (#1260)", () => {
    const file = "http://host/packs/story/assets/bd.arrival.webp";
    const view = playView();
    const space = view.table?.groups[0]?.spaceId;
    const at = (first_visit: boolean) =>
      html({
        ...view,
        stage: {
          beat: "space.arrive",
          layer: "story",
          backdrop: file,
          context: { space, first_visit },
          stage: { captions: [] },
        } as unknown as BoardView["stage"],
      });
    const first = at(true);
    expect(first).toContain(`data-scene-painting="${file}"`);
    expect(first).toContain(`src="${file}"`);
    expect(first).toContain("data-story-painting");
    expect(first).toContain("data-travel-plate");
    const later = at(false);
    expect(later).not.toContain(`data-scene-painting="${file}"`);
    expect(later).not.toContain("data-story-painting");
    expect(later).toContain("data-scene-painting=");
  });

  it("says who the table waits for on the road, under a day panel and with no group known", () => {
    const waitingFor = "Brutal Warlord is choosing";
    for (const over of [{}, { phase: "roll" as const }, { groups: [] }]) {
      const markup = html(playView({ waitingFor, ...over }));
      expect(markup.match(/data-waiting=""/g)).toHaveLength(1);
      expect(markup).toContain(waitingFor);
    }
  });

  it("withdraws the Herald's bargain with the scene during a pause", () => {
    const view = playView({
      building: {
        title: "Village",
        step: "quest",
        heroIds: ["hero-a"],
        prompt: null,
        options: [],
        result: null,
        holdMs: 3000,
        skulls: 0,
        movesLeft: 2,
        quest: {
          questId: "herald",
          phase: "choose",
          track: { done: 0, total: 1 },
          optionId: null,
          pending: null,
          reveal: null,
          rewards: null,
          options: [
            {
              promptId: "job",
              optionId: "take-the-job",
              needsItem: null,
              held: false,
              cost: null,
              gains: [{ kind: "item", item: "tomas-map" }],
            },
            {
              promptId: "pay",
              optionId: "ask-pay-first",
              needsItem: null,
              held: false,
              cost: null,
              gains: [{ kind: "gold", amount: 10 }],
            },
          ],
        },
      },
    });
    expect(html(view)).toContain("Which would serve us better");
    const paused = html({ ...view, screen: "pause" });
    expect(paused).not.toContain("Which would serve us better");
    expect(paused).not.toContain("data-quest-scene");
  });

  it("renders play screens in the bronze v4.1 shell with faded map backdrop, while startup keeps BoardBackdrop", () => {
    const play = html(playView());
    expect(play).toContain('data-board-frame="v4.1"');
    expect(play).toContain("data-board-art-stage");
    expect(play).toContain("bt-v4-backdrop");
    expect(play).toContain("data-caption-band");
    expect(play).toContain("data-board-lantern");
    expect(play).toContain("data-board-flourish");
    expect(play).not.toContain("data-tower-glow");

    const startup = html(splashView);
    expect(startup).toContain("data-tower-glow");
    expect(startup).not.toContain('data-board-frame="v4.1"');
  });

  it("renders the slim top global status strip with chapter title, day/phase, seals, quests, and shared purse", () => {
    const markup = html(playView());
    expect(markup).toContain("Chapter 1: The Roads");
    expect(markup).toContain('data-chapter=""');
    expect(markup).toContain(">Day 3<");
    expect(markup).toContain('data-day-phase="turn"');
    expect(markup).toContain('data-seals="2/4"');
    expect(markup).toContain("Seals 2/4");
    expect(markup).toContain('data-quests="1/3"');
    expect(markup).toContain("Quests 1/3");
    expect(markup).toContain('data-purse="14"');
    expect(markup).toContain("Purse 14");

    const unknownPurse = html(playView({ purse: null, seals: null, quests: null }));
    expect(unknownPurse).toContain('data-purse="unavailable"');
    expect(unknownPurse).toContain("Purse unavailable");
    expect(unknownPurse).not.toContain("Purse 0");
    expect(unknownPurse).not.toContain("data-seals");
    expect(unknownPurse).not.toContain("data-quests");
  });

  it("balances 1, 2, 3 (2-hero left / two 1-hero stacked right), and 4 groups across left and right rails", () => {
    const g1 = mkGroup("hero-a", "Warlord", [mkHero("hero-a", "Warlord", { hp: 7, max: 10 })]);
    const g2 = mkGroup("hero-b", "Scion", [mkHero("hero-b", "Scion", { hp: 5, max: 9 })]);
    const g3 = mkGroup("hero-c", "Spymaster", [mkHero("hero-c", "Spymaster", { hp: 6, max: 8 })]);
    const g4 = mkGroup("hero-d", "Hunter", [mkHero("hero-d", "Hunter", { hp: 9, max: 9 })]);
    const gPair = mkGroup("hero-b", "Pair", [
      mkHero("hero-b", "Scion", { hp: 5, max: 9 }),
      mkHero("hero-d", "Hunter", { hp: 9, max: 9 }),
    ]);

    expect(balanceLedgerGroups([g1])).toEqual({ left: [g1], right: [] });
    expect(balanceLedgerGroups([g1, g2])).toEqual({ left: [g1], right: [g2] });
    // Even when the 2-hero group is second in the array, 3 groups puts it on the left rail.
    expect(balanceLedgerGroups([g1, gPair, g3])).toEqual({ left: [gPair], right: [g1, g3] });
    expect(balanceLedgerGroups([g1, g2, g3, g4])).toEqual({ left: [g1, g2], right: [g3, g4] });

    const threeGroupsMarkup = html(playView({ groups: [g1, gPair, g3] }));
    const leftRail =
      /<aside[^>]*data-rail="left"[^>]*>(.*?)<\/aside>/u.exec(threeGroupsMarkup)?.[1] ?? "";
    const rightRail =
      /<aside[^>]*data-rail="right"[^>]*>(.*?)<\/aside>/u.exec(threeGroupsMarkup)?.[1] ?? "";
    expect(leftRail).toContain("Scion");
    expect(leftRail).toContain("Hunter");
    expect(leftRail).not.toContain("Warlord");
    expect(rightRail).toContain("Warlord");
    expect(rightRail).toContain("Spymaster");
  });

  it("shows Out pill and dimmed slot on hp===0, unavailable (never 0) when unknown, and corruption pips", () => {
    const markup = html(playView());
    expect(markup).toContain("HP 7/10");
    expect(markup).toContain("HP 9/9");
    expect(markup).toContain('data-hero-out="true"');
    expect(markup).toContain('data-out-pill=""');
    expect(markup).toContain(">Out<");
    expect(markup).toContain('data-health="unavailable"');
    expect(markup).toContain("unavailable");
    expect(markup).not.toContain("HP 0/");
    expect(markup).toContain("✠ none");
    expect(markup).toContain("✠✠");
  });

  it("renders captions in the dedicated bottom caption band (capped at 2 lines) without overlaying art", () => {
    const markup = html({
      ...playView(),
      hint: {
        id: "hint.first-turn",
        text: "Move along the roads to reach the keep.",
        caption: true,
        holdMs: 4000,
        voiceId: null,
      },
    });
    const bandHtml =
      /<footer[^>]*data-caption-band=""[^>]*>(.*?)<\/footer>/u.exec(markup)?.[1] ?? "";
    expect(bandHtml).toContain("Move along the roads to reach the keep.");
    expect(bandHtml.match(/data-caption-line/gu)).toHaveLength(1);
  });

  it("renders lit lantern during play/vote/win, extinguished on loss, with fallback and Base-pack asset URLs", () => {
    expect(LANTERN_LIT_ASSET_ID).toBe("board.lantern");
    expect(LANTERN_EXTINGUISHED_ASSET_ID).toBe("board.lantern~extinguished");
    expect(lanternAssetUrl(true, "")).toBe("/packs/base/by-id/board.lantern");
    expect(lanternAssetUrl(false, "")).toBe("/packs/base/by-id/board.lantern~extinguished");

    const play = html(playView());
    expect(play).toContain('data-lantern-state="lit"');
    expect(play).toContain('data-lantern-source="fallback"');

    const win = html(
      playView({
        outcome: {
          stage: "scene",
          outcome: "won",
          reason: null,
          sceneId: "win.dawn",
          caption: "The bells ring for the living.",
          closingId: null,
          summary: null,
          cue: null,
          tick: "Next",
          holdMs: 4000,
          lineId: null,
          clip: false,
        },
      }),
    );
    expect(win).toContain('data-lantern-state="lit"');
    expect(win).not.toContain("data-band");
    expect(win).not.toContain('data-rail="left"');

    const loss = html(
      playView({
        outcome: {
          stage: "scene",
          outcome: "lost",
          reason: "skulls",
          sceneId: "loss.dark",
          caption: "No one comes down from the tower.",
          closingId: null,
          summary: null,
          cue: null,
          tick: "Next",
          holdMs: 4000,
          lineId: null,
          clip: false,
        },
      }),
    );
    expect(loss).toContain('data-lantern-state="extinguished"');
    expect(loss).not.toContain("data-band");
    expect(loss).not.toContain('data-rail="left"');
  });

  it("defines bronze tokens, TV >=28px floor, scoped dialog badge outline, and reduced-motion lantern steady glow in board.css", () => {
    const css = readFileSync(joinPath(import.meta.dirname, "board.css"), "utf8");
    expect(css).toContain("--bt-bronze: #6b4a26;");
    expect(css).toContain("--bt-bronze-hi: #a9814a;");
    expect(css).toContain("--bt-bronze-dark: #2b1c0e;");
    expect(css).toContain("max(28px,");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain(".bt-v4-lantern");
    // Finding 1: .bt-dialog-frame .bt-badge--outline stays scoped so dark-strip badges keep candle gold.
    expect(css).toContain(".bt-dialog-frame .bt-badge--outline {");
    expect(css).not.toContain(".bt-dialog-frame .bt-board .bt-badge");
  });

  it("encodes out=true with unknown hp as data-health=unavailable, never 0/0", () => {
    const markup = html(
      playView({
        groups: [
          mkGroup("hero-a", "Brutal Warlord", [mkHero("hero-a", "Brutal Warlord", null, 0, true)]),
        ],
      }),
    );
    expect(markup).toContain('data-hero-out="true"');
    expect(markup).toContain('data-health="unavailable"');
    expect(markup).not.toContain('data-health="0/0"');
  });

  it("scopes each [data-hero-panel] to its individual hero with exactly one [data-health]", () => {
    const ids = ["hero-a", "hero-b", "hero-c", "hero-d"];
    const markup = html(
      playView({
        event: {
          groupId: "hero-a",
          heroIds: ids,
          type: "hazard",
          hazard: "storm",
          offer: null,
          stage: "result",
          options: [],
          result: { kind: "hit-points", amount: -2 },
          line: null,
          heroes: ids.map((heroId) => ({
            heroId,
            name: `Hero ${heroId.slice(-1).toUpperCase()}`,
            hp: { hp: 7, max: 9 },
            gold: 1,
          })),
          purse: 4,
        },
      }),
    );
    for (const id of ids) {
      const panelMatch = new RegExp(
        `<div[^>]*data-hero-panel="${id}"[^>]*>[\\s\\S]*?(?=<div[^>]*data-ledger-hero=|<\\/div><\\/aside>|$)`,
        "u",
      ).exec(markup);
      expect(panelMatch, `panel for ${id}`).not.toBeNull();
      const healthMatches = panelMatch?.[0].match(/data-health="/gu) ?? [];
      expect(healthMatches, `${id} should have exactly one data-health`).toHaveLength(1);
    }
  });
});

describe("The Ruined Keep prologue", () => {
  it.each([
    ["grey-stair.01", "painting.ch1-the-roads"],
    ["grey-stair.02", "painting.quest-herald"],
    ["grey-stair.04", "place.citadel"],
  ])("frames %s with a painting and its narration", (lineId, asset) => {
    const markup = html({
      ...splashView,
      screen: "play",
      narration: { lineId, text: "Tomorrow makes seven." },
    });
    expect(markup).toContain(`/packs/ruined-keep/asset/${asset}`);
    expect(markup).toContain("Tomorrow makes seven.");
    expect(markup).not.toContain("<button");
  });
});
