// A picture at the size a wall tile shows it. Pack paintings run to a megabyte each; a wall has
// dozens. Kept in memory by content, so a changed file is never shown from here. Server-only.
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { errorText } from "../errors.ts";
import { revision } from "./review.ts";

const WIDTH = 720;
/** Under this a file is sent as it is. */
const SMALL = 48 * 1024;
const MOST = 400;

const made = new Map<string, Promise<Buffer | null>>();

/** Null when the picture is small already or cannot be drawn: the file itself then says why. */
export function smallPicture(file: string, data: Buffer): Promise<Buffer | null> {
  if (data.length <= SMALL || !/\.(png|jpe?g|webp)$/i.test(file)) return Promise.resolve(null);
  const key = revision(file, data);
  const known = made.get(key);
  if (known) return known;
  const making = getSharp(undefined, undefined)(data, { limitInputPixels: 64_000_000 })
    .autoOrient()
    .resize(WIDTH, WIDTH, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer()
    .catch((error: unknown) => {
      console.error(`[GF_MEDIA_LOAD] no small copy of ${file}: ${errorText(error)}`);
      return null;
    });
  made.set(key, making);
  const [oldest] = made.keys();
  if (made.size > MOST && oldest !== undefined) made.delete(oldest);
  return making;
}
