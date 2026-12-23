"use client";
import { useEffect, useRef, useState } from "react";
import type { Candidate } from "../lib/server/candidates.ts";
import { asNotice, call } from "./api.ts";

/** How long Bloodtower has to answer at all before it counts as stopped. */
const ANSWER_MS = 1500;
/** How long a Bloodtower that answers has to draw the TV. */
const DRAW_MS = 12000;

/** Whether anything answers at Bloodtower's address. The answer itself cannot be read across origins. */
async function answers(origin: string, closed: AbortSignal): Promise<boolean> {
  try {
    await fetch(`${origin}/health`, {
      mode: "no-cors",
      cache: "no-store",
      signal: AbortSignal.any([closed, AbortSignal.timeout(ANSWER_MS)]),
    });
    return true;
  } catch (error) {
    if (!closed.aborted) console.error(`[GF_STAGE] ${origin} did not answer: ${String(error)}`);
    return false;
  }
}

export function ArrivalPreview({ item }: { item: Candidate }) {
  const [scale, setScale] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { pack, row, id } = item;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` opens the preview again.
  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    let timer: number;
    let origin = "";
    let packet: { type: string; image: Blob; caption: string; expires: number } | null = null;
    function cleanup() {
      disposed = true;
      controller.abort();
      packet = null;
      window.clearTimeout(timer);
      window.removeEventListener("message", ready);
    }
    function fail(message: string) {
      if (disposed) return;
      cleanup();
      console.error(message);
      setError(message);
    }
    function ready(event: MessageEvent) {
      if (
        !packet ||
        event.origin !== origin ||
        !frame.current?.contentWindow ||
        event.source !== frame.current.contentWindow
      )
        return;
      // An older build says it is ready in other words, and covers the painting with the village.
      const says = event.data === "bt-arrival-ready" ? event.data : event.data?.type;
      if (says !== "bt-arrival-ready") return;
      if (event.data.shows !== "story-painting")
        return fail(
          "GF_STAGE · This Bloodtower is older than ArtDesign. Build it again, then try again.",
        );
      frame.current.contentWindow.postMessage(packet, origin);
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => fail("GF_STAGE · TV preview expired."),
        packet.expires - Date.now(),
      );
      packet = null;
    }
    async function open() {
      const scene = await call<{ origin: string; caption: string }>("/api/workbench", "POST", {
        action: "arrival",
        pack,
        row,
      });
      if (disposed) return;
      if (!(await answers(scene.origin, controller.signal)))
        return fail(
          "GF_STAGE · Bloodtower is not running on this computer. Start it, then try again.",
        );
      const response = await fetch(
        `/api/workbench?${new URLSearchParams({ pack, row, id, size: "full" })}`,
        { signal: controller.signal, cache: "no-store" },
      );
      if (!response.ok)
        throw { code: "GF_MEDIA_READ", message: "Candidate unavailable. Reopen the gallery." };
      const image = await response.blob();
      if (disposed) return;
      origin = scene.origin;
      packet = { type: "bt-arrival", caption: scene.caption, image, expires: Date.now() + 300000 };
      window.addEventListener("message", ready);
      timer = window.setTimeout(
        () =>
          fail(
            "GF_STAGE · Bloodtower is running but did not show the TV. Build it again, then try again.",
          ),
        DRAW_MS,
      );
      setSrc(`${origin}/art-preview`);
    }
    open().catch((e) => {
      const notice = asNotice(e);
      fail(`${notice.code} · ${notice.message}`);
    });
    return cleanup;
  }, [pack, row, id, attempt]);
  useEffect(() => {
    if (!src || error) return;
    const container = frame.current?.parentElement;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setScale(Math.min(entry.contentRect.width / 1920, entry.contentRect.height / 1080));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [src, error]);
  if (error)
    return (
      <div className="gallery-tv-error">
        <p role="alert">{error}</p>
        <button
          type="button"
          onClick={() => {
            setSrc("");
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  if (!src) return <p role="status">Preparing TV preview…</p>;
  return (
    <div className="gallery-tv-view">
      <div className="gallery-tv-bar">
        <p role="note">
          Players see this the first time they arrive. Later visits show the village picture.
        </p>
      </div>
      <div className="gallery-tv-frame">
        <iframe
          title="TV preview · Egan’s End"
          className="gallery-tv"
          style={{ transform: `translate(-50%,-50%) scale(${scale})` }}
          ref={frame}
          src={src}
          referrerPolicy="origin"
        />
      </div>
    </div>
  );
}
