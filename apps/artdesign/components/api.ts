// Client helpers for the API routes. Every failure becomes a Notice with its error code.
import { type AuthoringOp, opTarget } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { ApiError, EditConflict } from "../lib/errors.ts";
import type { Row } from "../lib/rows.ts";
import type { Opened } from "./opened.ts";

export type Notice = {
  inline?: boolean;
  code: string;
  message: string;
  /** A refused save: the newer version, and how to say "keep mine" for the next save. */
  conflict?: (EditConflict & { target: string; keepMine: () => void }) | undefined;
};

/** Call an API route. Resolves to the JSON body, or throws a Notice with the error code. */
export async function call<T>(
  url: string,
  method: string,
  body?: unknown,
  onConflict?: { target: string; keepMine: (stored: unknown) => void },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      url,
      body === undefined
        ? { method }
        : body instanceof FormData
          ? { method, body }
          : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    );
  } catch (error) {
    throw { code: "GF_NETWORK", message: String(error) } satisfies Notice;
  }
  const json = (await response.json().catch((error: unknown) => {
    throw { code: "GF_INTERNAL", message: `bad response: ${String(error)}` } satisfies Notice;
  })) as T | ApiError;
  if (!response.ok) {
    const apiError = (json as ApiError).error;
    throw {
      code: apiError?.code ?? "GF_INTERNAL",
      message: apiError?.message ?? response.statusText,
      ...(apiError?.conflict && onConflict
        ? {
            conflict: {
              ...apiError.conflict,
              target: onConflict.target,
              keepMine: () => onConflict.keepMine(apiError.conflict?.stored),
            },
          }
        : {}),
    } satisfies Notice;
  }
  return json as T;
}

export const asNotice = (error: unknown): Notice =>
  typeof error === "object" && error !== null && "code" in error && "message" in error
    ? (error as Notice)
    : { code: "GF_INTERNAL", message: String(error) };

type Written = { compile?: AutoCompile | undefined };

async function save(
  url: string,
  method: string,
  target: string,
  opened: Opened,
  body: Record<string, unknown>,
  next: unknown,
): Promise<Written> {
  const result = await call<Written>(
    url,
    method,
    opened.over.has(target) ? { ...body, over: opened.over.get(target) } : body,
    { target, keepMine: (stored) => opened.over.set(target, stored) },
  );
  opened.over.delete(target);
  opened.wrote.set(target, next);
  return result;
}

/** What `target` was when the edit began, or as this editor last wrote it. */
const start = (opened: Opened, target: string, first: () => unknown): unknown =>
  opened.wrote.has(target) ? opened.wrote.get(target) : first();

/** Save a row's stored value. `from` is where the edit started, for an editor that keeps count itself. */
export const saveRow = (
  pack: string,
  row: Row,
  value: unknown,
  opened: Opened,
  from?: unknown,
): Promise<Written> => {
  const before = opened.rows.find((item) => item.key === row.key) ?? row;
  return save(
    "/api/entry",
    "PUT",
    row.key,
    opened,
    {
      pack,
      row: row.key,
      value,
      opened: from ?? start(opened, row.key, () => before.editValue ?? before.value),
    },
    value,
  );
};

/** Send one authoring op with the value the editor opened, for the ops that replace one. */
export const saveOp = (pack: string, op: AuthoringOp, opened: Opened): Promise<Written> => {
  const name = "row" in op ? op.row : op.op === "binding.put" ? op.binding.id : "";
  const target = `${op.op}:${name}`;
  const found = opTarget(op, opened.rows, opened.authoring);
  return save(
    "/api/authoring",
    "POST",
    target,
    opened,
    { pack, ...op, opened: start(opened, target, () => found?.value ?? null) },
    found?.next ?? null,
  );
};
