import { GfError } from "../../../lib/errors.ts";
import { say, startOver, talk } from "../../../lib/server/concept.ts";
import { errorResponse, stringField } from "../../../lib/server/http.ts";
import { localPiece } from "../../../lib/server/local.ts";

/** POST { pack, row, action }: `read` the conversation, `say` { text } or `over` to start again. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { root, piece, row, body } = await localPiece(request);
    const kind = ["image", "portrait"].includes(row.detail ?? "") ? "image" : "audio";
    switch (body.action) {
      case "read":
        return Response.json(await talk(root, piece));
      case "say":
        return Response.json(await say(root, piece, stringField(body, "text"), kind));
      case "over":
        return Response.json(await startOver(root, piece));
      default:
        throw new GfError("GF_BAD_REQUEST", "Unknown conversation action.");
    }
  } catch (error) {
    return errorResponse(error, "concept");
  }
}
