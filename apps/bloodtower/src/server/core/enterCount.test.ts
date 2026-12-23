import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureClock, visitedSkulls } from "../../engine/loops/day/clock.ts";
import { eventEligible, eventState } from "../../engine/loops/event/state.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import type { AutosaveRow, StoredCheckpoint, StoredHostEvent } from "../events/store.ts";
import type { CoreSession } from "./session.ts";
import { shellEngineVersion } from "./shellContinue.ts";
import {
  boardOf,
  continued,
  goOn,
  loadSave,
  placesOf,
  playOf,
  type Seat,
  startDayOne,
  type Table,
  table,
} from "./tableKit.ts";

// #1221 on a live host: the count given at Enter survives Continue and a restart, and games saved
// by the engine that never asked for it still load and replay.

const BAZAAR = "N-dayside";
type OldSave = {
  checkpoint: StoredCheckpoint;
  events: StoredHostEvent[];
  groups: string[];
  supply: number;
};
const old = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../engine/__fixtures__/unasked-skull-saves.json"),
    "utf8",
  ),
) as { log: OldSave & { autosave: AutosaveRow }; inside: OldSave; outside: OldSave };

const openOffers = (session: CoreSession, actionId: string) =>
  session.state().offered.filter((row) => row.open && row.actionId === actionId);
const pressFirst = async (session: CoreSession, seat: Seat, actionId: string, ending = "") => {
  const row = openOffers(session, actionId).find((found) => found.promptId.endsWith(ending));
  if (!row) throw new Error(`No ${actionId}${ending} is offered.`);
  await seat.act(row.promptId, row.actionId);
};

/** Day 1's first turn, every group at the bazaar, with a road event waiting. */
const atBazaar = async (t: Table, stories?: ShellStory[]) => {
  const session = await t.boot(stories);
  const seat = await startDayOne(session);
  await session.applyTestSeed(`~test-at:${BAZAAR}~test-event:hazard-storm~test-supply:15`);
  await t.endWait(session);
  return { session, seat };
};
/** The group that is inside a building. */
const insideOf = (session: CoreSession) => {
  const group = playOf(session.state()).groups.find((row) => row.insideBuilding);
  if (!group) throw new Error("No group is inside.");
  return group;
};
const eventOf = (session: CoreSession) => boardOf(session).table?.event ?? null;

describe("the count given at Enter, on a live host (#1221)", () => {
  it("one press goes in with the count, and it is there after a restart, for the menu and the event", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await atBazaar(t);
    await pressFirst(session, seat, "enter", "--2");
    expect(boardOf(session).table?.building?.skulls).toBe(2);

    const again = await t.boot();
    const next = await goOn(again);
    const group = insideOf(again);
    expect(boardOf(again).table?.building?.skulls).toBe(2);
    expect(visitedSkulls(playOf(again.state()), group.id, BAZAAR)).toBe(2);
    expect(ensureClock(playOf(again.state())).supply).toBe(15);
    await pressFirst(again, next, "leave");

    const third = await t.boot();
    const last = await goOn(third);
    expect(eventEligible(playOf(third.state()), group.id)).toBe(true);
    await pressFirst(third, last, "end-turn");
    expect(eventOf(third)).not.toBeNull();
  });

  it("a group that did not go in draws nothing, before and after a restart", async () => {
    const t = table({ allowTestSeed: true });
    await atBazaar(t);
    const again = await t.boot();
    const seat = await goOn(again);
    await pressFirst(again, seat, "end-turn");
    expect(eventOf(again)).toBeNull();
  });

  it("keeps the count when the pack changed since the save, and a second game that night has none", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await atBazaar(t);
    await pressFirst(session, seat, "enter", "--3");
    const changed: ShellStory[] = [
      {
        ...TEST_STORY,
        play: {
          quests: { chapters: [], scenes: [] },
          chapters: null,
          tuning: { gold: { won_quest: 10 }, day: { moves: { base: 5, floor: 2 } } },
        },
      },
    ];
    const again = await t.boot(changed);
    const next = await goOn(again);
    expect(boardOf(again).table?.building?.skulls).toBe(3);
    await next.act("menu-quit", "quit-story");
    await next.act("session-game-1", "open-game");
    await next.act("stats-play-again", "play-again");
    await next.act("session-play-again-confirm", "play-again");
    for (let guard = 0; guard < 30 && again.state().screen !== "play"; guard += 1) {
      const row = again
        .state()
        .offered.find(
          (found) =>
            found.open &&
            ["continue", "spin"].includes(found.actionId) &&
            !found.promptId.startsWith("menu-"),
        );
      if (!row) throw new Error(`Nothing to press on ${again.state().screen}.`);
      await next.act(row.promptId, row.actionId);
    }
    await next.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    expect(playOf(again.state()).dayNumber).toBe(1);
    expect(ensureClock(playOf(again.state())).visits).toEqual({});
  });
});

describe("games saved before Enter asked (#1221)", () => {
  const { log, inside, outside } = old;
  /** The last row before hero B's Enter. */
  const beforeEnter =
    (log.events.find((row) => row.payload.includes("enter--hero-b"))?.seq ?? 0) - 1;

  it("replays an old day: the event an un-entered building drew, and an Enter with no count", () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, log.autosave, log.checkpoint, log.events);
    const state = continued(t.store, log.checkpoint);
    expect(placesOf(state)).toEqual(log.groups);
    expect(ensureClock(playOf(state)).supply).toBe(log.supply);
    // Hero D answered the event that engine drew there.
    expect(eventState(playOf(state)).open).toMatchObject({ groupId: "hero-d", type: "hazard" });
    const top = state.loops.stack.at(-1)?.local as { groupId?: string } | undefined;
    expect(top?.groupId).toBe("hero-b");
    expect(visitedSkulls(playOf(state), "hero-b", BAZAAR)).toBe(2);
  });

  it("goes on from that log under the new rule, with rows from both engines", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, log.autosave, log.checkpoint, log.events, beforeEnter);
    const session = await t.boot();
    const seat = await goOn(session);
    await pressFirst(session, seat, "enter", "--1");
    expect(t.store.lastCheckpoint(log.checkpoint.gameId)?.engineVersion).toBe(shellEngineVersion());
    expect(boardOf(session).table?.building?.skulls).toBe(1);
  });

  it("a save made inside a building keeps the count its menu used", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, log.autosave, inside.checkpoint, inside.events);
    const session = await t.boot();
    const seat = await goOn(session);
    expect(placesOf(session.state())).toEqual(inside.groups);
    expect(boardOf(session).table?.building?.skulls).toBe(2);
    const group = insideOf(session);
    await pressFirst(session, seat, "leave");
    expect(eventEligible(playOf(session.state()), group.id)).toBe(true);
  });

  it("a save made outside a building replays the Enter that followed it", () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, log.autosave, outside.checkpoint, outside.events);
    const play = playOf(continued(t.store, outside.checkpoint));
    expect(play.groups.filter((row) => row.insideBuilding).map((row) => row.id)).toEqual([
      "hero-b",
    ]);
    expect(visitedSkulls(play, "hero-b", BAZAAR)).toBe(2);
  });

  it("a save made outside a building asks the new question when it is continued", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, log.autosave, outside.checkpoint, outside.events, outside.checkpoint.afterEventSeq);
    const loaded = continued(t.store, outside.checkpoint);
    expect(
      loaded.offered.filter((row) => row.actionId === "enter").map((row) => row.promptId),
    ).toEqual([0, 1, 2, 3].map((count) => `enter--hero-b--${BAZAAR}--${count}`));
    const session = await t.boot();
    const seat = await goOn(session);
    await pressFirst(session, seat, "enter", "--1");
    expect(boardOf(session).table?.building?.skulls).toBe(1);
  });

  it("a save made in the opening starts day 1 with the new question", async () => {
    const t = table({ allowTestSeed: true });
    loadSave(t, log.autosave, log.checkpoint, log.events, log.checkpoint.afterEventSeq);
    const session = await t.boot();
    const seat = await goOn(session);
    await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    await session.applyTestSeed(`~test-at:${BAZAAR}`);
    await t.endWait(session);
    expect(openOffers(session, "enter")).toHaveLength(4);
  });
});
