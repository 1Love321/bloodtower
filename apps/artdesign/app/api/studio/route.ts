import { GfError } from "../../../lib/errors.ts";
import { autoCompile } from "../../../lib/server/auto-compile.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { serialize } from "../../../lib/server/serialize.ts";
import {
  isOnly,
  studioGlow,
  studioLineTiming,
  studioNeeds,
  studioRedo,
  studioRender,
  studioRenderAsset,
  studioRenderGlow,
} from "../../../lib/server/studio.ts";

/**
 * POST { pack, action, ... }: an asset-studio action on the open pack.
 * - `needs`: what the pack still lacks.
 * - `render` { only?, dryRun? }: render missing media as drafts with PACK_STUDIO_RENDERER.
 * - `redo` { id, note, final? }: move the take to `rejects` and mark the asset a draft.
 * - `renderAsset` { id, mode, confirm: "paid", final? }: one new draft take, studio or AI mode.
 * - `glow` { id }: a picture's glow mask.
 * - `renderGlow` { id, mode, confirm?, final? }: take the hand-placed mask (studio), or render one
 *   (AI, needs `confirm: "paid"`).
 * - `timing` { file }: the lip-sync `line.json` beside a voice take, or `null`.
 * None of them approves anything (DEC-384); what they write compiles on save.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await jsonBody(request);
    const config = loadConfig();
    const pack = stringField(body, "pack");
    const runAction = async () => {
      switch (body.action) {
        case "needs":
          return Response.json({ needs: await studioNeeds(config, pack) });
        case "render": {
          if (body.only !== undefined && !isOnly(body.only)) {
            throw new GfError("GF_BAD_REQUEST", '"only" must be "voice" or "picture".');
          }
          const dryRun = body.dryRun === true;
          const result = await studioRender(config, pack, { only: body.only, dryRun });
          const compile =
            !dryRun && result.made.length > 0
              ? await autoCompile(config, pack)
              : ({ status: "off" } as const);
          return Response.json({ result, compile });
        }
        case "redo": {
          if (body.final !== undefined && typeof body.final !== "boolean") {
            throw new GfError("GF_BAD_REQUEST", '"final" must be true or false.');
          }
          const result = await studioRedo(
            config,
            pack,
            stringField(body, "id"),
            stringField(body, "note"),
            { final: body.final === true },
          );
          return Response.json({ result, compile: await autoCompile(config, pack) });
        }
        case "renderAsset":
        case "renderGlow": {
          const { mode, final, confirm } = body;
          if (mode !== "studio" && mode !== "ai") {
            throw new GfError("GF_BAD_REQUEST", '"mode" must be "studio" or "ai".');
          }
          if (final !== undefined && typeof final !== "boolean") {
            throw new GfError("GF_BAD_REQUEST", '"final" must be true or false.');
          }
          const run = body.action === "renderAsset" ? studioRenderAsset : studioRenderGlow;
          const result = await run(config, pack, {
            id: stringField(body, "id"),
            mode,
            confirm,
            final: final === true,
          });
          const compile =
            "made" in result ? await autoCompile(config, pack) : ({ status: "off" } as const);
          return Response.json({ ...result, compile });
        }
        case "glow":
          return Response.json({ glow: await studioGlow(config, pack, stringField(body, "id")) });
        case "timing":
          return Response.json(await studioLineTiming(config, pack, stringField(body, "file")));
        default:
          throw new GfError(
            "GF_BAD_REQUEST",
            '"action" must be needs, render, redo, renderAsset, glow, renderGlow or timing.',
          );
      }
    };
    return await (["render", "redo", "renderAsset", "renderGlow"].includes(String(body.action))
      ? serialize(runAction)
      : runAction());
  } catch (error) {
    return errorResponse(error, "studio");
  }
}
