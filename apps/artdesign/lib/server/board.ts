// What an author pins beside a piece (#1248): pictures and words from their packs, from the reference
// library and from open art. Each pin keeps its own copy, so a board opens whole with GameFoundry
// stopped or the source gone.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { errorText, GfError } from "../errors.ts";
import { findPieces, type Piece as Named, wallOf } from "../names.ts";
import { isObject } from "../objects.ts";
import { addCandidate, addRecording, type Candidate } from "./candidates.ts";
import type { Config } from "./config.ts";
import * as gamefoundry from "./gamefoundry/contract.ts";
import type { Source } from "./gamefoundry/request.ts";
import { rememberLookOnly } from "./look-only.ts";
import { readMedia } from "./media-file.ts";
import { listPacks, openWorkspace } from "./packs.ts";
import { type Piece, pieceKey, readPiece, writePiece } from "./piece-file.ts";
import { markStandIns } from "./stand-in.ts";

export const PLACES = ["packs", "library", "open"] as const;
export type Place = (typeof PLACES)[number];
export type Shows = "picture" | "sound" | "words" | "nothing";

/** Enough to find a thing again. The server reads the rest from the source itself. */
export type Ref =
  | { from: "packs"; pack: string; row: string }
  | { from: "library"; id: number }
  | { from: "open"; id: number };

export type Found = {
  ref: Ref;
  title: string;
  shows: Shows;
  /** Where the page gets the picture or sound to show here. */
  url?: string | undefined;
  words?: string | undefined;
  credit?: gamefoundry.Credit | undefined;
  /** Why it cannot be shown, when it cannot. */
  why?: string | undefined;
};

export type Pin = {
  id: string;
  ref: Ref;
  title: string;
  shows: Exclude<Shows, "nothing">;
  words?: string | undefined;
  /** The kept copy's type. Absent for words alone. */
  type?: string | undefined;
  credit?: gamefoundry.Credit | undefined;
  added: string;
};

export type Results = {
  items: Found[];
  /** Where the next page starts, when there is one. */
  next?: number | undefined;
  /** Why nothing could be asked: GameFoundry is stopped, or has no such part. */
  off?: string | undefined;
};

const PAGE = 20;
const WORDS_MAX = 1200;
const most = (words: string) =>
  words.length <= WORDS_MAX ? words : `${words.slice(0, WORDS_MAX).trimEnd()}…`;

// The board as kept.

const filesOf = (root: string, piece: Piece) => join(root, "board-files", pieceKey(piece));

const isPin = (value: unknown): value is Pin =>
  isObject(value) &&
  typeof value.id === "string" &&
  /^[a-f0-9-]{36}$/.test(value.id) &&
  typeof value.title === "string" &&
  isObject(value.ref) &&
  PLACES.includes(value.ref.from as Place);

export async function board(root: string, piece: Piece): Promise<Pin[]> {
  const kept = await readPiece(root, "boards", piece);
  if (kept === null) return [];
  if (!Array.isArray(kept) || !kept.every(isPin))
    throw new GfError("GF_INTERNAL", "This piece's board cannot be read. Nothing was changed.");
  return kept;
}

const sameRef = (a: Ref, b: Ref): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function unpin(root: string, piece: Piece, id: string): Promise<Pin[]> {
  const pins = await board(root, piece);
  const gone = pins.find((pin) => pin.id === id);
  if (!gone) return pins;
  const left = pins.filter((pin) => pin !== gone);
  await writePiece(root, "boards", piece, left);
  await rm(join(filesOf(root, piece), gone.id), { force: true });
  return left;
}

export async function pinCopy(
  root: string,
  piece: Piece,
  id: string,
): Promise<{ pin: Pin; bytes: Buffer }> {
  const pin = (await board(root, piece)).find((item) => item.id === id);
  if (!pin?.type) throw new GfError("GF_MEDIA_MISSING", "That is not on this piece's board.");
  try {
    const bytes = await readFile(join(filesOf(root, piece), pin.id));
    // Sounds pinned before pinning remembered them (#1268).
    if (pin.ref.from === "library" && pin.shows === "sound")
      await rememberLookOnly(root, pin.id, bytes);
    return { pin, bytes };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new GfError("GF_MEDIA_MISSING", "The board's own copy of this is gone. Pin it again.");
    throw error;
  }
}

// Finding things.

export async function search(
  config: Config,
  query: { place: Place; q: string; offset: number; sound: boolean },
  source: Source = {},
): Promise<Results> {
  if (query.place === "packs") return searchPacks(config, query);
  try {
    return query.place === "library"
      ? await searchLibrary(query, source)
      : await searchOpen(query, source);
  } catch (error) {
    if (!(error instanceof GfError && error.code === "GF_AI_OFFLINE")) throw error;
    // Expected while GameFoundry is stopped. The board and the packs go on without it.
    console.debug(`[board] ${error.message}`);
    return { items: [], off: "GameFoundry isn’t answering." };
  }
}

const mediaUrl = (pack: string, file: string) =>
  `/api/media?${new URLSearchParams({ pack, file, size: "small" })}`;

/** Every picture, sound and saved line in the author's packs, the open one's own first. */
async function searchPacks(
  config: Config,
  { q, offset, sound }: { q: string; offset: number; sound: boolean },
): Promise<Results> {
  const found: Found[] = [];
  const seen = new Set<string>();
  for (const summary of await listPacks(config)) {
    if (!summary.id) continue;
    let ws: Awaited<ReturnType<typeof openWorkspace>>;
    try {
      ws = await openWorkspace(config, summary.id);
    } catch (error) {
      // One bad pack must not hide the others. The wall already says it cannot be read.
      console.error(`[GF_PACK_READ] board search in ${summary.id}: ${errorText(error)}`);
      continue;
    }
    // A flat stand-in shows nothing to paint toward.
    ws = { ...ws, rows: (await markStandIns(ws)).rows };
    const groups = findPieces(
      wallOf({
        rows: ws.rows,
        pack: ws.active.raw,
        base: ws.base.raw,
        story: ws.mode === "story",
      }),
      q,
    );
    for (const piece of groups.flatMap((group) => group.pieces)) {
      const item = inPack(ws, piece, sound);
      // A story shows what it shares from base, which base has shown already.
      const key = item && JSON.stringify(item.url ?? item.words);
      if (!item || !key || seen.has(key)) continue;
      seen.add(key);
      found.push(item);
    }
  }
  // For a picture, what can be looked at comes before the lines that can only be read.
  found.sort((a, b) => Number(a.shows === "words") - Number(b.shows === "words"));
  return {
    items: found.slice(offset, offset + PAGE),
    next: found.length > offset + PAGE ? offset + PAGE : undefined,
  };
}

function inPack(
  ws: Awaited<ReturnType<typeof openWorkspace>>,
  piece: Named,
  sound: boolean,
): Found | null {
  const row = ws.rows.find((item) => item.key === piece.key);
  if (!row || row.suppressed || row.standIn) return null;
  const ref: Ref = { from: "packs", pack: ws.active.id, row: row.key };
  const { title, words } = piece;
  if (row.media?.type === "image" && !sound)
    return { ref, title, words, shows: "picture", url: mediaUrl(row.media.pack, row.media.file) };
  if (row.media?.type === "audio" && sound)
    return { ref, title, words, shows: "sound", url: mediaUrl(row.media.pack, row.media.file) };
  return words ? { ref, title, words, shows: "words" } : null;
}

const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
const SOUND = /\.(ogg|mp3|wav|m4a)$/i;

export const libraryUrl = (path: string) => `/api/board?${new URLSearchParams({ library: path })}`;

async function searchLibrary(
  { q, offset, sound }: { q: string; offset: number; sound: boolean },
  source: Source,
): Promise<Results> {
  // Pictures for a picture and sounds for a sound, then the few pages of text that fit best.
  const [page, ...others] = await Promise.all([
    gamefoundry.searchReferences(
      { q, offset, limit: PAGE, kind: sound ? "audio" : "image" },
      source,
    ),
    ...(offset > 0 ? [] : sound ? (["sfx", "document"] as const) : (["document"] as const)).map(
      (kind) =>
        gamefoundry.searchReferences({ q, limit: kind === "document" ? 6 : PAGE, kind }, source),
    ),
  ]);
  return {
    next: page.more ? offset + PAGE : undefined,
    items: [page, ...others]
      .flatMap(({ items }) => items)
      .map((item) => {
        const shared = { ref: { from: "library", id: item.id } as const, title: item.title };
        const words = item.summary || undefined;
        if (PICTURE.test(item.path))
          return { ...shared, words, shows: "picture", url: libraryUrl(item.path) };
        if (SOUND.test(item.path))
          return { ...shared, words, shows: "sound", url: libraryUrl(item.path) };
        if (item.kind === "document" || item.kind === "table")
          return { ...shared, words: words ?? "Pin it to read how it starts.", shows: "words" };
        return {
          ...shared,
          words,
          shows: "nothing",
          why: "This kind of file cannot be shown here.",
        };
      }),
  };
}

async function searchOpen(
  { q, offset, sound }: { q: string; offset: number; sound: boolean },
  source: Source,
): Promise<Results> {
  const page = await gamefoundry.searchArt(
    { q, offset, limit: PAGE, kind: sound ? "audio" : "image" },
    source,
  );
  return {
    next: page.more ? offset + PAGE : undefined,
    items: page.items.map((item): Found => {
      const shared = {
        ref: { from: "open", id: item.id } as const,
        title: item.title,
        credit: item.credit,
      };
      const file = usable(item, sound);
      if (file?.here)
        return {
          ...shared,
          shows: sound ? "sound" : "picture",
          url: `/api/board?${new URLSearchParams({ open: String(item.id), file: file.name })}`,
        };
      const preview = sound ? undefined : item.previews.find((link) => PICTURE.test(link));
      if (preview) return { ...shared, shows: "picture", url: preview };
      return {
        ...shared,
        shows: "nothing",
        why: file
          ? "Not downloaded yet, so there is nothing to show. Pinning it downloads it."
          : "It has no file that can be shown here.",
      };
    }),
  };
}

const usable = (item: gamefoundry.Art, sound: boolean): gamefoundry.ArtFile | undefined => {
  const files = item.files.filter((file) =>
    (sound ? SOUND : /\.(png|jpe?g|webp)$/i).test(file.name),
  );
  return files.find((file) => file.here) ?? files[0];
};

// Pinning.

/** A picture small enough to keep many of, and large enough to study. */
async function studyCopy(bytes: Uint8Array): Promise<Copy> {
  const image = getSharp(undefined, undefined)(Buffer.from(bytes), {
    limitInputPixels: 64_000_000,
  });
  const out = await image
    .autoOrient()
    .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 86 })
    .toBuffer()
    .catch((error: unknown) => {
      throw new GfError(
        "GF_MEDIA_DAMAGED",
        "That picture cannot be opened, so it was not pinned.",
        {
          cause: error,
        },
      );
    });
  return { bytes: out, type: "image/webp" };
}

type Copy = { bytes: Uint8Array; type: string };
type Made = Omit<Pin, "id" | "added" | "type" | "ref"> & { copy?: Copy };

const typeOf = (name: string) =>
  ({ ogg: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4" })[
    name.split(".").pop()?.toLowerCase() ?? ""
  ] ?? "application/octet-stream";

async function make(root: string, config: Config, ref: Ref, sound: boolean, source: Source) {
  if (ref.from === "packs") {
    const ws = await openWorkspace(config, ref.pack);
    const piece = wallOf({
      rows: ws.rows,
      pack: ws.active.raw,
      base: ws.base.raw,
      story: ws.mode === "story",
    })
      .flatMap((group) => group.pieces)
      .find((item) => item.key === ref.row);
    const row = ws.rows.find((item) => item.key === ref.row);
    if (!piece || !row) throw new GfError("GF_ROW_UNKNOWN", "That piece is no longer in the pack.");
    const { title } = piece;
    const words = piece.words && most(piece.words);
    if (!row.media) {
      if (!words) throw new GfError("GF_MEDIA_MISSING", "There is nothing to pin yet.");
      return { title, words, shows: "words" } satisfies Made;
    }
    const bytes = await readMedia(config, row.media.pack, row.media.file);
    return row.media.type === "image"
      ? ({ title, words, shows: "picture", copy: await studyCopy(bytes) } satisfies Made)
      : ({
          title,
          words,
          shows: "sound",
          copy: { bytes, type: typeOf(row.media.file) },
        } satisfies Made);
  }
  if (ref.from === "library") {
    const item = await gamefoundry.referenceItem(ref.id, 0, source);
    const { title } = item;
    if (PICTURE.test(item.path)) {
      const { bytes } = await gamefoundry.referenceFile(item.path, source);
      await rememberLookOnly(root, item.path, bytes);
      return { title, shows: "picture", copy: await studyCopy(bytes) } satisfies Made;
    }
    if (SOUND.test(item.path)) {
      const copy = await gamefoundry.referenceFile(item.path, source);
      await rememberLookOnly(root, item.path, copy.bytes);
      return { title, shows: "sound", copy } satisfies Made;
    }
    const words = item.text.trim() || item.summary;
    if (!words) throw new GfError("GF_MEDIA_MISSING", "There is nothing in it to show here.");
    return { title, words: most(words), shows: "words" } satisfies Made;
  }
  let item = await gamefoundry.artItem(ref.id, source);
  let file = usable(item, sound);
  if (file && !file.here) {
    item = await gamefoundry.downloadArt(ref.id, source);
    file = usable(item, sound);
  }
  if (!file?.here)
    throw new GfError(
      "GF_MEDIA_MISSING",
      `GameFoundry could not download “${item.title}”, so it was not pinned.`,
    );
  // The file itself, not a study copy: this one may become a take.
  const copy = await gamefoundry.artFile(ref.id, file.name, source);
  return {
    title: item.title,
    credit: item.credit,
    shows: sound ? "sound" : "picture",
    copy,
  } satisfies Made;
}

/** Pin one thing with its own copy. The slow reading is done before `serial` holds up other writes. */
export async function pin(
  root: string,
  config: Config,
  piece: Piece,
  ref: Ref,
  sound: boolean,
  serial: <T>(job: () => Promise<T>) => Promise<T>,
  source: Source = {},
): Promise<Pin[]> {
  if ((await board(root, piece)).some((item) => sameRef(item.ref, ref))) return board(root, piece);
  const { copy, ...made }: Made = await make(root, config, ref, sound, source);
  const item: Pin = {
    ...made,
    id: randomUUID(),
    ref,
    ...(copy ? { type: copy.type } : {}),
    added: new Date().toISOString(),
  };
  return serial(async () => {
    const pins = await board(root, piece);
    if (pins.some((kept) => sameRef(kept.ref, ref))) return pins;
    const path = join(filesOf(root, piece), item.id);
    if (copy) {
      await mkdir(filesOf(root, piece), { recursive: true, mode: 0o700 });
      await writeFile(`${path}.new`, copy.bytes, { mode: 0o600 });
      await rename(`${path}.new`, path);
    }
    const next = [...pins, item];
    try {
      await writePiece(root, "boards", piece, next);
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
    return next;
  });
}

/** Open art on the board becomes a take, with its credit. Nothing else on a board can. */
export async function takeFromBoard(root: string, piece: Piece, id: string): Promise<Candidate> {
  const { pin: item, bytes } = await pinCopy(root, piece, id);
  if (item.ref.from === "library")
    throw new GfError(
      "GF_LOOK_ONLY",
      "This is from your reference library, which is for looking only.",
    );
  if (item.ref.from !== "open" || !item.credit || !["picture", "sound"].includes(item.shows))
    throw new GfError("GF_NOT_EDITABLE", "Only open art can be added as a take.");
  const name = item.title.replace(/[\\/\0]/g, " ").trim() || "Open art";
  return item.shows === "sound"
    ? addRecording(root, piece, name, null, bytes, null, item.credit)
    : addCandidate(root, piece, name, null, bytes, null, undefined, item.credit);
}
