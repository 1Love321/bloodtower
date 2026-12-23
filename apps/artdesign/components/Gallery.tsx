import { useEffect, useRef, useState } from "react";
import "./gallery.css";
import type { Candidate } from "../lib/server/candidates.ts";
import { ArrivalPreview, type View } from "./ArrivalPreview.tsx";
import { asNotice } from "./api.ts";

function Artwork({ item, small = false }: { item: Candidate; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return small ? (
      <span>Unavailable</span>
    ) : (
      <div role="alert">
        GF_MEDIA_LOAD · Check {item.source} in the candidate library.{" "}
        <button type="button" onClick={() => setFailed(false)}>
          Retry
        </button>
      </div>
    );
  const src = `/api/workbench?${new URLSearchParams({ pack: item.pack, row: item.row, id: item.id, size: small ? "thumb" : "full" })}`;
  return (
    // biome-ignore lint/performance/noImgElement: same-origin local artwork and dedicated thumbnails
    <img
      alt={small ? "" : item.source}
      src={src}
      loading={small ? "lazy" : "eager"}
      onError={() => {
        console.error("[GF_MEDIA_LOAD]", item.id);
        setFailed(true);
      }}
    />
  );
}

export function Gallery({
  adopt,
  items,
  initial,
  brief,
  close,
}: {
  adopt: ((item: Candidate) => Promise<void>) | undefined;
  items: Candidate[];
  initial: string;
  brief: string | null;
  close: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  async function save(item: Candidate) {
    if (!adopt || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      await adopt(item);
    } catch (error) {
      const notice = asNotice(error);
      console.error(notice.code, notice.message);
      setFailure({ id: item.id, message: `${notice.code} · ${notice.message}` });
    } finally {
      setSaving(false);
    }
  }
  const [preview, setPreview] = useState(false);
  const [view, setView] = useState<View>("players");
  const dialog = useRef<HTMLDialogElement>(null);
  const [first, setFirst] = useState(initial);
  const [second, setSecond] = useState<string | null>(null);
  const [side, setSide] = useState(0);
  const selected = second ? [first, second] : [first];
  const current = selected[side];
  const active = items.find((item) => item.id === current);
  const visible = selected.flatMap((id) => items.filter((item) => item.id === id));
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  function choose(id: string) {
    if (selected.includes(id)) {
      setSide(selected.indexOf(id));
      return;
    }
    if (side === 0) setFirst(id);
    else setSecond(id);
  }
  function step(delta: number) {
    const options = items.filter((item) => item.id !== selected[1 - side]);
    const index = options.findIndex((item) => item.id === current);
    const next = options[(index + delta + options.length) % options.length];
    if (next) choose(next.id);
  }
  function single(id: string) {
    setFirst(id);
    setSecond(null);
    setSide(0);
  }
  return (
    <dialog
      className="gallery"
      aria-label="Candidate gallery"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
      onKeyDown={(e) => {
        if (saving) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          step(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <header inert={saving}>
        <strong>{items[0]?.row.slice(7)}</strong>
        <button
          type="button"
          disabled={preview || items.length < 2}
          onClick={() => {
            if (second) {
              single(current ?? first);
              return;
            }
            const other = items.find((item) => item.id !== first);
            if (other) {
              setSecond(other.id);
              setSide(1);
            }
          }}
        >
          {second ? "Single view" : "Compare"}
        </button>
        <button type="button" onClick={() => single(items[0]?.id ?? first)}>
          Latest
        </button>
        {active?.row === "assets:bd.egans-end" && (
          <button
            type="button"
            aria-pressed={preview}
            onClick={() => {
              single(active.id);
              setPreview(!preview);
            }}
          >
            {preview ? "Close TV preview" : "Preview on TV"}
          </button>
        )}
        {active && adopt && (
          <button type="button" className="gallery-adopt" onClick={() => void save(active)}>
            {saving ? "Saving…" : "Use as draft"}
          </button>
        )}
        <button type="button" onClick={close}>
          Done
        </button>
      </header>
      {preview && active ? (
        <div className="gallery-tv-stage">
          <ArrivalPreview key={active.id} item={active} view={view} onView={setView} />
        </div>
      ) : (
        <div inert={saving} className="gallery-stage" data-compare={!!second}>
          {visible.map((item, index) => (
            <figure key={item.id}>
              {second && (
                <button type="button" aria-pressed={index === side} onClick={() => setSide(index)}>
                  {index === 0 ? "Left" : "Right"} · {item.source}
                </button>
              )}
              <div className="gallery-art">
                <Artwork item={item} />
              </div>
              <figcaption>
                <strong>
                  {item.source} · {item.width} × {item.height}
                </strong>
                <h3>Brief at import</h3>
                <p>{item.brief ?? "No brief recorded for this image."}</p>
                {(item.brief ?? null) !== brief && (
                  <>
                    <h3>Current saved brief</h3>
                    <p>{brief ?? "No saved brief."}</p>
                  </>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {failure && failure.id === current && (
        <div className="gallery-error" role="alert">
          {failure.message}
        </div>
      )}
      <section inert={saving} className="gallery-strip" aria-label="Candidate thumbnails">
        {items.map((item, i) => (
          <button
            type="button"
            key={item.id}
            aria-label={`View ${item.source}, candidate ${items.length - i}`}
            aria-pressed={current === item.id}
            onClick={() => choose(item.id)}
          >
            <Artwork item={item} small />
            <span>{i === 0 ? "Latest" : `#${items.length - i}`}</span>
          </button>
        ))}
      </section>
    </dialog>
  );
}
