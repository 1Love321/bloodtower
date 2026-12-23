import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { storedValueFor } from "../edit-target.ts";
import { errorText, GfError } from "../errors.ts";
import { assetOf, editableRow } from "./authoring.ts";
import { invalidCandidate, readCandidate } from "./candidates.ts";
import type { Config } from "./config.ts";
import { rawOf, setIn, writePack } from "./edit.ts";
import { openWorkspace, resolveInside } from "./packs.ts";

// Caller serializes the entire operation, including the compile-on-save.
export async function adopt(
  root: string,
  config: Config,
  target: { pack: string; row: string },
  id: string,
  expected: unknown,
  final: boolean,
) {
  const ws = await openWorkspace(config, target.pack);
  const row = editableRow(ws, target.row);
  if (ws.mode !== "story" || row.suppressed || !row.editPath)
    throw new GfError("GF_NOT_EDITABLE", "Select an editable story image.");
  const asset = assetOf(row, "atomic");
  if (
    !["image", "portrait"].includes(String(asset.kind)) ||
    !isDeepStrictEqual(row.value, expected)
  )
    throw new GfError(
      "GF_NOT_EDITABLE",
      "This image has changed. Reload the story and choose again.",
    );
  if ((asset.status === "final" || (asset.file && asset.status !== "draft")) && !final)
    throw new GfError("GF_NOT_EDITABLE", "Confirm replacing the final image with a draft.");
  const { info, bytes, image, format } = await readCandidate(root, target, id);
  const name = `${id}.${format}`;
  if (typeof asset.file === "string" && basename(asset.file) === name)
    throw new GfError("GF_NOT_EDITABLE", "This candidate is already the active image.");
  await image
    .raw()
    .toBuffer()
    .catch(() => {
      throw invalidCandidate();
    });
  const raw = rawOf(ws);
  // Write a fresh take first. Only the atomic pack.json rename makes it active.
  await mkdir(join(ws.active.dir, "media"), { recursive: true });
  const parent = await resolveInside(ws.active, "media");
  const dir = await mkdtemp(join(parent, "take-"));
  try {
    const file = `media/${basename(dir)}/${name}`;
    await writeFile(join(dir, name), bytes, { flag: "wx" });
    await writeFile(
      join(dir, "source.json"),
      `${JSON.stringify({ candidate: info, previous: asset }, null, 2)}\n`,
      { flag: "wx" },
    );
    const next: Record<string, unknown> = { ...asset, file, status: "draft" };
    if (typeof asset.file === "string") {
      const previous = Array.isArray(asset.rejects) ? asset.rejects : [];
      next.rejects = [...previous.filter((file) => file !== asset.file), asset.file];
    }
    delete next.redo;
    setIn(raw, row.editPath, storedValueFor(row, next, ["file", "status", "rejects"]));
    const latest = await openWorkspace(config, target.pack);
    if (
      !isDeepStrictEqual(latest.active.raw, ws.active.raw) ||
      !isDeepStrictEqual(editableRow(latest, target.row).value, expected)
    )
      throw new GfError("GF_NOT_EDITABLE", "Story changed while saving. Reload and choose again.");
    await writePack(ws, raw);
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch((e) =>
      console.error("[GF_PACK_WRITE]", errorText(e)),
    );
    throw error;
  }
}
