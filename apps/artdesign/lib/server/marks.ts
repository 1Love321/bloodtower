// A favourite and a note on a take (#1246). They stay on this computer and never touch the pack.
import { GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import { type Piece, readPiece, writePiece } from "./piece-file.ts";

export type Mark = { favourite?: true; note?: string };
export type Marks = Record<string, Mark>;

const NOTE_MAX = 4000;

const markOf = (value: unknown): Mark => {
  if (!isObject(value)) return {};
  return {
    ...(value.favourite === true ? { favourite: true as const } : {}),
    ...(typeof value.note === "string" && value.note !== "" ? { note: value.note } : {}),
  };
};

export async function marks(root: string, piece: Piece): Promise<Marks> {
  const kept = await readPiece(root, "marks", piece);
  if (!isObject(kept)) return {};
  return Object.fromEntries(Object.entries(kept).map(([take, mark]) => [take, markOf(mark)]));
}

/** Change one take's mark. A field left out stays as it was. Resolves to every mark of the piece. */
export async function setMark(
  root: string,
  piece: Piece,
  take: string,
  change: { favourite?: unknown; note?: unknown },
): Promise<Marks> {
  if (take === "__proto__" || take.length > 1000)
    throw new GfError("GF_BAD_REQUEST", "that is not a take.");
  if (typeof change.note === "string" && change.note.length > NOTE_MAX)
    throw new GfError("GF_BAD_REQUEST", `Keep a note under ${NOTE_MAX} characters.`);
  const all = await marks(root, piece);
  const next = markOf({ ...all[take], ...change });
  const { [take]: _, ...rest } = all;
  const result = Object.keys(next).length > 0 ? { ...rest, [take]: next } : rest;
  await writePiece(root, "marks", piece, result);
  return result;
}
