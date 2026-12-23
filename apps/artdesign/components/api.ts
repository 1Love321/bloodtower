// Client helpers for the API routes. Every failure becomes a Notice with its error code.
import { type Authoring, type AuthoringOp, opTarget } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { ApiError, EditConflict } from "../lib/errors.ts";
import type { Row } from "../lib/rows.ts";

export type Notice = {
  inline?: boolean;
  code: string;
  message: string;
  /** A refused save: the newer version, and how to say "keep mine" for the next save. */
  conflict?: (EditConflict & { keepMine: () => void }) | undefined;
};

/** Call an API route. Resolves to the JSON body, or throws a Notice with the error code. */
export async function call<T>(
  url: string,
  method: string,
  body?: unknown,
  onConflict?: (stored: unknown) => void,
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
              keepMine: () => onConflict(apiError.conflict?.stored),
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

/** The newer versions the author has seen and chosen to replace, by what they replace. */
const kept = new Map<string, unknown>();

async function save(
  url: string,
  method: string,
  target: string,
  body: Record<string, unknown>,
): Promise<Written> {
  const result = await call<Written>(
    url,
    method,
    kept.has(target) ? { ...body, over: kept.get(target) } : body,
    (stored) => kept.set(target, stored),
  );
  kept.delete(target);
  return result;
}

/** Save a row's stored value. `row` is the one the editor opened: it says what the edit started from. */
export const saveRow = (
  pack: string,
  row: Row,
  value: unknown,
  opened: unknown = row.editValue ?? row.value,
): Promise<Written> =>
  save("/api/entry", "PUT", `${pack}:${row.key}`, {
    pack,
    row: row.key,
    value,
    opened,
  });

/** Send one authoring op with the value the editor opened, for the ops that replace one. */
export const saveOp = (
  pack: string,
  op: AuthoringOp,
  rows: readonly Row[],
  authoring: Authoring,
): Promise<Written> => {
  const name = "row" in op ? op.row : op.op === "binding.put" ? op.binding.id : "";
  return save("/api/authoring", "POST", `${pack}:${op.op}:${name}`, {
    pack,
    ...op,
    opened: opTarget(op, rows, authoring)?.value ?? null,
  });
};
