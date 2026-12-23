// @vitest-environment jsdom
// Issue #1239, from the editor's side: a save says what its edit started from, even when the page
// reloaded the pack underneath, and discarding really does load the newer version.
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Authoring, emptyAuthoring } from "../lib/authoring.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { buildRows } from "../lib/rows.ts";
import { Foundry } from "./Foundry.tsx";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const HALL = "bd.hall";
const chain = (ambient: string) => ({ type: "chain", steps: [{ ref: HALL }], ambient });
const packRows = (ambient = "wind") => {
  const json = basePackJson();
  const bed = { type: "atomic", kind: "ambient", file: "a.ogg" };
  return buildRows({
    mode: "base",
    base: sourceBasePackSchema.parse({
      ...json,
      assets: {
        ...json.assets,
        [HALL]: { type: "atomic", kind: "image", file: "hall.png" },
        wind: bed,
        rain: bed,
        fire: bed,
        "seq.hall": chain(ambient),
      },
    }) as SourceBasePack,
  });
};

type Sent = { url: string; body: Record<string, unknown> };
let sent: Sent[];
/** Answers for the writes to come; every other call is answered as a stopped service. */
let replies: (() => Response)[];
const ok = () => Response.json({ ok: true, compile: { status: "off" } });
const refused = (stored: unknown) => () =>
  Response.json(
    { error: { code: "GF_EDIT_CONFLICT", message: "changed", conflict: { fields: [], stored } } },
    { status: 409 },
  );

beforeEach(() => {
  sent = [];
  replies = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/workbench") return Response.json([]);
      if (url !== "/api/entry" && url !== "/api/authoring") {
        return Response.json({ available: false, url: "x", reason: "off" });
      }
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return (replies.shift() ?? ok)();
    }),
  );
});
afterEach(() => {
  cleanup();
  // The place is kept in the address.
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const page = (rows = packRows(), artDirection = "old") => {
  const authoring: Authoring = { ...emptyAuthoring(), artDirection };
  return (
    <Foundry
      packs={[{ id: "base", kind: "base", name: "Base", dir: "/packs/base", error: null }]}
      mode="base"
      packId="base"
      packName="Base"
      baseId="base"
      wall={[]}
      listed
      rows={rows}
      packsDir="/packs/out"
      initialRow={`assets:${HALL}`}
      detailed
      authoring={authoring}
      baseAuthoring={emptyAuthoring()}
      autoCompile={false}
      rendererSet={false}
    />
  );
};

/** The page as the router keeps it: a refresh brings `next`, or nothing when it fails. */
function Live({ next }: { next: () => ReturnType<typeof page> | undefined }) {
  const [shown, setShown] = useState(() => page());
  router.refresh.mockImplementation(() => {
    const found = next();
    if (found) setShown(found);
  });
  return shown;
}

const click = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const DISCARD = "Discard my changes and load the newer version";
const bed = () => screen.getByLabelText("Ambient bed of seq.hall") as HTMLSelectElement;
const pickBed = (value: string) => fireEvent.change(bed(), { target: { value } });
const art = () => screen.getByLabelText(/^Art direction/) as HTMLTextAreaElement;
const typeArt = (value: string) => fireEvent.change(art(), { target: { value } });

it("says what the edit started from, not what the page shows by now", async () => {
  const { rerender } = render(page());
  pickBed("rain");
  rerender(page(packRows("fire")));
  expect(bed().value).toBe("rain");
  await click("Save");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.body).toMatchObject({
    row: "assets:seq.hall",
    value: chain("rain"),
    opened: chain("wind"),
  });
});

it("drops the edit of a related piece when the author discards it", async () => {
  replies = [refused(chain("fire"))];
  render(<Live next={() => page(packRows("fire"))} />);
  pickBed("rain");
  await click("Save");
  await click(DISCARD);
  await waitFor(() => expect(bed().value).toBe("fire"));
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

  pickBed("wind");
  await click("Save");
  expect(sent[1]?.body).toMatchObject({ value: chain("wind"), opened: chain("fire") });
  expect(sent[1]?.body).not.toHaveProperty("over");
});

it("treats the art direction the same way, and leaves the open editor's edits alone", async () => {
  replies = [refused("theirs")];
  let theirs = "theirs";
  render(<Live next={() => page(packRows(), theirs)} />);
  pickBed("rain");
  await click(/^Missing/);
  typeArt("mine");
  await click("Save art direction");
  expect(sent[0]?.body).toMatchObject({ op: "art", text: "mine", opened: "old" });
  await click(DISCARD);
  await waitFor(() => expect(art().value).toBe("theirs"));
  expect(bed().value).toBe("rain");

  typeArt("mine again");
  theirs = "theirs, later";
  await act(async () => router.refresh());
  expect(art().value).toBe("mine again");
  await click("Save art direction");
  expect(sent[1]?.body).toMatchObject({ text: "mine again", opened: "theirs" });
});

it("keeps mine only for the edit the author chose it for", async () => {
  replies = [refused(chain("fire"))];
  render(page());
  pickBed("rain");
  await click("Save");
  await click("Keep mine");
  // Thinking better of it, the author discards the edit and later makes another.
  await click("Discard");
  pickBed("fire");
  await click("Save");
  expect(sent[1]?.body).not.toHaveProperty("over");
});

it("sends the version the author chose to replace, once", async () => {
  replies = [refused(chain("fire"))];
  render(page());
  pickBed("rain");
  await click("Save");
  await click("Keep mine");
  await click("Save");
  expect(sent[1]?.body).toMatchObject({ opened: chain("wind"), over: chain("fire") });
  // The page has not reloaded yet. The next edit starts from the author's own words.
  pickBed("fire");
  await click("Save");
  expect(sent[2]?.body).toMatchObject({ opened: chain("rain"), value: chain("fire") });
  expect(sent[2]?.body).not.toHaveProperty("over");
});

it("takes the refusal away with the edit it was about", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  replies = [refused(chain("fire"))];
  render(page());
  pickBed("rain");
  await click("Save");
  expect(screen.getByRole("button", { name: DISCARD })).toBeTruthy();
  // Leaving drops the edit. A choice about it must not reach the next piece.
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  await act(async () => {
    fireEvent.click(screen.getByText("hall-voice", { selector: "td .mono" }));
  });
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(screen.getByRole("complementary", { name: "Editor: hall-voice" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: DISCARD })).toBeNull();
});

it("keeps the edit when the newer version does not arrive, and at the next reload", async () => {
  replies = [refused(chain("fire"))];
  let next: ReturnType<typeof page> | undefined;
  render(<Live next={() => next} />);
  pickBed("rain");
  await click("Save");
  await click(DISCARD);
  expect(bed().value).toBe("rain");
  next = page(packRows("fire"));
  await act(async () => router.refresh());
  expect(bed().value).toBe("rain");
});

it("shows the whole newer version when all of it changed", async () => {
  replies = [
    () =>
      Response.json(
        {
          error: {
            code: "GF_EDIT_CONFLICT",
            message: "changed",
            conflict: { fields: ["entry"], stored: { op: "replace", value: chain("fire") } },
          },
        },
        { status: 409 },
      ),
  ];
  const { container } = render(page());
  pickBed("rain");
  await click("Save");
  expect(container.querySelector(".newer")?.textContent).toContain('"ambient": "fire"');
});
