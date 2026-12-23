// The reference library is for looking only (Bob, #1237): nothing from it becomes a take, goes into a
// pack or reaches a provider. Every library picture this app shows is remembered by how it looks, so
// one that comes back by drag, by copy and paste or at another size is still refused. A sound is
// remembered by its exact bytes.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { errorText, GfError } from "../errors.ts";
import { digest } from "./pair.ts";

const SIDE = 32;
/** The mean step, out of 255, under which two small copies are one picture. */
const CLOSE = 1.5;
const dirOf = (root: string) => join(root, "look-only");

/** The picture at 32 × 32, after its shape. Null when it is no picture. */
async function look(bytes: Uint8Array): Promise<Buffer | null> {
  try {
    const image = getSharp(undefined, undefined)(Buffer.from(bytes), {
      limitInputPixels: 64_000_000,
    }).autoOrient();
    const { info } = await image.clone().toBuffer({ resolveWithObject: true });
    const pixels = await image
      .flatten({ background: "#000" })
      .toColourspace("srgb")
      .removeAlpha()
      .resize(SIDE, SIDE, { fit: "fill" })
      .raw()
      .toBuffer();
    const shape = Buffer.alloc(4);
    shape.writeFloatBE(info.width / info.height);
    return Buffer.concat([shape, pixels]);
  } catch (error) {
    // A sound or a damaged file. Whoever takes the bytes checks what they are.
    console.debug(`[look-only] not a picture: ${errorText(error)}`);
    return null;
  }
}

const heard = (bytes: Uint8Array) => `sound-${createHash("sha256").update(bytes).digest("hex")}`;

export async function rememberLookOnly(root: string, from: string, bytes: Uint8Array) {
  const seen = await look(bytes);
  await mkdir(dirOf(root), { recursive: true, mode: 0o700 });
  const name = seen ? digest(from) : heard(bytes);
  await writeFile(join(dirOf(root), name), seen ?? "", { mode: 0o600 });
}

function alike(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length || Math.abs(a.readFloatBE() / b.readFloatBE() - 1) > 0.02) return false;
  let total = 0;
  for (let i = 4; i < a.length; i++) total += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return total / (a.length - 4) < CLOSE;
}

const refused = () =>
  new GfError(
    "GF_LOOK_ONLY",
    "This is from your reference library, which is for looking only. It was not added.",
  );

/** Throws when these bytes are a sound, or show a picture, from the reference library. */
export async function refuseLookOnly(root: string, bytes: Uint8Array): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dirOf(root));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const mine = await look(bytes);
  if (!mine) {
    if (names.includes(heard(bytes))) throw refused();
    return;
  }
  for (const name of names) {
    if (name.startsWith("sound-")) continue;
    if (alike(mine, await readFile(join(dirOf(root), name)))) throw refused();
  }
}
