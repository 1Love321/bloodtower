import { approveAsset } from "../../../../lib/server/approve.ts";
import { loadConfig } from "../../../../lib/server/config.ts";
import { errorResponse, jsonBody, saved, stringField } from "../../../../lib/server/http.ts";

/**
 * POST { pack, row, confirm: "final" }: the author approves a draft to final (DEC-384). Only the
 * Approve button calls this, after its confirm dialog; no studio or AI path does.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    await approveAsset(config, pack, stringField(body, "row"), body.confirm, body.revision);
    return Response.json(await saved(config, pack));
  } catch (error) {
    return errorResponse(error, "approve");
  }
}
