import { describe, expect, it } from "vitest";
import type { CoreSession } from "./session.ts";
import {
  boardOf,
  enter,
  enterAgain,
  goOn,
  HEROES,
  sit,
  startDayOne,
  type Table,
  table,
  toOpening,
} from "./tableKit.ts";

// #1255: Abandon game ends a game for good, and a crash begins the night again with the full setup.

const ABANDON = ["menu-abandon", "abandon-game"] as const;
const offered = (session: CoreSession, promptId: string) =>
  session.state().offered.some((row) => row.open && row.promptId === promptId);
const records = (t: Table, session: CoreSession) =>
  t.store
    .listEvents(session.state().activeGameId ?? "", 0)
    .filter((row) => row.kind === "game-record");
const actionIds = (session: CoreSession, pad: string) =>
  session.projectDevice(pad).actions.map((action) => action.actionId);

const play = async (t: Table, tower = false) => {
  const session = await t.boot();
  const seat = await startDayOne(session, tower);
  return { session, seat };
};

describe("Abandon game (#1255)", () => {
  it("ends the game for good: recorded as quit, the save goes, Continue is gone, on the session screen", async () => {
    const t = table();
    const { session, seat } = await play(t);
    expect(t.store.getAutosave()).not.toBeNull();
    expect(offered(session, ABANDON[0])).toBe(true);

    await seat.act(...ABANDON);

    expect(session.state().screen).toBe("session");
    expect(session.state().games.map((game) => game.outcome)).toEqual(["quit"]);
    expect(session.state().autosave).toBeNull();
    expect(t.store.getAutosave()).toBeNull();
    expect(records(t, session)).toHaveLength(1);
    expect(boardOf(session).screen).toBe("session");
    expect(actionIds(session, seat.pad)).not.toContain("continue");
    expect(offered(session, "continue-saved-game")).toBe(false);
    // The table lands on the session screen as after a win or a loss, with nothing of the game on it.
    expect(boardOf(session).table).toBeFalsy();
  });

  it("stays gone after a restart: Continue is not offered, and the night begins with the full setup", async () => {
    const t = table();
    const { session, seat } = await play(t);
    await seat.act(...ABANDON);

    const again = await t.boot();
    expect(again.state().autosave).toBeNull();
    expect(again.state().screen).toBe("table-join");
    const next = await sit(again);
    await enterAgain(again, next.act);
    // Tonight's game is kept in the list, and no save waits under Continue.
    expect(again.state().screen).toBe("session");
    expect(again.state().games.map((game) => game.outcome)).toEqual(["quit"]);
    expect(actionIds(again, next.pad)).not.toContain("continue");
  });

  it("is a different end from Stop for tonight: that save is kept and Continue goes on with it", async () => {
    const t = table();
    const { session, seat } = await play(t);
    await seat.act("menu-quit", "quit-story");
    expect(t.store.getAutosave()).not.toBeNull();
    expect(session.state().autosave).not.toBeNull();
    expect(offered(session, "continue-saved-game")).toBe(true);
  });

  it("works during the opening, where the save already exists", async () => {
    const t = table();
    const session = await t.boot();
    const seat = await sit(session);
    await enter(seat, false);
    await toOpening(session, seat);
    expect(session.state().openingIndex).toBe(0);
    expect(t.store.getAutosave()).not.toBeNull();

    await seat.act(...ABANDON);

    expect(session.state().screen).toBe("session");
    expect(t.store.getAutosave()).toBeNull();
    expect(session.state().games.map((game) => game.outcome)).toEqual(["quit"]);
  });

  it("is not on offer before a game is on, and a press for it changes nothing", async () => {
    const t = table();
    const session = await t.boot();
    const seat = await sit(session);
    await enter(seat, false);
    expect(offered(session, ABANDON[0])).toBe(false);
    const rows = t.store.listEvents(session.state().activeGameId ?? "", 0).length;
    await seat.act(...ABANDON);
    expect(session.state().screen).toBe("pick-story");
    expect(session.state().games).toEqual([]);
    // Refused before it was logged, so a replay never sees it.
    expect(t.store.listEvents(session.state().activeGameId ?? "", 0)).toHaveLength(rows);
  });

  it("counts once when a second iPad presses at the same moment", async () => {
    const t = table();
    const { session, seat } = await play(t);
    const other = await sit(session);
    for (const heroId of HEROES) await other.act("hero-hold", "take", { heroId });
    const gameId = session.state().activeGameId ?? "";
    const rows = t.store.listEvents(gameId, 0).length;

    // Both presses reach the host before either is applied.
    session.act(seat.pad, ABANDON[0], ABANDON[1], {});
    session.act(other.pad, ABANDON[0], ABANDON[1], {});
    await session.whenIdle();

    expect(session.state().games.map((game) => game.outcome)).toEqual(["quit"]);
    expect(records(t, session)).toHaveLength(1);
    expect(t.store.getAutosave()).toBeNull();
    expect(session.state().screen).toBe("session");
    // The press that lost the race is in neither log: a replay sees one Abandon.
    const presses = t.store
      .listEvents(gameId, 0)
      .filter((row) => row.kind === "control-press" && row.payload.includes("abandon-game"));
    expect(presses).toHaveLength(1);
    const abandons = t.store
      .listEvents(gameId, 0)
      .filter((row) => row.kind === "shell" && row.payload.includes("abandon-game"));
    expect(abandons).toHaveLength(1);
    // A press after it is not offered, and is not logged.
    const after = t.store.listEvents(gameId, 0).length;
    await other.act(...ABANDON);
    expect(t.store.listEvents(gameId, 0)).toHaveLength(after);
    expect(after).toBeGreaterThan(rows);
  });

  it("ends the wait that was running under the old screen without a trace", async () => {
    const t = table();
    const { session, seat } = await play(t);
    // The day's moves are on the TV: a timed step is running.
    expect(await t.endWait(session)).toBe("moves-day-1");
    await seat.act(...ABANDON);
    expect(session.state().screen).toBe("session");
    // Nothing is waiting any more, and nothing that fires late changes the new screen.
    expect(await t.endWait(session)).toBeUndefined();
    expect(session.state().screen).toBe("session");
    expect(session.state().games).toHaveLength(1);
  });

  it("closes a Menu panel left open, and the iPad that left it open is on the session screen too", async () => {
    const t = table();
    const { session, seat } = await play(t);
    const other = await sit(session);
    await other.act("gear", "open", { item: "check-the-board" });
    expect(session.state().gearPanel).toBe("check-the-board");

    await seat.act(...ABANDON);
    expect(session.state().screen).toBe("session");
    expect(session.state().gearPanel).toBeNull();
    expect(session.projectDevice(other.pad).screen).toBe("session");
    expect(t.store.getAutosave()).toBeNull();
  });

  it("does not ask about the Tower again for a second game while it is connected", async () => {
    const t = table();
    const { session, seat } = await play(t, true);
    expect(session.state().tower.connection).toBe("connected");
    await seat.act(...ABANDON);
    const sent = t.towers.at(-1)?.sent().length ?? 0;
    await seat.act("session-new-game", "new-game");
    // No save waits, so the question "replace it?" is not asked either.
    expect(session.state().screen).toBe("pick-story");
    expect(session.state().enter).toBeNull();
    expect(session.state().towerChoice).toBe("connect");
    expect(t.towers.at(-1)?.sent().length).toBe(sent);
  });

  it("asks nothing about the Tower for a New game after Stop for tonight either, once it is connected", async () => {
    const t = table();
    const { session, seat } = await play(t, true);
    await seat.act("menu-quit", "quit-story");
    await seat.act("session-new-game", "new-game");
    await seat.act("session-new-confirm", "new-game");
    expect(session.state().screen).toBe("pick-story");
    expect(session.state().enter).toBeNull();
  });
});

describe("a crash begins the night with the full setup (#1255)", () => {
  it("during play: join, the Board, the Tower; the unfinished game waits under Continue, unseen", async () => {
    const t = table();
    await play(t, true);

    const again = await t.boot();
    const state = again.state();
    expect(state.screen).toBe("table-join");
    expect(state.towerChoice).toBe("undecided");
    expect(state.towerLinked).toBe(false);
    expect(state.play).toBeNull();
    expect(state.autosave).not.toBeNull();
    // Neither the TV nor the iPad shows anything of the game, or Continue, before the setup is done.
    expect(boardOf(again).table).toBeFalsy();
    expect(offered(again, "continue-saved-game")).toBe(false);
    expect(t.towers.at(-1)?.sent()).toEqual([]);

    const seat = await sit(again);
    expect(again.state().screen).toBe("base-board");
    expect(offered(again, "continue-saved-game")).toBe(false);
    await enterAgain(again, seat.act, true);
    expect(again.state().screen).toBe("pick-story");
    expect(offered(again, "continue-saved-game")).toBe(true);
    expect(boardOf(again).table).toBeFalsy();
  });

  it("during setup of a first game: nothing to continue, and the setup starts over", async () => {
    const t = table();
    const session = await t.boot();
    const seat = await sit(session);
    await enter(seat, false);
    await seat.act("continue-pick-story-test", "continue");
    expect(session.state().screen).toBe("game-settings");

    const again = await t.boot();
    expect(again.state().screen).toBe("table-join");
    expect(again.state().autosave).toBeNull();
    const next = await sit(again);
    await enterAgain(again, next.act);
    expect(again.state().screen).toBe("pick-story");
    expect(offered(again, "continue-saved-game")).toBe(false);
  });

  it("during setup of a second game: the first, unfinished game waits under Continue", async () => {
    const t = table();
    const { session, seat } = await play(t);
    await seat.act("menu-quit", "quit-story");
    await seat.act("session-new-game", "new-game");
    await seat.act("session-new-confirm", "new-game");
    await seat.act("continue-pick-story-test", "continue");
    expect(session.state().screen).toBe("game-settings");

    const again = await t.boot();
    expect(again.state().screen).toBe("table-join");
    expect(again.state().autosave).not.toBeNull();
    const next = await sit(again);
    await enterAgain(again, next.act);
    expect(again.state().screen).toBe("session");
    expect(offered(again, "continue-saved-game")).toBe(true);
    expect(again.state().games.map((game) => game.outcome)).toEqual(["quit"]);
  });

  it("with the Tower gone, connect and calibrate are asked for again, and only on a press", async () => {
    const t = table();
    await play(t, true);
    const again = await t.boot();
    const seat = await sit(again);
    await seat.act("base-board-done", "board-set-up");
    expect(again.state().screen).toBe("tower-choice");
    expect(t.towers.at(-1)?.sent()).toEqual([]);
    await seat.act("tower-connect", "tower-connect");
    expect(
      t.towers
        .at(-1)
        ?.sent()
        .map((row) => row.type),
    ).toEqual(["connect"]);
    expect(again.state().enter?.step).toBe("calibrate");
  });

  it("goes on from there: Continue brings the game back as it was left", async () => {
    const t = table();
    const { session } = await play(t);
    const before = session.state().play?.groups.map((group) => [group.heroIds, group.spaceId]);
    const again = await t.boot();
    await goOn(again);
    expect(again.state().play?.groups.map((group) => [group.heroIds, group.spaceId])).toEqual(
      before,
    );
  });

  it("a crash on a game that was already abandoned finds nothing to continue", async () => {
    const t = table();
    const { session, seat } = await play(t);
    await seat.act(...ABANDON);
    expect(session.state().autosave).toBeNull();
    // A crash right after: the log still holds the game, but no save points at it.
    const again = await t.boot();
    const next = await sit(again);
    await enterAgain(again, next.act);
    expect(offered(again, "continue-saved-game")).toBe(false);
    expect(t.store.getAutosave()).toBeNull();
  });
});
