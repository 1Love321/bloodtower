import { errorResponse, stringField } from "../../../lib/server/http.ts";
import { localPiece } from "../../../lib/server/local.ts";
import { marks, setMark } from "../../../lib/server/marks.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/** POST { pack, row }: the marks on a piece's takes. With { take, favourite?, note? }: change one. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { root, piece, body } = await localPiece(request);
    if (body.take === undefined) return Response.json(await marks(root, piece));
    const take = stringField(body, "take");
    const change = {
      ...(typeof body.favourite === "boolean" ? { favourite: body.favourite } : {}),
      ...(typeof body.note === "string" ? { note: body.note } : {}),
    };
    return Response.json(await serialize(() => setMark(root, piece, take, change)));
  } catch (error) {
    return errorResponse(error, "take marks");
  }
}
