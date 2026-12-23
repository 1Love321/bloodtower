// Reading one media file of a pack, and telling a missing file from one git-lfs has not fetched
// (#1241). Server-only.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { promisify } from "node:util";
import { errorText, GfError } from "../errors.ts";
import type { Config } from "./config.ts";
import { resolveMediaFile } from "./packs.ts";

/** The small text file git leaves in place of media it has not downloaded. */
export const isPointer = (data: Buffer): boolean =>
  data.subarray(0, 42).toString("latin1").startsWith("version https://git-lfs.github.com/spec/");

/** An M4A is a row of boxes that state their lengths. It needs its index and its sound, both whole. */
function lacksSound(data: Buffer): boolean {
  const whole = new Set<string>();
  for (let at = 0; at + 8 <= data.length; ) {
    let size = data.readUInt32BE(at);
    if (size === 1 && at + 16 <= data.length) size = Number(data.readBigUInt64BE(at + 8));
    // Nought means "to the end of the file".
    if (size === 0) size = data.length - at;
    if (size < 8 || at + size > data.length) break;
    whole.add(data.toString("latin1", at + 4, at + 8));
    at += size;
  }
  return !whole.has("moov") || !whole.has("mdat");
}

/**
 * A file cut short, as by a copy that stopped. Browsers draw what there is of a picture and report
 * nothing, and WebKit may never answer for a recording, so the file's own end is checked: a PNG
 * closes with IEND, a WebP states its length and an M4A the length of each part.
 */
export const isCutShort = (data: Buffer): boolean => {
  if (data.length === 0) return true;
  if (data.toString("latin1", 1, 4) === "PNG") return !data.includes("IEND");
  if (data.toString("latin1", 4, 8) === "ftyp") return lacksSound(data);
  const webp =
    data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP";
  return webp && data.readUInt32LE(4) + 8 > data.length;
};

const isAbsent = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

async function open(
  config: Config,
  packId: string,
  file: string,
): Promise<{ path: string; data: Buffer }> {
  try {
    const path = await resolveMediaFile(config, packId, file);
    return { path, data: await readFile(path) };
  } catch (error) {
    if (isAbsent(error) || (error instanceof GfError && isAbsent(error.cause))) {
      throw new GfError("GF_MEDIA_MISSING", `no file ${packId}/${file}.`, { cause: error });
    }
    if (error instanceof GfError) throw error;
    throw new GfError("GF_MEDIA_READ", `cannot read ${packId}/${file}: ${errorText(error)}`, {
      cause: error,
    });
  }
}

export async function readMedia(config: Config, packId: string, file: string): Promise<Buffer> {
  const { data } = await open(config, packId, file);
  if (isPointer(data)) {
    throw new GfError(
      "GF_MEDIA_ELSEWHERE",
      `${packId}/${file} is a git-lfs pointer: its content was never downloaded.`,
    );
  }
  if (isCutShort(data)) {
    throw new GfError("GF_MEDIA_DAMAGED", `${packId}/${file} ends early (${data.length} bytes).`);
  }
  return data;
}

/** Download one file with `git lfs pull`. A file that is already here is left alone. */
export async function downloadMedia(config: Config, packId: string, file: string): Promise<void> {
  const { path, data } = await open(config, packId, file);
  if (!isPointer(data)) return;
  const cwd = dirname(path);
  const git = async (...args: string[]): Promise<string> => {
    try {
      const { stdout } = await promisify(execFile)("git", args, {
        cwd,
        timeout: 120_000,
        // No terminal to answer in: a missing sign-in fails instead of waiting.
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
      return stdout.replace(/\n$/, "");
    } catch (error) {
      throw new GfError("GF_MEDIA_DOWNLOAD", `git ${args[0]}: ${errorText(error)}`, {
        cause: error,
      });
    }
  };
  // `--include` takes patterns, split at commas: match the name's special characters as themselves.
  const name = `${await git("rev-parse", "--show-prefix")}${basename(path)}`;
  await git("lfs", "pull", `--include=/${name.replace(/[*?[\]\\,]/g, "?")}`, "--exclude=");
  if (isPointer((await open(config, packId, file)).data)) {
    throw new GfError("GF_MEDIA_DOWNLOAD", `git lfs pull did not bring ${packId}/${file}.`);
  }
}
