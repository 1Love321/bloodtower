// Pictures that are one flat colour: files put there so a pack compiles, still waiting for art.
// The compiler takes any file with no status as final, so they read as finished. This looks at the
// pixels and marks the rows. It only reads: no pack, status or release rule changes.
import { readFile, stat } from "node:fs/promises";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { errorText } from "../errors.ts";
import { isObject } from "../objects.ts";
import type { Row } from "../rows.ts";
import { resolveInside, type Workspace } from "./packs.ts";

/** One flat colour compresses to a few KB at any size a pack uses; a painting does not. */
const LARGEST_FLAT = 64 * 1024;
/** Spread within a channel (0–255) that still reads as one colour, for lossy formats. */
const FLAT_SPREAD = 2;

type Look = "flat" | "art" | { unreadable: string };
export type Unreadable = { pack: string; key: string; file: string; message: string };

/** What each file looked like, until its time or size changes. */
const seen = new Map<string, { stamp: string; look: Look }>();

async function look(pack: { dir: string; id: string }, file: string): Promise<Look> {
  let path: string;
  let stamp: string;
  let size: number;
  try {
    path = await resolveInside(pack, file);
    const info = await stat(path);
    size = info.size;
    stamp = `${info.mtimeMs}:${size}`;
  } catch (error) {
    return { unreadable: errorText(error) };
  }
  const known = seen.get(path);
  if (known?.stamp === stamp) return known.look;
  let found: Look = "art";
  if (size <= LARGEST_FLAT) {
    try {
      const { channels } = await getSharp(undefined, undefined)(await readFile(path)).stats();
      // Every channel, alpha too: a white shape on a clear ground is a drawing.
      if (channels.every((channel) => channel.stdev < FLAT_SPREAD)) found = "flat";
    } catch (error) {
      found = { unreadable: errorText(error) };
    }
  }
  seen.set(path, { stamp, look: found });
  return found;
}

/** Assets a character's `anchor` slots name: masks, flat by design. */
function anchorsIn(value: unknown, found = new Set<string>()): Set<string> {
  if (!isObject(value)) return found;
  for (const [key, inner] of Object.entries(value)) {
    if (key === "anchor" && isObject(inner) && Array.isArray(inner.refs)) {
      for (const ref of inner.refs) if (typeof ref === "string") found.add(ref);
    } else anchorsIn(inner, found);
  }
  return found;
}

/** The workspace's rows with `standIn` set on flat pictures and on what shows them. */
export async function markStandIns(
  ws: Workspace,
): Promise<{ rows: Row[]; unreadable: Unreadable[] }> {
  const masks = new Set<string>();
  for (const row of ws.rows) if (row.section === "characters") anchorsIn(row.value, masks);
  const packs = new Map([ws.base, ws.active].map((pack) => [pack.id, pack]));
  const unreadable: Unreadable[] = [];
  const flat = new Set<string>();
  const pictures = ws.rows.filter(
    (row) =>
      row.section === "assets" &&
      !row.suppressed &&
      (row.detail === "image" || row.detail === "portrait") &&
      !row.id.startsWith("glow.") &&
      !masks.has(row.id),
  );
  await Promise.all(
    pictures.map(async (row) => {
      const pack = row.media && packs.get(row.media.pack);
      if (!row.media || !pack) return;
      const result = await look(pack, row.media.file);
      if (result === "flat") flat.add(row.key);
      else if (result !== "art") {
        const { file } = row.media;
        console.error(`[GF_MEDIA_READ] ${pack.id}/${file}: ${result.unreadable}`);
        unreadable.push({ pack: pack.id, key: row.key, file, message: result.unreadable });
      }
    }),
  );
  const files = new Set(
    ws.rows.flatMap((row) =>
      flat.has(row.key) && row.media ? [`${row.media.pack}/${row.media.file}`] : [],
    ),
  );
  const stands = (row: Row): boolean => {
    if (row.section === "assets") return flat.has(row.key);
    if (row.section === "characters")
      return row.media !== undefined && files.has(`${row.media.pack}/${row.media.file}`);
    return row.beat?.bound.some((bound) => bound.key !== undefined && flat.has(bound.key)) ?? false;
  };
  return {
    rows: ws.rows.map((row) => (stands(row) ? { ...row, standIn: true } : row)),
    unreadable: unreadable.sort((a, b) => a.key.localeCompare(b.key)),
  };
}
