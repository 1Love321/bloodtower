import { useEffect, useRef, useState } from "react";
import type { AutoCompile, ReportIssue } from "../lib/compile-report.ts";
import type { Row } from "../lib/rows.ts";
import { packMediaUrl } from "../lib/stage.ts";
import { asNotice, call, type Notice } from "./api.ts";
import type { StudioContext } from "./studio-context.ts";

export type Snapshot = {
  sources: { pack: string; note: string }[];
  errors: ReportIssue[];
  checked: string;
  revisions: Record<string, string>;
  /** Pictures the look for flat stand-ins could not open. */
  unreadable: { pack: string; key: string; file: string; message: string }[];
};

/** Pictures that are still one flat colour. A character or beat showing one is not counted again. */
export const standInsOf = (rows: readonly Row[]): Row[] =>
  rows.filter((row) => row.standIn && row.section === "assets");

/** A row's marks. A flat stand-in never reads as final. */
export function StatusBadges({ row }: { row: Row }) {
  const statuses = (row.beat?.statuses ?? [row.status]).filter(
    (status) => !row.standIn || status !== "final",
  );
  return (
    <>
      {row.standIn && <span className="badge needs-art">Needs art</span>}
      {statuses.map((status) => (
        <span key={status} className={`badge status-${status}`}>
          {status}
        </span>
      ))}
    </>
  );
}

export function Release({
  snapshot,
  rows,
  open,
  recheck,
}: {
  snapshot: Snapshot;
  rows: readonly Row[];
  open: (pack: string, key: string, review: boolean) => void;
  recheck: () => void;
}) {
  const issues = snapshot.errors;
  const flat = standInsOf(rows).length;
  return (
    <section className="release">
      <h2>{issues.length ? "Release blockers" : "Local release checks passed"}</h2>
      {flat > 0 && (
        <p className="needs-art-note">
          {flat === 1
            ? "1 picture is still a flat stand-in."
            : `${flat} pictures are still flat stand-ins.`}{" "}
          The release checks do not look for this.
        </p>
      )}
      <p className="muted">
        Local files · {snapshot.checked.slice(11, 19)} UTC. Other machines need the published pack
        changes.
      </p>
      {snapshot.sources.map((source) => (
        <p key={source.pack}>
          <strong>{source.pack}</strong> · {source.note}
        </p>
      ))}
      <button type="button" onClick={recheck}>
        Check again
      </button>
      {snapshot.unreadable.length > 0 && (
        <section>
          <h3>Pictures that could not be read</h3>
          {snapshot.unreadable.map((item) => (
            <div key={item.key} className="blocker">
              <button type="button" onClick={() => open(item.pack, item.key, false)}>
                {item.file}
              </button>
              <p>
                <span className="code">GF_MEDIA_READ</span> {item.message}
              </p>
            </div>
          ))}
        </section>
      )}
      {Array.from(new Set(issues.map((i) => i.pack))).map((pack) => (
        <section key={pack}>
          <h3>{pack}</h3>
          {issues
            .filter((i) => i.pack === pack)
            .map((i) => {
              // IDs can contain dots. Prefer an exact match, then the longest row prefix.
              const path = i.path.replace(/^(assets|characters|quests|beats)\./, "$1:");
              const key = rows
                .filter(
                  (row) =>
                    path === row.key ||
                    path.startsWith(`${row.key}.`) ||
                    path.startsWith(`${row.key}[`),
                )
                .sort((a, b) => b.key.length - a.key.length)[0]?.key;
              return (
                <div key={JSON.stringify(i)} className="blocker">
                  {key ? (
                    <button type="button" onClick={() => open(pack, key, i.code === "asset-draft")}>
                      {i.path}
                    </button>
                  ) : (
                    <strong>{i.path}</strong>
                  )}
                  <p>{i.message}</p>
                </div>
              );
            })}
        </section>
      ))}
    </section>
  );
}

export function Review({
  ctx,
  initial,
  close,
}: {
  ctx: StudioContext;
  initial: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState(initial);
  const [light, setLight] = useState(false);
  const [loaded, setLoaded] = useState("");
  const [approvalError, setApprovalError] = useState<Notice>();
  const [approved, setApproved] = useState<string[]>([]);
  const [error, setError] = useState("");
  const drafts = ctx.rows.filter(
    (r) =>
      !approved.includes(r.key) &&
      r.section === "assets" &&
      r.media?.pack === ctx.packId &&
      r.status === "draft" &&
      !r.readOnly,
  );
  const row = drafts.find((r) => r.key === key);
  const revision = ctx.revisions?.[key];
  const url =
    row?.media && revision
      ? `${packMediaUrl(ctx.packId, row.media.file)}&revision=${revision}`
      : "";
  const index = drafts.findIndex((r) => r.key === key);
  const change = (step: number) => {
    const next = drafts[(index + step + drafts.length) % drafts.length];
    if (next) {
      setLoaded("");
      setError("");
      setApprovalError(undefined);
      setKey(next.key);
    }
  };
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const approve = () => {
    if (
      !row ||
      !revision ||
      loaded !== url ||
      ctx.busy ||
      !window.confirm(`Approve ${row.id} to final? It ships in the next release.`)
    )
      return;
    // The approval button becomes disabled during the write. Keep arrow keys inside the dialog.
    dialog.current?.focus();
    setApprovalError(undefined);
    void ctx.run("approve", async () => {
      let body: { compile: AutoCompile };
      try {
        body = await call<{ compile: AutoCompile }>("/api/studio/approve", "POST", {
          pack: ctx.packId,
          row: key,
          confirm: "final",
          revision,
        });
      } catch (error) {
        const notice = asNotice(error);
        setApprovalError(notice);
        throw { ...notice, inline: true };
      }
      ctx.afterWrite(body);
      setApproved((previous) => [...previous, key]);
      if (drafts.length > 1) change(1);
      else close();
    });
  };
  return (
    <dialog
      ref={dialog}
      className="draft-review"
      aria-label="Review drafts"
      onCancel={(e) => {
        e.preventDefault();
        if (!ctx.busy) close();
      }}
      onKeyDown={(e) => {
        if (ctx.busy || drafts.length < 2 || e.target instanceof HTMLAudioElement) return;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          change(e.key === "ArrowRight" ? 1 : -1);
        }
      }}
    >
      <header>
        <strong>
          {ctx.packId} · {row?.id ?? "Draft unavailable"}
        </strong>
        <button type="button" disabled={ctx.busy} onClick={close}>
          Done
        </button>
      </header>
      <div className={light ? "proof paper" : "proof"}>
        {url && error !== url ? (
          row?.media?.type === "image" ? (
            // biome-ignore lint/performance/noImgElement: raw draft at its original resolution
            <img
              key={url}
              src={url}
              alt={row.id}
              ref={(image) => {
                if (image?.complete && image.naturalWidth > 0 && loaded !== url) setLoaded(url);
              }}
              onLoad={() => setLoaded(url)}
              onError={() => {
                setError(url);
                console.error("[GF_MEDIA_LOAD]", url);
              }}
            />
          ) : (
            // biome-ignore lint/a11y/useMediaCaption: reviewing a raw audio file
            <audio
              key={url}
              controls
              src={url}
              onCanPlay={() => setLoaded(url)}
              onError={() => {
                setError(url);
                console.error("[GF_MEDIA_LOAD]", url);
              }}
            />
          )
        ) : (
          <p role="alert">GF_MEDIA_LOAD · Reload to check this take. Approval is unavailable.</p>
        )}
      </div>
      {approvalError && (
        <p role="alert">
          <strong>{approvalError.code}</strong> · {approvalError.message}
        </p>
      )}
      <footer>
        <button type="button" disabled={ctx.busy || drafts.length < 2} onClick={() => change(-1)}>
          Previous
        </button>
        {index + 1} / {drafts.length}
        <button type="button" disabled={ctx.busy || drafts.length < 2} onClick={() => change(1)}>
          Next
        </button>
        <button type="button" onClick={() => setLight(!light)}>
          {light ? "Dark" : "Light"} background
        </button>
        <button
          type="button"
          className="primary"
          disabled={
            approvalError?.code === "GF_APPROVE_CONFIRM" ||
            ctx.busy ||
            !url ||
            loaded !== url ||
            error === url
          }
          onClick={approve}
        >
          Approve to final
        </button>
      </footer>
    </dialog>
  );
}

export function draftGroups(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.section !== "assets" || row.status !== "draft" || !row.media) continue;
    const list = groups.get(row.media.pack) ?? [];
    list.push(row);
    groups.set(row.media.pack, list);
  }
  return Array.from(groups);
}
