import { GfError } from "../../../lib/errors.ts";
import { aiStatus, brainstormVariants, draftPrompt, identifyDrop } from "../../../lib/server/ai.ts";
import { AI_DEFAULT_URL, loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { openWorkspace } from "../../../lib/server/packs.ts";

const aiConfig = () =>
  loadConfig().ai ?? { url: AI_DEFAULT_URL, healthTimeoutMs: 1500, timeoutMs: 60_000 };

const optional = (value: unknown, name: string): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new GfError("GF_BAD_REQUEST", `"${name}" must be text.`);
  return value;
};

/** GET ?model=: is the local AI helper up? Never an error: offline is `available: false`. */
export async function GET(request: Request): Promise<Response> {
  try {
    const model = new URL(request.url).searchParams.get("model") || undefined;
    return Response.json(await aiStatus(aiConfig(), fetch, model));
  } catch (error) {
    return errorResponse(error, "ai status");
  }
}

/**
 * POST { pack, task, model?, ... }: a suggestion from the local AI helper. It writes nothing; the
 * author saves what they accept as a draft.
 * - `prompt` { row, mood? }: an image prompt or TTS delivery style.
 * - `identify` { file: { name, type, size, image? } }: id, kind, tags and caption for a drop.
 * - `variants` { row, count? }: new variants for a pool.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const ai = aiConfig();
    const ws = await openWorkspace(config, stringField(body, "pack"));
    const options = { model: optional(body.model, "model") };
    switch (body.task) {
      case "prompt":
        return Response.json(
          await draftPrompt(ai, ws, stringField(body, "row"), optional(body.mood, "mood"), options),
        );
      case "identify": {
        const file = body.file;
        if (
          typeof file !== "object" ||
          file === null ||
          typeof (file as { name?: unknown }).name !== "string" ||
          typeof (file as { type?: unknown }).type !== "string" ||
          typeof (file as { size?: unknown }).size !== "number"
        ) {
          throw new GfError("GF_BAD_REQUEST", '"file" must be { name, type, size, image? }.');
        }
        const f = file as { name: string; type: string; size: number; image?: unknown };
        return Response.json(
          await identifyDrop(
            ai,
            ws,
            { name: f.name, type: f.type, size: f.size, image: optional(f.image, "file.image") },
            options,
          ),
        );
      }
      case "variants": {
        const count = typeof body.count === "number" ? body.count : 3;
        return Response.json({
          variants: await brainstormVariants(ai, ws, stringField(body, "row"), count, options),
        });
      }
      default:
        throw new GfError("GF_BAD_REQUEST", '"task" must be prompt, identify or variants.');
    }
  } catch (error) {
    return errorResponse(error, "ai");
  }
}
