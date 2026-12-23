// Issue #1248: what is pinned stays, and the reference library is for looking only.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { adopt } from "./adopt.ts";
import * as boards from "./board.ts";
import { addCandidate, addRecording, candidates } from "./candidates.ts";
import { addDraftAsset } from "./draft.ts";
import { referenceFile } from "./gamefoundry/contract.ts";
import type { Source } from "./gamefoundry/request.ts";
import { drawn, type Simulated, simulated } from "./gamefoundry/simulated.ts";
import { rememberLookOnly } from "./look-only.ts";
import { workRoot } from "./pair.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const piece = { pack: "ruined-keep", row: "assets:keep-bg" };
let packs: TestPacks;
let sim: Simulated;
let source: Source;
let root: string;
const stopped: Source = {
  url: "http://gamefoundry.test",
  fetch: async () => {
    throw new TypeError("fetch failed");
  },
};
const now = <T>(job: () => Promise<T>) => job();
const pin = (ref: boards.Ref, from = source) =>
  boards.pin(root, packs.config, piece, ref, false, now, from);
const find = (place: boards.Place, q = "", from = source) =>
  boards.search(packs.config, { place, q, offset: 0, sound: false }, from);

beforeEach(async () => {
  packs = makeTestPacks();
  vi.stubEnv("BLOODTOWER_HOME", packs.root);
  root = workRoot();
  packs.write("src/bloodtower-pack-ruined-keep/img/keep.png", await drawn(7));
  packs.write("src/bloodtower-pack-base/img/sage.png", await drawn(8, 512, 512));
  sim = simulated();
  source = {
    url: "http://gamefoundry.test",
    fetch: (input, init) => sim.handle(new Request(String(input), init)),
  };
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  packs.cleanup();
});

it("opens whole and still searches the packs with GameFoundry stopped", async () => {
  await pin({ from: "library", id: 1 });
  await pin({ from: "library", id: 2 });
  await pin({ from: "open", id: 1 });
  const pins = await pin({ from: "packs", ...piece });
  // The sources can go too: every pin has its own copy.
  rmSync(join(packs.storyDir, "img/keep.png"));
  expect(await boards.board(root, piece)).toEqual(pins);
  expect(pins.map(({ shows }) => shows)).toEqual(["picture", "words", "picture", "picture"]);
  expect(pins[1]?.words).toBe("The opening of library page 2.");
  for (const { id } of pins.filter((item) => item.type)) {
    const { bytes } = await boards.pinCopy(root, piece, id);
    const { width } = await getSharp(undefined, undefined)(bytes).metadata();
    expect(width).toBe(640);
  }
  const found = await find("packs", "", stopped);
  expect(found.items.length).toBeGreaterThan(0);
  expect(found.off).toBeUndefined();
  expect((await find("library", "", stopped)).off).toMatch("isn’t answering");
  expect((await find("open", "", stopped)).off).toMatch("isn’t answering");
});

it("says which results cannot be shown, and downloads nothing by searching", async () => {
  const library = await find("library");
  expect(library.items.map(({ shows }) => shows)).toEqual(["picture", "nothing", "words"]);
  expect(library.items[1]?.why).toMatch("cannot be shown");
  const open = await find("open");
  expect(open.items.map(({ shows }) => shows)).toEqual(["picture", "picture", "nothing"]);
  expect(open.items[2]?.why).toMatch("Not downloaded yet");
  expect(sim.asked.filter((line) => line.startsWith("POST"))).toEqual([]);
  await expect(pin({ from: "open", id: 3 })).rejects.toMatchObject({ code: "GF_MEDIA_MISSING" });
  expect(await boards.board(root, piece)).toEqual([]);
});

it("never lets a library picture become a take or enter a pack, however it comes back", async () => {
  const [kept] = await pin({ from: "library", id: 1 });
  await expect(boards.takeFromBoard(root, piece, kept?.id ?? "")).rejects.toMatchObject({
    code: "GF_LOOK_ONLY",
  });
  const { bytes: original } = await referenceFile("study-a/items/page-1.png", source);
  const { bytes: copy } = await boards.pinCopy(root, piece, kept?.id ?? "");
  const image = () => getSharp(undefined, undefined)(Buffer.from(original));
  const ways = {
    original: Buffer.from(original),
    "the board's copy": copy,
    "copied and pasted": await getSharp(undefined, undefined)(copy).png().toBuffer(),
    smaller: await image().resize(300).jpeg({ quality: 70 }).toBuffer(),
  };
  const before = readFileSync(join(packs.storyDir, "pack.json"));
  for (const [how, bytes] of Object.entries(ways)) {
    await expect(addCandidate(root, piece, "x.png", null, bytes), how).rejects.toMatchObject({
      code: "GF_LOOK_ONLY",
    });
    await expect(
      addDraftAsset(packs.config, piece.pack, {
        id: "new-pic",
        kind: "image",
        file: { name: "x.png", bytes },
      }),
      how,
    ).rejects.toMatchObject({ code: "GF_LOOK_ONLY" });
  }
  expect(await candidates(root, piece)).toEqual([]);
  expect(readFileSync(join(packs.storyDir, "pack.json"))).toEqual(before);
  // Only seen while searching, never pinned: refused as well.
  const seen = await drawn(55);
  await rememberLookOnly(root, "study-a/seen.png", seen);
  await expect(addCandidate(root, piece, "x.png", null, seen)).rejects.toThrow("looking only");
  // The author's own pictures are not mistaken for it.
  await addCandidate(root, piece, "mine.png", null, await drawn(9));
});

it("never lets a library sound become a take, though nobody played it before pinning", async () => {
  const line = { pack: piece.pack, row: "assets:gate-line" };
  const heard = (ref: boards.Ref) => boards.pin(root, packs.config, line, ref, true, now, source);
  const [kept] = await heard({ from: "library", id: 4 });
  expect(kept?.shows).toBe("sound");
  const { bytes } = await referenceFile("study-a/items/page-4.wav", source);
  const refused = () =>
    expect(addRecording(root, line, "x.wav", null, Buffer.from(bytes))).rejects.toMatchObject({
      code: "GF_LOOK_ONLY",
    });
  await refused();
  // Pinned by an earlier version, which did not remember it: the board's own copy is refused too.
  rmSync(join(root, "look-only"), { recursive: true });
  await boards.pinCopy(root, line, kept?.id ?? "");
  await refused();
  // Open art is the author's to use.
  const open = (await heard({ from: "open", id: 4 }))[1];
  const take = await boards.takeFromBoard(root, line, open?.id ?? "");
  expect(take).toMatchObject({ sound: "wav", credit: { licenses: ["CC-BY 3.0"] } });
});

it("shows pictures before words to someone painting", async () => {
  const path = join(packs.storyDir, "pack.json");
  const pack = JSON.parse(readFileSync(path, "utf8"));
  // Listed first, and only words.
  pack.assets = {
    "aa-line": { type: "atomic", kind: "voice", text: "Who goes there?" },
    ...pack.assets,
  };
  writeFileSync(path, JSON.stringify(pack));
  const shows = (await find("packs")).items.map((item) => item.shows);
  expect(shows).toContain("words");
  expect(shows.lastIndexOf("picture")).toBeLessThan(shows.indexOf("words"));
  expect(shows[0]).toBe("picture");
});

it("keeps open art's credit and licence through Use as draft", async () => {
  const [kept] = await pin({ from: "open", id: 2 });
  expect(sim.asked).toContain("POST /api/art/assets/2/cache");
  const take = await boards.takeFromBoard(root, piece, kept?.id ?? "");
  expect(take.credit).toMatchObject({
    line: '"Open piece 2" by A. Maker (CC-BY 3.0)',
    licenses: ["CC-BY 3.0"],
  });
  const read = () => JSON.parse(readFileSync(join(packs.storyDir, "pack.json"), "utf8"));
  await adopt(root, packs.config, piece, take.id, read().assets["keep-bg"], true);
  const { file } = read().assets["keep-bg"];
  const beside = JSON.parse(
    readFileSync(join(packs.storyDir, dirname(file), "source.json"), "utf8"),
  );
  expect(beside.candidate.credit).toEqual(take.credit);
});

it("pins once, removes the copy with the pin, and never writes over a board it cannot read", async () => {
  await pin({ from: "open", id: 1 });
  const [kept] = await pin({ from: "open", id: 1 });
  expect(await boards.board(root, piece)).toHaveLength(1);
  expect(await boards.unpin(root, piece, kept?.id ?? "")).toEqual([]);
  const folder = join(root, "board-files", readdirSync(join(root, "board-files"))[0] ?? "");
  expect(readdirSync(folder)).toEqual([]);
  const file = join(root, "boards", readdirSync(join(root, "boards"))[0] ?? "");
  writeFileSync(file, '{"pins":1}');
  await expect(pin({ from: "open", id: 1 })).rejects.toThrow("cannot be read");
  expect(readFileSync(file, "utf8")).toBe('{"pins":1}');
});
