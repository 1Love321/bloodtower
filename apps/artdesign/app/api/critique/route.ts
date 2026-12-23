import { isObject } from "../../../lib/objects.ts";
import { savedBrief } from "../../../lib/server/context.ts";
import { ask, opinion } from "../../../lib/server/critique.ts";
import { errorResponse, stringField } from "../../../lib/server/http.ts";
import { localPiece } from "../../../lib/server/local.ts";

/** POST { pack, row }: the kept note. With { ask: true, title, take? }: ask for a new one. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { root, config, piece, row, body } = await localPiece(request);
    if (body.ask !== true) return Response.json(await opinion(root, piece));
    const take =
      isObject(body.take) && typeof body.take.id === "string" && typeof body.take.name === "string"
        ? { id: body.take.id, name: body.take.name }
        : null;
    return Response.json(
      await ask(root, config, piece, {
        title: stringField(body, "title"),
        take,
        brief: savedBrief(row) ?? "",
      }),
    );
  } catch (error) {
    return errorResponse(error, "second opinion");
  }
}
