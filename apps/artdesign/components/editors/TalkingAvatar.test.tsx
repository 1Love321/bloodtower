// @vitest-environment jsdom
// A paid take from the character editor (#1031) holds the app's busy flag while it renders.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyAuthoring } from "../../lib/authoring.ts";
import { basePackJson } from "../../lib/fixtures.ts";
import { buildRows, type Row } from "../../lib/rows.ts";
import { openedAt } from "../opened.ts";
import type { EditorContext } from "./parts.tsx";
import { TalkingAvatar } from "./TalkingAvatar.tsx";

const base = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("<TalkingAvatar /> render", () => {
  it("runs the paid render as the app's write, then shows its result", async () => {
    vi.stubGlobal("confirm", () => true);
    const fetched = vi.fn(async () => Response.json({ compile: { status: "off" } }));
    vi.stubGlobal("fetch", fetched);
    const rows = buildRows({ mode: "base", base });
    const row = rows.find((item) => item.section === "characters") as Row;
    const ran: string[] = [];
    const ctx: EditorContext = {
      row,
      rows,
      mode: "base",
      packId: "base",
      baseId: "base",
      busy: false,
      editable: true,
      authoring: emptyAuthoring(),
      baseAuthoring: emptyAuthoring(),
      opened: openedAt(rows, emptyAuthoring()),
      settled: vi.fn(),
      save: vi.fn(async () => true),
      saveStored: vi.fn(async () => true),
      authoringOp: vi.fn(async () => true),
      run: vi.fn(async (where, job) => {
        ran.push(where);
        await job();
        return true;
      }),
      afterWrite: vi.fn(),
      notify: vi.fn(),
    };
    render(
      <TalkingAvatar
        ctx={ctx}
        character={base.characters[row.id] as NonNullable<SourceBasePack["characters"][string]>}
        library={{ assets: {}, characters: {} }}
        mood=""
        line=""
        onMood={() => {}}
        onLine={() => {}}
      />,
    );
    const button = screen.getAllByRole("button", { name: /^Render .* take of/ })[0] as HTMLElement;
    const final = screen.queryByLabelText("Render over a final take");
    if (final !== null) fireEvent.click(final);
    fireEvent.click(button);
    await waitFor(() =>
      expect(ctx.afterWrite).toHaveBeenCalledWith({ compile: { status: "off" } }),
    );
    expect(ran).toEqual(["render take"]);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
