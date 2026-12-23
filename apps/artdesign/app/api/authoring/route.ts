import { applyAuthoring, parseOp } from "../../../lib/server/authoring.ts";
import { recoverBrief } from "../../../lib/server/brief.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import {
  errorResponse,
  jsonBody,
  openedWith,
  saved,
  stringField,
} from "../../../lib/server/http.ts";
import { workRoot } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/**
 * POST { pack, op, opened, over?, ... }: an edit of the open pack's gamefoundry.json (mouth anchor, prompt and
 * seed history, variant on/off, beat bindings). Base rows are refused in story mode.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const op = parseOp(body);
    const seen = openedWith(body);
    await serialize(async () => {
      if (op.op === "prompt") await recoverBrief(workRoot(), config, { pack, row: op.row });
      await applyAuthoring(config, pack, op, seen);
    });
    return Response.json(await saved(config, pack));
  } catch (error) {
    return errorResponse(error, "authoring");
  }
}
