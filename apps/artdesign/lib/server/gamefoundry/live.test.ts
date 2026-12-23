// The contract checked against a running GameFoundry (#1243). Off unless asked for:
//
//   GAMEFOUNDRY_LIVE=1 pnpm --dir apps/artdesign exec vitest run lib/server/gamefoundry/live.test.ts
//
// It only reads, and leaves out the two reads that make GameFoundry download or write something: a
// concept's export and an uncached catalog file. The library is private, so no title or path from it
// is printed. docs/gamefoundry-contract.md lists what each check stands for.
import { describe, expect, it } from "vitest";
import * as api from "./contract.ts";
import { CAPABILITIES, gamefoundryStatus } from "./health.ts";
import { getJson } from "./request.ts";

const asked = process.env.GAMEFOUNDRY_LIVE === "1";
const status = asked ? await gamefoundryStatus() : undefined;
if (asked && !status?.answering) {
  console.info("GameFoundry is not answering, so the live check is skipped. Start it to run this.");
}

describe.skipIf(!status?.answering)("a running GameFoundry", () => {
  it("is a version this contract was written for, with nothing unreadable", () => {
    expect(status?.version).toMatch(/^0\.2\.\d+$/);
    const states = CAPABILITIES.map((name) => [name, status?.capabilities[name].state]);
    expect(states).not.toContainEqual([expect.anything(), "unusable"]);
    console.info("Can do now:", Object.fromEntries(states));
  });

  it("finds pictures to show, with credits and a second page", async () => {
    const first = await api.searchArt({ kind: "image", q: "castle", limit: 20 });
    expect(first.total).toBeGreaterThan(20);
    expect(first.items).toHaveLength(20);
    expect(first.more).toBe(true);
    const shown = first.items.filter(
      (item) => item.previews.length > 0 || item.files.some((file) => file.here),
    );
    // Uncached results are only useful with a preview.
    expect(shown.length).toBeGreaterThan(first.items.length / 2);
    for (const { credit } of first.items) {
      expect(credit.licenses.length).toBeGreaterThan(0);
      if (credit.required) expect(credit.line === "").toBe(false);
    }
    const second = await api.searchArt({ kind: "image", q: "castle", limit: 20, offset: 20 });
    const seen = new Set(first.items.map((item) => item.id));
    expect(second.items.some((item) => seen.has(item.id))).toBe(false);
    const [one] = first.items;
    expect(await api.artItem(one?.id ?? -1)).toMatchObject({ id: one?.id, kind: one?.kind });
  });

  it("finds sounds", async () => {
    const found = await api.searchArt({ kind: "audio", q: "door", limit: 5 });
    expect(found.items.length).toBeGreaterThan(0);
    expect(found.items.every((item) => item.files.length > 0)).toBe(true);
  });

  it("opens the reference library: collections, search, text and a picture", async ({ skip }) => {
    if (status?.capabilities.references.state !== "ready") skip("the library is not ready");
    const collections = await api.referenceCollections();
    expect(collections.length).toBeGreaterThan(0);
    const [collection] = collections;
    const inside = await api.searchReferences({ collection: collection?.name, limit: 5 });
    expect(inside.total === collection?.count).toBe(true);
    expect(inside.items.every((item) => item.collection === collection?.name)).toBe(true);

    const [document] = (await api.searchReferences({ kind: "document", limit: 1 })).items;
    if (document) {
      const text = await api.referenceItem(document.id);
      expect(text.id).toBe(document.id);
      expect(text.length).toBeGreaterThan(0);
    }
    const [picture] = (await api.searchReferences({ kind: "image", limit: 1 })).items;
    if (picture) {
      const file = await api.referenceFile(picture.path);
      expect(file.type).toMatch(/^image\//);
      expect(file.bytes.byteLength).toBeGreaterThan(0);
    }
  });

  it("lists concepts, and opens one", async () => {
    const [newest] = await api.concepts();
    if (!newest) {
      console.info("No concept is stored, so opening one was not checked.");
      return;
    }
    const opened = await api.concept(newest.id);
    expect(opened.id).toBe(newest.id);
    expect(opened.turns).toHaveLength(newest.turns);
  });

  it("still lacks what docs/gamefoundry-contract.md calls missing", async () => {
    const described = (await getJson({}, ["openapi.json"])) as {
      paths: Record<string, unknown>;
      components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
    };
    const critique = Object.keys(described.components.schemas.CritiqueRequest?.properties ?? {});
    expect(critique).toEqual(expect.arrayContaining(["subject", "notes"]));
    // News, not a fault: the check still passes, and says which row to bring up to date.
    const extra = critique.filter((name) => name !== "subject" && name !== "notes");
    if (extra.length > 0) console.info(`Critique now also takes: ${extra.join(", ")}.`);
    const making = Object.keys(described.paths).filter((path) =>
      /generat|image|voice|speech|music|sfx/i.test(path),
    );
    if (making.length > 0) console.info(`New paths that may make media: ${making.join(", ")}.`);
  });
});
