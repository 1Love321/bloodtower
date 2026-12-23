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
  /** A recording's file type. Left out for a picture. */
  sound?: SoundType;
  /** Zero for a recording. */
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
export type SoundType = "ogg" | "mp3" | "wav" | "m4a";
const SOUND_MIME: Record<SoundType, string> = {
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
/** Music is longer than a picture is large. */
export const SOUND_MAX_BYTES = 50 * 1024 * 1024;

/** What a recording is, by its first bytes: a name can be wrong. */
export function soundType(bytes: Buffer): SoundType | null {
  const text = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "wav";
  if (text(0, 4) === "OggS") return "ogg";
  if (text(4, 8) === "ftyp") return "m4a";
  if (text(0, 3) === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe6) === 0xe2))
    return "mp3";
  return null;
}
const directory = (root: string, { pack, row }: Target) =>
  join(root, "candidates", digest(JSON.stringify([pack, row])));
export const invalidCandidate = () =>
  new GfError(
    "GF_DROP_INVALID",
    "Choose a valid PNG, JPEG or WebP up to 16 MiB and 32 megapixels.",
  );
const badName = (source: string) =>
  !source || /[\\/\0]/.test(source) || source === ".." || source === ".";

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
  if (!bytes.length || bytes.length > 16 * 1024 * 1024 || badName(source)) throw invalidCandidate();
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
  return keep(root, target, bytes, {
    source,
    revision,
    brief,
    width: info.width,
    height: info.height,
    ...(generation ? { generation } : {}),
    ...(credit ? { credit } : {}),
  });
}

/** A recording as a take (#1252). Its samples are read by the page, which is what plays it. */
export async function addRecording(
  root: string,
  target: Target,
  source: string,
  revision: string | null,
  bytes: Buffer,
  brief: string | null = null,
  credit?: Credit,
) {
  const sound = soundType(bytes);
  if (!sound || bytes.length > SOUND_MAX_BYTES || badName(source))
    throw new GfError("GF_DROP_INVALID", "Choose a WAV, MP3, Ogg or M4A recording up to 50 MiB.");
  await refuseLookOnly(root, bytes);
  return keep(root, target, bytes, {
    source,
    sound,
    revision,
    brief,
    width: 0,
    height: 0,
    ...(credit ? { credit } : {}),
  });
}

async function keep(
  root: string,
  target: Target,
  bytes: Buffer,
  about: Omit<Candidate, "pack" | "row" | "id" | "created" | "size" | "sha256">,
): Promise<Candidate> {
  const id = randomUUID();
  const record: Candidate = {
    pack: target.pack,
    row: target.row,
    id,
    ...about,
    created: new Date().toISOString(),
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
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
  if (
    (await stat(path)).size !== info.size ||
    info.size > (info.sound ? SOUND_MAX_BYTES : 16 * 1024 * 1024)
  )
    throw invalidCandidate();
  const bytes = await readFile(path);
  if (info.sha256 && createHash("sha256").update(bytes).digest("hex") !== info.sha256)
    throw invalidCandidate();
  if (info.sound) {
    if (soundType(bytes) !== info.sound) throw invalidCandidate();
    return { info, bytes, image: null, format: info.sound };
  }
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
  });
  const { format } = await image.metadata().catch(() => {
    throw invalidCandidate();
  });
  if (!["png", "jpeg", "webp"].includes(format)) throw invalidCandidate();
  return { info, bytes, image, format };
}
export async function candidateImage(root: string, target: Target, id: string, small = false) {
  const { info, image, format, bytes } = await readCandidate(root, target, id);
  const output =
    small && image
      ? await image
          .autoOrient()
          .resize(240, 144, { fit: "inside", withoutEnlargement: true })
          .webp()
          .toBuffer()
      : bytes;
  return new Response(new Uint8Array(output), {
    headers: {
      "Content-Type": info.sound
        ? SOUND_MIME[info.sound]
        : small
          ? "image/webp"
          : `image/${format}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
