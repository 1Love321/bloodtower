// Asset-studio actions inside Artdesign: needs, render and redo, through the Node-only
// `@dark-tower/pack-core/studio`. Server-only.
//
// DEC-384: nothing in this module approves an asset. Render and redo only ever record drafts (the
// studio core marks every take `draft`), and this module never writes `status`. Approving to
// `final` is `approve.ts`, reachable only from the author's Approve button.
import {
  attachGlow,
  commandRenderer,
  findNeeds,
  type Glow,
  glowId,
  glowOf,
  type LineJson,
  lineTimingFile,
  loadStudioPack,
  type MakeResult,
  type Need,
  ONLY_KINDS,
  type Only,
  ownsAsset,
  type Renderer,
  type RenderMode,
  readLineJson,
  recordRedo,
  renderAsset,
  renderGlow,
  renderPack,
  type SingleResult,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
} from "@dark-tower/pack-core/studio";
import { errorText, GfError } from "../errors.ts";
import type { Config } from "./config.ts";
import { refuseLookOnly } from "./look-only.ts";
import { openWorkspace, resolveMediaFile, type Workspace } from "./packs.ts";
import { workRoot } from "./pair.ts";

/** A studio failure as a Artdesign error, keeping the studio's own code in the message. */
export function studioError(error: unknown, where: string): GfError {
  if (error instanceof GfError) return error;
  if (error instanceof StudioError) {
    return new GfError("GF_STUDIO", `${where}: ${error.code}: ${error.message}`, { cause: error });
  }
  return new GfError("GF_STUDIO", `${where}: ${errorText(error)}`, { cause: error });
}

async function openStudio(
  config: Config,
  packId: string,
): Promise<{ ws: Workspace; pack: StudioPack }> {
  const ws = await openWorkspace(config, packId);
  try {
    const pack = await loadStudioPack(ws.active.dir, {
      baseDir: ws.mode === "story" ? ws.base.dir : undefined,
    });
    return { ws, pack };
  } catch (error) {
    throw studioError(error, `open ${packId} for the studio`);
  }
}

/** What the open pack still needs (a story reports only its own assets and characters). */
export async function studioNeeds(config: Config, packId: string): Promise<Need[]> {
  const { pack } = await openStudio(config, packId);
  try {
    return await findNeeds(pack);
  } catch (error) {
    throw studioError(error, `needs of ${packId}`);
  }
}

export const isOnly = (value: unknown): value is Only =>
  typeof value === "string" && Object.hasOwn(ONLY_KINDS, value);

export type RenderResult = MakeResult & { log: string[] };

/** The injected renderer (tests), or `PACK_STUDIO_RENDERER`, or none. */
function configuredRenderer(
  config: Config,
  log: string[],
  injected: Renderer | undefined,
): Renderer | undefined {
  if (injected !== undefined || config.renderer === undefined) return injected;
  return commandRenderer(config.renderer, {
    env: process.env,
    out: (text) => log.push(text),
    err: (text) => log.push(text),
  });
}

const noRenderer = (): GfError =>
  new GfError(
    "GF_RENDERER_MISSING",
    `${STUDIO_CODE.noRenderer}: no renderer; set PACK_STUDIO_RENDERER to the program that makes one asset.`,
  );

/**
 * Render the pack's missing media with the configured renderer (`PACK_STUDIO_RENDERER`) or an
 * injected one (tests). Every new take is a draft. A failed asset is logged and reported; the
 * render goes on.
 */
export async function studioRender(
  config: Config,
  packId: string,
  options: { only?: Only | undefined; dryRun?: boolean | undefined } = {},
  injected?: Renderer,
): Promise<RenderResult> {
  const log: string[] = [];
  const renderer = configuredRenderer(config, log, injected);
  if (renderer === undefined && options.dryRun !== true) throw noRenderer();
  const { pack } = await openStudio(config, packId);
  let result: MakeResult;
  try {
    result = await renderPack(pack, renderer ?? (async () => {}), {
      only: options.only,
      dryRun: options.dryRun === true,
    });
  } catch (error) {
    throw studioError(error, `render ${packId}`);
  }
  for (const failure of result.failed) {
    console.error(
      `[GF_STUDIO] render ${packId}: ${failure.code} ${failure.id}: ${failure.message}`,
    );
  }
  return { ...result, log };
}

/**
 * Record a redo note on one of the open pack's media assets: the take moves to `rejects` and the
 * asset becomes a draft. A final asset needs `final: true`. In story mode an inherited base asset
 * is refused (GF_BASE_READONLY).
 */
export async function studioRedo(
  config: Config,
  packId: string,
  id: string,
  note: string,
  options: { final?: boolean | undefined } = {},
): Promise<{ id: string; rejected?: string | undefined; wasFinal: boolean }> {
  const { ws, pack } = await openStudio(config, packId);
  refuseInherited(ws, pack, id, "redo it");
  try {
    return await recordRedo(pack, id, note, { final: options.final === true });
  } catch (error) {
    throw studioError(error, `redo ${id}`);
  }
}

function refuseInherited(ws: Workspace, pack: StudioPack, id: string, doThis: string): void {
  // `Object.hasOwn` first: a prototype key such as `constructor` is not an inherited asset.
  if (ws.mode === "story" && Object.hasOwn(pack.merged.assets, id) && !ownsAsset(pack, id)) {
    throw new GfError(
      "GF_BASE_READONLY",
      `${id} comes from ${ws.base.id}, which is read-only in story mode. Override it in this story, or switch to base to ${doThis}.`,
    );
  }
}

/** Anything but the word the UI sends once the author has agreed refuses a paid provider run. */
function requirePaidConfirm(confirm: unknown): void {
  if (confirm === "paid") return;
  throw new GfError(
    "GF_BAD_REQUEST",
    'A render can spend money on a provider; confirm it first ("confirm": "paid").',
  );
}

export type OneRender<T> = { made: T } | { failed: { id: string; code: string; message: string } };

/**
 * A take that could not be made (the renderer's `AS-*`/`A1-*` code, or PS-RENDER-2) is an answer
 * the editor shows; a refusal (read-only, final, unknown id) is an error.
 */
async function oneRender<T>(
  id: string,
  log: string[],
  render: () => Promise<T>,
): Promise<OneRender<T>> {
  try {
    return { made: await render() };
  } catch (error) {
    if (
      error instanceof StudioError &&
      (/^(AS|A1)-/.test(error.code) || error.code === STUDIO_CODE.renderFailed)
    ) {
      console.error(`[GF_STUDIO] render ${id}: ${error.code} ${id}: ${error.message}`, ...log);
      return { failed: { id, code: error.code, message: error.message } };
    }
    throw studioError(error, `render ${id}`);
  }
}

/** Make one new take of one asset, as a draft. */
export async function studioRenderAsset(
  config: Config,
  packId: string,
  options: { id: string; mode: RenderMode; confirm?: unknown; final?: boolean | undefined },
  injected?: Renderer,
): Promise<OneRender<SingleResult>> {
  requirePaidConfirm(options.confirm);
  const log: string[] = [];
  const renderer = configuredRenderer(config, log, injected);
  if (renderer === undefined) throw noRenderer();
  const { ws, pack } = await openStudio(config, packId);
  refuseInherited(ws, pack, options.id, "render it");
  return oneRender(options.id, log, () =>
    renderAsset(pack, options.id, renderer, { mode: options.mode, final: options.final }),
  );
}

/**
 * The lip-sync timing beside a voice take in `packId`'s folder, or `null` when the take has none
 * (the common case, so not an error). A `line.json` that is there but wrong is an error.
 */
export async function studioLineTiming(
  config: Config,
  packId: string,
  audioFile: string,
): Promise<{ timing: LineJson | null }> {
  let path: string;
  try {
    path = await resolveMediaFile(config, packId, lineTimingFile(audioFile));
  } catch (error) {
    const cause = error instanceof GfError ? (error.cause as { code?: unknown } | undefined) : null;
    if (cause?.code === "ENOENT") return { timing: null };
    throw error;
  }
  try {
    return { timing: (await readLineJson(path)) ?? null };
  } catch (error) {
    throw studioError(error, `lip-sync timing of ${audioFile}`);
  }
}

/** A picture's glow mask, and the pack that owns the picture (its folder holds the mask). */
export type GlowView = Glow & { pack: string };

const glowView = (pack: StudioPack, painting: string, glow: Glow): GlowView => ({
  ...glow,
  pack: pack.merged.assetOwner[painting] ?? pack.merged.id,
});

export async function studioGlow(config: Config, packId: string, id: string): Promise<GlowView> {
  const { pack } = await openStudio(config, packId);
  try {
    return glowView(pack, id, await glowOf(pack, id));
  } catch (error) {
    throw studioError(error, `glow mask of ${id}`);
  }
}

/** The picture and its mask must be the open pack's to write. */
async function openForGlow(config: Config, packId: string, id: string): Promise<StudioPack> {
  const { ws, pack } = await openStudio(config, packId);
  refuseInherited(ws, pack, id, "give it a mask");
  refuseInherited(ws, pack, glowId(id), "change that mask");
  return pack;
}

/** Put the author's own mask in place, as a draft. */
export async function studioAttachGlow(
  config: Config,
  packId: string,
  id: string,
  bytes: Uint8Array,
  options: { final?: boolean | undefined } = {},
): Promise<GlowView> {
  await refuseLookOnly(workRoot(), bytes);
  const pack = await openForGlow(config, packId, id);
  try {
    return glowView(pack, id, await attachGlow(pack, id, bytes, options));
  } catch (error) {
    throw studioError(error, `glow mask of ${id}`);
  }
}

/** Studio mode takes the hand-placed mask (no renderer, no cost); AI mode renders one. */
export async function studioRenderGlow(
  config: Config,
  packId: string,
  options: { id: string; mode: RenderMode; confirm?: unknown; final?: boolean | undefined },
  injected?: Renderer,
): Promise<OneRender<GlowView>> {
  const log: string[] = [];
  let renderer: Renderer = async () => {
    throw new Error("studio mode does not render a glow mask");
  };
  if (options.mode === "ai") {
    requirePaidConfirm(options.confirm);
    const configured = configuredRenderer(config, log, injected);
    if (configured === undefined) throw noRenderer();
    renderer = configured;
  }
  const pack = await openForGlow(config, packId, options.id);
  return oneRender(glowId(options.id), log, async () =>
    glowView(
      pack,
      options.id,
      await renderGlow(pack, options.id, renderer, { mode: options.mode, final: options.final }),
    ),
  );
}
