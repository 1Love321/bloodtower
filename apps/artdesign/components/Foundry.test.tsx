// @vitest-environment jsdom
// The workspace shell (issues #1046, #1244): the wall, the list with its game buckets, an open piece
// with its stage and inspector, and the Studio drawer behind Missing (N).
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense, startTransition, use, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyAuthoring } from "../lib/authoring.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { wallOf } from "../lib/names.ts";
import { buildRows } from "../lib/rows.ts";
import { Foundry } from "./Foundry.tsx";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const pack = basePackJson();
const base = sourceBasePackSchema.parse({
  ...pack,
  assets: {
    ...pack.assets,
    "por.sage": { type: "atomic", kind: "portrait" },
    "foe.troll": { type: "atomic", kind: "image", file: "img/troll.png" },
    "item.signet": { type: "atomic", kind: "image", file: "img/signet.png" },
  },
}) as SourceBasePack;
const rows = buildRows({ mode: "base", base });

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ available: false, url: "x", reason: "off" })),
  );
});
afterEach(() => {
  cleanup();
  // The place is kept in the address.
  history.replaceState(null, "", "/");
  router.refresh.mockReset();
  vi.unstubAllGlobals();
});

const foundry = ({
  initialRow = null as string | null,
  packId = "base",
  packRows = rows,
  listed = true,
} = {}) => (
  <Foundry
    packs={[{ id: "base", kind: "base", name: "Base", dir: "/packs/base", error: null }]}
    mode="base"
    packId={packId}
    packName="Base"
    baseId="base"
    wall={wallOf({ rows: packRows, pack: base, base, story: false })}
    listed={listed}
    rows={packRows}
    packsDir="/packs/out"
    initialRow={initialRow}
    detailed
    authoring={emptyAuthoring()}
    baseAuthoring={emptyAuthoring()}
    autoCompile
    rendererSet={false}
  />
);
const shell = (initialRow: string | null = null) => render(foundry({ initialRow }));

const views = () => within(screen.getByRole("tablist", { name: "Views" }));
const selectedView = () => views().getByRole("tab", { selected: true }).getAttribute("aria-label");

describe("Foundry shell", () => {
  it("lists the game buckets in order, then All Assets", () => {
    shell();
    expect(
      views()
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label")),
    ).toEqual([
      "Beats & Scenes",
      "Characters & NPCs",
      "Foes & Bosses",
      "Locations",
      "Items & Relics",
      "Audio & Tower",
      "All Assets",
    ]);
    expect(selectedView()).toBe("All Assets");
  });

  it("shows a bucket's items in the sidebar list", () => {
    shell();
    fireEvent.click(views().getByRole("tab", { name: "Items & Relics" }));
    const list = screen.getByRole("table", { name: "Items & Relics" });
    expect(within(list).getByText("item.signet")).toBeTruthy();
    expect(within(list).queryByText("foe.troll")).toBeNull();
    expect(screen.queryByRole("table", { name: "Beats" })).toBeNull();
  });

  it("lists scenes and quests under the beats", () => {
    shell();
    fireEvent.click(views().getByRole("tab", { name: "Beats & Scenes" }));
    expect(screen.getByRole("table", { name: "Beats" })).toBeTruthy();
    const scenes = screen.getByRole("table", { name: "Quests & scenes" });
    expect(within(scenes).getByText("q-tomb")).toBeTruthy();
  });

  it("opens the row in the URL, with its editor and stage", () => {
    shell("assets:foe.troll");
    expect(screen.getByRole("complementary", { name: "Editor: foe.troll" })).toBeTruthy();
    const stage = screen.getByRole("main", { name: "Center Stage" });
    expect(within(stage).getByRole("heading", { name: "foe.troll" })).toBeTruthy();
  });

  it("keeps the list as it was left while a piece is open", () => {
    shell();
    fireEvent.click(views().getByRole("tab", { name: "Foes & Bosses" }));
    fireEvent.click(within(screen.getByRole("table")).getByText("foe.troll"));
    expect(screen.queryByRole("tablist", { name: "Views" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(selectedView()).toBe("Foes & Bosses");
  });

  it("opens a piece on the easel, with its editor one step behind it", () => {
    shell();
    fireEvent.click(within(screen.getByRole("table")).getByText("foe.troll"));
    const easel = within(screen.getByRole("main", { name: "Easel" }));
    expect(easel.getByRole("heading", { name: "Troll" })).toBeTruthy();
    expect(screen.queryByRole("complementary")).toBeNull();
    fireEvent.click(easel.getByRole("button", { name: "Details" }));
    expect(screen.getByRole("complementary", { name: "Editor: foe.troll" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close editor" }));
    expect(screen.getByRole("main", { name: "Easel" })).toBeTruthy();
  });

  it("opens on the wall, with the release check in the list behind its menu", () => {
    render(foundry({ listed: false }));
    expect(screen.getByRole("main", { name: "Wall" })).toBeTruthy();
    fireEvent.click(screen.getByText("More"));
    fireEvent.click(screen.getByRole("button", { name: "All pieces as a list" }));
    expect(screen.getByRole("region", { name: "Release" }).textContent).toMatch(/Release check/);
    fireEvent.click(screen.getByRole("button", { name: "‹ Wall" }));
    expect(screen.getByRole("main", { name: "Wall" })).toBeTruthy();
  });

  it("says what the pack is missing and opens the Studio drawer from it", async () => {
    shell();
    expect(screen.queryByRole("dialog", { name: "Studio" })).toBeNull();
    const missing = screen.getByRole("button", { name: /^Missing \(\d+\)$/ });
    // guard (no portrait), por.sage, gate-sfx, the empty pool and the quest with no scene.
    expect(missing.textContent).toBe("Missing (5)");
    fireEvent.click(missing);
    const drawer = within(screen.getByRole("dialog", { name: "Studio" }));
    expect(drawer.getByRole("button", { name: "Needs" })).toBeTruthy();
    expect(drawer.getByRole("button", { name: "Render" })).toBeTruthy();
    expect(drawer.getByText("Art direction (feeds prompt drafts)")).toBeTruthy();
    expect(drawer.getByText("Drop in")).toBeTruthy();
    fireEvent.click(drawer.getByRole("button", { name: "Close Studio" }));
    expect(screen.queryByRole("dialog", { name: "Studio" })).toBeNull();
  });

  it("closes the drawer on Escape and gives focus back to Missing", async () => {
    shell();
    const missing = screen.getByRole("button", { name: /^Missing/ });
    fireEvent.click(missing);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Studio" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Studio" })).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(missing));
  });

  it("shows quiet Gamefoundry and compile status in the top bar", async () => {
    shell();
    const bar = within(screen.getByRole("banner"));
    fireEvent.click(bar.getByText("Gamefoundry: Connect"));
    expect(await bar.findByText("Gamefoundry: off")).toBeTruthy();
    expect(bar.getByText("Compile on save: on")).toBeTruthy();
  });
});

const report = { ok: true, packId: "base", errors: [], warnings: [], copied: 0, removed: 0 };
const notBuilt = { error: { code: "GF_COMPILE", message: "no compiler" } };

/** Answer each API path; the AI helper is off unless a test says otherwise. */
const api = (routes: Record<string, () => Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      (routes[url] ?? (() => Response.json({ available: false, url: "x", reason: "off" })))(),
    ),
  );

const pill = () =>
  within(screen.getByRole("banner")).getByText(/^(Compile(:| on save)|Preview updated)/)
    .textContent;
const clickCompile = () => fireEvent.click(screen.getByRole("button", { name: "Compile" }));
const compiled = () => vi.waitFor(() => expect(pill()).toBe("Preview updated"));

describe("Foundry compile status", () => {
  it("drops the last pack's result when the pack changes", async () => {
    api({ "/api/compile": () => Response.json(report) });
    const { rerender } = shell();
    clickCompile();
    await compiled();
    rerender(foundry({ packId: "other" }));
    expect(pill()).toBe("Compile on save: on");
    expect(screen.queryByRole("region", { name: "Compile report" })).toBeNull();
  });

  it("says a Compile that could not run did not, not what the one before did", async () => {
    let calls = 0;
    api({
      "/api/compile": () =>
        calls++ === 0 ? Response.json(report) : Response.json(notBuilt, { status: 500 }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    shell();
    clickCompile();
    await compiled();
    clickCompile();
    await vi.waitFor(() => expect(pill()).toBe("Compile: did not run (GF_COMPILE)"));
    expect(screen.queryByRole("region", { name: "Compile report" })).toBeNull();
  });

  it("drops the old report when the compile on save cannot run", async () => {
    api({
      "/api/compile": () => Response.json(report),
      "/api/authoring": () =>
        Response.json({ ok: true, compile: { status: "error", ...notBuilt } }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    shell();
    clickCompile();
    await compiled();
    fireEvent.click(screen.getByRole("button", { name: /^Missing/ }));
    fireEvent.change(screen.getByLabelText("Art direction (feeds prompt drafts)"), {
      target: { value: "ink" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save art direction" }));
    await vi.waitFor(() => expect(pill()).toBe("Compile: did not run (GF_COMPILE)"));
    expect(screen.queryByRole("region", { name: "Compile report" })).toBeNull();
  });
});

it("resumes only existing rows from this pack without contacting Gamefoundry", async () => {
  localStorage.setItem("artdesign.resume.base", "assets:foe.troll");
  const { rerender } = render(foundry({ listed: false }));
  expect(await screen.findByRole("button", { name: /Resume · Troll/ })).toBeTruthy();
  localStorage.setItem("artdesign.resume.other", "assets:removed");
  rerender(foundry({ packId: "other", listed: false }));
  expect(screen.queryByText(/Resume ·/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  localStorage.clear();
});

let deliver: (next: typeof rows) => void;

/** The page as Next serves it: `router.refresh()` keeps the old rows up until the new ones arrive. */
function Page({ initialRow }: { initialRow: string }) {
  const [source, setSource] = useState<Promise<typeof rows> | null>(null);
  router.refresh.mockImplementation(() => {
    const next = new Promise<typeof rows>((resolve) => {
      deliver = resolve;
    });
    startTransition(() => setSource(next));
  });
  return foundry({ initialRow, packRows: source === null ? rows : use(source) });
}

it("stays busy after a save until the saved rows arrive, so leaving asks nothing", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ ok: true, compile: { status: "off" } })),
  );
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  render(
    <Suspense>
      <Page initialRow="characters:sage" />
    </Suspense>,
  );
  const leave = () => fireEvent.click(screen.getByRole("button", { name: "‹ Wall" }));
  fireEvent.change(screen.getByLabelText("race"), { target: { value: "elf" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
  expect(router.refresh).toHaveBeenCalledTimes(1);

  // The write is done, but the page still shows the rows from before it.
  leave();
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Working…" })).toBeTruthy();

  const sage = { ...base.characters.sage, profile: { race: "elf" } };
  const saved = sourceBasePackSchema.parse({
    ...base,
    characters: { ...base.characters, sage },
  }) as SourceBasePack;
  await act(async () => deliver(buildRows({ mode: "base", base: saved })));
  expect(screen.getByRole("button", { name: "Compile" })).toBeTruthy();
  leave();
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.queryByRole("complementary", { name: "Editor: sage" })).toBeNull();
});
