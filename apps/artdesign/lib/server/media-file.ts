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

/**
 * A picture cut short, as by a copy that stopped. Browsers draw what is there and report nothing, so
 * the file's own end is checked: a PNG closes with IEND and a WebP states its length.
 */
export const isCutShort = (data: Buffer): boolean => {
  if (data.length === 0) return true;
  if (data.toString("latin1", 1, 4) === "PNG") return !data.includes("IEND");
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
