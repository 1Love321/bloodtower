import { GfError } from "../../../lib/errors.ts";
import { recoverBrief } from "../../../lib/server/brief.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { saveEntry } from "../../../lib/server/edit.ts";
import {
  errorResponse,
  jsonBody,
  openedWith,
  saved,
  stringField,
} from "../../../lib/server/http.ts";
import { workRoot } from "../../../lib/server/pair.ts";
import { serialize } from "../../../lib/server/serialize.ts";

/** PUT { pack, row, value, opened, over? }: save one row's value, keeping newer edits of other fields. Base rows are refused in story mode. */
export async function PUT(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    if (!Object.hasOwn(body, "value")) throw new GfError("GF_BAD_REQUEST", '"value" is missing.');
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const row = stringField(body, "row");
    const seen = openedWith(body);
    await serialize(async () => {
      await recoverBrief(workRoot(), config, { pack, row });
      await saveEntry(config, pack, row, body.value, seen);
    });
    return Response.json(await saved(config, pack));
  } catch (error) {
    return errorResponse(error, "save entry");
  }
}
