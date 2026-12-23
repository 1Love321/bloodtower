import { describe, expect, it } from "vitest";
import saves from "../../engine/__fixtures__/pressed-drop-saves.json" with { type: "json" };
import { ensureClock, markQuestWon } from "../../engine/loops/day/clock.ts";
import { eventState } from "../../engine/loops/event/index.ts";
import type { GroupTurnLocal } from "../../engine/loops/group-turn/loop.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import { SKULL_CUE } from "../../engine/views/day.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import type { AutosaveRow, StoredCheckpoint, StoredHostEvent } from "../events/store.ts";
import type { CoreSession } from "./session.ts";
import {
  boardOf,
  continued,
  dayPhaseOf,
  enter,
  enterAgain,
  faceTower,
  goOn,
  HEROES,
  loadSave,
  placesOf,
  playOf,
  type Seat,
  sit,
  startDayOne,
  type Table,
  table,
  toOpening,
} from "./tableKit.ts";

// #1188 on a live host: a skull in the Tower ends the last turn, or a button without it (DEC-1003 to DEC-1006).

const clockOf = (session: CoreSession) => ensureClock(playOf(session.state()));
const offers = (session: CoreSession) => session.state().offered.filter((row) => row.open);
const has = (session: CoreSession, start: string) =>
  offers(session).some((row) => row.promptId.startsWith(start));
const press = async (session: CoreSession, seat: Seat, start: string) => {
  const row = offers(session).find((found) => found.promptId.startsWith(start));
  if (!row) throw new Error(`No ${start}: ${offers(session).map((found) => found.promptId)}`);
  await seat.act(row.promptId, row.actionId);
};
const actingOf = (session: CoreSession) => {
  const top = session.state().loops.stack.at(-1);
  return top?.loopId === "group-turn" ? (top.local as GroupTurnLocal).groupId : null;
};
const cueOf = (session: CoreSession) => boardOf(session).table?.skullCue ?? null;
const dayOf = (session: CoreSession) => playOf(session.state()).dayNumber;
const rowsOf = (t: Table, session: CoreSession) =>
  t.store.listEvents(session.state().activeGameId ?? "", 0).length;
const start = async (host: Parameters<typeof table>[0] = {}) => {
  const t = table({ allowTestSeed: true, ...host });
  const session = await t.boot();
  const seat = await startDayOne(session, true);
  await t.endWait(session);
  return { t, session, seat };
};
/** Ends this turn and any wait or question until the next group is up. */
const nextTurn = async (t: Table, session: CoreSession, seat: Seat) => {
  const before = actingOf(session);
  await press(session, seat, "end-turn--");
  for (let guard = 0; guard < 10; guard += 1) {
    const now = actingOf(session);
    if (now && now !== before) return;
    if (await t.endWait(session)) continue;
    if (has(session, "event-choice--")) await press(session, seat, "event-choice--");
  }
  throw new Error("Nobody's turn came.");
};
/** The day's last turn, whatever the Tower waits for. */
const toLastTurn = async (t: Table, session: CoreSession, seat: Seat) => {
  const last = playOf(session.state()).turnOrder.at(-1);
  for (let guard = 0; guard < 8 && actingOf(session) !== last; guard += 1) {
    await nextTurn(t, session, seat);
  }
  expect(actingOf(session)).toBe(last);
};
const replayed = (t: Table, session: CoreSession) => {
  const checkpoint = t.store.lastCheckpoint(session.state().activeGameId ?? "");
  if (!checkpoint) throw new Error("No checkpoint.");
  return ensureClock(playOf(continued(t.store, checkpoint)));
};

describe("the last turn with the Tower (#1188, DEC-1004)", () => {
  it("only the last group has no End turn, and its skull ends the turn and the day", async () => {
    const { t, session, seat } = await start();
    const reserve = clockOf(session).supply;
    expect(has(session, "end-turn--")).toBe(true);
    expect(has(session, "skull-in--")).toBe(false);
    expect(cueOf(session)).toBeNull();
    await toLastTurn(t, session, seat);
    expect(has(session, "end-turn--")).toBe(false);
    expect(has(session, "walk--")).toBe(true);
    expect(has(session, "skull-in--")).toBe(true);
    expect(cueOf(session)?.state).toBe("ready");

    await t.dropSkull(session);
    expect(dayPhaseOf(session)).toBe("skull-put");
    expect(clockOf(session).supply).toBe(reserve - 1);
    expect(boardOf(session).table?.skull?.note).toMatch(/^Put each skull that came out/);
    // Nobody presses for it: the night goes on by itself.
    expect(offers(session).some((row) => row.actionId === "continue")).toBe(false);
    expect(await t.endWait(session)).toBe("skull-put-day-1-1");
    expect(dayOf(session)).toBe(2);
    expect(session.state().tally.skulls).toBe(1);
    expect(replayed(t, session).supply).toBe(reserve - 1);
  });

  it("without the Tower every group has End turn, and no skull button", async () => {
    const t = table();
    const session = await t.boot();
    const seat = await startDayOne(session);
    await t.endWait(session);
    await toLastTurn(t, session, seat);
    expect(has(session, "end-turn--")).toBe(true);
    expect(offers(session).some((row) => /^skull-/.test(row.promptId))).toBe(false);
    expect(cueOf(session)).toBeNull();
    await press(session, seat, "end-turn--");
    expect(dayPhaseOf(session)).toBe("skull-sim");
  });

  it("two are due: the first keeps the turn, the second ends it; two at once end it too", async () => {
    for (const together of [false, true]) {
      const { t, session, seat } = await start();
      await t.dropTonight(session, seat);
      await t.endWait(session);
      const reserve = clockOf(session).supply;
      await t.toDrop(session, seat);
      expect(cueOf(session)?.text).toBe(
        "The Tower is ready for 2 skulls. Drop them to end the day.",
      );
      if (together) await t.dropSkull(session, 2);
      else {
        await t.dropSkull(session);
        // The first due skull ends the last turn; the night asks for the one still missing.
        expect(boardOf(session).table?.skull?.note).toBe("Drop one more skull into the Tower.");
        await t.dropSkull(session);
      }
      expect(dayPhaseOf(session)).toBe("skull-put");
      expect(clockOf(session).supply).toBe(reserve - 2);
      await t.endWait(session);
      expect(dayOf(session)).toBe(3);
      expect(session.state().tally.skulls).toBe(2);
    }
  });

  it("Already dropped counts the skull the Tower missed, once for two iPads at the same moment", async () => {
    const { t, session, seat } = await start();
    const other = await sit(session);
    const reserve = clockOf(session).supply;
    await t.toDrop(session, seat);
    const row = offers(session).find((found) => found.promptId.startsWith("skull-in--"));
    session.act(seat.pad, row?.promptId ?? "", "record", {});
    session.act(other.pad, row?.promptId ?? "", "record", {});
    await session.whenIdle();
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { taken: 1, extra: 0 } });
    expect(dayPhaseOf(session)).toBe("skull-put");
  });

  it("the turn before is the last one when the last group loses its turn", async () => {
    const { t, session, seat } = await start();
    const order = playOf(session.state()).turnOrder;
    eventState(playOf(session.state())).lostTurns.push(order.at(-1) ?? "");
    while (actingOf(session) !== order.at(-2)) await nextTurn(t, session, seat);
    // The offers were made before the test took the turn away on the first group's.
    expect(has(session, "end-turn--")).toBe(false);
    await t.dropSkull(session);
    expect(dayPhaseOf(session)).toBe("skull-put");
    await t.endWait(session);
    expect(dayOf(session)).toBe(2);
  });
});

describe("a skull at another time (#1188, DEC-1005)", () => {
  it("an early one counts, ends nothing, and gives the last group End turn", async () => {
    const { t, session, seat } = await start();
    const first = actingOf(session);
    const reserve = clockOf(session).supply;
    const { daysLeft } = boardOf(session).table ?? {};
    await t.dropSkull(session);
    expect(actingOf(session)).toBe(first);
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { taken: 1 } });
    expect(cueOf(session)?.state).toBe("has");
    expect(boardOf(session).table?.daysLeft).toBe(daysLeft);
    await toLastTurn(t, session, seat);
    expect(has(session, "end-turn--")).toBe(true);
    expect(has(session, "skull-in--")).toBe(false);
    await press(session, seat, "end-turn--");
    // Its skull is on the Board already, so the night does not wait for it.
    expect(dayPhaseOf(session)).not.toBe("skull-put");
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, nightsCounted: 1 });
    for (let guard = 0; guard < 4 && dayOf(session) === 1; guard += 1) await t.endWait(session);
    expect(dayOf(session)).toBe(2);
    expect(session.state().tally.skulls).toBe(1);
  });

  it("one that comes while the last group is in a building ends no turn", async () => {
    const { t, session, seat } = await start();
    await toLastTurn(t, session, seat);
    await press(session, seat, "enter--");
    const inside = session.state().loops.stack.at(-1)?.loopId;
    expect(inside).not.toBe("group-turn");
    await t.dropSkull(session);
    expect(session.state().loops.stack.at(-1)?.loopId).toBe(inside);
    expect(cueOf(session)?.state).toBe("has");
    await press(session, seat, "leave");
    expect(has(session, "end-turn--")).toBe(true);
  });

  it("one too many stays in the reserve until the table says it is stuck", async () => {
    const { t, session, seat } = await start();
    const reserve = clockOf(session).supply;
    await t.dropSkull(session, 3);
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { taken: 1, extra: 2 } });
    expect(cueOf(session)).toMatchObject({ state: "extra" });
    await press(session, seat, "skull-back--");
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { extra: 1 } });
    await press(session, seat, "skull-stuck--");
    expect(clockOf(session)).toMatchObject({ supply: reserve - 2, night: { taken: 1, extra: 0 } });
    expect(cueOf(session)?.state).toBe("has");
    expect(replayed(t, session)).toMatchObject({ supply: reserve - 2 });
  });

  it("a quest won first makes the night quiet; one won after makes the skull one too many", async () => {
    const quiet = await start();
    markQuestWon(playOf(quiet.session.state()));
    await toLastTurn(quiet.t, quiet.session, quiet.seat);
    expect(has(quiet.session, "end-turn--")).toBe(true);
    expect(cueOf(quiet.session)?.state).toBe("quiet");

    const { t, session } = await start();
    const reserve = clockOf(session).supply;
    await t.dropSkull(session);
    markQuestWon(playOf(session.state()));
    expect(clockOf(session)).toMatchObject({ supply: reserve, night: { taken: 0, extra: 1 } });
    expect(cueOf(session)?.state).toBe("extra");
  });

  it("a battle's Magic skull is paid when its card lands, so the Tower's report adds nothing", async () => {
    const { t, session } = await start();
    const clock = clockOf(session);
    clock.night.battle = 1;
    const reserve = clock.supply;
    await t.dropSkull(session);
    expect(clockOf(session)).toMatchObject({ supply: reserve, night: { battle: 0, taken: 0 } });
  });
});

describe("the TV's words (#1188)", () => {
  it("say it for one skull and them for more", () => {
    expect(SKULL_CUE.ready(1, 1)).toBe(
      "The Tower is ready for one more skull. Drop it to end the day.",
    );
    expect(SKULL_CUE.ready(2, 1)).toBe(
      "The Tower is ready for 2 more skulls. Drop them to end the day.",
    );
  });
});

describe("Not a skull (#1188, DEC-1006)", () => {
  it("on the same night it asks for the skull again, and a late timer ends nothing", async () => {
    const { t, session, seat } = await start();
    const reserve = clockOf(session).supply;
    await t.dropTonight(session, seat);
    const old = [...t.timers].find((row) => row.waitId.startsWith("skull-put-day-1"));
    await press(session, seat, "skull-undo--");
    expect(dayPhaseOf(session)).toBe("skull-prompt");
    expect(clockOf(session).supply).toBe(reserve);
    expect(boardOf(session).table?.skull?.note).toBe("Drop 1 skull into the Tower.");
    old?.fire();
    await session.whenIdle();
    expect(dayPhaseOf(session)).toBe("skull-prompt");
    await t.dropSkull(session);
    await t.endWait(session);
    expect(dayOf(session)).toBe(2);
    expect(clockOf(session).supply).toBe(reserve - 1);
    expect(session.state().tally.skulls).toBe(1);
  });

  it("the next day it gives the skull back, and the next night asks for it too", async () => {
    const { t, session, seat } = await start();
    const reserve = clockOf(session).supply;
    await t.dropTonight(session, seat);
    await t.endWait(session);
    await t.endWait(session);
    await press(session, seat, "skull-undo--");
    expect(clockOf(session)).toMatchObject({ supply: reserve, night: { owed: 1 } });
    expect(boardOf(session).table?.threat).toBe(3);
    expect(session.state().tally.skulls).toBe(0);
    await t.dropTonight(session, seat);
    expect(clockOf(session).supply).toBe(reserve - 3);
    expect(replayed(t, session)).toMatchObject({ supply: reserve - 3, night: { owed: 0 } });
  });

  it("goes when the new day's first turn is over, and A building fell with it", async () => {
    const { t, session, seat } = await start();
    await t.dropTonight(session, seat);
    await t.endWait(session);
    await t.endWait(session);
    expect(has(session, "skull-undo--")).toBe(true);
    await press(session, seat, "skull-fell--2--E-duwani");
    expect(clockOf(session).skulls).toMatchObject({ "E-duwani": 4 });
    await nextTurn(t, session, seat);
    expect(has(session, "skull-undo--")).toBe(false);
    expect(has(session, "skull-fell--")).toBe(false);
  });
});

describe("a skull while the game stands still (#1188)", () => {
  it("is refused before it is logged: the skull count, a lost Tower, the session screen", async () => {
    const { t, session, seat } = await start();
    await t.dropTonight(session, seat);
    await t.endWait(session);
    await t.endWait(session);
    const reserve = clockOf(session).supply;
    const refused = async () => {
      const rows = rowsOf(t, session);
      session.skullsSensed(1);
      await session.whenIdle();
      expect(rowsOf(t, session)).toBe(rows);
      expect(clockOf(session).supply).toBe(reserve);
    };
    await seat.act("skull-count", "open");
    await refused();
    await seat.act("skull-count", "close");
    t.towers.at(-1)?.loseConnection();
    await session.whenIdle();
    expect(session.state().pause?.cause).toBe("tower-lost");
    await refused();
    await seat.act("skull-count", "open");
    await seat.act("skull-count", "skip");
    expect(session.state().screen).toBe("session");
    await refused();
  });

  it("is refused in the piece check, where the trapped skulls go back in", async () => {
    const { t, session, seat } = await start();
    await t.dropTonight(session, seat);
    const reserve = clockOf(session).supply;
    const again = await t.boot();
    const next = await sit(again);
    // The night begins again after a restart (#1255): the Board and the Tower, then Continue.
    await enterAgain(again, next.act, true);
    await next.act("continue-saved-game", "continue");
    // Before the check too, while the table still takes its heroes back.
    expect(again.state().screen).toBe("pause");
    await t.dropSkull(again);
    for (const heroId of HEROES) await next.act("hero-hold", "take", { heroId });
    expect(again.state().screen).toBe("piece-check");
    await t.dropSkull(again);
    expect(clockOf(again)).toMatchObject({ supply: reserve, night: { taken: 1, extra: 0 } });
  });

  it("counts with a Menu panel open", async () => {
    const { t, session, seat } = await start();
    const reserve = clockOf(session).supply;
    await seat.act("gear", "open", { item: "check-the-board" });
    await t.dropSkull(session);
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { taken: 1 } });
    await seat.act("gear", "done", { item: "check-the-board" });
    expect(cueOf(session)?.state).toBe("has");
  });

  it("counts while a missing iPad pauses the game, and ends the last turn when it is back", async () => {
    const { t, session, seat } = await start();
    await toLastTurn(t, session, seat);
    const reserve = clockOf(session).supply;
    session.disconnect(seat.pad);
    await expect.poll(() => session.state().pause?.cause).toBe("disconnect");
    await t.dropSkull(session);
    expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { taken: 1 } });
    const other = await sit(session);
    for (const heroId of HEROES) await other.act("hero-hold", "take", { heroId });
    expect(session.state().pause).toBeNull();
    expect(dayPhaseOf(session)).toBe("skull-put");
    expect(await t.endWait(session)).toBe("skull-put-day-1-1");
    expect(dayOf(session)).toBe(2);
    expect(replayed(t, session).supply).toBe(reserve - 1);
  });

  it("the Tower goes with a skull due: only presses bring it back, and the drop is still due", async () => {
    for (const how of ["dropped again", "said to be in"]) {
      const { t, session, seat } = await start();
      await toLastTurn(t, session, seat);
      const reserve = clockOf(session).supply;
      const tower = t.towers.at(-1);
      if (!tower) throw new Error("No Tower.");
      const commands = () => tower.sent().map((row) => row.type);
      const setUps = () => commands().filter((type) => /^(connect|calibrate)$/.test(type)).length;
      const before = setUps();
      tower.loseConnection();
      await session.whenIdle();
      expect(session.state().pause?.cause).toBe("tower-lost");
      const sent = commands();
      // One goes in while it is away. The app never hears of it, and does not guess.
      await t.dropSkull(session);
      expect(has(session, "skull-in--")).toBe(false);
      expect(commands()).toEqual(sent);

      const reconnect = offers(session).find((row) => row.actionId === "reconnect");
      await seat.act(reconnect?.promptId ?? "", "reconnect");
      expect(setUps()).toBe(before + 1);
      await t.dropSkull(session);
      await faceTower(seat);
      expect(setUps()).toBe(before + 2);
      expect(session.state().pause).toBeNull();
      expect(clockOf(session)).toMatchObject({ supply: reserve, night: { taken: 0, extra: 0 } });
      expect(cueOf(session)?.state).toBe("ready");
      expect(has(session, "end-turn--")).toBe(false);

      if (how === "dropped again") await t.dropSkull(session);
      else await press(session, seat, "skull-in--");
      expect(dayPhaseOf(session)).toBe("skull-put");
      expect(clockOf(session)).toMatchObject({ supply: reserve - 1, night: { taken: 1 } });
      expect(replayed(t, session).supply).toBe(reserve - 1);
    }
  });

  it("the Tower goes after an early skull: the drawn night takes only what is still due", async () => {
    const { t, session, seat } = await start();
    await t.dropTonight(session, seat);
    await t.endWait(session);
    await t.endWait(session);
    const reserve = clockOf(session).supply;
    await t.dropSkull(session);
    t.towers.at(-1)?.loseConnection();
    await session.whenIdle();
    const without = offers(session).find((row) => row.actionId === "go-on-without");
    await seat.act(without?.promptId ?? "", "go-on-without");
    await toLastTurn(t, session, seat);
    await press(session, seat, "end-turn--");
    expect(dayPhaseOf(session)).toBe("skull-sim");
    expect(clockOf(session)).toMatchObject({ supply: reserve - 2 });
    expect(clockOf(session).nightDrops).toHaveLength(1);
  });
});

describe("saves (#1188)", () => {
  const changed: ShellStory = {
    ...TEST_STORY,
    play: {
      quests: { chapters: [], scenes: [] },
      chapters: null,
      tuning: { skulls: { supply: 9, drops_a_night: { heroes_3_to_4: 3 } } },
    },
  };

  it("a restart after an early skull keeps it, with the pack changed since", async () => {
    const { t, session } = await start();
    const reserve = clockOf(session).supply;
    await t.dropSkull(session);
    const again = await t.boot([changed]);
    const next = await goOn(again, {}, true);
    expect(clockOf(again)).toMatchObject({ supply: reserve - 1, night: { taken: 1 } });
    await toLastTurn(t, again, next);
    // The saved game keeps the night it was started with: one skull, and it is in.
    expect(has(again, "end-turn--")).toBe(true);
  });

  it("a save from the opening plays its first night by the new rule", async () => {
    const t = table({ allowTestSeed: true });
    const session = await t.boot();
    const seat = await sit(session);
    await enter(seat, true);
    await toOpening(session, seat);
    const again = await t.boot();
    const next = await goOn(again, {}, true);
    const rows = rowsOf(t, again);
    // The story is not a day yet: a skull that falls in now is not counted, or logged.
    await t.dropSkull(again);
    expect(rowsOf(t, again)).toBe(rows);
    await next.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    await t.endWait(again);
    const reserve = clockOf(again).supply;
    expect(clockOf(again).night).toMatchObject({ taken: 0, extra: 0 });
    await toLastTurn(t, again, next);
    expect(has(again, "end-turn--")).toBe(false);
    await t.dropSkull(again);
    expect(clockOf(again).supply).toBe(reserve - 1);
  });

  it("a second game the same night starts with no skull in", async () => {
    const { t, session, seat } = await start();
    await t.dropSkull(session, 2);
    await seat.act("skull-count", "open");
    await seat.act("skull-count", "skip");
    await seat.act("session-new-game", "new-game");
    await seat.act("session-new-confirm", "new-game");
    expect(session.state().play).toBeNull();
    for (let guard = 0; guard < 40 && session.state().screen !== "play"; guard += 1) {
      if (session.state().screen === "claim-heroes") {
        for (const heroId of HEROES) await seat.act("hero-hold", "take", { heroId });
      }
      const row = offers(session).find(
        (found) =>
          ["continue", "spin"].includes(found.actionId) && !found.promptId.startsWith("menu-"),
      );
      if (!row) throw new Error(`Nothing to press on ${session.state().screen}.`);
      await seat.act(row.promptId, row.actionId);
    }
    await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
    expect(clockOf(session).night).toMatchObject({ taken: 0, extra: 0, owed: 0, last: null });
  });

  const old = saves as unknown as {
    autosave: AutosaveRow;
    opening: StoredCheckpoint;
    events: StoredHostEvent[];
    inOpening: number;
    lastTurn: number;
    atPrompt: number;
    atPut: number;
    at: Record<"lastTurn" | "prompt" | "put", { day: number; supply: number; groups: string[] }>;
    after: { day: number; supply: number; groups: string[] };
  };

  it("an older log replays its presses: two nights, day 3", () => {
    const t = table();
    loadSave(t, old.autosave, old.opening, old.events);
    const state = continued(t.store, old.opening);
    expect(playOf(state).dayNumber).toBe(old.after.day);
    expect(ensureClock(playOf(state)).supply).toBe(old.after.supply);
    expect(placesOf(state)).toEqual(old.after.groups);
  });

  it.each([
    ["on the last turn", old.lastTurn, old.at.lastTurn, "groups"],
    ["before the drop press", old.atPrompt, old.at.prompt, "skull-prompt"],
    ["before Done", old.atPut, old.at.put, "skull-put"],
  ] as const)("an older save stopped %s goes on by the new rule", async (_, lastSeq, at, phase) => {
    const t = table({ allowTestSeed: true });
    loadSave(t, old.autosave, old.opening, old.events, lastSeq);
    const session = await t.boot();
    const seat = await goOn(session, {}, true);
    expect(dayPhaseOf(session)).toBe(phase);
    expect(clockOf(session).supply).toBe(at.supply);
    expect(has(session, "end-turn--")).toBe(false);
    if (phase !== "skull-put") await t.dropTonight(session, seat);
    const left = phase === "skull-put" ? at.supply : at.supply - 1;
    expect(clockOf(session).supply).toBe(left);
    // The log now holds rows from both engines, on the old checkpoint.
    const again = await t.boot();
    await goOn(again, {}, true);
    expect(dayPhaseOf(again)).toBe("skull-put");
    expect(clockOf(again).supply).toBe(left);
    await t.endWait(again);
    expect(dayOf(again)).toBe(2);
    expect(clockOf(again).supply).toBe(left);
  });
});
