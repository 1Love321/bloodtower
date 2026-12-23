// One way out to GameFoundry (#1242, its docs/INTEGRATION_CONTRACT.md 0.2.0). Reads are GET. The few others
// are things an author presses a button for, and none is sent twice. Every request goes to the configured origin on a path built here, a redirect fails, and size and time are capped.
// URLs inside an answer are never followed.
import { errorText, GfError } from "../../errors.ts";

export const DEFAULT_URL = "http://127.0.0.1:8000";
const JSON_BYTES = 4 * 1024 * 1024;
export const FILE_BYTES = 50 * 1024 * 1024;
const JSON_MS = 15_000;
const FILE_MS = 60_000;

/** Where GameFoundry is and how to reach it. Tests give both. */
export type Source = {
  url?: string | undefined;
  fetch?: typeof fetch | undefined;
  /** A shorter limit than each request's own, in ms. */
  timeoutMs?: number | undefined;
};
export type Query = Record<string, string | number | undefined>;

/** GameFoundry answered, and the thing asked for is not there. */
export class NotThere extends GfError {}

const unusable = (what: string, cause?: unknown) =>
  new GfError("GF_AI_RESPONSE", `GameFoundry: ${what}.`, { cause });

function address(source: Source, parts: readonly string[], query: Query): URL {
  const given = source.url ?? process.env.GAMEFOUNDRY_URL;
  const text = given === undefined || given === "" ? DEFAULT_URL : given;
  if (!URL.canParse(text) || !/^https?:$/.test(new URL(text).protocol)) {
    throw new GfError("GF_AI_OFFLINE", "GAMEFOUNDRY_URL is not an http address.");
  }
  // `.` and `..` survive encodeURIComponent, and a URL then resolves them out of the path.
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\"))) {
    throw new GfError("GF_BAD_REQUEST", "that is not a path GameFoundry serves.");
  }
  const url = new URL(text);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${parts.map(encodeURIComponent).join("/")}`;
  url.search = "";
  url.hash = "";
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  return url;
}

async function read(response: Response, limit: number, path: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    // Leaving the loop cancels the rest of the body.
    if (size > limit) throw unusable(`${path} is larger than ${limit / 1024 / 1024} MB`);
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function get(
  source: Source,
  parts: readonly string[],
  query: Query,
  limit: number,
  ms: number,
  send?: { method: "POST" | "PUT"; body: Record<string, unknown> },
): Promise<{ bytes: Uint8Array; path: string }> {
  const url = address(source, parts, query);
  const path = url.pathname;
  const limitMs = Math.min(ms, source.timeoutMs ?? ms);
  /** Up but busy, or hung: from here they look the same, so say only what is known. */
  const slow = (error: unknown): GfError | undefined =>
    error instanceof Error && error.name === "TimeoutError"
      ? new GfError(
          "GF_AI_OFFLINE",
          `GameFoundry did not finish ${path} within ${limitMs / 1000} seconds.`,
          { cause: error },
        )
      : undefined;
  let response: Response;
  try {
    response = await (source.fetch ?? fetch)(url, {
      redirect: "error",
      signal: AbortSignal.timeout(limitMs),
      ...(send === undefined
        ? {}
        : {
            method: send.method,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(send.body),
          }),
    });
  } catch (error) {
    throw (
      slow(error) ??
      new GfError(
        "GF_AI_OFFLINE",
        `GameFoundry is not answering at ${url.origin} (${errorText(error)}).`,
        { cause: error },
      )
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404)
      throw new NotThere("GF_AI_RESPONSE", `GameFoundry has no ${path}.`);
    if (response.status === 503) {
      throw new GfError("GF_AI_OFFLINE", `GameFoundry cannot serve ${path} right now.`);
    }
    throw unusable(`${path} answered ${response.status}`);
  }
  try {
    return { bytes: await read(response, limit, path), path };
  } catch (error) {
    if (error instanceof GfError) throw error;
    throw slow(error) ?? unusable(`${path} did not arrive whole (${errorText(error)})`, error);
  }
}

export async function getJson(
  source: Source,
  parts: readonly string[],
  query: Query = {},
  ms: number = JSON_MS,
): Promise<unknown> {
  return parsed(await get(source, parts, query, JSON_BYTES, ms));
}

/** Only for something the author asked for: it changes what GameFoundry keeps, or makes it work. */
export async function postJson(
  source: Source,
  parts: readonly string[],
  body: Record<string, unknown>,
  ms: number,
  method: "POST" | "PUT" = "POST",
): Promise<unknown> {
  return parsed(await get(source, parts, {}, JSON_BYTES, ms, { method, body }));
}

function parsed({ bytes, path }: { bytes: Uint8Array; path: string }): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    throw unusable(`${path} is not JSON (${errorText(error)})`, error);
  }
}

export const getFile = async (source: Source, parts: readonly string[]): Promise<Uint8Array> =>
  (await get(source, parts, {}, FILE_BYTES, FILE_MS)).bytes;
