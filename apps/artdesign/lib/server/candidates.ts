import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { GfError } from "../errors.ts";
import { digest } from "./pair.ts";

type Target = { pack: string; row: string };
type Candidate = Target & {
  id: string;
  source: string;
  width: number;
  height: number;
  revision: string | null;
  created: string;
  size: number;
};
const directory = (root: string, { pack, row }: Target) =>
  join(root, "candidates", digest(JSON.stringify([pack, row])));
const bad = () =>
  new GfError(
    "GF_DROP_INVALID",
    "Choose a valid PNG, JPEG or WebP up to 16 MiB and 32 megapixels.",
  );
export async function addCandidate(
  root: string,
  target: Target,
  source: string,
  revision: string | null,
  bytes: Buffer,
) {
  if (
    !bytes.length ||
    bytes.length > 16 * 1024 * 1024 ||
    !source ||
    /[\\/\0]/.test(source) ||
    source === ".." ||
    source === "."
  )
    throw bad();
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
    failOn: "warning",
  });
  const info = await image.metadata().catch(() => {
    throw bad();
  });
  if (!["png", "jpeg", "webp"].includes(info.format) || (info.pages ?? 1) > 1) throw bad();
  // Decode all pixels before publishing the original bytes.
  await image
    .raw()
    .toBuffer()
    .catch(() => {
      throw bad();
    });
  const id = randomUUID();
  const record: Candidate = {
    ...target,
    id,
    source,
    revision,
    width: info.width,
    height: info.height,
    created: new Date().toISOString(),
    size: bytes.length,
  };
  const dir = directory(root, target);
  const stage = join(dir, `.${id}`);
  await mkdir(stage, { recursive: true, mode: 0o700 });
  try {
    await writeFile(join(stage, "image"), bytes);
    await writeFile(join(stage, "info.json"), JSON.stringify(record));
    await rename(stage, join(dir, id));
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  return record;
}
export async function candidates(root: string, target: Target) {
  const dir = directory(root, target);
  const ids = await readdir(dir).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const records = await Promise.all(
    ids
      .filter((id) => /^[a-f0-9-]{36}$/.test(id))
      .map(async (id) => {
        try {
          const path = join(dir, id);
          const item: Candidate = JSON.parse(await readFile(join(path, "info.json"), "utf8"));
          if (
            typeof item.created !== "string" ||
            typeof item.source !== "string" ||
            !Number.isSafeInteger(item.width) ||
            !Number.isSafeInteger(item.height) ||
            !Number.isSafeInteger(item.size) ||
            item.id !== id ||
            item.pack !== target.pack ||
            item.row !== target.row
          )
            throw new GfError("GF_DROP_INVALID", "Candidate record does not match this asset.");
          const size = await stat(join(path, "image"))
            .then((s) => s.size)
            .catch((error) => {
              if (error.code === "ENOENT") return null;
              throw error;
            });
          return { ...item, missing: size !== item.size };
        } catch (error) {
          console.error(
            "[GF_DROP_INVALID] Cannot read candidate",
            id,
            error instanceof Error ? error.name : "Unknown error",
          );
          return { id, created: "", unreadable: true as const };
        }
      }),
  );
  return records.sort((a, b) => b.created.localeCompare(a.created));
}
