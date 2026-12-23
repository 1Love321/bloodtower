import { AUDIO_KINDS } from "../../../lib/drop.ts";
import { GfError } from "../../../lib/errors.ts";
import { adopt } from "../../../lib/server/adopt.ts";
import { arrivalPreview } from "../../../lib/server/arrival.ts";
import { type ReviewRequest, reviewBrief } from "../../../lib/server/brief.ts";
import {
  addCandidate,
  addRecording,
  candidateImage,
  candidates,
} from "../../../lib/server/candidates.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { savedBrief, scope } from "../../../lib/server/context.ts";
import { generate, generationState } from "../../../lib/server/generation.ts";
import { errorResponse, jsonBody, saved, stringField, takeForm } from "../../../lib/server/http.ts";
import { openWorkspace } from "../../../lib/server/packs.ts";
import {
  checkOrigin,
  connection,
  digest,
  pinAsset,
  visiblePin,
  workRoot,
} from "../../../lib/server/pair.ts";
import { capability } from "../../../lib/server/providers.ts";
import { serialize } from "../../../lib/server/serialize.ts";

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin") ?? "";
    checkOrigin(origin, request.headers.get("host"));
    const root = workRoot();
    const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
    const body: Record<string, unknown> = multipart
      ? await takeForm(request)
      : await jsonBody(request);
    const action = stringField(body, "action");
    const config = loadConfig();
    const session = async (action: "pair" | "resume" | "disconnect", pack = "", row = "") => {
      const tab = await connection(root, action, stringField(body, "key"), origin, pack, row);
      return Response.json(
        tab ? { ...tab, pin: await visiblePin(root, tab.thread, scope(config)) } : null,
      );
    };
    if (action === "resume" || action === "disconnect")
      return await serialize(() => session(action));
    const pack = stringField(body, "pack");
    const row = stringField(body, "row");
    if (action === "adopt")
      return await serialize(async () => {
        await adopt(
          root,
          config,
          { pack, row },
          stringField(body, "id"),
          body.expected,
          body.final === true,
        );
        return Response.json(await saved(config, pack));
      });
    if (action === "generation" || action === "generate") {
      const target = { pack, row };
      return Response.json(
        action === "generation"
          ? await generationState(root, config, target)
          : await generate(root, config, target, body),
      );
    }
    if (action === "review" || action === "discard" || action === "accept") {
      return await serialize(async () => {
        const tab = await connection(root, "resume", stringField(body, "key"), origin, "", "");
        if (!tab) throw new GfError("GF_BAD_REQUEST", "Reconnect to T3.");
        const request: ReviewRequest =
          action === "review"
            ? { action }
            : action === "discard"
              ? { action, id: stringField(body, "id") }
              : {
                  action,
                  id: stringField(body, "id"),
                  text: stringField(body, "text"),
                  revision: stringField(body, "revision"),
                };
        const proposal = await reviewBrief(root, config, tab.thread, { pack, row }, request);
        const result = action === "accept" && !proposal ? await saved(config, pack) : null;
        return Response.json({ proposal, result });
      });
    }
    const workspace = await openWorkspace(config, pack);
    const entry = workspace.rows.find((item) => item.key === row);
    if (!entry || entry.suppressed)
      throw new GfError("GF_ROW_UNKNOWN", "Asset no longer exists. Ask T3 for a fresh link.");
    if (action === "pair") return await session(action, pack, row);
    const sound =
      entry.kind === "atomic" && (AUDIO_KINDS as readonly string[]).includes(entry.detail ?? "");
    if (action === "list" && sound) return Response.json(await candidates(root, { pack, row }));
    if (action === "import" && sound && body.file instanceof File) {
      const brief = savedBrief(entry);
      const bytes = Buffer.from(await body.file.arrayBuffer());
      return Response.json(
        await addRecording(
          root,
          { pack, row },
          body.file.name,
          brief === null ? null : digest(brief),
          bytes,
          brief,
        ),
      );
    }
    if (entry.kind !== "atomic" || !["image", "portrait"].includes(entry.detail ?? ""))
      throw new GfError("GF_BAD_REQUEST", "Choose an image asset.");
    if (action === "arrival")
      return Response.json(arrivalPreview(workspace, row), {
        headers: { "Cache-Control": "no-store" },
      });
    if (action === "pin")
      return Response.json(
        await serialize(() =>
          pinAsset(root, stringField(body, "key"), origin, scope(config), { pack, row }),
        ),
      );
    if (action === "tools" || action === "check") {
      const selected = body.tool;
      if (action === "check" && selected !== "Gemini" && selected !== "OpenAI")
        throw new GfError("GF_BAD_REQUEST", "Select an image tool.");
      const result = await Promise.all(
        (["Gemini", "OpenAI"] as const).map((tool) =>
          capability(tool, action === "check" && selected === tool),
        ),
      );
      for (const item of result)
        if (action === "check" && item.tool === selected && item.state !== "verified")
          console.error("[GF_AI_OFFLINE]", item.tool, item.note);
      return Response.json(result);
    }
    if (action === "import" && body.file instanceof File) {
      const brief = savedBrief(entry);
      return Response.json(
        await addCandidate(
          root,
          { pack, row },
          body.file.name,
          brief === null ? null : digest(brief),
          Buffer.from(await body.file.arrayBuffer()),
          brief,
        ),
      );
    }
    if (action === "list") return Response.json(await candidates(root, { pack, row }));
    throw new GfError("GF_BAD_REQUEST", "Unknown workbench action.");
  } catch (error) {
    return errorResponse(error, "workbench");
  }
}

export async function GET(request: Request) {
  try {
    if (request.headers.get("sec-fetch-site") !== "same-origin")
      throw new GfError("GF_BAD_REQUEST", "Open the gallery in ArtDesign.");
    const query = new URL(request.url).searchParams;
    const pack = query.get("pack") ?? "",
      row = query.get("row") ?? "";
    const ws = await openWorkspace(loadConfig(), pack);
    if (!ws.rows.some((item) => item.key === row && !item.suppressed))
      throw new GfError("GF_ROW_UNKNOWN", "Image unavailable.");
    return await candidateImage(
      workRoot(),
      { pack, row },
      query.get("id") ?? "",
      query.get("size") === "thumb",
    );
  } catch (error) {
    return errorResponse(error, "candidate image");
  }
}
