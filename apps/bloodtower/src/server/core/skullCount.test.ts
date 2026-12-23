import { describe, expect, it } from "vitest";
import {
  ensureClock,
  reportFallen,
  returnSkull,
  setBuildingSkulls,
  spendTowerSkulls,
} from "../../engine/loops/day/clock.ts";
import type { DayLocal } from "../../engine/loops/day/loop.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { applySkullCount, stopNeedsCounts } from "../../engine/loops/session/skullCount.ts";
import { COUNT_HOLDS_LINE, type CoreSession } from "./session.ts";
import {
  boardOf,
  goOn,
  type PieceChecks,
  playOf,
  type Seat,
  sit,
  startDayOne,
  type Table,
  table,
} from "./tableKit.ts";

// #1223 on a live host: Stop for tonight counts the skulls, and Continue sets them back up (DEC-1003).

const BAZAAR = "N-dayside";
const clockOf = (session: CoreSession) => ensureClock(playOf(session.state()));
const offers = (session: CoreSession) => session.state().offered.filter((row) => row.open);
const phaseOf = (session: CoreSession) =>
  (session.state().loops.stack.find((frame) => frame.loopId === "day")?.local as DayLocal)?.phase;
const press = async (session: CoreSession, seat: Seat, start: string) => {
  const row = offers(session).find((found) => found.promptId.startsWith(start));
  if (!row) throw new Error(`No ${start}: ${offers(session).map((found) => found.promptId)}`);
  await seat.act(row.promptId, row.actionId);
};
const toNight = async (t: Table, session: CoreSession, seat: Seat) => {
  for (let guard = 0; guard < 80; guard += 1) {
    if (phaseOf(session) === "skull-sim") return;
    if (await t.endWait(session)) continue;
    const row = ["choose", "leave", "end-turn"]
      .map((id) => offers(session).find((found) => found.actionId === id))
      .find((found) => found !== undefined);
    if (!row) throw new Error(`Stuck in ${phaseOf(session)}.`);
    await seat.act(row.promptId, row.actionId);
  }
  throw new Error("The night never came.");
};
/** Plays `nights` nights with the Tower; the last one stops while its skulls are being placed. */
const dropped = async (t: Table, nights: number) => {
  const session = await t.boot();
  const seat = await startDayOne(session, true);
  for (let night = 1; night <= nights; night += 1) {
    await t.dropTonight(session, seat);
    if (night < nights) await t.endWait(session);
  }
  return { session, seat };
};
const countOf = (session: CoreSession) => {
  const count = boardOf(session).skullCount;
  if (!count) throw new Error("The TV shows no skull count.");
  return count;
};
const set = (seat: Seat, spaceId: string, count: number) =>
  seat.act("skull-count", "set", { spaceId, count });
const kinds = (t: Table, session: CoreSession) =>
  t.store
    .listEvents(session.state().activeGameId ?? "", 0)
    .filter((row) => row.kind === "shell")
    .map((row) => JSON.parse(row.payload) as { event: { kind: string; action?: string } })
    .filter((row) => row.event.kind === "skull-count")
    .map((row) => row.event.action);

describe("Stop for tonight counts the skulls (#1223)", () => {
  it("shows the same counts on the TV and every iPad, saves them, and Continue sets them back", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 2);
    const reserve = clockOf(session).supply;
    expect(session.projectDevice(seat.pad).countToStop).toBe(true);
    const { pad: other } = await sit(session);
    await seat.act("skull-count", "open");
    expect(boardOf(session).screen).toBe("skull-count");
    expect(boardOf(session).table ?? null).toBeNull();
    // Nobody has counted yet: every building is blank, not 0.
    expect(
      countOf(session)
        .kingdoms.flatMap((row) => row.buildings)
        .every((b) => b.skulls === null),
    ).toBe(true);
    expect(countOf(session)).toMatchObject({ inside: null, problem: null });

    await set(seat, BAZAAR, 2);
    for (const pad of [seat.pad, other]) {
      expect(session.projectDevice(pad).skullCount).toEqual(countOf(session));
      expect(session.projectDevice(pad).gear?.helpScreen).toBe("skull-count");
    }
    await seat.act("skull-count", "done");
    expect(session.state().screen).toBe("play");
    await seat.act("skull-count", "rest");
    expect(countOf(session)).toMatchObject({ blank: 0, inside: 1 });
    await seat.act("skull-count", "done");
    expect(session.state().screen).toBe("session");
    expect(boardOf(session).screen).toBe("session");
    // Only the last press is the game's; the taps before it are not in its log.
    expect(kinds(t, session)).toEqual(["done"]);

    const again = await t.boot();
    const shown: PieceChecks = {};
    await goOn(again, shown, true);
    expect(shown.skulls?.buildings).toEqual([
      expect.objectContaining({ spaceId: BAZAAR, skulls: 2, fallen: false }),
    ]);
    expect(shown.skulls?.skullCounts).toBeUndefined();
    expect(shown["trapped-skulls"]?.trappedSkulls).toBe(1);
    // The skull inside goes back in last, after the Board is set.
    expect(Object.keys(shown).at(-1)).toBe("trapped-skulls");
    expect(clockOf(again).supply).toBe(reserve);
    // A skull dropped back in may have come out: from here the counts are not known.
    expect(clockOf(again).landingsUnknown).toBe(true);
    expect(phaseOf(again)).toBe("skull-put");
  });

  it("works out the skulls inside from 24, with a fallen building and a Cleanse", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    const play = playOf(session.state());
    const clock = clockOf(session);
    // A save from before the base pack's 22: it keeps the 24 it started with (#1219).
    clock.supply += 24 - clock.tuning.supply;
    clock.tuning = { ...clock.tuning, supply: 24 };
    spendTowerSkulls(play, 8);
    const out = 24 - clock.supply;
    reportFallen(play, BAZAAR);
    returnSkull(play, "E-duwani");
    expect(24 - clockOf(session).supply).toBe(out - 1);
    await seat.act("skull-count", "open");
    expect(
      countOf(session)
        .kingdoms.flatMap((row) => row.buildings)
        .find((b) => b.spaceId === BAZAAR),
    ).toMatchObject({ fallen: true, skulls: null });
    await seat.act("skull-count", "rest");
    // 24 less the reserve, less 4 in the fallen building, and no skull on any other.
    expect(countOf(session).inside).toBe(out - 1 - 4);
    await set(seat, "E-duwani", 1);
    expect(countOf(session).inside).toBe(out - 1 - 4 - 1);
  });

  it("says that too many skulls is a mistake, and does not save until it is put right", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    await seat.act("skull-count", "open");
    await set(seat, BAZAAR, 3);
    expect(countOf(session)).toMatchObject({
      inside: null,
      problem: "That is 3 skulls on the Board, and only 1 has left the reserve. Count again.",
    });
    await seat.act("skull-count", "rest");
    await seat.act("skull-count", "done");
    expect(boardOf(session).screen).toBe("skull-count");
    expect(clockOf(session).landingsUnknown).toBe(true);
    await set(seat, BAZAAR, 1);
    expect(countOf(session)).toMatchObject({ inside: 0, problem: null });
    await seat.act("skull-count", "done");
    expect(session.state().screen).toBe("session");
    // Nothing is inside, so Continue asks for no drop and the counts stay known.
    const shown: PieceChecks = {};
    const again = await t.boot();
    await goOn(again, shown, true);
    expect(shown["trapped-skulls"]).toBeUndefined();
    expect(clockOf(again).skulls[BAZAAR]).toBe(1);
  });

  it("a crash, during the count or with none, leaves the counts unavailable", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    await seat.act("skull-count", "open");
    await set(seat, BAZAAR, 1);
    await seat.act("skull-count", "rest");
    const again = await t.boot();
    const shown: PieceChecks = {};
    await goOn(again, shown, true);
    expect(shown.skulls).toMatchObject({ skullCounts: "unavailable", buildings: [] });
    expect(shown["trapped-skulls"]?.trappedSkulls).toBe("unavailable");
    expect(boardOf(again).screen).toBe("play");
    // The next crash replays that Continue's own steps and comes to the same place.
    const third = await t.boot();
    await goOn(third, {}, true);
    expect(phaseOf(third)).toBe("skull-put");
  });

  it("Back returns to the game as it was, and stopping without counts says they are unavailable", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    const before = offers(session);
    await seat.act("skull-count", "open");
    await seat.act("skull-count", "close");
    expect(boardOf(session).screen).toBe("play");
    expect(offers(session)).toEqual(before);
    await seat.act("skull-count", "open");
    await seat.act("skull-count", "skip");
    expect(session.state().screen).toBe("session");
    expect(boardOf(session).screen).toBe("session");
    const shown: PieceChecks = {};
    await goOn(await t.boot(), shown, true);
    expect(shown.skulls?.skullCounts).toBe("unavailable");
  });

  it("holds the game still while it counts: a second iPad and a timed step change nothing", async () => {
    const errors: string[] = [];
    const t = table({
      allowTestSeed: true,
      onDeviceError: (device, code, message) => errors.push(`${device} ${code} ${message}`),
    });
    const { session, seat } = await dropped(t, 1);
    const { pad: other } = await sit(session);
    const late = offers(session).find((row) => row.promptId.startsWith("skull-undo--"));
    await seat.act("skull-count", "open");
    const held = JSON.stringify(session.state().loops);
    const logged = t.store.listEvents(session.state().activeGameId ?? "", 0).length;
    session.act(other, late?.promptId ?? "", late?.actionId ?? "", {});
    session.act(other, "gear", "pick", { item: "split", pick: "split", heroId: "hero-b" });
    await session.whenIdle();
    expect(errors).toEqual([
      `${other} invalid-state ${COUNT_HOLDS_LINE}`,
      `${other} invalid-state ${COUNT_HOLDS_LINE}`,
    ]);
    expect(JSON.stringify(session.state().loops)).toBe(held);
    // A replay sees no press that was refused.
    expect(t.store.listEvents(session.state().activeGameId ?? "", 0)).toHaveLength(logged);

    // Back: the same press counts now, and the skull is due again. Then the night goes on.
    await seat.act("skull-count", "close");
    await seat.act(late?.promptId ?? "", late?.actionId ?? "");
    expect(phaseOf(session)).toBe("skull-prompt");
    await t.dropSkull(session);
    await t.endWait(session);
    // The next day's moves have a time on the TV.
    expect(phaseOf(session)).toBe("roll");
    await seat.act("skull-count", "open");
    expect(await t.endWait(session)).toBeUndefined();
    expect(phaseOf(session)).toBe("roll");
    await seat.act("skull-count", "close");
    expect(await t.endWait(session)).toBeDefined();
    expect(phaseOf(session)).not.toBe("roll");
  });

  it("a Menu panel left open does not cover the count, and is back after it", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    const { act: otherAct, pad: other } = await sit(session);
    await seat.act("gear", "open", { item: "check-the-board" });
    const panels = () =>
      [boardOf(session), session.projectDevice(seat.pad), session.projectDevice(other)].map(
        (view) => view.gear?.panel,
      );
    expect(panels()).toEqual(Array(3).fill("check-the-board"));
    await seat.act("skull-count", "open");
    expect(panels()).toEqual([null, null, null]);
    expect(countOf(session).kingdoms).toHaveLength(4);
    await seat.act("skull-count", "close");
    expect(panels()).toEqual(Array(3).fill("check-the-board"));
    await seat.act("gear", "done", { item: "check-the-board" });
    expect(panels()).toEqual([null, null, null]);

    // Another iPad's panel does not stop the count either.
    await otherAct("gear", "open", { item: "check-the-board" });
    await seat.act("skull-count", "open");
    await seat.act("skull-count", "rest");
    await seat.act("skull-count", "done");
    expect(session.state().screen).toBe("session");
    expect(panels()).toEqual([null, null, null]);
  });

  it("a timed step that ended as the count opened ends when the table goes back", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    await t.endWait(session);
    expect(phaseOf(session)).toBe("roll");
    // Both in the queue at once: the count opens first, then the time is up.
    session.act(seat.pad, "skull-count", "open", {});
    await t.endWait(session);
    expect(boardOf(session).screen).toBe("skull-count");
    expect(phaseOf(session)).toBe("roll");
    await seat.act("skull-count", "close");
    expect(phaseOf(session)).not.toBe("roll");
  });

  it("a press behind the save, or a late stop after Back, changes nothing", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    const late = offers(session).find((row) => row.promptId.startsWith("skull-undo--"));
    await seat.act("skull-count", "open");
    session.act(seat.pad, "skull-count", "close", {});
    session.act(seat.pad, "skull-count", "skip", {});
    await session.whenIdle();
    expect(boardOf(session).screen).toBe("play");

    await seat.act("skull-count", "open");
    await seat.act("skull-count", "rest");
    session.act(seat.pad, "skull-count", "done", {});
    session.act(seat.pad, late?.promptId ?? "", late?.actionId ?? "", {});
    await session.whenIdle();
    expect(session.state().screen).toBe("session");
    const again = await t.boot();
    const shown: PieceChecks = {};
    await goOn(again, shown, true);
    expect(shown["trapped-skulls"]?.trappedSkulls).toBe(1);
    expect(phaseOf(again)).toBe("skull-put");
  });

  it("asks nothing without the Tower: the app knows where every skull went", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session);
    await toNight(t, session, seat);
    expect(session.projectDevice(seat.pad).countToStop).toBeUndefined();
    await seat.act("skull-count", "open");
    expect(boardOf(session).screen).toBe("play");
  });

  it("asks nothing once the game is won or lost: it never goes on", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    expect(stopNeedsCounts(session.state())).toBe(true);
    const game = session.state().loops.stack.find((frame) => frame.loopId === "game");
    if (!game) throw new Error("No game is running.");
    game.local = {
      ...(game.local as object),
      phase: "outcome",
      outcome: { end: { outcome: "won" } },
    };
    expect(stopNeedsCounts(session.state())).toBe(false);
    // The same check guards the iPad's tap.
    const tap = { kind: "skull-count", v: 1, deviceId: seat.pad, action: "open" } as const;
    expect(applySkullCount(session.state(), tap).skullCount).toBeNull();
  });

  it("asks nothing before the first drop, and in the opening", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await startDayOne(session, true);
    expect(session.projectDevice(seat.pad).countToStop).toBeUndefined();
    await seat.act("menu-quit", "quit-story");
    const shown: PieceChecks = {};
    await goOn(await t.boot(), shown, true);
    expect(shown.skulls).toMatchObject({ buildings: [] });
    expect(shown.skulls?.skullCounts).toBeUndefined();
  });

  it("stops from the pause of a lost Tower too", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    t.towers[0]?.loseConnection();
    session.syncTowerSnapshot();
    await session.whenIdle();
    expect(session.state().pause?.cause).toBe("tower-lost");
    await seat.act("skull-count", "open");
    expect(boardOf(session).screen).toBe("skull-count");
    await seat.act("skull-count", "rest");
    await seat.act("skull-count", "done");
    expect(session.state().screen).toBe("session");
    const shown: PieceChecks = {};
    await goOn(await t.boot(), shown, true);
    expect(shown["trapped-skulls"]?.trappedSkulls).toBe(1);
  });

  it("keeps the counts through a changed pack, and a second game that night starts clean", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    await seat.act("skull-count", "open");
    await seat.act("skull-count", "rest");
    await seat.act("skull-count", "done");
    // Changed since: the number inside still comes from what the saved game started with.
    const changed: ShellStory = {
      ...TEST_STORY,
      play: {
        quests: { chapters: [], scenes: [] },
        chapters: null,
        tuning: { skulls: { supply: 9 } },
      },
    };
    const again = await t.boot([changed]);
    const shown: PieceChecks = {};
    const next = await goOn(again, shown, true);
    expect(shown["trapped-skulls"]?.trappedSkulls).toBe(1);
    await next.act("skull-count", "open");
    await next.act("skull-count", "skip");
    await next.act("session-new-game", "new-game");
    await next.act("session-new-confirm", "new-game");
    expect(again.state().skullCount).toBeNull();
    expect(again.state().play).toBeNull();
    expect(boardOf(again).skullCount).toBeUndefined();
  });

  it("refuses a count that no building can have, and one that cannot be read", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    await seat.act("skull-count", "open");
    const before = countOf(session);
    await set(seat, BAZAAR, 4);
    await set(seat, "nowhere", 1);
    await seat.act("skull-count", "set");
    await seat.act("skull-count", "burn");
    expect(countOf(session)).toEqual(before);
  });

  it("starts from the answer a building gave since the last drop", async () => {
    const t = table({ allowTestSeed: true });
    const { session, seat } = await dropped(t, 1);
    setBuildingSkulls(playOf(session.state()), BAZAAR, 1);
    await seat.act("skull-count", "open");
    expect(
      countOf(session)
        .kingdoms.flatMap((row) => row.buildings)
        .filter((b) => b.skulls !== null),
    ).toEqual([expect.objectContaining({ spaceId: BAZAAR, skulls: 1 })]);
  });
});
