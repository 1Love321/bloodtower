"use client";

// The Quiet Studio pieces every focus editor shares (DESIGN.md, issues #1047 to #1049): the Center
// Stage slot, the underline tabs, the one sticky Discard / Save bar and its writes, "Used in
// Beats", and the Media & Takes tab. The editors render into the shell from inside the inspector
// (portals), so the shell itself stays as it is.
import type { CameraMove, SourceAsset } from "@dark-tower/pack-core";
import { createContext, type ReactNode, useContext, useId, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { type AuthoringOp, own } from "../../lib/authoring.ts";
import type { AutoCompile } from "../../lib/compile-report.ts";
import { storedValueFor } from "../../lib/edit-target.ts";
import { forget } from "../../lib/recovery.ts";
import type { Row } from "../../lib/rows.ts";
import { asNotice, call, type Notice, saveOp, saveRow } from "../api.ts";
import { GameArtButton } from "./GameArtModal.tsx";
import { type EditorContext, TakeStrip } from "./parts.tsx";
import { type Parts, pieceOf, RECOVERY_CSS, Recovery, useKept } from "./Recovery.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;

/** One `<style>` per component, hoisted and de-duplicated by React. */
export function QuietStyle({ name, css }: { name: string; css: string }) {
  return (
    <style href={`artdesign-${name}`} precedence="medium">
      {css}
    </style>
  );
}

// The shell an editor renders into.

export type Shell = {
  /** The Center Stage; `null` when there is none (the editor alone), so it renders in place. */
  stage: Element | null;
  /** The inspector column, for the sticky save bar; `null` renders it in place. */
  column: Element | null;
  /** False while another row's editor is open over this one. */
  active: boolean;
  /** The pack and row the inspector is open on: what is remembered lives as long as that. */
  owner: string;
  /** The editor inside that inspector. */
  scope: string;
  /** Open another row's editor in place, with a way back. */
  openRow: (key: string) => void;
  setTab: (tab: string | undefined) => void;
  setDirty: (dirty: boolean) => void;
  /** The editor hidden under this one has unsaved changes. */
  setWaiting: (waiting: boolean) => void;
  /** Why this editor may not save yet. */
  blocked?: string | undefined;
};

const ShellContext = createContext<Shell>({
  stage: null,
  column: null,
  active: true,
  owner: "",
  scope: "",
  openRow: () => {},
  setTab: () => {},
  setDirty: () => {},
  setWaiting: () => {},
});

export const ShellProvider = ShellContext.Provider;
export const useShell = (): Shell => useContext(ShellContext);

// The inspector remounts after a write (its key holds the saved value), so the open tab and the
// like are kept here until the inspector leaves the row.
const memory = new Map<string, Map<string, unknown>>();
const mounted = new Map<string, number>();

/** Call once per inspector: forgets the row's remembered state when the inspector leaves it. */
export function useMemoryLifetime(owner: string): void {
  useLayoutEffect(() => {
    mounted.set(owner, (mounted.get(owner) ?? 0) + 1);
    return () => {
      mounted.set(owner, (mounted.get(owner) ?? 1) - 1);
      // A remount mounts again in the same commit, before this runs.
      queueMicrotask(() => {
        if (!mounted.get(owner)) memory.delete(owner);
      });
    };
  }, [owner]);
}

export function recall<T>(owner: string, key: string, initial: T): T {
  const values = memory.get(owner);
  return values?.has(key) ? (values.get(key) as T) : initial;
}

export function remember(owner: string, key: string, value: unknown): void {
  const values = memory.get(owner) ?? new Map<string, unknown>();
  values.set(key, value);
  memory.set(owner, values);
}

/** State that survives the inspector's remount after a save. */
export function useRemembered<T>(name: string, initial: T): [T, (value: T) => void] {
  const { owner, scope } = useShell();
  const key = `${scope}:${name}`;
  const [value, setValue] = useState<T>(() => recall(owner, key, initial));
  return [
    value,
    (next: T) => {
      remember(owner, key, next);
      setValue(next);
    },
  ];
}

/** The Center Stage's content for this editor. */
export function StageCanvas({ label, children }: { label: string; children: ReactNode }) {
  const shell = useShell();
  if (!shell.active) return null;
  const canvas = (
    <section className="editor-stage" aria-label={label}>
      <QuietStyle name="stage" css={STAGE_CSS} />
      {children}
    </section>
  );
  return shell.stage === null ? canvas : createPortal(canvas, shell.stage);
}

export type Tab = {
  id: string;
  label: string;
  /** A function gets whether the tab is the open one, for work only an open tab should do. */
  content: ReactNode | ((open: boolean) => ReactNode);
};

/** Underline tabs. Every panel stays mounted, so typed values survive a tab change. */
export function InspectorTabs({ tabs }: { tabs: readonly Tab[] }) {
  const shell = useShell();
  const base = useId();
  const [picked, setPicked] = useRemembered<string>("tab", tabs[0]?.id ?? "");
  const current = tabs.some((tab) => tab.id === picked) ? picked : (tabs[0]?.id ?? "");
  const { setTab, active } = shell;
  useLayoutEffect(() => {
    if (!active) return;
    setTab(current);
    return () => setTab(undefined);
  }, [current, active, setTab]);
  const move = (from: number, by: number) => {
    const next = tabs[(from + by + tabs.length) % tabs.length];
    if (next === undefined) return;
    setPicked(next.id);
    document.getElementById(`${base}-tab-${next.id}`)?.focus();
  };
  return (
    <div className="inspector-tabs">
      <QuietStyle name="tabs" css={TABS_CSS} />
      <div className="tabs" role="tablist" aria-label="Inspector tabs">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`${base}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={tab.id === current}
            aria-controls={`${base}-panel-${tab.id}`}
            tabIndex={tab.id === current ? 0 : -1}
            onClick={() => setPicked(tab.id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") move(index, 1);
              else if (event.key === "ArrowLeft") move(index, -1);
              else return;
              event.preventDefault();
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          id={`${base}-panel-${tab.id}`}
          className="tab-panel"
          role="tabpanel"
          aria-labelledby={`${base}-tab-${tab.id}`}
          hidden={tab.id !== current}
        >
          {typeof tab.content === "function" ? tab.content(tab.id === current) : tab.content}
        </div>
      ))}
    </div>
  );
}

/** The one place an editor saves. Nothing saves on its own. */
export function SaveBar(props: {
  ctx: EditorContext;
  /** What is unsaved, by kind, so a reload or a crash does not lose it (#1240). */
  parts: Parts;
  dirty: boolean;
  busy: boolean;
  /** Why the changes cannot be saved yet. */
  problem?: string | undefined;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const shell = useShell();
  const { setDirty, setWaiting, active } = shell;
  useLayoutEffect(() => {
    const report = active ? setDirty : setWaiting;
    report(props.dirty);
    return () => report(false);
  }, [props.dirty, active, setDirty, setWaiting]);
  const piece = pieceOf(props.ctx);
  const kept = useKept(piece, props.parts, props.dirty);
  if (!active) return null;
  const problem = props.problem ?? (props.dirty ? shell.blocked : undefined);
  const bar = (
    <section className="save-bar" aria-label="Save changes">
      <QuietStyle name="save-bar" css={SAVE_CSS + RECOVERY_CSS} />
      <Recovery key={piece} piece={piece} parts={props.parts} dirty={props.dirty} />
      {problem === undefined ? (
        <span className="muted small">
          {!props.dirty
            ? "No changes"
            : kept
              ? "Unsaved changes"
              : "Unsaved changes. This browser cannot keep a copy, so save before you leave."}
        </span>
      ) : (
        <span className="small error" role="alert">
          {problem}
        </span>
      )}
      <span className="spacer" />
      <button type="button" disabled={!props.dirty} onClick={props.onDiscard}>
        Discard
      </button>
      <button
        type="button"
        className="primary"
        disabled={!props.dirty || props.busy || problem !== undefined}
        onClick={props.onSave}
      >
        Save
      </button>
    </section>
  );
  return shell.column === null ? bar : createPortal(bar, shell.column);
}

// Writes.

export type Write =
  | {
      kind: "entry";
      row: Row;
      value: unknown;
      touched?: readonly string[] | undefined;
      /** What this edit started from, when an earlier write of the same save already moved it on. */
      opened?: unknown;
      done?: (() => void) | undefined;
    }
  | {
      kind: "authoring";
      op: AuthoringOp;
      done?: (() => void) | undefined;
      /** Sending it twice is refused, so `done` runs as soon as it is written. */
      once?: boolean | undefined;
    };

type Written = { compile?: AutoCompile | undefined };

/** Send one write to its route. Throws a Notice. */
export async function send(ctx: EditorContext, write: Write): Promise<Written> {
  if (write.kind === "authoring") {
    return saveOp(ctx.packId, write.op, ctx.opened);
  }
  let value: unknown;
  let from: unknown;
  try {
    value = storedValueFor(write.row, write.value, write.touched);
    if (write.opened !== undefined) from = storedValueFor(write.row, write.opened);
  } catch (error) {
    throw { code: "GF_READONLY", message: String(error) } satisfies Notice;
  }
  return saveRow(ctx.packId, write.row, value, ctx.opened, from);
}

/** What a compile on save says went wrong, or nothing. */
function compileProblem(compile: AutoCompile | undefined): string | undefined {
  if (compile?.status === "error") return `[${compile.error.code}] ${compile.error.message}`;
  if (compile?.status === "failed") {
    const first = compile.report.errors[0];
    return first ? `[${first.code}] ${first.message}` : "compile failed";
  }
  return undefined;
}

/**
 * Save every pending change, in order, stopping at the first failure. Several writes reload the
 * pack once, after the last. A failure leaves every draft in the editor, so nothing on screen
 * falls back to a value from before the save, and Save sends them again.
 */
export async function saveAll(ctx: EditorContext, writes: readonly Write[]): Promise<boolean> {
  const ok = await sendAll(ctx, writes);
  if (ok) forget(pieceOf(ctx));
  return ok;
}

async function sendAll(ctx: EditorContext, writes: readonly Write[]): Promise<boolean> {
  const [first] = writes;
  if (first === undefined) return true;
  if (writes.length === 1) {
    if (first.kind === "authoring") {
      const ok = await ctx.authoringOp(first.op);
      if (ok) first.done?.();
      return ok;
    }
    if (first.row.key === ctx.row.key && first.opened === undefined) {
      const ok = await (first.touched === undefined
        ? ctx.save(first.value)
        : ctx.save(first.value, first.touched));
      if (ok) first.done?.();
      return ok;
    }
  }
  return ctx.run("save", async () => {
    let compile: AutoCompile | undefined;
    const written: (() => void)[] = [];
    for (const write of writes) {
      try {
        compile = (await send(ctx, write)).compile ?? compile;
      } catch (error) {
        const found = asNotice(error);
        const earlier = compileProblem(compile);
        throw earlier === undefined
          ? found
          : { ...found, message: `${found.message} (compile on save also: ${earlier})` };
      }
      if (write.kind === "authoring" && write.once) write.done?.();
      else if (write.done) written.push(write.done);
    }
    for (const done of written) done();
    ctx.afterWrite({ compile });
  });
}

// Prompt and seed.

export type PromptDraftState = { prompt: string; seed: string };

export const promptStart = (prompt: string | undefined): PromptDraftState => ({
  prompt: prompt ?? "",
  seed: "",
});

export const promptDirty = (draft: PromptDraftState, prompt: string | undefined): boolean =>
  draft.prompt !== (prompt ?? "") || draft.seed !== "";

/** Prompt and seed with the saved history, newest first. The footer saves them. */
export function PromptFields(props: {
  ctx: EditorContext;
  label: string;
  value: PromptDraftState;
  onChange: (value: PromptDraftState) => void;
}) {
  const { ctx, value, onChange } = props;
  const history = [...(own(ctx.authoring.history, ctx.row.id) ?? [])].reverse();
  return (
    <section aria-label={props.label}>
      <h3>{props.label}</h3>
      <label className="field">
        <span>Prompt</span>
        <textarea
          rows={3}
          value={value.prompt}
          disabled={!ctx.editable}
          onChange={(event) => onChange({ ...value, prompt: event.target.value })}
        />
      </label>
      <label className="field inline">
        <span>Seed</span>
        <input
          value={value.seed}
          placeholder="optional"
          disabled={!ctx.editable}
          onChange={(event) => onChange({ ...value, seed: event.target.value })}
        />
      </label>
      {history.length === 0 ? (
        <p className="muted small">No prompt history yet.</p>
      ) : (
        <ol className="history" aria-label="Prompt history">
          {history.map((entry) => (
            <li key={`${entry.at}:${entry.prompt}`}>
              <span className="muted small mono">{entry.at}</span>{" "}
              <span className="mono small">seed {entry.seed ?? "unavailable"}</span>
              <p>{entry.prompt}</p>
              <button
                type="button"
                disabled={!ctx.editable}
                onClick={() => onChange({ prompt: entry.prompt, seed: entry.seed ?? "" })}
              >
                Reuse
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** An asset without its prompt, which has its own field and its own write. */
export const promptless = (asset: Atomic): Atomic => {
  const next = { ...asset };
  delete next.prompt;
  return next;
};

/**
 * The writes one atomic asset's pending edits take: the entry, then the prompt, which goes through
 * its own op so the history keeps it. `done` runs when the last of them is saved.
 */
export function assetWrites(
  row: Row,
  stored: Atomic,
  draft: Atomic,
  prompt?: PromptDraftState | undefined,
  done?: (() => void) | undefined,
): Write[] {
  const next = { ...draft };
  const before = { ...stored };
  delete next.prompt;
  delete before.prompt;
  const writes: Write[] = [];
  const promptChanged = prompt !== undefined && promptDirty(prompt, stored.prompt);
  if (JSON.stringify(next) !== JSON.stringify(before)) {
    writes.push({
      kind: "entry",
      row,
      value: stored.prompt === undefined ? next : { ...next, prompt: stored.prompt },
      ...(promptChanged ? {} : { done }),
    });
  }
  if (promptChanged) {
    const op = { op: "prompt" as const, row: row.key, prompt: prompt.prompt, seed: prompt.seed };
    writes.push({ kind: "authoring", op, done });
  }
  return writes;
}

// Used in Beats.

/** Every beat that plays the row: a bound asset, or a character who speaks or is scoped there. */
export function beatsUsing(rows: readonly Row[], row: Pick<Row, "key" | "id" | "section">): Row[] {
  return rows.filter((item) => {
    if (item.section !== "beats" || item.beat === undefined) return false;
    if (row.section === "characters" && item.beat.characters.includes(row.id)) return true;
    return item.beat.bound.some((asset) => asset.key === row.key);
  });
}

export function UsedInBeats({ ctx }: { ctx: EditorContext }) {
  const shell = useShell();
  const beats = beatsUsing(ctx.rows, ctx.row);
  return (
    <section aria-label="Used in Beats">
      <h3>Used in {beats.length === 1 ? "1 beat" : `${beats.length} beats`}</h3>
      {beats.length === 0 ? (
        <p className="muted small">No beat binding reaches this yet.</p>
      ) : (
        <ul className="bindings">
          {beats.map((beat) => (
            <li key={beat.key}>
              <span className="mono">{beat.id}</span>
              <div className="muted small">{beat.name}</div>
              <button
                type="button"
                aria-label={`Open beat ${beat.id}`}
                onClick={() => shell.openRow(beat.key)}
              >
                Open
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Media & Takes.

const freeAssetId = (rows: readonly Row[], stem: string): string => {
  const taken = new Set(rows.filter((row) => row.section === "assets").map((row) => row.id));
  let id = stem;
  for (let n = 2; taken.has(id); n++) id = `${stem}-${n}`;
  return id;
};

/** Upload or drop one file: it becomes a new draft asset (DEC-384), never a final one. */
function UploadDrop(props: {
  ctx: EditorContext;
  kinds: readonly string[];
  stem: string;
  pools?: readonly string[] | undefined;
  onAdded: (id: string, file: string | undefined) => void;
}) {
  const { ctx } = props;
  const [file, setFile] = useState<File | undefined>(undefined);
  const [kind, setKind] = useState(props.kinds[0] ?? "image");
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [pool, setPool] = useState("");
  const [over, setOver] = useState(false);
  const id = typed ?? freeAssetId(ctx.rows, props.stem);
  const accept = ["voice", "sfx", "ambient", "music"].includes(kind) ? "audio/*" : "image/*";

  const add = () => {
    if (file === undefined) return;
    void ctx.run("upload", async () => {
      const form = new FormData();
      form.set("pack", ctx.packId);
      form.set("id", id.trim());
      form.set("kind", kind);
      form.set("file", file);
      if (pool !== "") form.set("pool", pool);
      const body = await call<Written & { asset?: { id: string; file?: string } }>(
        "/api/studio/draft",
        "POST",
        form,
      );
      ctx.afterWrite(body);
      setFile(undefined);
      setTyped(undefined);
      props.onAdded(body.asset?.id ?? id.trim(), body.asset?.file);
    });
  };

  return (
    <section aria-label="Upload" className="upload">
      <h3>Upload / Drop</h3>
      <label
        className={`dropzone ${over ? "hover" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          setFile(event.dataTransfer.files[0]);
        }}
      >
        <span>{file ? file.name : "Drop a file here, or choose one"}</span>
        <input
          type="file"
          aria-label="Choose a file"
          accept={accept}
          onChange={(event) => {
            setFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </label>
      {file && (
        <div className="upload-fields">
          <label className="field inline">
            <span>Upload as id</span>
            <input value={id} onChange={(event) => setTyped(event.target.value)} />
          </label>
          {props.kinds.length > 1 && (
            <label className="field inline">
              <span>Upload kind</span>
              <select value={kind} onChange={(event) => setKind(event.target.value)}>
                {props.kinds.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          )}
          {props.pools !== undefined && props.pools.length > 0 && (
            <label className="field inline">
              <span>Upload into pool</span>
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
          <button type="button" disabled={ctx.busy || id.trim() === ""} onClick={add}>
            Add upload as draft
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * One asset's media work: its takes, upload or drop, and GameArt. Render, Redo, Concept Lab, the AI
 * prompt draft and the confirmed Approve to final are the row studio, which shows under this tab.
 */
export function MediaTakesTab(props: {
  ctx: EditorContext;
  /** The tab is showing: only then is GameArt asked whether it is on. */
  open: boolean;
  /** What a new upload may be; the first is offered. */
  kinds: readonly string[];
  modalities: readonly ("image" | "audio")[];
  /** The id a new asset starts from. */
  stem: string;
  pools?: readonly string[] | undefined;
  takes?:
    | {
        file: string | undefined;
        rejects: readonly string[];
        render: (file: string) => ReactNode;
        onChange: (next: { file: string | undefined; rejects: string[]; draft: boolean }) => void;
      }
    | undefined;
  /** A new asset exists: put it where the editor wants it. */
  onAdded?: ((id: string) => void) | undefined;
  dirty: boolean;
  children?: ReactNode;
}) {
  const { ctx, takes } = props;
  const nested = useShell().scope.startsWith("nested:");
  const [added, setAdded] = useState<{ id: string; file?: string | undefined } | undefined>();
  const onAdded = (id: string, file: string | undefined) => {
    setAdded({ id, file });
    props.onAdded?.(id);
  };
  return (
    <div className="media-takes">
      <QuietStyle name="media" css={MEDIA_CSS} />
      {takes && (
        <TakeStrip
          file={takes.file}
          rejects={takes.rejects}
          disabled={!ctx.editable || ctx.busy}
          render={takes.render}
          onChange={takes.onChange}
        />
      )}
      {props.children}
      <UploadDrop
        ctx={ctx}
        kinds={props.kinds}
        stem={`${props.stem}-upload`}
        pools={props.pools}
        onAdded={onAdded}
      />
      <GameArtButton
        ctx={ctx}
        open={props.open}
        modalities={props.modalities}
        kind={props.kinds[0]}
        pools={props.pools}
        onAdded={onAdded}
      />
      {added && (
        <p className="small" role="status">
          Added {added.id} as a draft.{" "}
          <a href={`/?${new URLSearchParams({ pack: ctx.packId, row: `assets:${added.id}` })}`}>
            Open {added.id}
          </a>
          {takes && added.file !== undefined && added.file !== takes.file && (
            <button
              type="button"
              disabled={!ctx.editable}
              onClick={() => {
                takes.onChange({
                  file: added.file,
                  rejects: [
                    ...(takes.file === undefined ? [] : [takes.file]),
                    ...takes.rejects.filter((file) => file !== added.file),
                  ],
                  draft: true,
                });
              }}
            >
              Use as this asset's take
            </button>
          )}
        </p>
      )}
      {nested && ctx.row.section === "assets" && (
        <p className="muted small">
          <a href={`/?${new URLSearchParams({ pack: ctx.packId, row: ctx.row.key })}`}>
            Open {ctx.row.id} on its own
          </a>{" "}
          to use Render, Redo and Approve to final.
        </p>
      )}
      {!nested && props.dirty && ctx.row.section === "assets" && (
        <p className="muted small" role="note">
          Save or discard first to use Render, Redo and Approve to final.
        </p>
      )}
    </div>
  );
}

/** A camera move's length, or `unavailable` (never 0). */
export const secondsText = (move: CameraMove | undefined): string =>
  move === undefined || !(move.durationMs > 0)
    ? "unavailable"
    : `${(move.durationMs / 1000).toFixed(1)} s`;

const STAGE_CSS = `
.editor-stage { margin-top: 16px; display: flex; flex-direction: column; gap: 16px; align-items: stretch; max-width: 960px; }
.stage-area:has(.editor-stage) > .stage-media { display: none; }
.editor-stage .transport { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; }
.editor-stage fieldset.transport { border: 0; padding: 0; margin: 0; min-width: 0; }
.editor-stage button[aria-pressed="true"], .inspector button.chip[aria-pressed="true"] { background: rgb(94 106 210 / 12%); border-color: var(--accent); }
.editor-stage .stage-preview { margin-top: 0; border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; }
.editor-stage .stage-preview .preview-bar { order: 2; justify-content: center; border-bottom: 0; border-top: 1px solid var(--line); }
.editor-stage .canvas-frame { position: relative; aspect-ratio: 16 / 9; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--bg); }
.editor-stage .canvas-frame > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.editor-stage .art-preview { display: flex; justify-content: center; border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
.editor-stage .art-preview img { max-width: 100%; max-height: 50vh; object-fit: contain; }
.editor-stage .card { border: 1px solid var(--line); border-radius: 8px; padding: 16px; background: var(--panel); }
`;

const TABS_CSS = `
.tabs { display: flex; flex-wrap: wrap; gap: 2px 12px; border-bottom: 1px solid var(--line); margin: 8px 0 16px; }
.tabs button { background: transparent; border: 0; border-bottom: 2px solid transparent; border-radius: 0; padding: 6px 0; color: var(--secondary); }
.tabs button[aria-selected="true"] { color: var(--text); border-bottom-color: var(--accent); }
.tab-panel > * + * { margin-top: 16px; }
.tab-panel .audition { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; max-width: 100%; }
.tab-panel audio { max-width: 100%; }
.tab-panel input:not([type="checkbox"]), .tab-panel textarea, .tab-panel select { max-width: 100%; min-width: 0; }
`;

const SAVE_CSS = `
.save-bar { display: flex; align-items: center; gap: 8px; padding: 12px 16px; background: var(--panel); border-top: 1px solid var(--line); position: sticky; bottom: 0; order: 10; margin-top: auto; z-index: 2; }
.save-bar .spacer { flex: 1; }
.save-bar .error { color: var(--error); }
`;

const MEDIA_CSS = `
.media-takes > * + * { margin-top: 16px; }
.media-takes .dropzone { display: flex; flex-direction: column; gap: 8px; align-items: center; padding: 16px; border: 1px dashed var(--line); border-radius: 8px; }
.media-takes .dropzone.hover { border-color: var(--accent); }
.media-takes .dropzone input { max-width: 100%; }
.media-takes .upload-fields { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; align-items: flex-start; }
`;
