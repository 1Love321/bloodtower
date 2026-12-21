import { type DeviceView, type TombScene, tombSceneSchema } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TOMB_COPY, TombBoard } from "../board/TombBoard.tsx";
import { TombPicker } from "./TombPicker.tsx";

/** C4/12 EV-05: the screens are laid out as the approved mockup draws them. */

const tomb = (over: Partial<TombScene> = {}): TombScene =>
  tombSceneSchema.parse({
    questId: "keep",
    groupId: "g1",
    heroIds: ["hero-a"],
    view: "corridors",
    roomsFound: 3,
    advantage: 2,
    rooms: [{ number: 1, x: 0, y: 3, current: true, doors: ["north"] }],
    exit: { x: 3, y: 0, current: false },
    corridors: (["left", "ahead", "right"] as const).map((direction) => ({
      direction,
      open: direction !== "right",
      listened: false,
      listen: null,
      bold: null,
      guard: null,
    })),
    leave: null,
    heard: null,
    trap: null,
    signet: null,
    ...over,
  });

const view = {
  screen: "play",
  heroes: [{ id: "hero-a" }],
  actions: [],
} as unknown as DeviceView;

const pad = (scene: TombScene) =>
  renderToStaticMarkup(
    createElement(TombPicker, { view, tomb: scene, live: true, onAct: () => undefined }),
  );

const board = (scene: TombScene) =>
  renderToStaticMarkup(createElement(TombBoard, { tomb: scene, battle: null }));

const pit = (): TombScene =>
  tomb({
    view: "trap",
    trap: {
      kind: "pit",
      heroes: [],
      victims: [{ heroId: "hero-a", name: "Hero A", promptId: "p" }],
      wait: null,
    },
  } as Partial<TombScene>);

const headOf = (markup: string) => ({
  label: /data-fight-label="">([^<]*)</.exec(markup)?.[1],
  title: /data-tomb-title="">([^<]*)</.exec(markup)?.[1],
  mark: markup.includes('aria-label="The Tower"'),
});

describe("the Tomb's iPad head (shared with the fight screens)", () => {
  it("names the screen, draws the tower and titles the corridors", () => {
    expect(headOf(pad(tomb()))).toEqual({ label: "The Tomb", title: "Choose a way", mark: true });
  });

  it("is headed Trap over the Pit pick", () => {
    expect(headOf(pad(pit()))).toEqual({
      label: "Trap",
      title: "Who takes the fall?",
      mark: true,
    });
  });

  it("explains only the presses on offer, and Leave (#1191)", () => {
    const notes = [TOMB_COPY.listenNote, TOMB_COPY.boldNote, TOMB_COPY.guardNote];
    const shown = (scene: TombScene) => notes.filter((note) => pad(scene).includes(note));
    expect(shown(tomb())).toEqual([]);
    const offered = tomb();
    const ahead = offered.corridors.find((corridor) => corridor.direction === "ahead");
    if (!ahead) throw new Error("Expected a corridor ahead.");
    Object.assign(ahead, { listen: "p-listen", bold: "p-bold", guard: "p-guard" });
    expect(shown(offered)).toEqual(notes);
    Object.assign(ahead, { listen: null, bold: null, listened: true });
    expect(shown(offered)).toEqual([TOMB_COPY.guardNote]);
  });

  it("draws a wall as a greyed row with its side and the word", () => {
    expect(pad(tomb())).toMatch(
      /class="bt-tomb-wall"[^>]*data-corridor="right"[^>]*><p class="bt-tomb-wall__side">Right<\/p><p[^>]*data-tomb-wall="">wall</,
    );
  });
});

describe("the Tomb's board page", () => {
  it("fills the frame with the room, names the open ways and keeps the plan beside it (#1191)", () => {
    const markup = board(tomb());
    expect(markup).not.toContain("Map, 4×4");
    expect(markup).not.toContain(">View<");
    expect(markup).toContain("data-tomb-map");
    const named = [...markup.matchAll(/bt-tomb-bay__name">([^<]*)</g)].map((row) => row[1]);
    const open = tomb().corridors.filter((corridor) => corridor.open);
    expect(named).toEqual(open.map(({ direction }) => TOMB_COPY.direction[direction]));
  });

  it("states the rooms, the Advantage and the corridor in one line along the foot", () => {
    const line = /<p class="bt-tomb-state">(.*?)<\/p>/.exec(board(tomb()))?.[1] ?? "";
    expect(line.replace(/<[^>]*>/g, "")).toBe(
      "The Tomb. Rooms found: 3. Undead Advantage: 2. A cold corridor. Two doors wait.",
    );
  });
});
