// What ArtDesign remembers about one piece on this computer: marks on its takes, its board, its
// concept. Kept beside the added takes, never in the pack.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { errorText, GfError } from "../errors.ts";
import { digest } from "./pair.ts";

export type Piece = { pack: string; row: string };
export type Kind = "marks" | "boards" | "concepts" | "opinions";

/** The folder or file name a piece has in every store. */
export const pieceKey = ({ pack, row }: Piece): string => digest(JSON.stringify([pack, row]));

const pathOf = (root: string, kind: Kind, piece: Piece) =>
  join(root, kind, `${pieceKey(piece)}.json`);

/** What was kept, or null when nothing was. A damaged file is an error: it is never written over. */
export async function readPiece(root: string, kind: Kind, piece: Piece): Promise<unknown> {
  const path = pathOf(root, kind, piece);
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new GfError("GF_INTERNAL", `Cannot read ${path} (${errorText(error)}).`, {
      cause: error,
    });
  }
}

/** Write whole or not at all. The caller serializes a read and the write that follows it. */
export async function writePiece(
  root: string,
  kind: Kind,
  piece: Piece,
  value: unknown,
): Promise<void> {
  const path = pathOf(root, kind, piece);
  const temp = `${path}.${randomUUID()}`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
