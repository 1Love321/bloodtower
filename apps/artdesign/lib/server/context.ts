import { stat } from "node:fs/promises";
import type { SourceAsset } from "@dark-tower/pack-core";
import { own } from "../authoring.ts";
import { speakersByLine } from "../character.ts";
import { GfError } from "../errors.ts";
import type { Row } from "../rows.ts";
import type { Config } from "./config.ts";
import { openWorkspace, resolveInside } from "./packs.ts";
import { digest, pinned, pinRevision } from "./pair.ts";

export const scope = (config: Config) => digest(JSON.stringify([config.packsRoot, config.baseDir]));
export function savedBrief(row: Row) {
  const value = row.value as { prompt?: string } | undefined;
  return value?.prompt ?? null;
}
export async function creativeContext(root: string, thread: string, config: Config) {
  const pin = await pinned(root, thread, scope(config));
  if (!pin)
    throw new GfError("GF_BAD_REQUEST", "Pair ArtDesign and choose Work with T3 on an image.");
  const pinId = await pinRevision(root, thread, scope(config), pin);
  const ws = await openWorkspace(config, pin.pack);
  const row = ws.rows.find((r) => r.key === pin.row);
  if (
    !row ||
    row.suppressed ||
    row.kind !== "atomic" ||
    !["image", "portrait"].includes(row.detail ?? "")
  )
    throw new GfError(
      "GF_ROW_UNKNOWN",
      "Pinned image is unavailable. Switch explicitly in ArtDesign.",
    );
  const pack = ws.active.pack;
  const assets = ws.rows.filter((r) => r.section === "assets" && !r.suppressed);
  // A line can be shared by several scenes. Only name a speaker when unambiguous.
  const speakers = speakersByLine(
    Object.fromEntries(assets.map((asset) => [asset.id, asset.value as SourceAsset])),
    { includeCaptions: true },
  );
  const dialogue = assets.flatMap((r) => {
    const text = (r.value as { text?: string })?.text;
    const cast = [...new Set(speakers.get(r.id)?.map((speaker) => speaker.character))];
    return text
      ? [{ id: r.id, character: cast.length === 1 ? cast[0] : undefined, speakers: cast, text }]
      : [];
  });
  const characters = ws.rows
    .filter((r) => r.section === "characters" && !r.suppressed)
    .map((r) => ({ id: r.id, value: r.value, readOnly: r.readOnly }));
  const references = [];
  const missing: string[] = [];
  const prompt = savedBrief(row);
  if (!prompt) missing.push("saved brief");
  if (!dialogue.length) missing.push("dialogue");
  if (!characters.length) missing.push("characters");
  if (!row.media) missing.push(row.key);
  for (const item of assets) {
    if (item.media?.type !== "image") continue;
    const owner = item.media.pack === ws.active.id ? ws.active : ws.base;
    try {
      const path = await resolveInside(owner, item.media.file);
      if (!(await stat(path)).isFile()) {
        missing.push(item.key);
        continue;
      }
      references.push({ row: item.key, pack: owner.id, path, readOnly: item.readOnly });
    } catch (error) {
      if (!(error instanceof GfError && error.code === "GF_MEDIA_READ")) throw error;
      missing.push(item.key);
    }
  }
  const story =
    pack.kind === "story"
      ? { name: pack.name, chapters: pack.chapters, scenes: pack.scenes, endings: pack.endings }
      : null;
  if (!story?.chapters?.length && !story?.scenes?.length) missing.push("story");
  const latest = await pinned(root, thread, scope(config));
  if (
    latest?.pack !== pin.pack ||
    latest.row !== pin.row ||
    (await pinRevision(root, thread, scope(config), pin)) !== pinId
  )
    throw new GfError("GF_BAD_REQUEST", "The T3 target changed. Read the current pin again.");
  return {
    ...pin,
    pinId,
    briefRevision: briefRevision(row, own(ws.active.authoring.history, row.id)),
    readOnly: row.readOnly,
    pictureKind: row.detail === "portrait" ? ("portrait" as const) : ("image" as const),
    prompt,
    lore: (row.value as { lore?: string }).lore,
    artDirection: ws.active.authoring.artDirection,
    story,
    dialogue,
    characters,
    references,
    missing,
  };
}

export const briefRevision = (row: Row, history: unknown) =>
  digest(JSON.stringify([savedBrief(row), history ?? []]));
