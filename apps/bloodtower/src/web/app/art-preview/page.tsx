"use client";
import { StagePlayer } from "@dark-tower/stage-player";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CoreStoryBoard } from "../../components/board/CoreStoryBoard.tsx";
import {
  ARRIVAL_READY,
  type ArrivalView,
  arrivalLibrary,
  firstArrival,
  isArrivalView,
  isolatePreviewLog,
  validArrival,
} from "./arrival.ts";
import "./preview.css";

function Scene({
  url,
  caption,
  view,
  fail,
}: {
  url: string;
  caption: string;
  view: ArrivalView;
  fail: (message: string, code: string) => void;
}) {
  const [slot, setSlot] = useState<Element | null>(null);
  const library = useMemo(() => arrivalLibrary(url), [url]);
  useEffect(() => setSlot(document.querySelector("[data-board-art-stage]")), []);
  return (
    <div className="arrival-preview" data-view={view}>
      <CoreStoryBoard view={firstArrival(caption)} voiceVolume={0} />
      {slot &&
        createPortal(
          <div
            className="bt-stage-layer bt-stage-layer--framed"
            data-beat="space.arrive"
            data-binding="egans-end-first"
          >
            <StagePlayer
              library={library}
              beat={{ id: "space.arrive", ref: "seq.egans-end.first", key: 1 }}
              seed="ruined-keep:1"
              variant={0}
              muted
              onError={fail}
            />
          </div>,
          slot,
        )}
    </div>
  );
}

export default function Preview() {
  const [scene, setScene] = useState<{ url: string; caption: string } | null>(null);
  const [view, setView] = useState<ArrivalView>("players");
  const [error, setError] = useState("");
  useEffect(() => {
    if (
      window.parent === window ||
      !/^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(document.referrer)
    ) {
      setError("Open this TV preview from ArtDesign.");
      return;
    }
    const restoreLog = isolatePreviewLog();
    const origin = new URL(document.referrer).origin;
    let url: string | undefined;
    let timer: number;
    function switchView(event: MessageEvent) {
      if (
        event.source === window.parent &&
        event.origin === origin &&
        event.data?.type === "bt-arrival-view" &&
        isArrivalView(event.data.view)
      )
        setView(event.data.view);
    }
    function clear() {
      window.removeEventListener("message", receive);
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    }
    function end() {
      clear();
      setScene(null);
      setError("TV preview expired. Reopen it from the gallery.");
    }
    function receive(event: MessageEvent) {
      if (
        event.source !== window.parent ||
        event.origin !== origin ||
        event.data?.type !== "bt-arrival"
      )
        return;
      clear();
      if (!validArrival(event.data, Date.now())) {
        console.error("[GF_STAGE] Invalid or expired TV preview.");
        setError("Invalid or expired TV preview. Reopen it from the gallery.");
        return;
      }
      const { image, caption, expires } = event.data;
      setView(event.data.view);
      url = URL.createObjectURL(image);
      setScene({ url, caption });
      timer = window.setTimeout(end, expires - Date.now());
    }
    window.addEventListener("message", receive);
    window.addEventListener("message", switchView);
    timer = window.setTimeout(end, 15000);
    window.parent.postMessage(ARRIVAL_READY, origin);
    return () => {
      window.removeEventListener("message", switchView);
      clear();
      restoreLog();
    };
  }, []);
  if (error) return <p role="alert">GF_STAGE · {error}</p>;
  return scene ? (
    <Scene
      {...scene}
      view={view}
      fail={(message, code) => {
        console.error(`[GF_STAGE] ${code}: ${message}`);
        setError("Cannot display this candidate.");
      }}
    />
  ) : (
    <p role="status">Preparing TV preview…</p>
  );
}
