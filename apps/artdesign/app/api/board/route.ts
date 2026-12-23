import { GfError } from "../../../lib/errors.ts";
import {
  board,
  PLACES,
  type Place,
  pin,
  pinCopy,
  type Ref,
  search,
  takeFromBoard,
  unpin,
} from "../../../lib/server/board.ts";
import { artFile, referenceFile } from "../../../lib/server/gamefoundry/contract.ts";
import { errorResponse, stringField } from "../../../lib/server/http.ts";
import { localPiece } from "../../../lib/server/local.ts";
import { rememberLookOnly } from "../../../lib/server/look-only.ts";
import { workRoot } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";
import { smallPicture } from "../../../lib/server/small-picture.ts";

function refOf(value: unknown): Ref {
  const ref = (value ?? {}) as Record<string, unknown>;
  if (ref.from === "packs" && typeof ref.pack === "string" && typeof ref.row === "string")
    return { from: "packs", pack: ref.pack, row: ref.row };
  if ((ref.from === "library" || ref.from === "open") && Number.isSafeInteger(ref.id))
    return { from: ref.from, id: ref.id as number };
  throw new GfError("GF_BAD_REQUEST", "that is nothing the board can hold.");
}

/**
 * POST { pack, row, action }: `list` the board, `search` { place, q, offset }, `pin` { ref },
 * `unpin` { id }, or `take` { id }: open art becomes a take.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const { root, config, piece, row, body } = await localPiece(request);
    const sound = !["image", "portrait"].includes(row.detail ?? "");
    switch (body.action) {
      case "list":
        return Response.json(await board(root, piece));
      case "search": {
        const place = body.place as Place;
        if (!PLACES.includes(place)) throw new GfError("GF_BAD_REQUEST", "Choose where to look.");
        const offset = Number.isSafeInteger(body.offset) ? Math.max(0, body.offset as number) : 0;
        const q = typeof body.q === "string" ? body.q.trim().slice(0, 200) : "";
        return Response.json(await search(config, { place, q, offset, sound }));
      }
      case "pin":
        return Response.json(await pin(root, config, piece, refOf(body.ref), sound, serialize));
      case "unpin":
        return Response.json(await serialize(() => unpin(root, piece, stringField(body, "id"))));
      case "take":
        if (sound) throw new GfError("GF_BAD_REQUEST", "Choose a picture.");
        return Response.json(await takeFromBoard(root, piece, stringField(body, "id")));
      default:
        throw new GfError("GF_BAD_REQUEST", "Unknown board action.");
    }
  } catch (error) {
    return errorResponse(error, "board");
  }
}

/** GET a pin's own copy, or a library or open art file to look at while searching. */
export async function GET(request: Request): Promise<Response> {
  try {
    if (request.headers.get("sec-fetch-site") !== "same-origin")
      throw new GfError("GF_BAD_REQUEST", "Open the board in ArtDesign.");
    const query = new URL(request.url).searchParams;
    const send = (bytes: Uint8Array, type: string) =>
      new Response(new Uint8Array(bytes), {
        headers: {
          "content-type": type,
          "cache-control": "private, max-age=600",
          "x-content-type-options": "nosniff",
          "cross-origin-resource-policy": "same-origin",
        },
      });
    const library = query.get("library");
    const open = query.get("open");
    if (library !== null || open !== null) {
      const name = library ?? query.get("file") ?? "";
      const file = library === null ? await artFile(Number(open), name) : await referenceFile(name);
      if (library !== null) await rememberLookOnly(workRoot(), name, file.bytes);
      const small = file.type.startsWith("image/")
        ? await smallPicture(name, Buffer.from(file.bytes))
        : null;
      return small ? send(small, "image/webp") : send(file.bytes, file.type);
    }
    const piece = { pack: query.get("pack") ?? "", row: query.get("row") ?? "" };
    const { pin: item, bytes } = await pinCopy(workRoot(), piece, query.get("id") ?? "");
    return send(bytes, item.type ?? "application/octet-stream");
  } catch (error) {
    return errorResponse(error, "board picture");
  }
}
