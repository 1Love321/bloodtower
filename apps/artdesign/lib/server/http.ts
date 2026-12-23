// Shared helpers for the API route handlers. Server-only.
import type { WriteResult } from "../compile-report.ts";
import { type ApiError, type ErrorCode, errorText, GfError } from "../errors.ts";
import { autoCompile } from "./auto-compile.ts";
import type { Config } from "./config.ts";
import type { Opened } from "./edit.ts";

const STATUS: Partial<Record<ErrorCode, number>> = {
  GF_BAD_REQUEST: 400,
  GF_BASE_READONLY: 403,
  GF_READONLY: 403,
  GF_NOT_STORY: 409,
  GF_NOT_INHERITED: 409,
  GF_EXTEND_ASSET: 409,
  GF_MEDIA_PATH: 403,
  GF_PACK_UNKNOWN: 404,
  GF_ROW_UNKNOWN: 404,
  GF_MEDIA_READ: 404,
  GF_MEDIA_MISSING: 404,
  GF_MEDIA_ELSEWHERE: 404,
  GF_MEDIA_DAMAGED: 422,
  GF_MEDIA_DOWNLOAD: 502,
  GF_PACK_INVALID: 422,
  GF_AUTHORING_INVALID: 422,
  GF_BINDING_INVALID: 422,
  GF_NOT_EDITABLE: 409,
  GF_STUDIO: 422,
  GF_STAGE: 422,
  GF_RENDERER_MISSING: 409,
  GF_APPROVE_CONFIRM: 403,
  GF_ASSET_EXISTS: 409,
  GF_EDIT_CONFLICT: 409,
  GF_DROP_INVALID: 422,
  GF_LOOK_ONLY: 403,
  GF_AI_OFFLINE: 503,
  GF_AI_RESPONSE: 502,
};

/** Log the error with its code and turn it into `{ error: { code, message } }`. */
export function errorResponse(error: unknown, where: string): Response {
  const gf = error instanceof GfError ? error : undefined;
  const code: ErrorCode = gf?.code ?? "GF_INTERNAL";
  const message = errorText(error);
  console.error(`[${code}] ${where}: ${message}`);
  const body: ApiError = {
    error: { code, message, ...(gf?.conflict ? { conflict: gf.conflict } : {}) },
  };
  return Response.json(body, { status: STATUS[code] ?? 500 });
}

/** The request's JSON body as an object, or a GF_BAD_REQUEST error. */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    throw new GfError("GF_BAD_REQUEST", `the body is not JSON: ${errorText(error)}`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new GfError("GF_BAD_REQUEST", "the body must be a JSON object.");
  }
  return body as Record<string, unknown>;
}

export function stringField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || value === "") {
    throw new GfError("GF_BAD_REQUEST", `"${name}" must be a non-empty string.`);
  }
  return value;
}

/**
 * What the author's editor opened with (`opened`), and, once they chose to keep their version over a
 * newer one, that newer version (`over`). Required: without it a stale tab erases newer work.
 */
export function openedWith(body: Record<string, unknown>): Opened {
  if (!Object.hasOwn(body, "opened")) {
    throw new GfError("GF_BAD_REQUEST", '"opened" is missing: send the value the editor opened.');
  }
  return {
    opened: body.opened,
    ...(Object.hasOwn(body, "over") ? { over: body.over } : {}),
  };
}

/** A write's answer: ok, plus what the compile-on-save did (never fails the write). */
export async function saved(config: Config, packId: string): Promise<WriteResult> {
  return { ok: true, compile: await autoCompile(config, packId) };
}

/** Bound actual bytes, including multipart requests with no declared size. */
/** A form with one take: a picture up to 16 MiB or a recording up to 50 MiB. */
export async function takeForm(request: Request) {
  const limit = 51 * 1024 * 1024;
  const invalid = () =>
    new GfError("GF_DROP_INVALID", "Choose a picture up to 16 MiB or a recording up to 50 MiB.");
  if (!request.body || Number(request.headers.get("content-length")) > limit) throw invalid();
  let size = 0;
  const stream = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > limit) throw invalid();
        controller.enqueue(chunk);
      },
    }),
  );
  try {
    return Object.fromEntries(
      await new Response(stream, {
        headers: { "content-type": request.headers.get("content-type") ?? "" },
      }).formData(),
    );
  } catch {
    throw invalid();
  }
}
