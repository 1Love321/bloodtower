import { describe, expect, it } from "vitest";
import { initPlayState } from "../../loops/chapter/playState.ts";
import { ensureClock } from "../../loops/day/clock.ts";
import { PROVING_GROUNDS_PLAY } from "../../loops/session/playContent.ts";
import {
  applyVirtueChoice,
  groupVirtueIds,
  hasVirtuePanel,
  VIRTUE_TITLE,
  virtuePanel,
} from "./index.ts";

const SEED =
  "s~test-virtue-ids:hero-a=infused+fortunate,hero-b=fixture~test-skulls:N-egans-end=2,N-dayside=1,N-upper-ice-fangs=0,N-radiant-mountains=4~test-supply:15";
const play = (seed = SEED) => initPlayState(seed, PROVING_GROUNDS_PLAY);
const groupOf = (p: ReturnType<typeof play>, heroId: string) =>
  p.groups.find((g) => g.heroIds.includes(heroId))?.id ?? "";

describe("turn-start virtues (CU/14)", () => {
  it("the seed gives heroes virtues; a group holds each once", () => {
    const p = play();
    expect(groupVirtueIds(p, groupOf(p, "hero-a"))).toEqual(["infused", "fortunate"]);
    expect(groupVirtueIds(p, groupOf(p, "hero-c"))).toEqual([]);
  });

  it("EV-02: a group with no virtue has no panel", () => {
    const p = play();
    expect(hasVirtuePanel(p, groupOf(p, "hero-c"))).toBe(false);
    expect(virtuePanel(p, groupOf(p, "hero-c"), {}).lines).toEqual([]);
  });

  it("EV-01: the lines read {virtue}: {effect}; Fortunate asks nothing", () => {
    const p = play();
    const panel = virtuePanel(p, groupOf(p, "hero-a"), {});
    expect(panel.title).toBe(VIRTUE_TITLE);
    expect(panel.lines.map((l) => l.text)).toEqual([
      "Infused: remove 1 skull in Arisilon",
      "Fortunate: a second pick today",
    ]);
  });

  it("EV-16: Infused offers every standing building of the kingdom by name, with no count (DEC-1003)", () => {
    const p = play();
    const choice = virtuePanel(p, groupOf(p, "hero-a"), {}).choice;
    expect(choice?.virtueId).toBe("infused");
    // The fallen citadel is not offered. The table picks one that has a skull on the Board.
    expect(choice?.options).toEqual([
      { id: "N-egans-end", label: "Egan\u2019s End", enabled: true },
      { id: "N-dayside", label: "Dayside", enabled: true },
      { id: "N-upper-ice-fangs", label: "Upper Ice Fangs", enabled: true },
    ]);
  });

  it("EV-16: a pick removes one skull and returns it to the supply; no second pick", () => {
    const p = play();
    const group = groupOf(p, "hero-a");
    const supply = ensureClock(p).supply;
    expect(applyVirtueChoice(p, group, "infused", "N-egans-end")).toContain("Egan");
    expect(ensureClock(p).skulls["N-egans-end"]).toBe(1);
    expect(ensureClock(p).supply).toBe(supply + 1);
    // The line stays after the pick; the options are gone.
    const after = virtuePanel(p, group, { infused: "N-egans-end" });
    expect(after.lines[0]?.text).toContain("Infused");
    expect(after.choice).toBeNull();
  });

  it("takes the table's word for a building the app has no skull on (DEC-1003)", () => {
    const p = play();
    const clock = ensureClock(p);
    const supply = clock.supply;
    clock.skulls = {};
    expect(applyVirtueChoice(p, groupOf(p, "hero-a"), "infused", "N-upper-ice-fangs")).toContain(
      "Upper Ice Fangs",
    );
    expect(clock.skulls["N-upper-ice-fangs"]).toBe(0);
    expect(clock.supply).toBe(supply + 1);
    expect(clock.visits).toEqual({});
  });

  it("refuses a fallen, unknown or foreign pick and changes nothing", () => {
    const p = play();
    const group = groupOf(p, "hero-a");
    expect(applyVirtueChoice(p, group, "infused", "N-radiant-mountains")).toBeNull();
    expect(applyVirtueChoice(p, group, "infused", "E-duwani")).toBeNull();
    expect(applyVirtueChoice(p, group, "fixture", "one")).toBeNull();
    expect(applyVirtueChoice(p, group, "fortunate", "x")).toBeNull();
    expect(ensureClock(p).skulls["N-egans-end"]).toBe(2);
  });

  it("no Infused line while every skull is in the reserve", () => {
    const p = play("s~test-virtue-ids:hero-a=infused");
    expect(hasVirtuePanel(p, groupOf(p, "hero-a"))).toBe(false);
  });

  it("EV-03: the fixture virtue asks the same generic list with three options", () => {
    const p = play();
    const choice = virtuePanel(p, groupOf(p, "hero-b"), {}).choice;
    expect(choice?.options).toHaveLength(3);
    expect(applyVirtueChoice(p, groupOf(p, "hero-b"), "fixture", "two")).toBe("Second");
  });
});
