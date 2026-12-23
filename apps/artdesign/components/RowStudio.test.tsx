// @vitest-environment jsdom
// The row studio: Approve to final only after the author confirms (DEC-384), redo sends its note,
// and with the AI helper off the AI controls stay hidden with no error.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiStatus } from "../lib/ai-types.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { buildRows, type Row } from "../lib/rows.ts";
import { RowStudio } from "./RowStudio.tsx";
import type { StudioContext } from "./studio-context.ts";

const base = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;
const rows = buildRows({ mode: "base", base });
const rowOf = (key: string): Row => {
  const row = rows.find((item) => item.key === key);
  if (row === undefined) throw new Error(key);
  return row;
};

const offline: AiStatus = { available: false, url: "http://localhost:11434/v1", reason: "off" };
const online: AiStatus = { available: true, url: "x", model: "qwen3", models: ["qwen3"] };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => Response.json({ ok: true, compile: { status: "off" } }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function ctxWith(ai: AiStatus | null): StudioContext {
  return {
    packId: "base",
    mode: "base",
    busy: false,
    rows,
    ai,
    aiModel: "",
    run: async (_where, job) => {
      await job();
      return true;
    },
    afterWrite: vi.fn(),
    notify: vi.fn(),
  };
}

const sent = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url,
    body: JSON.parse(String((init as RequestInit).body)),
  }));

describe("RowStudio", () => {
  it("approves a draft only after the author confirms", async () => {
    const ctx = ctxWith(offline);
    const confirm = vi.fn(() => false);
    const { rerender } = render(
      <RowStudio
        ctx={ctx}
        row={rowOf("assets:sage-mouth")}
        editable
        authoringOp={vi.fn()}
        confirm={confirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve to final" }));
    expect(confirm).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    rerender(
      <RowStudio
        ctx={ctx}
        row={rowOf("assets:sage-mouth")}
        editable
        authoringOp={vi.fn()}
        confirm={confirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve to final" }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual([
      {
        url: "/api/studio/approve",
        body: { pack: "base", row: "assets:sage-mouth", confirm: "final" },
      },
    ]);
  });

  it("offers no Approve for a final asset, and redoing it needs the final box", async () => {
    render(
      <RowStudio
        ctx={ctxWith(offline)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Approve to final" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Redo note"), { target: { value: "too dark" } });
    const redo = screen.getByRole("button", { name: "Redo" }) as HTMLButtonElement;
    expect(redo.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Redo a final asset"));
    fireEvent.click(redo);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()[0]?.body).toEqual({
      pack: "base",
      action: "redo",
      id: "sage-portrait",
      note: "too dark",
      final: true,
    });
  });

  it("hides the AI controls when the helper is off, and shows them when it is on", () => {
    const { rerender } = render(
      <RowStudio
        ctx={ctxWith(offline)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Draft prompt with AI" })).toBeNull();
    expect(screen.getByText(/AI helper off/)).toBeTruthy();
    rerender(
      <RowStudio
        ctx={ctxWith(online)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Draft prompt with AI" })).toBeTruthy();
  });

  const studio = (ctx: StudioContext, key: string, confirm = () => true, editable = true) =>
    render(
      <RowStudio
        ctx={ctx}
        row={rowOf(key)}
        editable={editable}
        authoringOp={vi.fn()}
        confirm={confirm}
      />,
    );

  it("renders one asset only after the author confirms the paid render", async () => {
    const ctx = ctxWith(offline);
    const confirm = vi.fn(() => false);
    const row = rowOf("assets:gate-sfx");
    const value = { ...(row.value as object), file: "sfx/gate.ogg", status: "final" };
    render(
      <RowStudio
        ctx={ctx}
        row={{ ...row, value }}
        editable
        authoringOp={vi.fn()}
        confirm={confirm}
      />,
    );
    const button = screen.getByRole("button", { name: "Render new take" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Render over a final asset"));
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(button);
    await vi.waitFor(() => expect(ctx.afterWrite).toHaveBeenCalled());
    expect(sent()).toEqual([
      {
        url: "/api/studio",
        body: {
          pack: "base",
          action: "renderAsset",
          id: "gate-sfx",
          mode: "studio",
          confirm: "paid",
          final: true,
        },
      },
    ]);
  });

  it("leaves pictures to the easel's Create, and offers AI art for a mouth set", () => {
    studio(ctxWith(offline), "assets:sage-portrait");
    expect(screen.getByRole("button", { name: "Redo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Render new take" })).toBeNull();
    cleanup();
    studio(ctxWith(offline), "assets:sage-mouth");
    expect(screen.getByLabelText("Render mode")).toBeTruthy();
    cleanup();
    studio(ctxWith(offline), "assets:gate-sfx");
    expect(screen.getByRole("button", { name: "Render new take" })).toBeTruthy();
    expect(screen.queryByLabelText("Render mode")).toBeNull();
  });

  it("shows the renderer's own code when a take fails", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ failed: { id: "gate-sfx", code: "AS-CONFIG-1", message: "no work folder" } }),
    );
    const ctx = ctxWith(offline);
    studio(ctx, "assets:gate-sfx");
    fireEvent.click(screen.getByRole("button", { name: "Render new take" }));
    expect(await screen.findByText("AS-CONFIG-1")).toBeTruthy();
    expect(ctx.notify).toHaveBeenCalledWith({
      code: "AS-CONFIG-1",
      message: "gate-sfx: no work folder",
    });
    expect(ctx.afterWrite).not.toHaveBeenCalled();
  });

  const glow = { id: "glow.sage-portrait", file: "masters/glow.sage-portrait.png", pack: "base" };

  it("shows a glow mask and says when studio mode needs a hand-placed one", async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      const { action } = JSON.parse(String((init as RequestInit).body));
      return action === "glow"
        ? Response.json({ glow: { ...glow, exists: false } })
        : Response.json({ failed: { id: glow.id, code: "AS-GLOW-2", message: "put a PNG there" } });
    });
    const confirm = vi.fn(() => true);
    studio(ctxWith(offline), "assets:sage-portrait", confirm);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Glow mask" }));
    expect(await screen.findByText(/No mask yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use hand-placed mask" }));
    expect(await screen.findByText("AS-GLOW-2")).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
    expect(sent()[1]?.body).toEqual({
      pack: "base",
      action: "renderGlow",
      id: "sage-portrait",
      mode: "studio",
    });
  });

  it("attaches a mask file and then shows it", async () => {
    fetchMock.mockImplementation(async (url) =>
      url === "/api/studio/glow"
        ? Response.json({ ok: true, glow: { ...glow, exists: true, status: "draft" } })
        : Response.json({ glow: { ...glow, exists: false } }),
    );
    const ctx = ctxWith(offline);
    studio(ctx, "assets:sage-portrait");
    fireEvent.click(screen.getByRole("button", { name: "Glow mask" }));
    const input = await screen.findByLabelText("Attach mask (PNG)");
    fireEvent.change(input, { target: { files: [new File(["x"], "m.png")] } });
    const image = await screen.findByRole("img", { name: "Glow mask of sage-portrait" });
    expect(image.getAttribute("src")).toContain("masters%2Fglow.sage-portrait.png");
    expect(ctx.afterWrite).toHaveBeenCalled();
    const form = fetchMock.mock.calls[1]?.[1]?.body as FormData;
    expect([form.get("pack"), form.get("id")]).toEqual(["base", "sage-portrait"]);
  });

  it("offers no render or mask change on a read-only row", async () => {
    fetchMock.mockImplementation(async () => Response.json({ glow: { ...glow, exists: false } }));
    studio(ctxWith(offline), "assets:sage-mouth", () => true, false);
    expect(screen.queryByRole("button", { name: "Render new take" })).toBeNull();
    cleanup();
    studio(ctxWith(offline), "assets:sage-portrait", () => true, false);
    fireEvent.click(screen.getByRole("button", { name: "Glow mask" }));
    expect(await screen.findByText(/No mask yet/)).toBeTruthy();
    expect(screen.queryByLabelText("Attach mask (PNG)")).toBeNull();
  });

  it("saves a drafted prompt through the prompt op, never as a status change", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ target: "image", prompt: "An elf sage.", context: ["Pack: Base (base)."] }),
    );
    const authoringOp = vi.fn(async () => true);
    render(
      <RowStudio
        ctx={ctxWith(online)}
        row={rowOf("assets:sage-portrait")}
        editable
        authoringOp={authoringOp}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Draft prompt with AI" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use as prompt" }));
    expect(authoringOp).toHaveBeenCalledWith({
      op: "prompt",
      row: "assets:sage-portrait",
      prompt: "An elf sage.",
    });
  });
});
