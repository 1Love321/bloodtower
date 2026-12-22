// Client helpers for the API routes. Every failure becomes a Notice with its error code.
import type { ApiError } from "../lib/errors.ts";

export type Notice = { inline?: boolean; code: string; message: string };

/** Call an API route. Resolves to the JSON body, or throws a Notice with the error code. */
export async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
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
    } satisfies Notice;
  }
  return json as T;
}

export const asNotice = (error: unknown): Notice =>
  typeof error === "object" && error !== null && "code" in error && "message" in error
    ? (error as Notice)
    : { code: "GF_INTERNAL", message: String(error) };
