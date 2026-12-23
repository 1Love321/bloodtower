// @vitest-environment jsdom
// #1240: an edit that is cut off, restored and then saved writes what a save without the cut would.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Authoring, emptyAuthoring } from "../../lib/authoring.ts";
import { basePackJson } from "../../lib/fixtures.ts";
import { buildRows, type Row } from "../../lib/rows.ts";
import { openedAt } from "../opened.ts";
import { FocusEditor } from "./FocusEditor.tsx";
import type { EditorContext } from "./parts.tsx";

const image = (file: string) => ({ type: "atomic", kind: "image", file });
type Assets = Record<string, object>;

function pack(assets: Assets, characters: Assets = {}): SourceBasePack {
  const json = basePackJson() as { assets: Assets; characters: Assets };
  json.assets = { ...json.assets, ...assets };
  json.characters = { ...json.characters, ...characters };
  return sourceBasePackSchema.parse(json) as SourceBasePack;
}

const sage = (basePackJson() as { characters: { sage: object } }).characters.sage;

/** Open the editor. `sent` is every write it makes, whichever way it makes it. */
function open(key: string, base: SourceBasePack, authoring: Authoring) {
  const rows = buildRows({ mode: "base", base, bindings: { story: [], base: authoring.bindings } });
  const row = rows.find((item) => item.key === key) as Row;
  const sent: unknown[] = [];
  const took = (what: string) =>
    vi.fn(async (...args: unknown[]) => {
      sent.push([what, ...args]);
      return true;
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (init?.method !== "GET" && body.action !== "timing") sent.push([url, body]);
      return Response.json({ ok: true, available: false, compile: { status: "off" } });
    }),
  );
  const ctx = {
    row,
    rows,
    mode: "base",
    packId: "base",
    baseId: "base",
    busy: false,
    editable: true,
    authoring,
    baseAuthoring: emptyAuthoring(),
    opened: openedAt(rows, authoring),
    settled: vi.fn(),
    save: took("save"),
    saveStored: took("saveStored"),
    authoringOp: took("authoringOp"),
    run: async (_: string, job: () => Promise<void>) => {
      await job();
      return true;
    },
    afterWrite: vi.fn(),
    notify: vi.fn(),
  } as unknown as EditorContext;
  const view = render(<FocusEditor ctx={ctx} onClose={vi.fn()} onAction={vi.fn()} />);
  return { sent, close: view.unmount };
}

const kept = () => Object.keys(localStorage).filter((key) => key.startsWith("artdesign.unsaved "));
const offer = () => screen.queryByRole("region", { name: "Unsaved work" });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => act(async () => press("Save"));

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Case = {
  name: string;
  key: string;
  base?: SourceBasePack;
  authoring?: () => Partial<Authoring>;
  edit: () => void;
};
const hall = pack({
  "bd.hall": image("img/hall.png"),
  "amb.wind": { type: "atomic", kind: "ambient", file: "amb/wind.ogg" },
  "seq.hall": { type: "chain", steps: [{ ref: "bd.hall" }] },
});
const CASES: Case[] = [
  {
    name: "a voice line's words, prompt and seed",
    key: "assets:hall-voice",
    edit: () => {
      type("Spoken text", "Halt.");
      type("Prompt", "a whisper");
      type("Seed", "7");
    },
  },
  {
    name: "a portrait's mouth anchor",
    key: "assets:sage-portrait",
    edit: () =>
      fireEvent.keyDown(screen.getByRole("slider", { name: "Mouth anchor" }), {
        key: "ArrowRight",
      }),
  },
  {
    name: "a place's camera move and bed",
    key: "assets:bd.hall",
    base: hall,
    edit: () => {
      openTab("Visual & Motion");
      press("Add camera move");
      openTab("Audio Beds");
      type("Ambient bed of seq.hall", "amb.wind");
    },
  },
  {
    name: "a foe's speaking character",
    key: "assets:foe.troll",
    base: pack({ "foe.troll": image("img/troll.png") }, { troll: sage }),
    edit: () => {
      openTab("Moods & Lip-Sync");
      press("+ Add Mood");
      type("New mood", "calm");
      press("Add mood");
      type("Style", "soft");
      type("Pace", "0.8");
    },
  },
  {
    name: "an item's lore and its sequence's caption",
    key: "assets:item.lamp",
    base: pack({
      "item.lamp": image("img/lamp.png"),
      "cap.lamp": { type: "atomic", kind: "caption", text: "A lamp." },
      "seq.lamp": { type: "chain", steps: [{ ref: "item.lamp" }, { ref: "cap.lamp" }] },
    }),
    edit: () => {
      type("Lore", "It never goes out.");
      type("Caption cap.lamp", "A lit lamp.");
    },
  },
  {
    name: "a tower cue",
    key: "assets:cue.flash",
    base: pack({ "cue.flash": { type: "atomic", kind: "tower_cue", cue: "flash" } }),
    edit: () => type("Cue name", "rumble"),
  },
  {
    name: "a pool's switches and order",
    key: "assets:greetings",
    authoring: () => ({ disabled: { greetings: ["keep-out"] } }),
    edit: () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Disable" })[0] as HTMLElement);
      const off = screen.getByText("keep-out").closest("li") as HTMLElement;
      fireEvent.click(within(off).getByRole("button", { name: "Enable" }));
      press("Move keep-out up");
    },
  },
  {
    name: "a sequence's steps",
    key: "assets:hall-chain",
    edit: () => {
      type("Add step", "hall-line");
      press("Add step");
    },
  },
  {
    name: "a character's profile, a line and its mood",
    key: "characters:sage",
    edit: () => {
      openTab("Dialog");
      type("Spoken text of hall-voice", "Who goes there?");
      type("Mood in hall-scene", "");
      openTab("Moods & Lip-Sync");
      press("+ Add Mood");
      type("New mood", "calm");
      press("Add mood");
      type("Style", "soft");
      type("Pace", "0.8");
    },
  },
  {
    name: "a new binding",
    key: "beats:space.arrive",
    edit: () => {
      type("Assets (comma-separated)", "hall-line");
      type("kingdom", "north");
    },
  },
  {
    name: "a deleted binding",
    key: "beats:space.arrive",
    authoring: () => ({
      bindings: [{ id: "arrive", beat: "space.arrive", scope: {}, refs: ["hall-line"] }],
    }),
    edit: () => press("Delete"),
  },
  {
    name: "a changed binding and a line it plays",
    key: "beats:space.arrive",
    authoring: () => ({
      bindings: [{ id: "arrive", beat: "space.arrive", scope: {}, refs: ["hall-scene"] }],
    }),
    edit: () => {
      type("Line of hall-voice", "Halt.");
      press("Edit");
      type("kingdom", "north");
    },
  },
];

describe("an edit that is cut off", () => {
  it.each(CASES)("$name comes back and saves the same", async ({ key, base, authoring, edit }) => {
    const start = () => ({ ...emptyAuthoring(), ...authoring?.() });
    const pieces = base ?? pack({});
    const direct = open(key, pieces, start());
    edit();
    await save();
    expect(direct.sent.length).toBeGreaterThan(0);
    direct.close();
    localStorage.clear();

    const cut = open(key, pieces, start());
    edit();
    await waitFor(() => expect(kept()).toHaveLength(1));
    cut.close();
    expect(cut.sent).toEqual([]);

    const back = open(key, pieces, start());
    await waitFor(() => expect(offer()).toBeTruthy());
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    press("Restore");
    expect(offer()).toBeNull();
    await save();
    expect(back.sent).toEqual(direct.sent);
  });
});

it("drops a copy whose words were saved in the meantime", async () => {
  const cut = open("assets:hall-voice", pack({}), emptyAuthoring());
  type("Spoken text", "Halt.");
  await waitFor(() => expect(kept()).toHaveLength(1));
  cut.close();
  const line = (basePackJson() as { assets: Record<string, object> }).assets["hall-voice"];
  open("assets:hall-voice", pack({ "hall-voice": { ...line, text: "Halt." } }), emptyAuthoring());
  await waitFor(() => expect(kept()).toEqual([]));
  expect(offer()).toBeNull();
});

it("keeps words for a line that is gone in sight, and does not pretend to restore them", async () => {
  const cut = open("assets:bd.hall", hall, emptyAuthoring());
  openTab("Audio Beds");
  type("Ambient bed of seq.hall", "amb.wind");
  await waitFor(() => expect(kept()).toHaveLength(1));
  cut.close();
  open("assets:bd.hall", pack({ "bd.hall": image("img/hall.png") }), emptyAuthoring());
  await waitFor(() => expect(offer()?.textContent).toContain("no longer in this pack"));
  expect((screen.getByRole("button", { name: "Restore" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(kept()).toHaveLength(1);
});

it("does not offer an editor its own words when a nested one closes", async () => {
  open("characters:sage", pack({}), {
    ...emptyAuthoring(),
    bindings: [{ id: "arrive", beat: "space.arrive", scope: {}, refs: ["hall-scene"] }],
  });
  openTab("Dialog");
  type("Spoken text of hall-voice", "Halt.");
  await waitFor(() => expect(kept()).toHaveLength(1));
  openTab("Used in Beats");
  press("Open beat space.arrive");
  press("← Back to sage");
  press("Discard");
  expect(kept()).toEqual([]);
  expect(offer()).toBeNull();
});

it.each(["a deleted binding", "a pool's switches and order"])(
  "drops a copy of %s once that was saved",
  async (name) => {
    const { key, authoring, edit } = CASES.find((item) => item.name === name) as Case;
    const before = { ...emptyAuthoring(), ...authoring?.() };
    const cut = open(key, pack({}), before);
    edit();
    await waitFor(() => expect(kept()).toHaveLength(1));
    const [item] = kept();
    const copy = JSON.parse(localStorage.getItem(item as string) as string);
    cut.close();
    const wanted = copy.edits["variants/variants"]?.mine;
    if (wanted) {
      const { pool, ops } = wanted as { pool: object; ops: { ref: string; enabled: boolean }[] };
      const greetings = ops.filter((op) => !op.enabled).map((op) => op.ref);
      open(key, pack({ greetings: pool, "keep-out": image("img/out.png") }), {
        ...before,
        disabled: { greetings },
      });
    } else open(key, pack({}), emptyAuthoring());
    await waitFor(() => expect(kept()).toEqual([]));
    expect(offer()).toBeNull();
  },
);
