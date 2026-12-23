import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { own } from "../authoring.ts";
import { GfError } from "../errors.ts";
import { addCandidate } from "./candidates.ts";
import type { Config } from "./config.ts";
import { briefRevision, savedBrief, scope } from "./context.ts";
import { openWorkspace } from "./packs.ts";
import { digest, type Pin } from "./pair.ts";
import { PictureError, renderPicture } from "./picture.ts";
import { capability, requireVerified, type Tool } from "./providers.ts";
import { serialize } from "./serialize.ts";

type Snapshot = Pin & {
  id: string;
  pictureKind: "image" | "portrait";
  brief: string;
  revision: string;
  tool: Tool;
  model: string;
  cost: string;
};
export type Renderer = (input: Readonly<Snapshot>) => Promise<Buffer>;
export const renderers: Partial<Record<Tool, Renderer>> = {
  Gemini: renderPicture,
  OpenAI: renderPicture,
};
type Attempt = Snapshot & { status: "pending" | "uncertain" | "saved"; candidate?: string };
const running = new Set<string>();
const invalid = (message: string) => new GfError("GF_NOT_EDITABLE", message);
const location = (root: string, config: Config, target: Pin) =>
  join(root, "generation", digest(JSON.stringify([scope(config), target.pack, target.row])));
async function read(dir: string, id: string): Promise<Attempt | null> {
  try {
    return JSON.parse(await readFile(join(dir, id), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
async function publish(dir: string, item: Attempt, claim = false) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, randomUUID());
  const path = join(dir, item.id);
  try {
    await writeFile(temp, JSON.stringify(item), { flag: "wx", mode: 0o600 });
    if (claim) await link(temp, path);
    else await rename(temp, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw invalid("Already submitted. Open the piece again.");
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}
// All tabs see the same next slot. An immutable claim precedes any paid call.
// Only the outcome changes. No clock, client-supplied key or automatic retry.
// The request is for the piece named by the page: no T3 conversation takes part (#1251).
export async function generationState(root: string, config: Config, target: Pin) {
  const ws = await openWorkspace(config, target.pack);
  const row = ws.rows.find((item) => item.key === target.row);
  if (
    !row ||
    row.suppressed ||
    row.readOnly ||
    row.kind !== "atomic" ||
    (row.detail !== "image" && row.detail !== "portrait")
  )
    throw invalid("Only a picture you can edit can be painted.");
  const dir = location(root, config, target);
  let previous: Attempt | null = null;
  let id = digest(JSON.stringify([target.pack, target.row]));
  for (;;) {
    const item = await read(dir, id);
    if (!item) break;
    previous = item;
    id = digest(id);
  }
  const status =
    previous && running.has(join(dir, previous.id))
      ? "busy"
      : previous && previous.status !== "saved"
        ? "uncertain"
        : "ready";
  return {
    id,
    pictureKind: row.detail === "portrait" ? ("portrait" as const) : ("image" as const),
    revision: briefRevision(row, own(ws.active.authoring.history, row.id)),
    brief: savedBrief(row),
    status,
    previous: previous ? { tool: previous.tool, model: previous.model, id: previous.id } : null,
    available: Object.keys(renderers),
  };
}
export type GenerationState = Awaited<ReturnType<typeof generationState>>;
export async function generate(
  root: string,
  config: Config,
  target: Pin,
  body: Record<string, unknown>,
  adapters = renderers,
  verify = capability,
) {
  const tool = body.tool;
  if (
    (tool !== "Gemini" && tool !== "OpenAI") ||
    body.confirm !== true ||
    typeof body.model !== "string"
  )
    throw invalid("Confirm one image with the selected tool.");
  const render = adapters[tool];
  if (!render)
    throw new GfError("GF_RENDERER_MISSING", "This tool is not connected for generation.");
  const report = await verify(tool, true);
  requireVerified(report, tool, body.model);
  if (report.cost !== body.cost) throw invalid("The estimate changed. Check the tool again.");
  const dir = location(root, config, target);
  // Hold the editor queue through the snapshot and claim, never across a provider call.
  const snapshot = await serialize(async () => {
    const state = await generationState(root, config, target);
    if (
      state.id !== body.id ||
      state.pictureKind !== body.pictureKind ||
      state.revision !== body.revision ||
      state.brief !== body.brief ||
      !state.brief?.trim()
    )
      throw invalid("This request changed or was already submitted. Open the piece again.");
    if (
      state.status === "busy" ||
      (state.status === "uncertain" && body.acknowledge !== state.previous?.id)
    )
      throw invalid("Check the previous request before generating again.");
    const snapshot = Object.freeze({
      pack: target.pack,
      row: target.row,
      id: state.id,
      pictureKind: state.pictureKind,
      brief: state.brief,
      revision: state.revision,
      tool,
      model: report.model,
      cost: report.cost,
    });
    await publish(dir, { ...snapshot, status: "pending" }, true);
    running.add(join(dir, snapshot.id));
    return snapshot;
  });
  try {
    const bytes = await render(snapshot);
    const item = await addCandidate(
      root,
      { pack: snapshot.pack, row: snapshot.row },
      `${tool} · ${snapshot.model}`,
      digest(snapshot.brief),
      bytes,
      snapshot.brief,
      {
        id: snapshot.id,
        tool,
        model: snapshot.model,
        cost: snapshot.cost,
        revision: snapshot.revision,
      },
    );
    await publish(dir, { ...snapshot, status: "saved", candidate: item.id });
    return item;
  } catch (error) {
    // Provider messages can contain credentials or prompt text.
    const code = error instanceof GfError ? error.code : "GF_AI_RESPONSE";
    console.error(`[${code}] Could not complete image request ${snapshot.id}`);
    // A renderer or disk failure does not establish that the provider did not bill.
    // The original pending record is also treated as uncertain on restart.
    await publish(dir, { ...snapshot, status: "uncertain" }).catch((error: unknown) => {
      console.error("[GF_AI_RESPONSE] Could not record the request outcome", error);
    });
    throw new GfError(
      "GF_AI_RESPONSE",
      (error instanceof PictureError
        ? error.message
        : error instanceof GfError && error.code === "GF_DROP_INVALID"
          ? "The provider returned an invalid or oversized image."
          : "Could not confirm the result.") +
        " Charges may apply. Check the takes and the provider before trying again.",
    );
  } finally {
    running.delete(join(dir, snapshot.id));
  }
}
