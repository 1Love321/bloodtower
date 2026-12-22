import { describe, expect, it } from "vitest";
import {
  actMessageSchema,
  boardContentRefused,
  boardViewMessageSchema,
  boardViewPayloadSchema,
  CLIENT_MESSAGE_TYPES,
  clientMessageSchema,
  deviceViewPayloadSchema,
  errorMessageSchema,
  helloMessageSchema,
  logMessageSchema,
  narrationEndedMessageSchema,
  offeredActionSchema,
  PROTOCOL_VERSION,
  SERVER_MESSAGE_TYPES,
  serverMessageSchema,
  welcomeMessageSchema,
} from "./index.ts";

const level = {
  id: "pick-story",
  label: "Pick story",
  shows: "Each hero has a private thought.",
};

const openAction = {
  promptId: "continue-pick-story",
  actionId: "continue",
  label: "Continue",
  open: true as const,
};

const closedAction = {
  promptId: "back-pick-story",
  actionId: "back",
  label: "Back",
  open: false as const,
  reason: "Nothing to undo yet.",
};

const board = {
  screen: "pick-story" as const,
  levels: [level],
  heroes: [
    { id: "alpha", name: "Alpha", held: true },
    { id: "beta", name: "Beta", held: false },
  ],
  narration: { lineId: "pick-story.line", text: "The table hears this." },
  actions: [openAction, closedAction],
};

const envelope = <T extends string>(type: T, payload: unknown, v: 1 | 2 = 2) => ({
  v,
  type,
  payload,
});

describe("protocol v2 envelope", () => {
  it("uses v: 2 on the wire", () => {
    expect(PROTOCOL_VERSION).toBe(2);
    expect(CLIENT_MESSAGE_TYPES).toEqual(["hello", "act", "narration-ended", "log"]);
    expect(SERVER_MESSAGE_TYPES).toEqual([
      "welcome",
      "error",
      "logged",
      "beat",
      "boardView",
      "deviceView",
    ]);
  });

  it("rejects a v1 envelope, an unknown type, and an extra key", () => {
    expect(boardViewMessageSchema.safeParse(envelope("boardView", board, 1)).success).toBe(false);
    expect(clientMessageSchema.safeParse(envelope("control", { promptId: "p" })).success).toBe(
      false,
    );
    expect(serverMessageSchema.safeParse(envelope("storyboardState", board)).success).toBe(false);
    expect(
      boardViewMessageSchema.safeParse({ ...envelope("boardView", board), bytes: "00" }).success,
    ).toBe(false);
  });
});

describe("offered actions", () => {
  it("requires a prompt id, an action id, a label, and open or a closed reason", () => {
    expect(offeredActionSchema.parse(openAction)).toEqual(openAction);
    expect(offeredActionSchema.parse(closedAction)).toEqual(closedAction);
    expect(offeredActionSchema.safeParse({ ...openAction, reason: "no" }).success).toBe(false);
    expect(offeredActionSchema.safeParse({ ...closedAction, reason: undefined }).success).toBe(
      false,
    );
    expect(offeredActionSchema.safeParse({ ...openAction, label: "" }).success).toBe(false);
    expect(offeredActionSchema.safeParse({ ...openAction, promptId: "" }).success).toBe(false);
    expect(offeredActionSchema.safeParse({ ...openAction, actionId: "Continue" }).success).toBe(
      false,
    );
  });
});

describe("client messages", () => {
  it("accepts hello, act, narration-ended and log", () => {
    expect(
      helloMessageSchema.parse(
        envelope("hello", { role: "storyboard", clientLabel: "tv", formFactor: "mac" }),
      ).payload.role,
    ).toBe("storyboard");
    expect(
      helloMessageSchema.safeParse(
        envelope("hello", {
          role: "device",
          clientLabel: "pad",
          formFactor: "ipad",
          joinCode: "123456",
        }),
      ).success,
    ).toBe(true);
    expect(
      helloMessageSchema.safeParse(
        envelope("hello", { role: "device", clientLabel: "pad", formFactor: "ipad" }),
      ).success,
    ).toBe(false);

    const act = actMessageSchema.parse(
      envelope("act", {
        promptId: "continue-pick-story",
        actionId: "continue",
        args: { option: "leave" },
      }),
    );
    expect(act.payload.args).toEqual({ option: "leave" });
    expect(
      actMessageSchema.parse(
        envelope("act", { promptId: "continue-pick-story", actionId: "continue", args: {} }),
      ).payload.args,
    ).toEqual({});
    expect(act.v).toBe(2);

    expect(
      narrationEndedMessageSchema.parse(envelope("narration-ended", { lineId: "pick-story.line" }))
        .payload.lineId,
    ).toBe("pick-story.line");
    // #684: a pack's voiced line carries its take after a "~".
    expect(
      narrationEndedMessageSchema.parse(
        envelope("narration-ended", { lineId: "finale-loss.skulls~vo-01" }),
      ).payload.lineId,
    ).toBe("finale-loss.skulls~vo-01");

    expect(
      logMessageSchema.parse(
        envelope("log", {
          level: "error",
          source: "board",
          device: null,
          session: null,
          screen: "pick-story",
          code: "render-failed",
          message: "The mists close in.",
        }),
      ).type,
    ).toBe("log");
  });

  it("refuses tower-command keys on act and extra fields on log", () => {
    for (const args of [
      { bytes: "00" },
      { raw: "00" },
      { packet: "00" },
      { capabilityId: "lights.on" },
      { params: { on: true } },
      { choice: { params: {} } },
    ]) {
      expect(
        actMessageSchema.safeParse(
          envelope("act", { promptId: "continue-pick-story", actionId: "continue", args }),
        ).success,
        JSON.stringify(args),
      ).toBe(false);
    }
    expect(
      logMessageSchema.safeParse(
        envelope("log", {
          level: "error",
          source: "device",
          device: "device-a",
          session: null,
          screen: null,
          code: "render-failed",
          message: "Broken.",
          bytes: "00",
        }),
      ).success,
    ).toBe(false);
    expect(
      narrationEndedMessageSchema.safeParse(
        envelope("narration-ended", { lineId: "pick-story.private.alpha" }),
      ).success,
    ).toBe(false);
  });
});

describe("server messages", () => {
  it("welcomes the board and a device, and refuses a private error", () => {
    const versions = { protocol: 2 as const, server: "0.0.0", node: "22.13.0" };
    expect(
      welcomeMessageSchema.parse(
        envelope("welcome", {
          clientId: "board-1",
          role: "storyboard",
          token: "storyboard-token1",
          channels: ["storyboard"],
          versions,
        }),
      ).payload.channels,
    ).toEqual(["storyboard"]);
    expect(
      welcomeMessageSchema.parse(
        envelope("welcome", {
          clientId: "device-a",
          role: "device",
          token: "device-token-1234",
          channels: ["ipad:alpha"],
          versions,
        }),
      ).payload.channels,
    ).toEqual(["ipad:alpha"]);
    expect(
      welcomeMessageSchema.safeParse(
        envelope("welcome", {
          clientId: "device-a",
          role: "device",
          token: "device-token-1234",
          channels: ["storyboard"],
          versions,
        }),
      ).success,
    ).toBe(false);
    expect(
      errorMessageSchema.safeParse(
        envelope("error", { code: "private-on-storyboard", message: "Saw ipad:alpha" }),
      ).success,
    ).toBe(false);
    expect(
      errorMessageSchema.parse(
        envelope("error", { code: "invalid-payload", message: "That press does not fit." }),
      ).payload.code,
    ).toBe("invalid-payload");
  });
});

describe("board view refusals", () => {
  it("allows the word private and refuses a .private. id, an ipad: string, and the forbidden keys", () => {
    const parsed = boardViewPayloadSchema.parse(board);
    expect(parsed.levels[0]?.shows).toContain("private");
    expect(boardContentRefused(parsed)).toBe(false);

    expect(
      boardViewPayloadSchema.safeParse({
        ...board,
        narration: { lineId: "pick-story.private.alpha", text: "Only Alpha hears this." },
      }).success,
    ).toBe(false);
    expect(
      boardViewPayloadSchema.safeParse({
        ...board,
        levels: [{ ...level, label: "ipad:alpha" }],
      }).success,
    ).toBe(false);
    expect(boardContentRefused({ note: "ipad:alpha" })).toBe(true);
    expect(boardContentRefused({ nested: [{ bytes: "00" }] })).toBe(true);

    for (const key of ["privateMoment", "bytes", "raw", "packet", "capabilityId", "params"]) {
      expect(boardViewPayloadSchema.safeParse({ ...board, [key]: "x" }).success, key).toBe(false);
      expect(
        boardViewPayloadSchema.safeParse({
          ...board,
          heroes: [{ id: "alpha", name: "Alpha", held: true, [key]: "x" }],
        }).success,
        `nested ${key}`,
      ).toBe(false);
    }
  });

  it("wraps the payload in a strict boardView message", () => {
    const message = boardViewMessageSchema.parse(envelope("boardView", board));
    expect(message).toMatchObject({ v: 2, type: "boardView" });
  });
});

describe("table band live ledger (#1054)", () => {
  const playBoard = {
    screen: "play" as const,
    levels: [{ id: "play", label: "Play", shows: "Day 1" }],
    heroes: [
      { id: "hero-a", name: "Alpha", held: true },
      { id: "hero-b", name: "Beta", held: true },
    ],
    narration: null,
    actions: [],
  };

  const baseTable = {
    chapter: "The Ruined Keep",
    chapterTitle: "Chapter 1: The Roads",
    day: 1,
    phase: "turn" as const,
    seals: { broken: 1, total: 3 },
    quests: { completed: 1, total: 2 },
    health: { hp: 9, max: 20 },
    purse: 35,
    actingGroup: "Alpha",
    actingHeroId: "hero-a",
    movesLeft: 3,
    moveRoll: 4,
    modifier: "none" as const,
    waitingFor: "Alpha is choosing",
    groups: [
      {
        heroId: "hero-a",
        heroName: "Alpha",
        kingdom: "N" as const,
        kingdomLabel: "North",
        spaceId: "n-citadel",
        spaceName: "North Citadel",
        building: "citadel",
        inside: false,
        alone: false,
        heroes: [
          {
            heroId: "hero-a",
            heroName: "Alpha",
            hp: { hp: 9, max: 10 },
            out: false,
            corruptions: 1,
          },
          { heroId: "hero-b", heroName: "Beta", hp: { hp: 0, max: 10 }, out: true, corruptions: 2 },
        ],
      },
    ],
  };

  it("accepts live per-hero ledger, shared purse, chapter title, seals, and quest progress", () => {
    const parsed = boardViewPayloadSchema.parse({ ...playBoard, table: baseTable });
    expect(parsed.table?.health).toEqual({ hp: 9, max: 20 });
    expect(parsed.table?.purse).toBe(35);
    expect(parsed.table?.chapterTitle).toBe("Chapter 1: The Roads");
    expect(parsed.table?.seals).toEqual({ broken: 1, total: 3 });
    expect(parsed.table?.quests).toEqual({ completed: 1, total: 2 });
    expect(
      boardViewPayloadSchema.parse({
        ...playBoard,
        table: { ...baseTable, mood: "hungry" },
      }).table?.mood,
    ).toBe("hungry");
    expect(
      boardViewPayloadSchema.parse({
        ...playBoard,
        table: { ...baseTable, mood: null },
      }).table?.mood,
    ).toBeNull();
    expect(
      boardViewPayloadSchema.safeParse({
        ...playBoard,
        table: { ...baseTable, mood: "north" },
      }).success,
    ).toBe(false);
    expect(parsed.table?.groups[0]?.heroes).toEqual([
      { heroId: "hero-a", heroName: "Alpha", hp: { hp: 9, max: 10 }, out: false, corruptions: 1 },
      { heroId: "hero-b", heroName: "Beta", hp: { hp: 0, max: 10 }, out: true, corruptions: 2 },
    ]);
  });

  it("accepts null for unknown values (never zero) and legacy unavailable literals", () => {
    const unknownTable = {
      ...baseTable,
      chapterTitle: null,
      seals: null,
      quests: null,
      health: null,
      purse: null,
      groups: [
        {
          ...baseTable.groups[0],
          heroes: [{ heroId: "hero-a", heroName: "Alpha", hp: null, out: false, corruptions: 0 }],
        },
      ],
    };
    const parsed = boardViewPayloadSchema.parse({ ...playBoard, table: unknownTable });
    expect(parsed.table?.health).toBeNull();
    expect(parsed.table?.purse).toBeNull();
    expect(parsed.table?.seals).toBeNull();
    expect(parsed.table?.quests).toBeNull();
    expect(parsed.table?.groups[0]?.heroes?.[0]).toEqual({
      heroId: "hero-a",
      heroName: "Alpha",
      hp: null,
      out: false,
      corruptions: 0,
    });

    const legacy = boardViewPayloadSchema.parse({
      ...playBoard,
      table: { ...baseTable, health: "unavailable", purse: "unavailable" },
    });
    expect(legacy.table?.health).toBe("unavailable");
    expect(legacy.table?.purse).toBe("unavailable");
  });

  it("rejects invalid ledger numbers and extra keys", () => {
    for (const bad of [
      { purse: -1 },
      { health: { hp: -1, max: 10 } },
      { seals: { broken: 0, total: 0 } },
      { quests: { completed: 0, total: 0 } },
      { seals: { broken: 0, total: 2, extra: 1 } },
      {
        groups: [
          {
            ...baseTable.groups[0],
            heroes: [
              {
                heroId: "hero-a",
                heroName: "Alpha",
                hp: { hp: -1, max: 10 },
                out: false,
                corruptions: 0,
              },
            ],
          },
        ],
      },
      {
        groups: [
          {
            ...baseTable.groups[0],
            heroes: [
              {
                heroId: "hero-a",
                heroName: "Alpha",
                hp: null,
                out: false,
                corruptions: -1,
              },
            ],
          },
        ],
      },
    ]) {
      expect(
        boardViewPayloadSchema.safeParse({ ...playBoard, table: { ...baseTable, ...bad } }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe("device view", () => {
  it("accepts a hero's own private line and refuses a mismatched one", () => {
    const view = deviceViewPayloadSchema.parse({
      deviceId: "device-a",
      screen: "claim-heroes",
      shows: "Claim a hero.",
      heroes: [
        {
          id: "alpha",
          name: "Alpha",
          lines: [{ id: "claim-heroes.private.alpha", text: "Alpha secret" }],
        },
      ],
      actions: [openAction],
    });
    expect(view.heroes[0]?.lines[0]?.text).toBe("Alpha secret");
    expect(
      deviceViewPayloadSchema.safeParse({
        ...view,
        heroes: [
          {
            id: "alpha",
            name: "Alpha",
            lines: [{ id: "claim-heroes.private.beta", text: "Beta secret" }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(deviceViewPayloadSchema.safeParse({ ...view, bytes: "00" }).success).toBe(false);
  });

  it("CU17 EV-01: accepts optional non-negative integer seq and acked, refuses bad values and boardView keys", () => {
    const base = {
      deviceId: "device-a",
      screen: "pick-story" as const,
      shows: "Pick a story.",
      heroes: [],
      actions: [openAction],
    };
    expect(deviceViewPayloadSchema.parse(base)).toMatchObject(base);
    expect(deviceViewPayloadSchema.parse({ ...base, seq: 1, acked: 0 })).toMatchObject({
      seq: 1,
      acked: 0,
    });
    expect(deviceViewPayloadSchema.parse({ ...base, seq: 0, acked: 42 })).toMatchObject({
      seq: 0,
      acked: 42,
    });

    for (const bad of [
      { seq: -1 },
      { seq: 1.5 },
      { seq: "1" },
      { acked: -1 },
      { acked: 1.5 },
      { acked: "1" },
    ]) {
      expect(
        deviceViewPayloadSchema.safeParse({ ...base, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }

    expect(boardViewPayloadSchema.safeParse({ ...board, seq: 1 }).success).toBe(false);
    expect(boardViewPayloadSchema.safeParse({ ...board, acked: 0 }).success).toBe(false);
  });
});
