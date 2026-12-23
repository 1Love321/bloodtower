"use client";

// The authoring screen, the Quiet Studio shell (DESIGN.md): a top bar, the game-centric sidebar and
// item list, the Center Stage, and the inspector. Studio work slides over from the right.
// Client code: imports only pure modules (never lib/server/ or the pack-core compiler).
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { AiStatus } from "../lib/ai-types.ts";
import type { Authoring, AuthoringOp } from "../lib/authoring.ts";
import type { AutoCompile, CompileReport, ReportIssue } from "../lib/compile-report.ts";
import { storedValueFor } from "../lib/edit-target.ts";
import {
  BUCKETS,
  bucketOf,
  missingCount,
  rowsInView,
  VIEW_LABELS,
  type View,
} from "../lib/entities.ts";
import { ERROR_CODES, type ErrorCode } from "../lib/errors.ts";
import { isObject } from "../lib/objects.ts";
import { forgetAll } from "../lib/recovery.ts";
import { BEAT_ORIGINS, type Mode, ORIGINS, type Row, STATUSES } from "../lib/rows.ts";
import {
  ALL,
  BEAT_CHANNEL_FILTERS,
  type BeatFilter,
  beatCharacters,
  emptyBeatFilter,
  filterBeats,
  filterRows,
  GROUP_BYS,
  type GroupBy,
  groupRows,
  kindsOf,
  type RowGroup,
  type ViewFilter,
} from "../lib/view.ts";
import { asNotice, call, type Notice, saveOp, saveRow } from "./api.ts";
import { BriefReview } from "./BriefReview.tsx";
import { FocusEditor } from "./editors/FocusEditor.tsx";
import { MediaPreview } from "./MediaPreview.tsx";
import { type Opened, openedAt } from "./opened.ts";
import {
  draftGroups,
  Release,
  Review,
  type Snapshot,
  StatusBadges,
  standInsOf,
} from "./Review.tsx";
import { RowStudio } from "./RowStudio.tsx";
import { StudioDrawer } from "./StudioDrawer.tsx";
import { StudioPanel } from "./StudioPanel.tsx";
import type { StudioContext } from "./studio-context.ts";
import { Conversation, type Tab, Workbench } from "./Workbench.tsx";

export type PackOption = {
  id: string | null;
  kind: "base" | "story" | null;
  name: string | null;
  dir: string;
  error: string | null;
};

type Props = {
  snapshot?: Snapshot;
  reviewKey?: string | undefined;
  returnPack?: string | undefined;
  packs: PackOption[];
  mode: Mode;
  packId: string;
  packName: string;
  baseId: string;
  rows: Row[];
  packsDir: string;
  initialRow: string | null;
  /** The open pack's gamefoundry.json, and the base's (read-only in story mode). */
  authoring: Authoring;
  baseAuthoring: Authoring;
  /** Saves compile the open pack into PACKS_DIR (ARTDESIGN_AUTO_COMPILE). */
  autoCompile: boolean;
  /** PACK_STUDIO_RENDERER is set, so Render can run. */
  rendererSet: boolean;
};

type WriteBody = { compile?: AutoCompile | undefined };

/** The sidebar list a `?row=` key lands on; Beats & Scenes when there is none. */
const viewOf = (rows: readonly Row[], rowKey: string | null): View => {
  const row = rows.find((item) => item.key === rowKey);
  if (row === undefined) return "beats";
  return bucketOf(row) ?? "all";
};

/** How `saveOp` names the art direction, which is edited in the Studio drawer. */
const ART_TARGET = "art:";

const VIEWS: readonly View[] = [...BUCKETS, "all"];

/** What compiling one pack last came to. Another pack's result is never shown. */
type Compiled = {
  pack: string;
  report: CompileReport | null;
  /** The compile on save. */
  last: AutoCompile | null;
  /** The error code of a Compile click that could not run. */
  thrown: string | null;
};

const notCompiled = (pack: string): Compiled => ({
  pack,
  report: null,
  last: null,
  thrown: null,
});

/** What a save or the Compile button last did, for the quiet top-bar pill. */
function compileStatus({ report, last, thrown }: Compiled, autoCompile: boolean): string {
  if (thrown) return `Compile: did not run (${thrown})`;
  if (report) return report.ok ? "Preview updated" : "Compile: failed";
  if (last && last.status !== "off") {
    if (last.status === "error") return `Compile: did not run (${last.error.code})`;
    return last.status === "ok" ? "Preview updated" : "Compile: failed";
  }
  return `Compile on save: ${autoCompile ? "on" : "off"}`;
}

function IssueList({ title, issues }: { title: string; issues: ReportIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <details open={title === "Errors"}>
      <summary>
        {title} ({issues.length})
      </summary>
      <ul className="issues">
        {issues.map((issue) => (
          <li
            key={`${issue.pack}:${issue.path}:${issue.code}:${issue.message}`}
            className={issue.severity}
          >
            <span className="code">{issue.rule}</span> <span className="code">{issue.code}</span>{" "}
            <span className="mono">
              {issue.pack}:{issue.path}
            </span>{" "}
            {issue.message}
          </li>
        ))}
      </ul>
    </details>
  );
}

const dirty = () =>
  !!document.querySelector('.focus-editor[data-dirty="true"],.focus-editor[data-waiting="true"]');

export function Foundry(props: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab | null>(null);
  const [view, setView] = useState<View>(() => viewOf(props.rows, props.initialRow));
  const [filter, setFilter] = useState<ViewFilter>({
    section: ALL,
    origin: ALL,
    status: ALL,
    kind: ALL,
    query: "",
  });
  const [beatFilter, setBeatFilter] = useState<BeatFilter>(emptyBeatFilter);
  const [groupBy, setGroupBy] = useState<GroupBy>("none");
  const [selected, setSelected] = useState<string | null>(props.initialRow);
  /** The beat a bound asset was opened from, so "Back to beat" returns to it. */
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  /** A write's reload: until it lands, the editor still holds the saved edit as an unsaved one. */
  const [reloading, startReload] = useTransition();
  const busy = working || reloading;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [stored, setCompiled] = useState<Compiled>(() => notCompiled(props.packId));
  const compiled = stored.pack === props.packId ? stored : notCompiled(props.packId);
  const { report, last: lastCompile } = compiled;
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [aiModel, setAiModel] = useState("");
  const [studioOpen, setStudioOpen] = useState(false);
  const [opened] = useState(() => openedAt(props.rows, props.authoring));
  /** Drafts to drop once the newer version is on the page. Dropping them sooner would refill them with the old one. */
  const [discard, setDiscard] = useState<{ rows: readonly Row[]; art: boolean } | null>(null);
  /** Counts what was discarded: a new number is a new editor. */
  const [fresh, setFresh] = useState({ editor: 0, art: 0 });
  if (discard !== null && discard.rows !== props.rows) {
    const part = discard.art ? "art" : "editor";
    setDiscard(null);
    setFresh({ ...fresh, [part]: fresh[part] + 1 });
  }
  // A refresh that failed brought nothing newer, so it drops nothing: not now, and not at a later reload.
  useEffect(() => {
    if (!reloading) setDiscard(null);
  }, [reloading]);
  /** The edits a refusal was about are gone: saved, dropped, or left behind for another piece. */
  const settled = useCallback(() => {
    setDiscard((now) => (now?.art === false ? null : now));
    setNotice((now) => (now?.conflict && now.conflict.target !== ART_TARGET ? null : now));
  }, []);
  const missingButton = useRef<HTMLButtonElement>(null);

  const kinds = useMemo(() => kindsOf(props.rows), [props.rows]);
  const standIns = useMemo(() => standInsOf(props.rows), [props.rows]);
  const viewRows = useMemo(() => rowsInView(props.rows, view), [props.rows, view]);
  /** Beats & Scenes has two lists: the registry beats, then the quests and scene assets. */
  const beatRows = useMemo(
    () => props.rows.filter((item) => item.section === "beats"),
    [props.rows],
  );
  const sceneRows = useMemo(
    () => rowsInView(props.rows, "beats").filter((item) => item.section !== "beats"),
    [props.rows],
  );
  const visibleBeats = useMemo(() => filterBeats(beatRows, beatFilter), [beatRows, beatFilter]);
  const visibleScenes = useMemo(
    () =>
      filterRows(sceneRows, {
        section: ALL,
        origin: ALL,
        status: beatFilter.status,
        kind: ALL,
        query: beatFilter.query,
      }),
    [sceneRows, beatFilter.status, beatFilter.query],
  );
  const visible = useMemo(() => filterRows(viewRows, filter), [viewRows, filter]);
  const groups = useMemo(() => groupRows(visible, groupBy), [visible, groupBy]);
  const characters = useMemo(() => beatCharacters(beatRows), [beatRows]);
  const row = props.rows.find((item) => item.key === selected);
  const missing = useMemo(() => missingCount(props.rows), [props.rows]);

  const [review, setReview] = useState(props.reviewKey);
  const [activePack, setActivePack] = useState(props.packId);
  if (activePack !== props.packId) {
    setActivePack(props.packId);
    setSelected(props.initialRow);
    setView(viewOf(props.rows, props.initialRow));
    setReturnTo(null);
    setReview(props.reviewKey);
    setNotice(null);
  }
  const [recent, setRecent] = useState<string | null>(null);
  const memory = `artdesign.resume.${props.packId}`;
  const resume = props.rows.find((r) => r.key === recent);
  const drafts = draftGroups(props.rows);
  const mayLeave = () => {
    if (busy) return false;
    if (!dirty()) return true;
    if (!window.confirm("Discard unsaved changes and leave this editor?")) return false;
    forgetAll();
    return true;
  };
  useEffect(() => {
    try {
      if (row) localStorage.setItem(memory, row.key);
      setRecent(localStorage.getItem(memory));
    } catch (error) {
      console.error("[GF_INTERNAL] Resume", error);
      setNotice({ code: "GF_INTERNAL", message: "Resume is unavailable in this browser." });
    }
  }, [memory, row]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const select = (key: string | null) => {
    if (!mayLeave()) return;
    setSelected(key);
    setReturnTo(null);
  };
  const open = (pack: string, key: string, asDraft = false) => {
    if (dirty() || busy) {
      setNotice({
        code: "GF_NOT_EDITABLE",
        message: "Save or discard your changes before opening another item.",
      });
      return;
    }
    const target = props.rows.find((r) => r.key === key);
    if (pack !== props.packId) {
      router.push(
        "/?" +
          new URLSearchParams({
            pack,
            row: key,
            back: props.packId,
            ...(asDraft ? { review: key } : {}),
          }),
      );
    } else if (asDraft && target?.media) {
      setReview(key);
    } else if (target) {
      setView(viewOf(props.rows, key));
      select(key);
    } else
      setNotice({
        code: "GF_ROW_UNKNOWN",
        message: "This item is no longer available. Check again.",
      });
  };
  /** Open a bound asset from its beat; Back returns to the beat with the filters as they were. */
  const openBound = (beatKey: string, key: string) => {
    if (!mayLeave()) return;
    setSelected(key);
    setReturnTo(beatKey);
  };

  const closeStudio = useCallback(() => {
    setStudioOpen(false);
    // The button is inert until the drawer's state has rendered.
    requestAnimationFrame(() => missingButton.current?.focus());
  }, []);

  const fail = (where: string, error: unknown) => {
    const found = asNotice(error);
    console.error(`[${found.code}] ${where}: ${found.message}`);
    if (!found.inline) setNotice(found);
  };

  const run = async (where: string, job: () => Promise<void>): Promise<boolean> => {
    setWorking(true);
    setNotice(null);
    try {
      await job();
      return true;
    } catch (error) {
      fail(where, error);
      return false;
    } finally {
      setWorking(false);
    }
  };

  /** Show what the compile-on-save did: its report, or the error that kept it from running. */
  const showCompile = (compile: AutoCompile | undefined) => {
    if (compile === undefined || compile.status === "off") return;
    let shown: CompileReport | null = null;
    if (compile.status === "error") {
      console.error(`[${compile.error.code}] compile on save: ${compile.error.message}`);
      setNotice(compile.error);
    } else if (compile.status === "failed" || compile.report.warnings.length > 0) {
      shown = compile.report;
    }
    setCompiled({ pack: props.packId, report: shown, last: compile, thrown: null });
  };

  const afterWrite = (result: { compile?: AutoCompile | undefined }) => {
    showCompile(result.compile);
    startReload(() => router.refresh());
  };

  const checkAi = useCallback(async (model: string) => {
    try {
      const query = model ? `?model=${encodeURIComponent(model)}` : "";
      setAi(await call<AiStatus>(`/api/ai${query}`, "GET"));
    } catch (error) {
      const found = asNotice(error);
      console.error(`[${found.code}] AI status: ${found.message}`);
      setNotice(found);
      setAi({ available: false, url: "", reason: `${found.code}: ${found.message}` });
    }
  }, []);

  const compile = () =>
    run("compile", async () => {
      const pack = props.packId;
      const set = (next: Pick<Compiled, "report" | "thrown">) =>
        setCompiled((current) => ({
          ...(current.pack === pack ? current : notCompiled(pack)),
          ...next,
        }));
      try {
        const found = await call<CompileReport>("/api/compile", "POST", { pack });
        set({ report: found, thrown: null });
      } catch (error) {
        set({ report: null, thrown: asNotice(error).code });
        throw error; // `run` logs it and shows it.
      }
    });

  const storyAction = (target: Row, action: "extend" | "override") =>
    run(action, async () => {
      afterWrite(
        await call<WriteBody>("/api/story-action", "POST", {
          pack: props.packId,
          row: target.key,
          action,
        }),
      );
    });

  /** Run a write; resolves true when it succeeded (the page then reloads the pack). */
  const write = (where: string, job: () => Promise<WriteBody>): Promise<boolean> =>
    run(where, async () => {
      afterWrite(await job());
    });

  const saveStored = (target: Row, stored: unknown) =>
    write("save", () => saveRow(props.packId, target, stored, opened));

  const saveEntry = (target: Row, next: unknown, touched: readonly string[] = []) =>
    write("save", async () => {
      let stored: unknown;
      try {
        stored = storedValueFor(target, next, touched);
      } catch (error) {
        throw { code: "GF_READONLY", message: String(error) } satisfies Notice;
      }
      return saveRow(props.packId, target, stored, opened);
    });

  /** `from` is for a text kept outside the row's editor: it knows itself what it started from. */
  const authoringOp = (op: AuthoringOp, from: Opened = opened) =>
    write(op.op, () => saveOp(props.packId, op, from));

  const notify = (found: Notice) => {
    console.error(`[${found.code}] ${found.message}`);
    if (!found.inline) setNotice(found);
  };

  const studio: StudioContext = {
    revisions: props.snapshot?.revisions,
    packId: props.packId,
    mode: props.mode,
    busy,
    rows: props.rows,
    ai,
    aiModel,
    run,
    afterWrite,
    notify,
  };

  const setBeat = <K extends keyof BeatFilter>(key: K, value: BeatFilter[K]) =>
    setBeatFilter((current) => ({ ...current, [key]: value }));

  const set = <K extends keyof ViewFilter>(key: K, value: ViewFilter[K]) =>
    setFilter((current) => ({ ...current, [key]: value }));

  const listProps = {
    mode: props.mode,
    selected,
    onSelect: select,
    onMediaError: setNotice,
  };

  return (
    <div className="foundry">
      <header className="topbar" inert={studioOpen}>
        <h1>Artdesign</h1>
        <Conversation tab={tab} setTab={setTab} pack={props.packId} row={row} />
        <label className="field inline">
          <span>Pack</span>
          <select
            value={props.packId}
            onChange={(event) =>
              mayLeave() && router.push(`/?pack=${encodeURIComponent(event.target.value)}`)
            }
          >
            {props.packs.map((pack) =>
              pack.id ? (
                <option key={pack.dir} value={pack.id}>
                  {pack.kind === "base" ? "base · " : "story · "}
                  {pack.name ?? pack.id}
                </option>
              ) : null,
            )}
          </select>
        </label>
        <span className={`mode mode-${props.mode}`}>
          {props.mode === "base"
            ? "base: read/write"
            : `story: ${props.packName}, over ${props.baseId} (read-only)`}
        </span>
        {props.returnPack && (
          <button
            type="button"
            onClick={() => {
              if (mayLeave()) router.push(`/?pack=${encodeURIComponent(props.returnPack ?? "")}`);
            }}
          >
            Back to {props.returnPack}
          </button>
        )}
        <span className="spacer" />
        {props.snapshot && (
          <button type="button" onClick={() => select(null)}>
            Release ·{" "}
            {props.snapshot.errors.length ||
              (standIns.length > 0 ? `${standIns.length} need art` : "Checked")}
          </button>
        )}
        <button
          type="button"
          onClick={() => void checkAi(aiModel)}
          className="pill"
          title={ai?.available ? `AI helper on (${ai.model})` : (ai?.reason ?? "AI helper")}
        >
          Gamefoundry: {ai === null ? "Connect" : ai.available ? "on" : "off"}
        </button>
        <span className="pill" title={`PACKS_DIR: ${props.packsDir}`}>
          {compileStatus(compiled, props.autoCompile)}
        </span>
        <button type="button" disabled={busy} onClick={compile}>
          {busy ? "Working…" : "Compile"}
        </button>
        <button
          ref={missingButton}
          type="button"
          aria-haspopup="dialog"
          onClick={() => setStudioOpen(true)}
        >
          Missing ({missing})
        </button>
      </header>

      <div className={`notices ${studioOpen ? "over" : ""}`}>
        {props.packs.some((pack) => pack.error) && (
          <div className="alert" role="alert">
            <b>Some pack folders cannot be read</b> <span className="code">GF_PACK_READ</span>
            <ul>
              {props.packs
                .filter((pack) => pack.error)
                .map((pack) => (
                  <li key={pack.dir} className="mono">
                    {pack.error}
                  </li>
                ))}
            </ul>
          </div>
        )}

        {notice?.conflict && (
          <Conflict
            message={notice.message}
            conflict={notice.conflict}
            onNewer={() => {
              const art = notice.conflict?.target === ART_TARGET;
              setNotice(null);
              if (!art) forgetAll();
              setDiscard({ rows: props.rows, art });
              startReload(() => router.refresh());
            }}
          />
        )}

        {notice && !notice.conflict && (
          <div className="alert" role="alert">
            <b>{ERROR_CODES[notice.code as ErrorCode] ?? "Error"}</b>{" "}
            <span className="code">{notice.code}</span>
            <p className="mono">{notice.message}</p>
            <button type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {report && (
          <section className={`report ${report.ok ? "ok" : "failed"}`} aria-label="Compile report">
            <p>
              {report.ok ? (
                <>
                  Compiled <b>{report.packId}</b> to <span className="mono">{report.outPath}</span>{" "}
                  ({report.copied} media copied, {report.removed} removed).
                </>
              ) : (
                <>
                  Compile of <b>{report.packId ?? props.packId}</b> failed; nothing was written.
                </>
              )}
            </p>
            <IssueList title="Errors" issues={report.errors} />
            <IssueList title="Warnings" issues={report.warnings} />
          </section>
        )}
      </div>

      <div className="studio-shell" inert={studioOpen}>
        <div className="sidebar">
          <div className="views" role="tablist" aria-label="Views" aria-orientation="vertical">
            {VIEWS.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-label={VIEW_LABELS[name]}
                aria-selected={view === name}
                className={name === "all" ? "view view-all" : "view"}
                onClick={() => setView(name)}
              >
                <span>{VIEW_LABELS[name]}</span>
                <span className="count">{rowsInView(props.rows, name).length}</span>
              </button>
            ))}
          </div>

          {view === "beats" ? (
            <section className="filters" aria-label="Beat filters">
              <input
                type="search"
                placeholder="Search beat, when, binding, asset, character…"
                value={beatFilter.query}
                onChange={(event) => setBeat("query", event.target.value)}
                aria-label="Search beats"
              />
              <details className="filter-options">
                <summary>Filters</summary>
                <div>
                  <Select
                    label="Beat status"
                    value={beatFilter.status}
                    options={STATUSES}
                    onChange={(v) => setBeat("status", v as BeatFilter["status"])}
                  />
                  <Select
                    label="Channel"
                    value={beatFilter.channel}
                    options={BEAT_CHANNEL_FILTERS}
                    onChange={(v) => setBeat("channel", v)}
                  />
                  <Select
                    label="Beat character"
                    value={beatFilter.character}
                    options={characters}
                    onChange={(v) => setBeat("character", v)}
                  />
                  <Select
                    label="Beat origin"
                    value={beatFilter.origin}
                    options={BEAT_ORIGINS}
                    onChange={(v) => setBeat("origin", v as BeatFilter["origin"])}
                  />
                </div>
              </details>
              <span className="muted small">
                {visibleBeats.length} of {beatRows.length} beats
              </span>
            </section>
          ) : (
            <section className="filters" aria-label="Filters">
              <input
                type="search"
                placeholder="Search id, name, kind, character, mood…"
                value={filter.query}
                onChange={(event) => set("query", event.target.value)}
                aria-label="Search"
              />
              <details className="filter-options">
                <summary>Filters</summary>
                <div>
                  <Select
                    label="Origin"
                    value={filter.origin}
                    options={ORIGINS}
                    onChange={(v) => set("origin", v as ViewFilter["origin"])}
                  />
                  <Select
                    label="Status"
                    value={filter.status}
                    options={STATUSES}
                    onChange={(v) => set("status", v as ViewFilter["status"])}
                  />
                  <Select
                    label="Kind"
                    value={filter.kind}
                    options={kinds}
                    onChange={(v) => set("kind", v)}
                  />
                  <label className="field">
                    <span>Group</span>
                    <select
                      value={groupBy}
                      onChange={(event) => setGroupBy(event.target.value as GroupBy)}
                    >
                      {GROUP_BYS.map((by) => (
                        <option key={by} value={by}>
                          {by}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </details>
              <span className="muted small">
                {visible.length} of {viewRows.length}
              </span>
            </section>
          )}

          <div className="item-list">
            {view === "beats" ? (
              <>
                <table className="list" aria-label="Beats">
                  <tbody>
                    {visibleBeats.map((item) => (
                      <tr
                        key={item.key}
                        className={item.key === selected || item.key === returnTo ? "selected" : ""}
                        onClick={() => select(item.key)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") select(item.key);
                        }}
                        tabIndex={0}
                      >
                        <td className="item">
                          <span className="mono">{item.id}</span>
                          <div className="muted small">{item.name}</div>
                          <div className="muted small">
                            {[
                              item.beat?.channels.join(", "),
                              `${item.beat?.bound.length ?? 0} bound`,
                              item.beat?.origin,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </td>
                        <td className="marks">
                          <StatusBadges row={item} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <h2 className="list-title">Quests &amp; scenes</h2>
                <ItemTable
                  {...listProps}
                  label="Quests & scenes"
                  groups={[{ label: "all", rows: visibleScenes }]}
                  grouped={false}
                />
              </>
            ) : (
              <ItemTable
                {...listProps}
                label={VIEW_LABELS[view]}
                groups={groups}
                grouped={groupBy !== "none"}
              />
            )}
          </div>
        </div>

        <main className="stage-area" aria-label="Center Stage">
          {row ? (
            <>
              <h2 className="mono">{row.id}</h2>
              {row.name !== row.id && <p className="muted">{row.name}</p>}
              {row.media && (
                <div className="stage-media">
                  <MediaPreview
                    key={`${row.media.pack}/${row.media.file}`}
                    media={row.media}
                    onError={setNotice}
                  />
                </div>
              )}
              <p className="muted small">{factsOf(row)}</p>
            </>
          ) : (
            <section className="welcome">
              <p className="eyebrow">ARTDESIGN / {props.mode.toUpperCase()}</p>
              <h2>{props.packName}</h2>
              {resume && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => open(props.packId, resume.key)}
                >
                  Resume · {resume.name}
                </button>
              )}
              <h3>Needs review</h3>
              {drafts.length === 0 && <p className="muted">No drafts waiting.</p>}
              {drafts.map(([pack, items]) => (
                <button
                  type="button"
                  className="review-link"
                  key={pack}
                  onClick={() => open(pack, items[0]?.key ?? "", true)}
                >
                  <span className="draft-strip">
                    {items
                      .filter((item) => item.media?.type === "image")
                      .slice(0, 3)
                      .map((item) => (
                        <MediaPreview key={item.key} media={item.media} />
                      ))}
                  </span>
                  <span>
                    Review {items.length} {pack} {items.length === 1 ? "draft" : "drafts"}
                  </span>
                  <small>
                    {items
                      .slice(0, 3)
                      .map((item) => item.name)
                      .join(" · ")}
                  </small>
                </button>
              ))}
              {standIns.length > 0 && (
                <section aria-label="Needs art">
                  <h3>Needs art · {standIns.length}</h3>
                  <p className="muted">
                    These are still one flat colour, so they are not finished.
                  </p>
                  <ul className="needs-art-list">
                    {standIns.map((item) => (
                      <li key={item.key}>
                        <button
                          type="button"
                          onClick={() => open(item.media?.pack ?? props.packId, item.key)}
                        >
                          {item.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <button
                type="button"
                onClick={() => {
                  setView("all");
                  document.querySelector<HTMLButtonElement>(".view-all")?.focus();
                }}
              >
                Browse all assets
              </button>
            </section>
          )}
        </main>

        <section className="inspector-col" aria-label="Inspector">
          {row ? (
            <>
              {tab?.pin?.pack === props.packId && tab.pin.row === row.key && !row.suppressed && (
                <BriefReview
                  key={JSON.stringify([tab.session, props.packId, row.key])}
                  target={tab.pin}
                  session={tab.session}
                  busy={busy}
                  dirty={dirty}
                  readOnly={row.readOnly}
                  afterWrite={afterWrite}
                />
              )}
              <FocusEditor
                // Not `tags` or the art direction: no editor shows them, and an import or the Studio
                // drawer writes them while this one is open with unsaved edits and search results.
                key={`${fresh.editor}:${row.key}:${JSON.stringify(row.editValue ?? row.value)}:${JSON.stringify({ ...props.authoring, tags: undefined, artDirection: undefined })}`}
                ctx={{
                  row,
                  rows: props.rows,
                  mode: props.mode,
                  packId: props.packId,
                  baseId: props.baseId,
                  busy,
                  editable: !row.readOnly && row.editPath !== undefined,
                  authoring: props.authoring,
                  opened,
                  settled,
                  baseAuthoring: props.baseAuthoring,
                  save: (next, touched) => saveEntry(row, next, touched),
                  saveStored: (stored) => saveStored(row, stored),
                  authoringOp,
                  run,
                  afterWrite,
                  notify,
                }}
                onClose={() => select(null)}
                onAction={(action) => storyAction(row, action)}
                onBack={
                  returnTo === null
                    ? undefined
                    : () => {
                        select(returnTo);
                      }
                }
                onOpenRow={row.section === "beats" ? (key) => openBound(row.key, key) : undefined}
              />
              {!row.suppressed &&
                row.kind === "atomic" &&
                (row.detail === "image" || row.detail === "portrait") && (
                  <Workbench
                    expected={props.mode === "story" && !row.readOnly ? row.value : undefined}
                    afterWrite={afterWrite}
                    key={JSON.stringify([
                      props.packId,
                      row.key,
                      tab?.session,
                      row.readOnly,
                      tab?.pin,
                      (row.value as { prompt?: string }).prompt,
                    ])}
                    session={
                      !row.readOnly && tab?.pin?.pack === props.packId && tab.pin.row === row.key
                        ? tab.session
                        : undefined
                    }
                    dirty={dirty}
                    brief={(row.value as { prompt?: string }).prompt ?? null}
                    pack={props.packId}
                    row={row.key}
                  />
                )}
              <RowStudio
                key={`studio:${row.key}:${JSON.stringify(row.value)}`}
                ctx={studio}
                row={row}
                editable={!row.readOnly && row.editPath !== undefined}
                authoringOp={authoringOp}
              />
            </>
          ) : props.snapshot ? (
            <Release
              rows={props.rows}
              snapshot={props.snapshot}
              open={open}
              recheck={() => router.refresh()}
            />
          ) : (
            <p className="muted">Release check unavailable.</p>
          )}
        </section>
      </div>

      {review && (
        <Review
          ctx={studio}
          initial={review}
          close={() => {
            setReview(undefined);
            if (props.returnPack) router.push(`/?pack=${encodeURIComponent(props.returnPack)}`);
          }}
        />
      )}
      <StudioDrawer open={studioOpen} onClose={closeStudio}>
        <StudioPanel
          key={props.packId}
          ctx={studio}
          rendererSet={props.rendererSet}
          autoCompile={props.autoCompile}
          lastCompile={lastCompile}
          authoring={props.authoring}
          artKey={fresh.art}
          authoringOp={authoringOp}
          onModel={(model) => {
            setAiModel(model);
            void checkAi(model);
          }}
          onRecheckAi={() => void checkAi(aiModel)}
        />
      </StudioDrawer>
    </div>
  );
}

/** A save refused because the piece changed meanwhile. The author's words stay in the editor. */
function Conflict(props: {
  message: string;
  conflict: NonNullable<Notice["conflict"]>;
  onNewer: () => void;
}) {
  const [keeping, setKeeping] = useState(false);
  const { fields, stored } = props.conflict;
  return (
    <div className="alert" role="alert">
      <b>{ERROR_CODES.GF_EDIT_CONFLICT}</b> <span className="code">GF_EDIT_CONFLICT</span>
      <p>{props.message}</p>
      <details>
        <summary>See the newer version</summary>
        <pre className="newer">{newerText(stored, fields)}</pre>
      </details>
      {keeping ? (
        <p role="status">Save again to replace the newer version with yours.</p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              props.conflict.keepMine();
              setKeeping(true);
            }}
          >
            Keep mine
          </button>{" "}
          <button type="button" onClick={props.onNewer}>
            Discard my changes and load the newer version
          </button>
        </>
      )}
    </div>
  );
}

const FIELDS_OF: Record<string, readonly string[]> = {
  brief: ["prompt"],
  words: ["text"],
  "camera move": ["camera"],
  take: ["file", "status", "rejects", "redo"],
  variants: ["refs", "weights", "mode", "replace"],
  type: ["type", "kind"],
};

/** The newer value of the fields in question, as plain words where they are words. */
function newerText(stored: unknown, fields: readonly string[]): string {
  const show = (value: unknown) =>
    typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2);
  const inner = isObject(stored) && "op" in stored ? stored.value : stored;
  if (!isObject(inner) || fields.length === 0 || fields.includes("entry"))
    return show(inner) || "(empty)";
  return fields
    .map((name) => {
      const found = (FIELDS_OF[name] ?? [name]).filter((key) => key in inner);
      const [only] = found;
      if (only === undefined) return `${name}: (empty)`;
      if (found.length === 1) return `${name}: ${show(inner[only])}`;
      return `${name}:\n${found.map((key) => `  ${key}: ${show(inner[key])}`).join("\n")}`;
    })
    .join("\n\n");
}

/** A row's facts in one line: its kind, who and which mood, how many variants, where it is from. */
const factsOf = (row: Row): string =>
  [
    row.kind,
    row.detail,
    row.character,
    row.mood,
    `${row.variants} ${row.variants === 1 ? "variant" : "variants"}`,
    row.origin,
  ]
    .filter(Boolean)
    .join(" · ");

/** The sidebar's compact item list: thumbnail, id with its facts, status. */
function ItemTable(props: {
  label: string;
  groups: RowGroup[];
  grouped: boolean;
  mode: Mode;
  selected: string | null;
  onSelect: (key: string) => void;
  onMediaError: (error: Notice) => void;
}) {
  return (
    <table className="list" aria-label={props.label}>
      {/* The fixed layout reads these: a group header row spans all three and sets no width. */}
      <colgroup>
        <col className="preview" />
        <col />
        <col className="marks" />
      </colgroup>
      {props.groups.map((group) => (
        <tbody key={group.label}>
          {props.grouped && (
            <tr className="group">
              <th colSpan={3}>
                {group.label} <span className="muted">({group.rows.length})</span>
              </th>
            </tr>
          )}
          {group.rows.map((item) => (
            <tr
              key={item.key}
              className={`${item.key === props.selected ? "selected" : ""} ${item.readOnly ? "ro" : ""} ${item.suppressed ? "suppressed" : ""}`}
              onClick={() => props.onSelect(item.key)}
              onKeyDown={(event) => {
                if (event.key === "Enter") props.onSelect(item.key);
              }}
              tabIndex={0}
            >
              <td className="preview">
                {item.media?.type === "audio" ? (
                  <span className="muted" title="audio">
                    ♪
                  </span>
                ) : (
                  <MediaPreview
                    key={item.media ? `${item.media.pack}/${item.media.file}` : "none"}
                    media={item.media}
                    onError={props.onMediaError}
                  />
                )}
              </td>
              <td className="item" title={factsOf(item)}>
                <span className="mono">{item.id}</span>
                {item.name !== item.id && <div className="muted small">{item.name}</div>}
                <div className="muted small">
                  {factsOf(item)}
                  {item.readOnly && props.mode === "story" && " · read-only"}
                </div>
              </td>
              <td className="marks">
                <StatusBadges row={item} />
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

function Select(props: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        <option value={ALL}>all</option>
        {props.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
