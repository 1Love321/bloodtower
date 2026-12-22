import { GfError } from "../../../lib/errors.ts";
import { addCandidate, candidates } from "../../../lib/server/candidates.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse, jsonBody, stringField } from "../../../lib/server/http.ts";
import { openWorkspace } from "../../../lib/server/packs.ts";
import { checkOrigin, connection, workRoot } from "../../../lib/server/pair.ts";
import { capability } from "../../../lib/server/providers.ts";

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin") ?? "";
    checkOrigin(origin, request.headers.get("host"));
    const root = workRoot();
    const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
    if (
      multipart &&
      !(
        Number(request.headers.get("content-length")) > 0 &&
        Number(request.headers.get("content-length")) < 17 * 1024 * 1024
      )
    )
      throw new GfError("GF_DROP_INVALID", "Choose an image up to 16 MiB.");
    const body: Record<string, unknown> = multipart
      ? Object.fromEntries(await request.formData())
      : await jsonBody(request);
    const action = stringField(body, "action");
    if (action === "resume" || action === "disconnect")
      return Response.json(
        await connection(root, action, stringField(body, "key"), origin, "", ""),
      );
    const pack = stringField(body, "pack");
    const row = stringField(body, "row");
    const workspace = await openWorkspace(loadConfig(), pack);
    const entry = workspace.rows.find((item) => item.key === row);
    if (!entry)
      throw new GfError("GF_ROW_UNKNOWN", "Asset no longer exists. Ask T3 for a fresh link.");
    if (action === "pair")
      return Response.json(
        await connection(root, action, stringField(body, "key"), origin, pack, row),
      );
    if (entry.kind !== "atomic" || !["image", "portrait"].includes(entry.detail ?? ""))
      throw new GfError("GF_BAD_REQUEST", "Choose an image asset.");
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
      // Imports made before a saved brief exists have no revision.
      return Response.json(
        await addCandidate(
          root,
          { pack, row },
          body.file.name,
          null,
          Buffer.from(await body.file.arrayBuffer()),
        ),
      );
    }
    if (action === "list") return Response.json(await candidates(root, { pack, row }));
    throw new GfError("GF_BAD_REQUEST", "Unknown workbench action.");
  } catch (error) {
    return errorResponse(error, "workbench");
  }
}
