import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { applyStoryAction } from "../../../lib/server/edit.ts";
import { errorResponse, jsonBody, saved, stringField } from "../../../lib/server/http.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/** POST { pack, row, action: "extend" | "override" }: start a story-side change of a base row. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const action = stringField(body, "action");
    if (action !== "extend" && action !== "override") {
      throw new GfError("GF_BAD_REQUEST", '"action" must be "extend" or "override".');
    }
    const config = loadConfig();
    const pack = stringField(body, "pack");
    await serialize(() => applyStoryAction(config, pack, stringField(body, "row"), action));
    return Response.json(await saved(config, pack));
  } catch (error) {
    return errorResponse(error, "story action");
  }
}
