"use client";
import { useEffect, useRef, useState } from "react";
import type { Candidate } from "../lib/server/candidates.ts";
import { asNotice, call } from "./api.ts";

export function ArrivalPreview({ item }: { item: Candidate }) {
  const [scale, setScale] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const { pack, row, id } = item;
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
        event.source !== frame.current.contentWindow ||
        event.data !== "bt-arrival-ready"
      )
        return;
      frame.current.contentWindow.postMessage(packet, origin);
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => fail("GF_STAGE · TV preview expired. Reopen it from the gallery."),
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
      setSrc(`${origin}/art-preview`);
    }
    timer = window.setTimeout(
      () => fail("GF_STAGE · Start Bloodtower on this computer and reopen TV preview."),
      12000,
    );
    open().catch((e) => {
      const notice = asNotice(e);
      fail(`${notice.code} · ${notice.message}`);
    });
    return cleanup;
  }, [pack, row, id]);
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
  if (error) return <p role="alert">{error}</p>;
  return src ? (
    <iframe
      title="TV preview · Egan’s End"
      className="gallery-tv"
      style={{ transform: `translate(-50%,-50%) scale(${scale})` }}
      ref={frame}
      src={src}
      referrerPolicy="origin"
    />
  ) : (
    <p role="status">Preparing TV preview…</p>
  );
}
