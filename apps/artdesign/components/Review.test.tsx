// @vitest-environment jsdom
import { sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { basePackJson } from "../lib/fixtures.ts";
import { buildRows } from "../lib/rows.ts";
import { Release, Review } from "./Review.tsx";
import type { StudioContext } from "./studio-context.ts";

// jsdom lacks the dialog lifecycle. Keep the open attribute in sync for role queries.
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.open = true;
  },
  close(this: HTMLDialogElement) {
    this.open = false;
  },
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openOnly(id: string) {
  const key = `assets:${id}`;
  const rows = buildRows({ mode: "base", base: sourceBasePackSchema.parse(basePackJson()) });
  const ctx: StudioContext = {
    packId: "base",
    mode: "base",
    busy: false,
    ai: null,
    aiModel: "",
    revisions: { [key]: "reviewed" },
    rows: rows.filter((row) => row.key === key).map((row) => ({ ...row, status: "draft" })),
    run: async (_, job) =>
      job().then(
        () => true,
        () => false,
      ),
    afterWrite: vi.fn(),
    notify: vi.fn(),
  };
  const { container } = render(<Review initial={key} ctx={ctx} close={vi.fn()} />);
  const dialog = screen.getByRole("dialog");
  const approve = screen.getByRole("button", { name: "Approve to final" }) as HTMLButtonElement;
  return { dialog, approve, container };
}

for (const key of ["ArrowLeft", "ArrowRight"]) {
  it(`keeps the only audio draft ready on ${key}`, () => {
    const { dialog, approve, container } = openOnly("hall-voice");
    fireEvent.canPlay(container.querySelector("audio") as HTMLAudioElement);
    expect(approve.disabled).toBe(false);
    fireEvent.keyDown(dialog, { key });
    expect(approve.disabled).toBe(false);
  });

  it(`keeps the only draft's rejection visible on ${key}`, async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: { code: "GF_APPROVE_CONFIRM", message: "Take changed" } },
          { status: 403 },
        ),
      ),
    );
    const { dialog, approve } = openOnly("sage-mouth");
    fireEvent.load(screen.getByRole("img"));
    fireEvent.click(approve);
    expect((await screen.findByRole("alert")).textContent).toContain("GF_APPROVE_CONFIRM");
    fireEvent.keyDown(dialog, { key });
    expect(screen.getByRole("alert").textContent).toContain("GF_APPROVE_CONFIRM");
    expect(approve.disabled).toBe(true);
  });
}

it("lists a picture it could not read with its code, and opens it", () => {
  const open = vi.fn();
  render(
    <Release
      rows={[]}
      open={open}
      recheck={vi.fn()}
      snapshot={{
        sources: [],
        errors: [],
        checked: "2026-12-23T12:00:00.000Z",
        revisions: {},
        unreadable: [
          { pack: "base", key: "assets:bd.hill", file: "img/hill.png", message: "bad header" },
        ],
      }}
    />,
  );
  expect(screen.getByText("GF_MEDIA_READ").parentElement?.textContent).toContain("bad header");
  fireEvent.click(screen.getByRole("button", { name: "img/hill.png" }));
  expect(open).toHaveBeenCalledWith("base", "assets:bd.hill", false);
});
