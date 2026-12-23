// @vitest-environment jsdom
// The wall (issue #1244): every piece once, under plain names, found by eye, by search and by keyboard.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { WallGroup } from "../lib/names.ts";
import type { Row } from "../lib/rows.ts";
import { Wall } from "./Wall.tsx";

const row = (id: string, more: Partial<Row> = {}): Row =>
  ({
    key: `assets:${id}`,
    id,
    section: "assets",
    name: id,
    kind: "atomic",
    detail: "image",
    status: "final",
    origin: "base",
    variants: 1,
    value: {},
    media: { type: "image", pack: "base", file: `${id}.png` },
    readOnly: false,
    suppressed: false,
    ...more,
  }) as Row;

const rows = [
  row("painting.cover"),
  row("bd.end", { standIn: true, status: "draft" }),
  row("item.ring", { status: "draft" }),
  row("glow.end", { detail: "sfx", media: undefined }),
];
const piece = (at: number, title: string, words?: string) => ({
  key: rows[at]?.key ?? "",
  title,
  look: "picture" as const,
  words,
});
const groups: WallGroup[] = [
  { title: "Opening", pieces: [piece(0, "Cover")] },
  { title: "Chapter 1", pieces: [piece(1, "Egan's End", "Dusk over the well"), piece(2, "Ring")] },
  { title: "Moments and parts", folded: true, pieces: [piece(3, "End glow")] },
];

beforeAll(() => {
  // jsdom lays nothing out: every tile counts as shown.
  Element.prototype.checkVisibility = () => true;
});
afterEach(cleanup);

const wall = (recent: string | null = null) => {
  const onOpen = vi.fn();
  render(
    <Wall
      title="Base"
      tools={null}
      rows={rows}
      groups={groups}
      recent={recent}
      onOpen={onOpen}
      onList={() => {}}
      drafts={[]}
      onReview={() => {}}
    />,
  );
  return onOpen;
};
const tile = (name: RegExp) => screen.getByRole("button", { name });

it("leads with the piece that needs art, and with the last one while it still needs work", () => {
  const onOpen = wall();
  fireEvent.click(tile(/^Next · Egan's End/));
  expect(onOpen).toHaveBeenCalledWith("assets:bd.end");
  cleanup();
  wall("assets:item.ring");
  expect(tile(/^Resume · Ring/)).toBeTruthy();
});

it("offers the last piece again when it needs nothing more", () => {
  wall("assets:painting.cover");
  expect(tile(/^Next · Egan's End/)).toBeTruthy();
  expect(tile(/^Resume · Cover/)).toBeTruthy();
});

it("shows no id, and marks only what needs its author", () => {
  wall();
  const text = document.body.textContent ?? "";
  for (const { id } of rows) expect(text).not.toContain(id);
  expect(document.querySelectorAll('.tile[data-need="art"]')).toHaveLength(1);
  expect(document.querySelectorAll('.tile[data-need="draft"]')).toHaveLength(1);
});

it("finds a piece by its words, its id, and inside a folded group", () => {
  wall();
  const find = screen.getByRole("searchbox", { name: "Find a piece" });
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).toBe(find);
  const found = () => [...document.querySelectorAll(".tile")].map((el) => el.textContent);
  fireEvent.change(find, { target: { value: "dusk well" } });
  expect(found()).toEqual(["Egan's EndNeeds art"]);
  fireEvent.change(find, { target: { value: "glow.end" } });
  expect(found()).toEqual(["End glow"]);
  expect(document.querySelector("details")).toBeNull();
  fireEvent.change(find, { target: { value: "dragon" } });
  expect(screen.getByRole("status").textContent).toBe("No piece has those words.");
  fireEvent.keyDown(find, { key: "Escape" });
  expect(found()).toHaveLength(4);
});

it("filters to what needs art", () => {
  wall();
  fireEvent.click(tile(/^Needs art · 1/));
  expect(document.querySelectorAll(".tile")).toHaveLength(1);
});

it("walks from tile to tile with the arrow keys", () => {
  wall();
  const cover = within(screen.getByRole("region", { name: "Opening" })).getByRole("button");
  cover.focus();
  fireEvent.keyDown(cover, { key: "ArrowRight" });
  expect(document.activeElement?.textContent).toContain("Egan's End");
  fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(cover);
});
