"use client";

// Why a picture or a recording did not open, in one sentence with one action (#1241). A failed
// `<img>` or `<audio>` says nothing about the cause, so the file is asked for once more and the
// answer read. The codes and addresses stay behind "Details" and in the log (decision 0003).
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { asNotice, call, type Notice } from "./api.ts";

type Cause = "missing" | "elsewhere" | "damaged" | "stopped" | "blocked" | "unknown";
export type MediaKind = "picture" | "recording";
type Problem = { url: string; cause: Cause; detail: string };

const WORDS: Record<Cause, { short: string; says: (what: MediaKind) => string; action: string }> = {
  missing: {
    short: "Missing",
    says: (what) => `The file for this ${what} is missing, so put it back or choose another take.`,
    action: "Look again",
  },
  elsewhere: {
    short: "Not downloaded",
    says: (what) => `This ${what} has not been downloaded to this computer.`,
    action: "Download it",
  },
  damaged: {
    short: "Damaged",
    says: (what) => `The file for this ${what} is damaged, so replace it or choose another take.`,
    action: "Check again",
  },
  stopped: {
    short: "ArtDesign stopped",
    says: (what) =>
      `This ${what} cannot open because ArtDesign has stopped; start it and reconnect.`,
    action: "Reconnect",
  },
  blocked: {
    short: "Did not start",
    says: (what) => `The browser did not start this ${what}.`,
    action: "Try again",
  },
  unknown: {
    short: "Did not open",
    says: (what) => `This ${what} did not open.`,
    action: "Try again",
  },
};

const CAUSES: Record<string, Cause> = {
  GF_MEDIA_MISSING: "missing",
  GF_MEDIA_ELSEWHERE: "elsewhere",
  GF_MEDIA_DAMAGED: "damaged",
};

/** Why the server refused a file. */
export async function refusal(response: Response): Promise<{ cause: Cause; detail: string }> {
  const status = `HTTP ${response.status}`;
  try {
    const { error } = (await response.json()) as { error: { code: string; message: string } };
    return {
      cause: CAUSES[error.code] ?? "unknown",
      detail: `${status} · ${error.code} · ${error.message}`,
    };
  } catch (error) {
    return { cause: "unknown", detail: `${status} · no readable reason: ${String(error)}` };
  }
}

async function isPicture(file: Blob): Promise<boolean> {
  try {
    (await createImageBitmap(file)).close();
    return true;
  } catch (error) {
    console.debug(`[GF_MEDIA_LOAD] the picture does not decode: ${String(error)}`);
    return false;
  }
}

/** Ask for a file that would not open again, to learn why. */
async function diagnose(url: string, cutOff: boolean): Promise<{ cause: Cause; detail: string }> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch (error) {
    return { cause: "stopped", detail: String(error) };
  }
  if (!response.ok) return refusal(response);
  // It came this time. Only a file that still will not open is damaged: the first try may have been
  // cut off.
  let whole: Blob;
  try {
    whole = await response.blob();
  } catch (error) {
    return { cause: "stopped", detail: String(error) };
  }
  const opens = cutOff || (whole.type.startsWith("image/") && (await isPicture(whole)));
  if (opens) return { cause: "unknown", detail: "the file arrived whole when asked for again" };
  return { cause: "damaged", detail: "the file arrived but would not open" };
}

// Every place showing a file that failed. A repair seen in one is tried in all of them.
const watchers = new Set<(url: string, stopped: boolean) => void>();

export type MediaTrouble = {
  problem: Problem | undefined;
  /** Goes up with each new try: a changed key or address loads the file afresh. */
  tries: number;
  /** Say that the file failed. With no cause given, the server is asked for it. */
  fail: (
    code: string,
    detail: string,
    known?: { cause: Cause; detail: string } | "cut off",
  ) => void;
  clear: () => void;
  retry: () => void;
};

export function useMediaProblem(url: string, onError?: (notice: Notice) => void): MediaTrouble {
  const [stored, setProblem] = useState<Problem>();
  const [tries, setTries] = useState(0);
  const problem = stored?.url === url ? stored : undefined;
  const now = useRef({ url, problem, onError, turn: 0 });
  Object.assign(now.current, { url, problem, onError });

  const clear = useCallback(() => {
    now.current.turn++;
    setProblem(undefined);
  }, []);
  const fail = useCallback<MediaTrouble["fail"]>((code, detail, known) => {
    const { url } = now.current;
    const turn = ++now.current.turn;
    const message = `${detail} (${url})`;
    console.error(`[${code}] ${message}`);
    const show = (found: { cause: Cause; detail: string }) =>
      setProblem({ url, cause: found.cause, detail: `${code} · ${message} · ${found.detail}` });
    show(
      typeof known === "object" ? known : { cause: "unknown", detail: "looking for the reason" },
    );
    now.current.onError?.({ code, message, inline: true });
    if (typeof known === "object") return;
    diagnose(url, known === "cut off").then(
      (found) => {
        console.error(`[${code}] ${url}: ${found.cause} · ${found.detail}`);
        if (now.current.turn === turn) show(found);
      },
      (error: unknown) => console.error(`[${code}] cannot find why ${url} failed: ${error}`),
    );
  }, []);
  const retry = useCallback(() => {
    const { url, problem } = now.current;
    for (const watcher of [...watchers]) watcher(url, problem?.cause === "stopped");
  }, []);

  useEffect(() => {
    const watcher = (repaired: string, stopped: boolean) => {
      const { url, problem } = now.current;
      if (!problem || (url !== repaired && !(stopped && problem.cause === "stopped"))) return;
      clear();
      setTries((n) => n + 1);
    };
    watchers.add(watcher);
    return () => {
      watchers.delete(watcher);
      now.current.turn++;
    };
  }, [clear]);

  return { problem, tries, fail, clear, retry };
}

/** One sentence and one action. `brief` is for a thumbnail that sits inside a button or a row. */
export function MediaProblem({
  trouble,
  what,
  brief,
  onRetry,
}: {
  trouble: MediaTrouble;
  what: MediaKind;
  brief?: boolean | undefined;
  /** Runs after the retry, in the same click: a browser starts sound only from a click. */
  onRetry?: (() => void) | undefined;
}) {
  const [download, setDownload] = useState<"busy" | Notice>();
  const { problem, retry } = trouble;
  if (!problem) return null;
  const words = WORDS[problem.cause];
  if (brief) {
    return (
      <span className="media-error" role="alert" title={`${words.says(what)} ${problem.detail}`}>
        <span aria-hidden="true">!</span> <span className="word">{words.short}</span>
      </span>
    );
  }
  const failed =
    problem.cause === "elsewhere" && typeof download === "object" ? download : undefined;
  const act = async () => {
    if (problem.cause === "elsewhere") {
      const query = new URL(problem.url, location.href).searchParams;
      setDownload("busy");
      try {
        await call("/api/media/download", "POST", {
          pack: query.get("pack"),
          file: query.get("file"),
        });
        setDownload(undefined);
      } catch (error) {
        const notice = asNotice(error);
        console.error(`[${notice.code}] ${notice.message}`);
        setDownload(notice);
        return;
      }
    }
    // Drawn at once, so that a player starts from its fresh address and not the failed one.
    flushSync(retry);
    onRetry?.();
  };
  return (
    <span className="media-problem" role="alert">
      <span>
        {failed
          ? `This ${what} did not download, so check the connection and try again.`
          : words.says(what)}
      </span>
      <button type="button" disabled={download === "busy"} onClick={() => void act()}>
        {download === "busy" ? "Downloading…" : words.action}
      </button>
      <details>
        <summary>Details</summary>
        <code>
          {failed && `${failed.code} · ${failed.message} · `}
          {problem.detail}
        </code>
      </details>
    </span>
  );
}

/**
 * The page arrives with its pictures in it, so one can fail before React listens for the error. A
 * picture that is finished but empty is asked for again, and this time the failure is heard.
 */
export const hearFailure = (img: HTMLImageElement | null | undefined): void => {
  if (img?.complete && img.naturalWidth === 0) img.setAttribute("src", img.src);
};

/** A stage's picture, or why it is not there. `children` draws it from the address it is given. */
export function MediaCanvas(props: {
  url: string;
  onError: (notice: Notice) => void;
  children: (src: string, onLoadError: () => void) => ReactNode;
}) {
  const trouble = useMediaProblem(props.url, props.onError);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => hearFailure(box.current?.querySelector("img")), []);
  if (trouble.problem) {
    return (
      <div className="card">
        <MediaProblem trouble={trouble} what="picture" />
      </div>
    );
  }
  return (
    <div ref={box} style={{ display: "contents" }}>
      {props.children(freshUrl(props.url, trouble.tries), () =>
        trouble.fail("GF_MEDIA_LOAD", "cannot load picture"),
      )}
    </div>
  );
}

/** The address for this try. A browser may answer a repeated one from memory. */
export const freshUrl = (url: string, tries: number): string =>
  tries === 0 ? url : `${url}${url.includes("?") ? "&" : "?"}try=${tries}`;
