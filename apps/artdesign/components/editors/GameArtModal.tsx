"use client";

// Browse GameArt (#1030, #1049): a modal over Gamefoundry's catalog (`/api/art/*`) with one-click
// "Use as draft", which keeps the file's attribution (DEC-384: always a draft). When Gamefoundry is
// stopped the action is hidden, which is not an error.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AutoCompile } from "../../lib/compile-report.ts";
import type {
  GameArtItem,
  GameArtSearch as GameArtSearchAnswer,
} from "../../lib/server/gameart.ts";
import { asNotice, call, type Notice } from "../api.ts";
import type { EditorContext } from "./parts.tsx";

const KINDS = {
  image: ["image", "portrait", "mouth_set"],
  audio: ["sfx", "voice", "ambient", "music"],
} as const;

type Modality = keyof typeof KINDS;

const slug = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "gameart";

const freeId = (rows: EditorContext["rows"], stem: string): string => {
  const taken = new Set(rows.filter((row) => row.section === "assets").map((row) => row.id));
  let id = stem;
  for (let n = 2; taken.has(id); n++) id = `${stem}-${n}`;
  return id;
};

const previewUrl = (id: number, file: string): string =>
  `/api/gameart/media?${new URLSearchParams({ id: String(id), file })}`;

/** The writable pools that already hold an asset: where a new sibling of it may go. */
export const poolsWith = (rows: EditorContext["rows"], id: string): string[] =>
  rows
    .filter((row) => {
      const value = row.value as { type?: unknown; refs?: unknown };
      return (
        row.section === "assets" &&
        !row.readOnly &&
        value.type === "pool" &&
        Array.isArray(value.refs) &&
        value.refs.includes(id)
      );
    })
    .map((row) => row.key);

/** One catalog file with its preview, the id and kind it will get, and "Use as draft". */
function ArtFile(props: {
  item: GameArtItem;
  file: string;
  modality: Modality;
  kind: string;
  defaultId: string;
  busy: boolean;
  onAdd: (id: string, kind: string) => void;
  onError: (notice: Notice) => void;
}) {
  const { item, file } = props;
  // Until the author types one, the id follows the rows, so a taken one is not offered again.
  const [typed, setId] = useState<string | undefined>(undefined);
  const id = typed ?? props.defaultId;
  const [kind, setKind] = useState(
    (KINDS[props.modality] as readonly string[]).includes(props.kind)
      ? props.kind
      : KINDS[props.modality][0],
  );
  const [failed, setFailed] = useState(false);
  const loadError = () => {
    const message = `cannot load GameArt ${item.id}/${file}; the server log has the reason.`;
    console.error(`[GF_MEDIA_LOAD] ${message}`);
    setFailed(true);
    props.onError({ code: "GF_MEDIA_LOAD", message });
  };
  return (
    <li>
      {props.modality === "image" ? (
        // biome-ignore lint/performance/noImgElement: a catalog file, proxied by /api/gameart/media.
        <img className="art" src={previewUrl(item.id, file)} alt={file} onError={loadError} />
      ) : (
        // biome-ignore lint/a11y/useMediaCaption: a raw sound file being auditioned.
        <audio
          controls
          preload="none"
          src={previewUrl(item.id, file)}
          aria-label={file}
          onError={loadError}
        />
      )}
      {failed && (
        <span className="code" role="alert">
          GF_MEDIA_LOAD
        </span>
      )}
      <span className="mono small">{file}</span>
      <label className="field inline">
        <span>New id</span>
        <input value={id} onChange={(event) => setId(event.target.value)} />
      </label>
      <label className="field inline">
        <span>Kind</span>
        <select value={kind} onChange={(event) => setKind(event.target.value)}>
          {KINDS[props.modality].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="primary"
        disabled={props.busy || id.trim() === ""}
        onClick={() => props.onAdd(id.trim(), kind)}
      >
        Use as draft
      </button>
    </li>
  );
}

type ModalProps = {
  ctx: EditorContext;
  modalities: readonly Modality[];
  /** The kind offered first. */
  kind?: string | undefined;
  /** Pool rows the new asset may join. */
  pools?: readonly string[] | undefined;
  onAdded?: ((id: string, file: string | undefined) => void) | undefined;
  onClose: () => void;
};

export function GameArtModal(props: ModalProps) {
  const { ctx, onClose } = props;
  const router = useRouter();
  const [modality, setModality] = useState<Modality>(props.modalities[0] ?? "image");
  const [keyword, setKeyword] = useState("");
  const [tags, setTags] = useState("");
  const [pool, setPool] = useState("");
  const [answer, setAnswer] = useState<GameArtSearchAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<Notice | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await job();
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] GameArt: ${notice.message}`);
      setProblem(notice);
      ctx.notify(notice);
    } finally {
      setBusy(false);
    }
  };

  const search = (offset: number) =>
    void run(async () => {
      const params = new URLSearchParams({ modality });
      if (keyword.trim() !== "") params.set("q", keyword.trim());
      if (tags.trim() !== "") params.set("tags", tags.trim());
      if (offset > 0) params.set("offset", String(offset));
      const found = await call<GameArtSearchAnswer>(`/api/gameart?${params}`, "GET");
      setAnswer((before) =>
        offset > 0 && found.available && before?.available
          ? { ...found, items: [...before.items, ...found.items] }
          : found,
      );
    });

  const add = (item: GameArtItem, file: string, id: string, kind: string) =>
    void run(async () => {
      const body = await call<{ compile?: AutoCompile; asset?: { file?: string } }>(
        "/api/gameart",
        "POST",
        {
          pack: ctx.packId,
          gameartId: item.id,
          file,
          id,
          kind,
          ...(pool === "" ? {} : { pool }),
        },
      );
      setAdded(id);
      // The pack changed on disk: reload the rows, or a later pool save drops the new asset.
      router.refresh();
      if (body.compile?.status === "error") ctx.notify(body.compile.error);
      else if (body.compile?.status === "failed") {
        const first = body.compile.report.errors[0];
        if (first) ctx.notify({ code: first.code, message: first.message });
      }
      props.onAdded?.(id, body.asset?.file);
    });

  return createPortal(
    <div className="gameart-layer">
      <style href="artdesign-gameart" precedence="medium">
        {CSS}
      </style>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click shortcut; Escape and Close are the accessible paths */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div className="gameart-backdrop" onClick={onClose} />
      <div
        ref={panel}
        className="gameart-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Browse GameArt"
        tabIndex={-1}
      >
        <div className="gameart-head">
          <h2>Browse GameArt</h2>
          <button type="button" className="ghost" aria-label="Close GameArt" onClick={onClose}>
            ×
          </button>
        </div>
        <form
          className="row-form"
          onSubmit={(event) => {
            event.preventDefault();
            search(0);
          }}
        >
          <label className="field inline">
            <span>Keyword</span>
            <input value={keyword} onChange={(event) => setKeyword(event.target.value)} />
          </label>
          <label className="field inline">
            <span>Tags</span>
            <input
              value={tags}
              placeholder="comma-separated"
              onChange={(event) => setTags(event.target.value)}
            />
          </label>
          {props.modalities.length > 1 && (
            <label className="field inline">
              <span>Type</span>
              <select
                value={modality}
                disabled={busy}
                onChange={(event) => {
                  setModality(event.target.value as Modality);
                  setAnswer(null);
                }}
              >
                {props.modalities.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="submit" disabled={busy}>
            Search
          </button>
        </form>
        {props.pools !== undefined && props.pools.length > 0 && (
          <label className="field inline">
            <span>Also add to pool</span>
            <select value={pool} onChange={(event) => setPool(event.target.value)}>
              <option value="">none</option>
              {props.pools.map((key) => (
                <option key={key} value={key}>
                  {key.replace(/^assets:/, "")}
                </option>
              ))}
            </select>
          </label>
        )}
        {problem && (
          <p className="small gameart-error" role="alert">
            <span className="code">{problem.code}</span> {problem.message}
          </p>
        )}
        {added !== undefined && (
          <p className="small" role="status">
            Added {added} as a draft.
          </p>
        )}
        {answer !== null && !answer.available && (
          <p className="muted small">GameArt is off: {answer.reason}</p>
        )}
        {answer?.available && (
          <>
            <p className="muted small">{answer.total} found.</p>
            <ul className="gameart-results">
              {answer.items.map((item) => (
                <li key={item.id}>
                  <strong>{item.title}</strong>{" "}
                  <span className="muted small">
                    {item.author || "author unavailable"} ·{" "}
                    {item.licenses.join(", ") || "licence unavailable"}
                    {item.tags.length > 0 && ` · ${item.tags.join(", ")}`}
                  </span>
                  {item.files.length === 0 ? (
                    <p className="muted small">
                      No downloaded file; fetch it in Gamefoundry first.
                    </p>
                  ) : (
                    <ul>
                      {item.files.map((file) => (
                        <ArtFile
                          key={`${modality}:${file.name}`}
                          item={item}
                          file={file.name}
                          modality={modality}
                          kind={props.kind ?? KINDS[modality][0]}
                          defaultId={freeId(ctx.rows, slug(item.title))}
                          busy={busy || ctx.busy}
                          onAdd={(id, kind) => add(item, file.name, id, kind)}
                          onError={ctx.notify}
                        />
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            {answer.hasMore && (
              <button type="button" disabled={busy} onClick={() => search(answer.items.length)}>
                More
              </button>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

type Probe =
  | { state: "asking" }
  | { state: "on" }
  | { state: "off" }
  | ({ state: "error" } & Notice);

/**
 * "Browse GameArt", shown only while Gamefoundry's catalog answers. It is asked when the button's
 * tab first opens. A stopped Gamefoundry hides the action; a broken answer is shown with its code.
 */
export function GameArtButton(props: Omit<ModalProps, "onClose"> & { open?: boolean | undefined }) {
  const { open = true, ctx } = props;
  const [probe, setProbe] = useState<Probe>({ state: "asking" });
  const [browsing, setBrowsing] = useState(false);
  const asked = useRef(false);
  const notify = useRef(ctx.notify);
  notify.current = ctx.notify;
  const modality = props.modalities[0] ?? "image";

  useEffect(() => {
    if (!open || asked.current) return;
    asked.current = true;
    call<GameArtSearchAnswer>(`/api/gameart?modality=${modality}`, "GET").then(
      (answer) => setProbe({ state: answer.available ? "on" : "off" }),
      (error: unknown) => {
        const notice = asNotice(error);
        console.error(`[${notice.code}] GameArt status: ${notice.message}`);
        setProbe({ state: "error", ...notice });
        notify.current(notice);
      },
    );
  }, [open, modality]);

  return (
    <div className="gameart-action">
      {probe.state === "on" && (
        <button type="button" onClick={() => setBrowsing(true)}>
          Browse GameArt
        </button>
      )}
      {probe.state === "off" && (
        <p className="muted small">GameArt is off: Gamefoundry is not running.</p>
      )}
      {probe.state === "error" && (
        <p className="small" role="alert">
          <span className="code">{probe.code}</span> {probe.message}
        </p>
      )}
      {browsing && <GameArtModal {...props} onClose={() => setBrowsing(false)} />}
    </div>
  );
}

const CSS = `
.gameart-layer { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; }
.gameart-backdrop { position: absolute; inset: 0; background: rgb(0 0 0 / 55%); }
.gameart-modal { position: relative; width: min(880px, 92vw); max-height: 86vh; overflow: auto; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 24px; }
.gameart-head { display: flex; justify-content: space-between; align-items: center; }
.gameart-head h2 { font-size: 18px; margin: 0; }
.gameart-results { list-style: none; padding: 0; display: grid; gap: 16px; }
.gameart-results ul { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }
.gameart-results ul li { display: flex; flex-direction: column; gap: 8px; border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
.gameart-results .art { width: 100%; height: 120px; object-fit: contain; }
.gameart-results audio { width: 100%; }
.gameart-error { color: var(--error); }
`;
