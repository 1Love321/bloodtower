import { extname } from "node:path";
import { GfError } from "../../../lib/errors.ts";
import { loadConfig } from "../../../lib/server/config.ts";
import { errorResponse } from "../../../lib/server/http.ts";
import { readMedia } from "../../../lib/server/media-file.ts";
import { revision } from "../../../lib/server/review.ts";
import { smallPicture } from "../../../lib/server/small-picture.ts";

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

/** GET ?pack=<id>&file=<relative path>: one media file from a source pack folder. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const pack = url.searchParams.get("pack");
    const file = url.searchParams.get("file");
    if (!pack || !file) throw new GfError("GF_BAD_REQUEST", "pack and file are required.");
    const data = await readMedia(loadConfig(), pack, file);
    const expected = url.searchParams.get("revision");
    if (expected && revision(file, data) !== expected)
      throw new GfError("GF_MEDIA_READ", "Take changed. Reload to review it.");
    if (url.searchParams.get("size") === "small") {
      const small = await smallPicture(file, data);
      if (small) {
        return new Response(new Uint8Array(small), {
          headers: { "content-type": "image/webp", "cache-control": "no-store" },
        });
      }
    }
    const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
    const size = data.length;
    const headers = new Headers({
      "content-type": type,
      "cache-control": "no-store",
      "accept-ranges": "bytes",
      "content-length": String(size),
    });
    // WebKit probes audio with bytes=0-1. Ignore multipart requests and If-Range
    // because this route has no validator to confirm a previous representation.
    const range = request.headers.has("if-range") ? null : request.headers.get("range");
    const match = range?.match(/^bytes=(\d*)-(\d*)$/i);
    if (!match || (!match[1] && !match[2])) {
      return new Response(new Uint8Array(data), { headers });
    }
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (start > end) {
      headers.set("content-range", `bytes */${size}`);
      headers.set("content-length", "0");
      return new Response(null, { status: 416, headers });
    }
    headers.set("content-range", `bytes ${start}-${end}/${size}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers });
  } catch (error) {
    return errorResponse(error, "media");
  }
}
