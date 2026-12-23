// @vitest-environment jsdom
import {
  type SourceBasePack,
  type SourceStoryPack,
  sourceBasePackSchema,
  sourceStoryPackSchema,
} from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { type Authoring, emptyAuthoring, type StoredBinding } from "../../lib/authoring.ts";
import { basePackJson, storyPackJson } from "../../lib/fixtures.ts";
import { buildRows, type Mode, type Row } from "../../lib/rows.ts";
import { Foundry } from "../Foundry.tsx";
import { openedAt } from "../opened.ts";
import { FocusEditor } from "./FocusEditor.tsx";
import { relatedAssets, slugOf } from "./ImageEditor.tsx";
import type { EditorContext } from "./parts.tsx";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const basePack = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;
const base = basePack;
const story = sourceStoryPackSchema.parse(storyPackJson()) as SourceStoryPack;

/** The base fixture with more assets, or characters. */
const packWith = (
  assets: Record<string, object>,
  characters: Record<string, object> = {},
): SourceBasePack => {
  const json = basePackJson() as {
    assets: Record<string, unknown>;
    characters: Record<string, unknown>;
  };
  json.assets = { ...json.assets, ...assets };
  json.characters = { ...json.characters, ...characters };
  return sourceBasePackSchema.parse(json) as SourceBasePack;
};

const image = (file: string) => ({ type: "atomic", kind: "image", file });

const binding = (patch: Partial<StoredBinding> = {}): StoredBinding => ({
  id: "arrive",
  beat: "space.arrive",
  scope: {},
  refs: ["hall-line"],
  ...patch,
});

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  router.refresh.mockClear();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  // The place is kept in the address.
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  logged.mockRestore();
});

type Options = { authoring?: Authoring; baseAuthoring?: Authoring; base?: SourceBasePack };

function setup(mode: Mode, key: string, opts: Options = {}) {
  const base = opts.base ?? basePack;
  const authoring = opts.authoring ?? emptyAuthoring();
  const baseAuthoring = opts.baseAuthoring ?? emptyAuthoring();
  const rows =
    mode === "base"
      ? buildRows({ mode, base, bindings: { story: [], base: authoring.bindings } })
      : buildRows({
          mode,
          base,
          story,
          bindings: { story: authoring.bindings, base: baseAuthoring.bindings },
        });
  const row = rows.find((item) => item.key === key) as Row;
  const ctx: EditorContext = {
    row,
    rows,
    mode,
    packId: mode === "base" ? "base" : "ruined-keep",
    baseId: "base",
    busy: false,
    editable: !row.readOnly && row.editPath !== undefined,
    authoring,
    baseAuthoring,
    opened: openedAt(rows, authoring),
    settled: vi.fn(),
    save: vi.fn(async () => true),
    saveStored: vi.fn(async () => true),
    authoringOp: vi.fn(async () => true),
    // As the shell does: the job runs, and what it throws is shown.
    run: vi.fn(async (_where: string, job: () => Promise<void>) => {
      try {
        await job();
        return true;
      } catch (error) {
        ctx.notify(error as { code: string; message: string });
        return false;
      }
    }),
    afterWrite: vi.fn(),
    notify: vi.fn(),
  };
  const onAction = vi.fn();
  const onClose = vi.fn();
  render(<FocusEditor ctx={ctx} onClose={onClose} onAction={onAction} />);
  return { ctx, onAction, onClose };
}

const calls = (fn: unknown) => (fn as Mock).mock.calls;
const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
const save = () => fireEvent.click(saveButton());
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** A fetch that accepts every write; `sent()` is what was written, in order. */
function writes() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    Response.json(
      url.startsWith("/api/gameart")
        ? { available: false, reason: "off" }
        : { ok: true, compile: { status: "off" }, method: init?.method },
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    sent: () =>
      fetchMock.mock.calls
        .filter(([, init]) => init?.method === "PUT" || init?.method === "POST")
        .map(([url, init]) => [url, JSON.parse(String(init?.body))])
        // The player asks for a line's lip-sync timing; that is a read.
        .filter(([, body]) => body.action !== "timing"),
  };
}

const boxAt = (element: HTMLElement) => {
  element.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 200,
    height: 100,
    right: 200,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
};

describe("row → focus editor", () => {
  it("opens the tailored editor, on the Center Stage, for each kind of row", () => {
    // Local editing also works with the helper offline.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ available: false, url: "http://localhost:11434/v1", reason: "off" }),
      ),
    );
    const rows = buildRows({ mode: "base", base });
    render(
      <Foundry
        packs={[]}
        mode="base"
        packId="base"
        packName="Base"
        baseId="base"
        wall={[]}
        listed
        rows={rows}
        packsDir="/tmp/out"
        initialRow={null}
        detailed
        authoring={emptyAuthoring()}
        baseAuthoring={emptyAuthoring()}
        autoCompile={false}
        rendererSet={false}
      />,
    );
    // Each list is its own view, one step back from the open piece.
    const open = (id: string, view: string) => {
      const back = screen.queryByRole("button", { name: "List" });
      if (back) fireEvent.click(back);
      fireEvent.click(screen.getByRole("tab", { name: view }));
      const cell = screen.getAllByText(id).find((el) => el.closest("tr"));
      fireEvent.click(cell?.closest("tr") as HTMLElement);
      // What can be seen or heard opens on the easel first.
      const details = screen.queryByRole("button", { name: "Details" });
      if (details) fireEvent.click(details);
    };
    const stage = () => within(screen.getByRole("main", { name: "Center Stage" }));
    open("sage", "Characters & NPCs");
    expect(stage().getByRole("slider", { name: "Mouth anchor" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Moods & Lip-Sync" })).toBeTruthy();
    open("hall-chain", "All Assets");
    expect(screen.getByLabelText("Timeline")).toBeTruthy();
    // The stage carries the live preview.
    expect(document.querySelector("main [data-stage-player]")).toBeTruthy();
    open("space.arrive", "Beats & Scenes");
    expect(screen.getByLabelText("Fallback chain")).toBeTruthy();
    expect(screen.getByLabelText("Bound assets")).toBeTruthy();
    open("sage-portrait", "All Assets");
    expect(stage().getByRole("slider", { name: "Mouth anchor" })).toBeTruthy();
    open("hall-voice", "All Assets");
    expect(stage().getByText(/Waveform and LUFS unavailable/)).toBeTruthy();
    open("greetings", "All Assets");
    expect(screen.getByRole("region", { name: "Variants" })).toBeTruthy();
    // One sticky footer, at the bottom of the inspector column.
    const column = screen.getByRole("region", { name: "Inspector" });
    expect(within(column).getAllByRole("region", { name: "Save changes" })).toHaveLength(1);
  });
});

describe("character editor", () => {
  it("has its tabs, and saves profile edits with the fields it touched", () => {
    const { ctx } = setup("base", "characters:sage");
    expect(tabNames()).toEqual([
      "Identity & Voice",
      "Moods & Lip-Sync",
      "Dialog",
      "Media & Takes",
      "Used in Beats",
    ]);
    expect(saveButton().disabled).toBe(true);
    type("race", "elf");
    expect(ctx.save).not.toHaveBeenCalled();
    save();
    expect(ctx.save).toHaveBeenCalledWith(expect.objectContaining({ profile: { race: "elf" } }), [
      "profile",
    ]);
  });

  it("discards pending edits", () => {
    setup("base", "characters:sage");
    type("race", "elf");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect((screen.getByLabelText("race") as HTMLInputElement).value).toBe("");
    expect(saveButton().disabled).toBe(true);
  });

  it("gives a mood its own picture from a thumbnail, not a typed id", () => {
    const { ctx } = setup("base", "characters:sage");
    openTab("Moods & Lip-Sync");
    fireEvent.click(screen.getByRole("button", { name: "angry" }));
    const mouths = screen.getByTestId("cell-angry-mouths");
    expect(mouths.className).toContain("fallback");
    expect(within(mouths).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(mouths).getByRole("button", { name: "sage-mouth" }));
    expect(screen.getByTestId("cell-angry-mouths").className).toContain("own");
    save();
    const [saved, touched] = calls(ctx.save)[0] ?? [];
    expect(saved.presentation.moods.angry.mouths.refs).toEqual(["sage-mouth"]);
    expect(touched).toEqual(["presentation"]);
  });

  it("offers portraits to pick from, not every backdrop", () => {
    setup("base", "characters:sage", { base: packWith({ "bd.hall": image("img/hall.png") }) });
    openTab("Moods & Lip-Sync");
    const portraits = within(screen.getByTestId("cell-default-portrait"));
    expect(portraits.getByRole("button", { name: "sage-portrait" })).toBeTruthy();
    expect(portraits.queryByRole("button", { name: "bd.hall" })).toBeNull();
  });

  it("adds a mood and sets its delivery", () => {
    const { ctx } = setup("base", "characters:sage");
    openTab("Moods & Lip-Sync");
    fireEvent.click(screen.getByRole("button", { name: "+ Add Mood" }));
    type("New mood", "calm");
    fireEvent.click(screen.getByRole("button", { name: "Add mood" }));
    type("Style", "soft");
    type("Pace", "0.8");
    expect((screen.getByLabelText("Style") as HTMLInputElement).value).toBe("soft");
    save();
    const [saved] = calls(ctx.save)[0] ?? [];
    expect(saved.voice.moods.calm).toEqual({ style: "soft", pace: 0.8 });
    expect(saved.presentation.moods.calm).toBeDefined();
  });

  it("marks story-changed and inherited cells for an extended base character", () => {
    setup("story", "characters:sage");
    openTab("Moods & Lip-Sync");
    fireEvent.click(screen.getByRole("button", { name: "angry" }));
    expect(screen.getByTestId("cell-angry-portrait").getAttribute("data-layer")).toBe("inherited");
    type("Pace", "1.5");
    expect(screen.getByTestId("cell-angry-delivery").getAttribute("data-layer")).toBe("story");
  });

  it("keeps an inherited base character read-only in story mode with Extend and Override", () => {
    const { onAction } = setup("story", "characters:guard");
    expect((screen.getByLabelText("race") as HTMLInputElement).disabled).toBe(true);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Extend in this story" }));
    expect(onAction).toHaveBeenCalledWith("extend");
    expect(screen.getByRole("link", { name: /Switch to/ }).getAttribute("href")).toContain(
      "pack=base",
    );
  });

  it("moves the mouth anchor on the live portrait and saves it from the footer", () => {
    const { ctx } = setup("base", "characters:sage");
    const slider = screen.getByRole("slider", { name: "Mouth anchor" });
    expect(screen.getByText("x unavailable · y unavailable · pixels unavailable")).toBeTruthy();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(screen.getByText(/x 0.510 · y 0.500/)).toBeTruthy();
    expect(ctx.authoringOp).not.toHaveBeenCalled();
    save();
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "anchor",
      row: "assets:sage-portrait",
      x: 0.51,
      y: 0.5,
    });
  });

  it("hides the crosshair when the Mouth Anchor toggle is off", () => {
    setup("base", "characters:sage");
    fireEvent.click(screen.getByRole("button", { name: "Mouth Anchor" }));
    expect(screen.queryByRole("slider", { name: "Mouth anchor" })).toBeNull();
  });

  it("edits a spoken line, its mood and its delivery in Dialog, all on one Save", async () => {
    const server = writes();
    const { ctx } = setup("base", "characters:sage");
    openTab("Dialog");
    const line = screen.getByRole("listitem", { name: "hall-voice" });
    expect(within(line).getByRole("button", { name: "Audition" })).toBeTruthy();
    type("Spoken text of hall-voice", "Who goes there?");
    type("Mood in hall-scene", "");
    type("Delivery of hall-voice", "a whisper");
    expect(server.sent()).toEqual([]);
    await act(async () => save());
    expect(server.sent()).toEqual([
      [
        "/api/entry",
        expect.objectContaining({
          row: "assets:hall-voice",
          value: expect.objectContaining({ text: "Who goes there?" }),
        }),
      ],
      [
        "/api/authoring",
        { pack: "base", op: "prompt", row: "assets:hall-voice", prompt: "a whisper", opened: "" },
      ],
      [
        "/api/entry",
        {
          pack: "base",
          row: "assets:hall-scene",
          value: {
            type: "composite",
            layers: { speaker: { character: "sage" }, voice: "hall-voice" },
          },
          opened: {
            type: "composite",
            layers: { speaker: { character: "sage", mood: "angry" }, voice: "hall-voice" },
          },
        },
      ],
    ]);
    expect(ctx.afterWrite).toHaveBeenCalledTimes(1);
  });

  it("keeps what did not save, and shows the error with its code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ error: { code: "GF_INVALID", message: "no" } }, { status: 400 }),
      ),
    );
    const { ctx } = setup("base", "characters:sage");
    openTab("Dialog");
    type("Spoken text of hall-voice", "Who goes there?");
    await act(async () => save());
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ code: "GF_INVALID" }));
    expect(saveButton().disabled).toBe(false);
  });

  it("opens a beat from Used in Beats in place, and comes back", () => {
    const authoring = { ...emptyAuthoring(), bindings: [binding({ refs: ["hall-scene"] })] };
    setup("base", "characters:sage", { authoring });
    openTab("Used in Beats");
    fireEvent.click(screen.getByRole("button", { name: "Open beat space.arrive" }));
    const nested = screen.getByRole("region", { name: "Editing space.arrive" });
    expect(within(nested).getByLabelText("Fallback chain")).toBeTruthy();
    fireEvent.click(within(nested).getByRole("button", { name: "← Back to sage" }));
    expect(screen.queryByRole("region", { name: "Editing space.arrive" })).toBeNull();
    // Back on the tab it was left on.
    expect(screen.getByRole("tab", { name: "Used in Beats" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });
});

describe("portrait and mouth set editor", () => {
  it("drags the mouth anchor and saves normalized coordinates from the footer", () => {
    const { ctx } = setup("base", "assets:sage-portrait");
    const box = screen.getByRole("slider", { name: "Mouth anchor" });
    boxAt(box);
    fireEvent.pointerDown(box, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 100, clientY: 75, pointerId: 1 });
    fireEvent.pointerUp(box, { clientX: 100, clientY: 75, pointerId: 1 });
    expect(screen.getByText(/x 0.500 · y 0.750/)).toBeTruthy();
    expect(ctx.authoringOp).not.toHaveBeenCalled();
    save();
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "anchor",
      row: "assets:sage-portrait",
      x: 0.5,
      y: 0.75,
    });
  });

  it("offers no unconfirmed Approve: only the row studio approves (DEC-384)", () => {
    setup("base", "assets:sage-mouth");
    expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
  });

  it("adds a take: the new file is a draft and the old one is kept as a reject", () => {
    const { ctx } = setup("base", "assets:sage-portrait");
    openTab("Media & Takes");
    type("New take file", "img/sage-2.png");
    fireEvent.click(screen.getByRole("button", { name: "Add take" }));
    expect(ctx.save).not.toHaveBeenCalled();
    save();
    expect(calls(ctx.save)[0]?.[0]).toMatchObject({
      file: "img/sage-2.png",
      rejects: ["img/sage.png"],
      status: "draft",
    });
  });

  it("saves a prompt with its seed and lists the history", () => {
    const authoring = emptyAuthoring();
    authoring.history["sage-portrait"] = [
      { at: "2026-12-01T00:00:00Z", prompt: "old sage, oils", seed: "7" },
    ];
    const { ctx } = setup("base", "assets:sage-portrait", { authoring });
    openTab("Media & Takes");
    expect(screen.getByText("old sage, oils")).toBeTruthy();
    type("Seed", "99");
    save();
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "prompt",
      row: "assets:sage-portrait",
      prompt: "",
      seed: "99",
    });
  });

  it("uploads a file as a new draft asset", async () => {
    const server = writes();
    setup("base", "assets:sage-portrait");
    openTab("Media & Takes");
    const file = new File(["png"], "sage.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [file] } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add upload as draft" }));
    });
    const [url, init] = server.fetchMock.mock.calls.find(([, i]) => i?.method === "POST") ?? [];
    expect(url).toBe("/api/studio/draft");
    const form = init?.body as FormData;
    expect([form.get("pack"), form.get("id"), form.get("kind")]).toEqual([
      "base",
      "sage-portrait-upload",
      "portrait",
    ]);
    expect(screen.getByRole("link", { name: "Open sage-portrait-upload" })).toBeTruthy();
  });
});

describe("location editor", () => {
  const pack = () =>
    packWith({
      "bd.hall": image("img/hall.png"),
      "amb.wind": { type: "atomic", kind: "ambient", file: "amb/wind.ogg" },
      "seq.hall": { type: "chain", steps: [{ ref: "bd.hall" }] },
    });

  it("has a camera canvas and no lip-sync control at all", () => {
    setup("base", "assets:bd.hall", { base: pack() });
    expect(tabNames()).toEqual(["Visual & Motion", "Audio Beds", "Media & Takes", "Used in Beats"]);
    expect(screen.queryByRole("slider", { name: "Mouth anchor" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Mouth|Test Mood|Audition Voice/ })).toBeNull();
    expect(screen.queryByText(/Lip-Sync/i)).toBeNull();
    expect(screen.getByTestId("camera-frame")).toBeTruthy();
  });

  it("frames the camera move from the canvas and saves it", () => {
    const { ctx } = setup("base", "assets:bd.hall", { base: pack() });
    fireEvent.click(screen.getByRole("button", { name: "Add camera move" }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^End frame/ }), { key: "ArrowRight" });
    expect((screen.getByLabelText("Keyframe 2 x") as HTMLInputElement).value).toBe("0.51");
    expect(screen.getByText("Duration 8.0 s")).toBeTruthy();
    save();
    expect(calls(ctx.save)[0]?.[0].camera.keyframes[1]).toEqual({
      at: 1,
      x: 0.51,
      y: 0.5,
      zoom: 1.2,
    });
  });

  it("sets the beds of the sequence that uses the painting", async () => {
    const server = writes();
    setup("base", "assets:bd.hall", { base: pack() });
    openTab("Audio Beds");
    type("Ambient bed of seq.hall", "amb.wind");
    await act(async () => save());
    expect(server.sent()).toEqual([
      [
        "/api/entry",
        expect.objectContaining({
          row: "assets:seq.hall",
          value: expect.objectContaining({ ambient: "amb.wind" }),
        }),
      ],
    ]);
  });
});

describe("foe and item editors", () => {
  const sfx = { type: "atomic", kind: "sfx", file: "sfx/roar.ogg" };

  it("shows a foe's battle audio, with no lip-sync without a speaking character", () => {
    setup("base", "assets:foe.troll", {
      base: packWith({ "foe.troll": image("img/troll.png"), "snd.troll-roar": sfx }),
    });
    expect(tabNames()).toEqual([
      "Visual & Motion",
      "Battle & Taunt Audio",
      "Media & Takes",
      "Used in Beats",
    ]);
    openTab("Battle & Taunt Audio");
    fireEvent.click(screen.getByRole("button", { name: "Open snd.troll-roar" }));
    const nested = screen.getByRole("region", { name: "Editing snd.troll-roar" });
    fireEvent.click(within(nested).getByRole("button", { name: "← Back to foe.troll" }));
    expect(screen.queryByRole("region", { name: "Editing snd.troll-roar" })).toBeNull();
  });

  it("adds Moods & Lip-Sync when a character speaks for the foe", () => {
    const sage = (basePackJson() as { characters: { sage: object } }).characters.sage;
    setup("base", "assets:foe.troll", {
      base: packWith({ "foe.troll": image("img/troll.png") }, { troll: sage }),
    });
    expect(tabNames()).toContain("Moods & Lip-Sync");
  });

  it("edits an item's lore and caption, and holds Save at 121 characters", () => {
    setup("base", "assets:item.lamp", {
      base: packWith({
        "item.lamp": image("img/lamp.png"),
        "cap.lamp": { type: "atomic", kind: "caption", text: "A lamp." },
        "seq.lamp": { type: "chain", steps: [{ ref: "item.lamp" }, { ref: "cap.lamp" }] },
      }),
    });
    expect(tabNames()).toEqual([
      "Lore & Caption",
      "Discovery SFX",
      "Media & Takes",
      "Used in Beats",
    ]);
    type("Caption cap.lamp", "x".repeat(121));
    expect(screen.getAllByText(/A1-13/).length).toBeGreaterThan(0);
    expect(saveButton().disabled).toBe(true);
    type("Caption cap.lamp", "x".repeat(120));
    expect(saveButton().disabled).toBe(false);
  });

  it("finds what goes with a picture by its sequences and its name", () => {
    const rows = buildRows({
      mode: "base",
      base: packWith({
        "foe.troll~angry": image("img/troll.png"),
        "snd.troll-roar": sfx,
        "snd.door": sfx,
        "seq.troll": { type: "chain", steps: [{ ref: "foe.troll~angry" }, { ref: "snd.door" }] },
      }),
    });
    expect(slugOf("foe.troll~angry")).toBe("troll");
    expect(
      relatedAssets(rows, { id: "foe.troll~angry" })
        .map((row) => row.id)
        .sort(),
    ).toEqual(["snd.door", "snd.troll-roar"]);
  });
});

describe("painting camera move", () => {
  const withPainting = () => packWith({ "painting.hall": image("img/hall.png") });
  const backdrop = () =>
    document.querySelector("[data-stage-player] img[src*='hall.png']") as HTMLImageElement | null;

  it("edits keyframes, previews them in the stage player and saves them", async () => {
    const { ctx } = setup("base", "assets:painting.hall", { base: withPainting() });
    fireEvent.click(screen.getByRole("button", { name: "Add camera move" }));
    type("Keyframe 1 zoom", "2");
    type("Keyframe 1 x", "0");
    fireEvent.click(screen.getByRole("button", { name: "Play Motion" }));
    await vi.waitFor(() => expect(backdrop()?.style.transform).toBe("translate(50%, 0%) scale(2)"));
    type("Move seconds", "4");
    expect(ctx.save).not.toHaveBeenCalled();
    save();
    expect(calls(ctx.save)[0]?.[0].camera).toEqual({
      durationMs: 4000,
      keyframes: [
        { at: 0, x: 0, y: 0.5, zoom: 2 },
        { at: 1, x: 0.5, y: 0.5, zoom: 1.2 },
      ],
    });
  });

  it("will not save a move whose keyframes are out of order, or with a number missing", () => {
    setup("base", "assets:painting.hall", { base: withPainting() });
    fireEvent.click(screen.getByRole("button", { name: "Add camera move" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add Keyframe" }));
    type("Keyframe 2 at", "0");
    expect(screen.getByRole("alert").textContent).toContain("in time order");
    expect(saveButton().disabled).toBe(true);
    type("Keyframe 2 at", "0.5");
    expect(saveButton().disabled).toBe(false);
    // An emptied field is not zero.
    type("Keyframe 1 zoom", "");
    expect(saveButton().disabled).toBe(true);
  });

  it("is offered for paintings only", () => {
    setup("base", "assets:sage-portrait");
    expect(screen.queryByRole("button", { name: "Add camera move" })).toBeNull();
  });
});

describe("audio and tower editors", () => {
  it("shows LUFS as unavailable (never 0) and reports an audition that fails to load", () => {
    const { ctx } = setup("base", "assets:hall-voice");
    expect(screen.queryByText(/0(\.0)? LUFS/)).toBeNull();
    const audio = document.querySelector(".audio-editor .card audio") as HTMLAudioElement;
    fireEvent.error(audio);
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ code: "GF_MEDIA_LOAD" }));
  });

  it("saves the spoken text", () => {
    const { ctx } = setup("base", "assets:hall-voice");
    type("Spoken text", "Who goes there?");
    save();
    expect(calls(ctx.save)[0]?.[0]).toMatchObject({ text: "Who goes there?" });
  });

  it("reports a blocked audition with GF_MEDIA_PLAY", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() =>
      Promise.reject(new Error("NotAllowedError")),
    );
    const { ctx } = setup("base", "assets:hall-voice");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Audition" })[0] as HTMLElement);
    });
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ code: "GF_MEDIA_PLAY" }));
  });

  it("names a tower cue, and never drives the tower", () => {
    const { ctx } = setup("base", "assets:cue.flash", {
      base: packWith({ "cue.flash": { type: "atomic", kind: "tower_cue", cue: "flash" } }),
    });
    expect(tabNames()).toEqual(["Tower Cue"]);
    expect(screen.getByText("This preview never drives the tower.")).toBeTruthy();
    type("Cue name", "");
    expect(saveButton().disabled).toBe(true);
    type("Cue name", "rumble");
    save();
    expect(calls(ctx.save)[0]?.[0]).toEqual({ type: "atomic", kind: "tower_cue", cue: "rumble" });
  });
});

describe("pool editor", () => {
  it("queues disable, enable and order, then writes them in turn on Save", async () => {
    const server = writes();
    const authoring = emptyAuthoring();
    authoring.disabled.greetings = ["keep-out"];
    const { ctx } = setup("base", "assets:greetings", { authoring });
    fireEvent.click(screen.getAllByRole("button", { name: "Disable" })[0] as HTMLElement);
    const off = screen.getByText("keep-out").closest("li") as HTMLElement;
    fireEvent.click(within(off).getByRole("button", { name: "Enable" }));
    fireEvent.click(screen.getByRole("button", { name: "Move keep-out up" }));
    expect(ctx.authoringOp).not.toHaveBeenCalled();
    expect(server.sent()).toEqual([]);
    await act(async () => save());
    expect(server.sent()).toEqual([
      [
        "/api/authoring",
        {
          pack: "base",
          op: "variant",
          row: "assets:greetings",
          ref: "hall-scene",
          enabled: false,
          opened: null,
        },
      ],
      [
        "/api/authoring",
        {
          pack: "base",
          op: "variant",
          row: "assets:greetings",
          ref: "keep-out",
          enabled: true,
          opened: null,
        },
      ],
      [
        "/api/entry",
        expect.objectContaining({
          value: expect.objectContaining({ refs: ["keep-out", "hall-line"] }),
          // The list as its own two switches leave it, so they do not read as someone else's.
          opened: expect.objectContaining({ refs: ["hall-line", "keep-out"] }),
        }),
      ],
    ]);
  });
});

describe("pool editor tabs", () => {
  it("keeps the AI helper's variant ideas reachable under Media & Takes", () => {
    setup("base", "assets:greetings");
    expect(tabNames()).toEqual(["Variants", "Media & Takes"]);
    openTab("Media & Takes");
    expect(screen.getByRole("complementary").getAttribute("data-tab")).toBe("media");
  });
});

describe("partial saves and editors opened in place", () => {
  it("keeps every draft on screen when a later write fails", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return calls === 1
          ? Response.json({ ok: true, compile: { status: "off" } })
          : Response.json({ error: { code: "GF_INVALID", message: "no" } }, { status: 400 });
      }),
    );
    const { ctx } = setup("base", "characters:sage");
    openTab("Dialog");
    type("Spoken text of hall-voice", "Who goes there?");
    type("Delivery of hall-voice", "a whisper");
    await act(async () => save());
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ code: "GF_INVALID" }));
    expect((screen.getByLabelText("Spoken text of hall-voice") as HTMLTextAreaElement).value).toBe(
      "Who goes there?",
    );
    expect(saveButton().disabled).toBe(false);
  });

  it("will not save in a beat opened in place over unsaved changes", () => {
    const authoring = { ...emptyAuthoring(), bindings: [binding({ refs: ["hall-scene"] })] };
    setup("base", "characters:sage", { authoring });
    type("race", "elf");
    openTab("Used in Beats");
    fireEvent.click(screen.getByRole("button", { name: "Open beat space.arrive" }));
    const nested = screen.getByRole("region", { name: "Editing space.arrive" });
    fireEvent.click(within(nested).getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alert").textContent).toContain("Save or discard sage first");
    expect(saveButton().disabled).toBe(true);
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(nested).getByRole("button", { name: "← Back to sage" }));
    expect(screen.getByRole("region", { name: "Editing space.arrive" })).toBeTruthy();
    // Back on the character, its edit is still there to save.
    fireEvent.click(within(nested).getByRole("button", { name: "← Back to sage" }));
    expect(saveButton().disabled).toBe(false);
  });
});

describe("chain editor", () => {
  it("draws the lanes, edits steps and saves the chain", () => {
    const { ctx } = setup("base", "assets:hall-chain");
    const timeline = screen.getByLabelText("Timeline");
    expect(timeline.querySelectorAll(".lane")).toHaveLength(6);
    expect(
      within(timeline.querySelector('[data-lane="voice"]') as HTMLElement).getByText("hall-voice"),
    ).toBeTruthy();
    type("Add step", "hall-line");
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    type("Step 2 transition", "crossfade");
    expect(screen.getByText(/the preview plays the draft/)).toBeTruthy();
    save();
    expect(ctx.save).toHaveBeenCalledWith({
      type: "chain",
      steps: [
        { ref: "hall-scene", transition: "cut" },
        { ref: "hall-line", transition: "crossfade" },
      ],
    });
  });
});

describe("beat editor", () => {
  it("shows the when context and only the beat's modifiers, never venue", () => {
    setup("story", "beats:space.arrive");
    expect(tabNames()).toEqual(["Stage & Bindings", "Context & Fallbacks", "Timing"]);
    expect(screen.getByText(/A party token lands on a board space/)).toBeTruthy();
    const form = screen.getByRole("form", { name: "Bind beat" });
    for (const key of ["space", "building_type", "kingdom", "terrain", "chapter", "first_visit"]) {
      expect(within(form).getByLabelText(key)).toBeTruthy();
    }
    expect(within(form).queryByLabelText("venue")).toBeNull();
  });

  it("validates a binding before saving it to the story layer", () => {
    const { ctx } = setup("story", "beats:space.arrive");
    const form = screen.getByRole("form", { name: "Bind beat" });
    expect(within(form).getByText(/at least one asset/)).toBeTruthy();
    type("Assets (comma-separated)", "ghost");
    expect(within(form).getByText(/"ghost" is not an asset/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    type("Assets (comma-separated)", "keep-bg");
    fireEvent.change(within(form).getByLabelText("kingdom"), { target: { value: "north" } });
    fireEvent.change(within(form).getByLabelText("first_visit"), { target: { value: "true" } });
    save();
    expect(ctx.authoringOp).toHaveBeenCalledWith({
      op: "binding.put",
      binding: {
        id: "space-arrive-1",
        beat: "space.arrive",
        scope: { kingdom: "north" },
        guard: { first_visit: true },
        refs: ["keep-bg"],
      },
    });
  });

  it("shows each channel of what plays, and edits its line in place", async () => {
    const server = writes();
    const authoring = { ...emptyAuthoring(), bindings: [binding({ refs: ["hall-scene"] })] };
    setup("base", "beats:space.arrive", { authoring });
    const dialog = screen.getByRole("region", { name: "Speaker & Dialog slot" });
    expect(within(dialog).getByText("Sage")).toBeTruthy();
    for (const slot of ["Visual", "Ambient / Music Bed", "SFX", "Tower Cue"]) {
      const card = screen.getByRole("region", { name: `${slot} slot` });
      expect(within(card).getByText("Nothing plays in this channel.")).toBeTruthy();
    }
    fireEvent.change(within(dialog).getByLabelText("Line of hall-voice"), {
      target: { value: "Halt." },
    });
    await act(async () => save());
    expect(server.sent()).toEqual([
      [
        "/api/entry",
        expect.objectContaining({
          row: "assets:hall-voice",
          value: expect.objectContaining({ text: "Halt." }),
        }),
      ],
    ]);
  });

  it("deletes a binding only when Save is pressed", () => {
    const authoring = { ...emptyAuthoring(), bindings: [binding()] };
    const { ctx } = setup("base", "beats:space.arrive", { authoring });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText("deleted on Save")).toBeTruthy();
    expect(ctx.authoringOp).not.toHaveBeenCalled();
    save();
    expect(ctx.authoringOp).toHaveBeenCalledWith({ op: "binding.delete", id: "arrive" });
  });

  it("shows the story -> base fallback chain and cycles the winner's variants", () => {
    setup("story", "beats:space.arrive", {
      authoring: {
        ...emptyAuthoring(),
        bindings: [
          binding({ id: "s-north", scope: { kingdom: "north" }, refs: ["keep-bg", "hall-line"] }),
        ],
      },
      baseAuthoring: { ...emptyAuthoring(), bindings: [binding({ id: "b-global" })] },
    });
    // The base binding is read-only in story mode.
    expect(
      within(screen.getByLabelText("base bindings")).queryByRole("button", { name: "Delete" }),
    ).toBeNull();
    openTab("Context & Fallbacks");
    const chain = screen.getByLabelText("Fallback chain");
    // No context yet: only the global base binding matches.
    expect(
      within(chain)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining("b-global")]);
    type("ctx kingdom", "north");
    const items = within(chain)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");
    expect(items[0]).toMatch(/story.*s-north.*wins/);
    expect(items[1]).toMatch(/base.*b-global.*fallback/);
    const bar = screen.getByRole("toolbar", { name: "Preview controls" });
    const first = within(bar).getByText(/keep-bg|hall-line/).textContent;
    fireEvent.click(within(bar).getByRole("button", { name: "Cycle variant" }));
    expect(within(bar).getByText("draw 1")).toBeTruthy();
    expect(within(bar).getByText(/keep-bg|hall-line/).textContent).not.toBe(first);
    fireEvent.change(within(bar).getByLabelText("Test mood"), { target: { value: "angry" } });
    expect((within(bar).getByLabelText("Test mood") as HTMLSelectElement).value).toBe("angry");
  });
});

describe("Browse GameArt", () => {
  const found = (file: string) => ({
    available: true,
    total: 1,
    hasMore: false,
    items: [
      {
        id: 7,
        title: "Stone Hall!",
        author: "Ada",
        licenses: ["CC0"],
        tags: ["hall"],
        files: [{ name: file }],
      },
    ],
  });
  const gameart = (search: object) => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      Response.json(
        init?.method === "POST" ? { ok: true, compile: { status: "off" } } : (search as object),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const search = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Browse GameArt" }));
    type("Keyword", "hall");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
  };
  const use = async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Use as draft" }));
  const posted = (fetchMock: ReturnType<typeof gameart>) =>
    JSON.parse(String(fetchMock.mock.calls.find((c) => c[1]?.method === "POST")?.[1]?.body));

  it("only contacts Gamefoundry on request and offers retry offline", async () => {
    gameart({ available: false, reason: "Gamefoundry is not answering" });
    const { ctx } = setup("base", "assets:hall-voice");
    fireEvent.click(screen.getByText("Browse GameArt"));
    fireEvent.click(screen.getByText("Search"));
    const retry = await screen.findByText("Retry");
    const reconnected = gameart(found("hall.ogg"));
    fireEvent.click(retry);
    expect(await screen.findByText("Stone Hall!")).toBeTruthy();
    expect(reconnected.mock.calls.some((c) => c[1]?.method === "POST")).toBe(false);
    expect(ctx.notify).not.toHaveBeenCalled();
  });

  it("ignores late search results after switching assets", async () => {
    let resolveSearch!: (answer: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveSearch = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => pending),
    );
    const { ctx } = setup("base", "assets:hall-voice");
    await search();
    cleanup();
    gameart({
      ...found("new.png"),
      items: [{ ...found("new.png").items[0], title: "New result" }],
    });
    setup("base", "assets:sage-portrait");
    openTab("Media & Takes");
    await search();
    expect(await screen.findByText("New result")).toBeTruthy();
    await act(async () =>
      resolveSearch(
        Response.json({ error: { code: "GF_NETWORK", message: "old request" } }, { status: 503 }),
      ),
    );
    expect(ctx.notify).not.toHaveBeenCalled();
    expect(screen.getByText("New result")).toBeTruthy();
    expect(screen.queryByText("Stone Hall!")).toBeNull();
  });
  it("previews a result, adds it as a draft and puts it in the binding form", async () => {
    const fetchMock = gameart(found("hall.png"));
    const { ctx } = setup("story", "beats:space.arrive");
    await search();
    const preview = await screen.findByRole("img", { name: "hall.png" });
    expect(preview.getAttribute("src")).toBe("/api/gameart/media?id=7&file=hall.png");
    expect(fetchMock.mock.calls.map((c) => c[0])).toContain("/api/gameart?modality=image&q=hall");
    await use();
    await vi.waitFor(() =>
      expect((screen.getByLabelText("Assets (comma-separated)") as HTMLInputElement).value).toBe(
        "stone-hall",
      ),
    );
    expect(posted(fetchMock)).toEqual({
      pack: "ruined-keep",
      gameartId: 7,
      file: "hall.png",
      id: "stone-hall",
      kind: "image",
    });
    // The binding waits for Save.
    expect(ctx.authoringOp).not.toHaveBeenCalled();
  });

  it("puts a picture in a character's mood slot, saved from the footer", async () => {
    gameart(found("sage.png"));
    const { ctx } = setup("base", "characters:sage");
    openTab("Media & Takes");
    await search();
    await use();
    await vi.waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(ctx.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close GameArt" }));
    save();
    const [saved, touched] = calls(ctx.save)[0] ?? [];
    expect(saved.presentation.default.portrait.refs).toEqual(["sage-portrait", "stone-hall"]);
    expect(touched).toEqual(["presentation"]);
  });

  it("adds from the image editor, reloads the rows and offers to open the new asset", async () => {
    const fetchMock = gameart(found("hall.png"));
    setup("base", "assets:sage-portrait");
    openTab("Media & Takes");
    await search();
    await use();
    const link = await screen.findByRole("link", { name: "Open stone-hall" });
    expect(link.getAttribute("href")).toBe("/?pack=base&row=assets%3Astone-hall");
    expect(posted(fetchMock).kind).toBe("portrait");
    expect(router.refresh).toHaveBeenCalled();
  });

  it("does not reload when the import is refused, and shows why", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? Response.json({ error: { code: "GF_ASSET_EXISTS", message: "taken" } }, { status: 409 })
          : Response.json(found("hall.png")),
      ),
    );
    const { ctx } = setup("base", "assets:sage-portrait");
    openTab("Media & Takes");
    await search();
    await use();
    await vi.waitFor(() => expect(ctx.notify).toHaveBeenCalled());
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain(
      "GF_ASSET_EXISTS",
    );
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("keeps the open editor, its edits and the results through that reload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(
          url.startsWith("/api/ai")
            ? { available: false, url: "http://localhost:11434/v1", reason: "off" }
            : found("sage.png"),
        ),
      ),
    );
    const rows = buildRows({ mode: "base", base });
    const foundry = (list: readonly Row[], authoring: Authoring) => (
      <Foundry
        packs={[]}
        mode="base"
        packId="base"
        packName="Base"
        baseId="base"
        wall={[]}
        listed
        rows={list as Row[]}
        packsDir="/tmp/out"
        initialRow="characters:sage"
        detailed
        authoring={authoring}
        baseAuthoring={emptyAuthoring()}
        autoCompile={false}
        rendererSet={false}
      />
    );
    const view = render(foundry(rows, emptyAuthoring()));
    type("race", "elf");
    openTab("Media & Takes");
    await search();
    await screen.findByRole("button", { name: "Use as draft" });
    // What the server sends back after an import: a new asset row and its sidecar tags.
    const json = basePackJson() as { assets: Record<string, unknown> };
    json.assets["stone-hall"] = { type: "atomic", kind: "portrait", status: "draft" };
    view.rerender(
      foundry(
        buildRows({ mode: "base", base: sourceBasePackSchema.parse(json) as SourceBasePack }),
        { ...emptyAuthoring(), tags: { "stone-hall": { tags: ["gameart"] } } },
      ),
    );
    expect((screen.getByLabelText("race") as HTMLInputElement).value).toBe("elf");
    // The id on offer moved off the one now taken.
    expect((screen.getByLabelText("New id") as HTMLInputElement).value).toBe("stone-hall-2");
  });

  it("does not overwrite edits typed while the import is in flight", async () => {
    let finish: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Promise<Response>((resolve) => {
              finish = resolve;
            })
          : Response.json(found("sage.png")),
      ),
    );
    const { ctx } = setup("base", "characters:sage");
    openTab("Media & Takes");
    await search();
    await use();
    type("race", "elf");
    await act(async () => finish(Response.json({ ok: true, compile: { status: "off" } })));
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(ctx.save).not.toHaveBeenCalled();
    expect((screen.getByLabelText("race") as HTMLInputElement).value).toBe("elf");
  });

  it("reports a preview that will not load, with its code", async () => {
    gameart(found("hall.png"));
    const picture = setup("base", "assets:sage-portrait");
    openTab("Media & Takes");
    await search();
    fireEvent.error(await screen.findByRole("img", { name: "hall.png" }));
    expect(picture.ctx.notify).toHaveBeenCalledWith(
      expect.objectContaining({ code: "GF_MEDIA_LOAD" }),
    );
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("GF_MEDIA_LOAD");
    cleanup();

    gameart(found("gate.ogg"));
    const sound = setup("base", "assets:hall-voice");
    await search();
    fireEvent.error(await screen.findByLabelText("gate.ogg"));
    expect(sound.ctx.notify).toHaveBeenCalledWith(
      expect.objectContaining({ code: "GF_MEDIA_LOAD" }),
    );
  });
});

describe("prototype-named asset ids", () => {
  const named = (asset: object) => packWith({ constructor: asset });

  it("opens the image editor for a portrait called constructor with no history or anchor", () => {
    setup("base", "assets:constructor", {
      base: named({ type: "atomic", kind: "portrait", file: "img/sage.png" }),
    });
    expect(screen.getByText("No prompt history yet.")).toBeTruthy();
    expect(
      screen.getByRole("slider", { name: "Mouth anchor" }).getAttribute("aria-valuetext"),
    ).toBe("not set");
  });

  it("opens the pool editor for a pool called constructor with nothing disabled", () => {
    setup("base", "assets:constructor", { base: named({ type: "pool", refs: ["hall-line"] }) });
    expect(screen.getByRole("region", { name: "Variants" })).toBeTruthy();
    expect(screen.queryByText("Disabled")).toBeNull();
  });

  it("builds the moods for a mood called constructor", () => {
    const json = basePackJson() as {
      characters: { sage: { voice: { moods: Record<string, unknown> } } };
    };
    json.characters.sage.voice.moods = {
      ...json.characters.sage.voice.moods,
      constructor: { pace: 0.8 },
    };
    setup("base", "characters:sage", { base: sourceBasePackSchema.parse(json) as SourceBasePack });
    openTab("Moods & Lip-Sync");
    fireEvent.click(screen.getByRole("button", { name: "constructor" }));
    expect(screen.getByTestId("cell-constructor-portrait").className).toContain("fallback");
  });
});
