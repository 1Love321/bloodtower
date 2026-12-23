import { loadConfig } from "../../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../../lib/server/http.ts";
import { downloadMedia } from "../../../../lib/server/media-file.ts";

/** POST { pack, file }: fetch one media file git-lfs has not downloaded. Only on the author's click. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    await downloadMedia(loadConfig(), stringField(body, "pack"), stringField(body, "file"));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "media download");
  }
}
