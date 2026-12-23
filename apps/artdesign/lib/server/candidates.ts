import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { GfError } from "../errors.ts";
import type { Credit } from "./gamefoundry/contract.ts";
import { refuseLookOnly } from "./look-only.ts";
import { resolveInside } from "./packs.ts";
import { digest } from "./pair.ts";

type Target = { pack: string; row: string };
export type Candidate = Target & {
  id: string;
  source: string;
  width: number;
  height: number;
  revision: string | null;
  brief?: string | null;
  created: string;
  size: number;
  sha256?: string;
  /** Whose work it is, when it came from the open art catalog. It stays with the file. */
  credit?: Credit;
  generation?: { id: string; tool: string; model: string; cost: string; revision: string };
};
const directory = (root: string, { pack, row }: Target) =>
  join(root, "candidates", digest(JSON.stringify([pack, row])));
export const invalidCandidate = () =>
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
  brief: string | null = null,
  generation?: Candidate["generation"],
  credit?: Credit,
) {
  if (
    !bytes.length ||
    bytes.length > 16 * 1024 * 1024 ||
    !source ||
    /[\\/\0]/.test(source) ||
    source === ".." ||
    source === "."
  )
    throw invalidCandidate();
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
    failOn: "warning",
  });
  const info = await image.metadata().catch(() => {
    throw invalidCandidate();
  });
  if (!["png", "jpeg", "webp"].includes(info.format) || (info.pages ?? 1) > 1)
    throw invalidCandidate();
  // Decode all pixels before publishing the original bytes.
  await image
    .raw()
    .toBuffer()
    .catch(() => {
      throw invalidCandidate();
    });
  await refuseLookOnly(root, bytes);
  const id = randomUUID();
  const record: Candidate = {
    ...target,
    id,
    source,
    revision,
    brief,
    width: info.width,
    height: info.height,
    created: new Date().toISOString(),
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    ...(generation ? { generation } : {}),
    ...(credit ? { credit } : {}),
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
            (item.generation != null &&
              [item.generation.id, item.generation.cost, item.generation.revision].some(
                (field) => typeof field !== "string",
              )) ||
            typeof item.created !== "string" ||
            typeof item.source !== "string" ||
            (item.brief != null && typeof item.brief !== "string") ||
            (item.revision != null && typeof item.revision !== "string") ||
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

export async function readCandidate(root: string, target: Target, id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw invalidCandidate();
  const relative = join("candidates", digest(JSON.stringify([target.pack, target.row])), id);
  const info: Candidate = JSON.parse(
    await readFile(await resolveInside({ dir: root }, join(relative, "info.json")), "utf8"),
  );
  if (info.id !== id || info.row !== target.row || info.pack !== target.pack)
    throw invalidCandidate();
  const path = await resolveInside({ dir: root }, join(relative, "image"));
  if ((await stat(path)).size !== info.size || info.size > 16 * 1024 * 1024)
    throw invalidCandidate();
  const bytes = await readFile(path);
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
  });
  const { format } = await image.metadata().catch(() => {
    throw invalidCandidate();
  });
  if (!["png", "jpeg", "webp"].includes(format)) throw invalidCandidate();
  if (info.sha256 && createHash("sha256").update(bytes).digest("hex") !== info.sha256)
    throw invalidCandidate();
  return { info, bytes, image, format };
}
export async function candidateImage(root: string, target: Target, id: string, small = false) {
  const { image, format, bytes } = await readCandidate(root, target, id);
  const output = small
    ? await image
        .autoOrient()
        .resize(240, 144, { fit: "inside", withoutEnlargement: true })
        .webp()
        .toBuffer()
    : bytes;
  return new Response(new Uint8Array(output), {
    headers: {
      "Content-Type": small ? "image/webp" : `image/${format}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
