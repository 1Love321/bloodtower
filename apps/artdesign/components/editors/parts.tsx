"use client";

// Pieces the focus editors share: the editor context, ref pickers, the review status with its
// Approve button, the take strip and the prompt/seed history.
import { useId, useState } from "react";
import { type Authoring, type AuthoringOp, own } from "../../lib/authoring.ts";
import type { Mode, Row } from "../../lib/rows.ts";
import type { Notice } from "../api.ts";
import type { Opened } from "../opened.ts";
import type { StudioContext } from "../studio-context.ts";

export type EditorContext = {
  row: Row;
  rows: readonly Row[];
  mode: Mode;
  packId: string;
  baseId: string;
  busy: boolean;
  /** The row can be written in the open pack. */
  editable: boolean;
  /** The open pack's `gamefoundry.json`, and in story mode the base's (read-only). */
  authoring: Authoring;
  baseAuthoring: Authoring;
  /** What the edits on screen started from. */
  opened: Opened;
  /** Nothing is unsaved here any more, so a refused save has nothing left to settle. */
  settled: () => void;
  /** Save an edited entry; `touched` names the top-level fields changed (for extend overrides). */
  save: (next: unknown, touched?: readonly string[]) => Promise<boolean>;
  /** Save the raw value stored at the row's `editPath` (an override as it is written). */
  saveStored: (stored: unknown) => Promise<boolean>;
  authoringOp: (op: AuthoringOp) => Promise<boolean>;
  /** Run a server call with the app's busy flag and error notice. */
  run: StudioContext["run"];
  /** After a write: show the compile-on-save result and reload the pack. */
  afterWrite: StudioContext["afterWrite"];
  notify: (notice: Notice) => void;
};

/** Asset ids, optionally only atomics of some kinds. */
export function assetIds(rows: readonly Row[], kinds?: readonly string[]): string[] {
  return rows
    .filter((row) => row.section === "assets" && !row.suppressed)
    .filter(
      (row) => kinds === undefined || (row.kind === "atomic" && kinds.includes(row.detail ?? "")),
    )
    .map((row) => row.id);
}

/** A text input with a list of asset ids to pick from. Empty means "none". */
export function RefInput(props: {
  label: string;
  value: string | undefined;
  options: readonly string[];
  disabled?: boolean | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const list = useId();
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        list={list}
        value={props.value ?? ""}
        disabled={props.disabled}
        onChange={(event) =>
          props.onChange(event.target.value === "" ? undefined : event.target.value)
        }
      />
      <datalist id={list}>
        {props.options.map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
    </label>
  );
}

/**
 * Review status. Approve is a direct author action only (DEC-384): it is a button the author
 * presses; nothing approves on its own.
 */
export function StatusField(props: {
  status: "draft" | "final" | undefined;
  disabled: boolean;
  onApprove: () => void;
}) {
  const status = props.status ?? "final";
  return (
    <p className="status-field">
      Status <span className={`badge status-${status}`}>{status}</span>{" "}
      {status === "draft" && (
        <button type="button" disabled={props.disabled} onClick={props.onApprove}>
          Approve
        </button>
      )}
    </p>
  );
}

/**
 * An atomic's takes: the current file plus its rejected drafts (`rejects`), as a 0/1/N strip.
 * "Use" swaps a take in; "Add take" makes a new draft current and keeps the old file as a reject.
 */
export function TakeStrip(props: {
  file: string | undefined;
  rejects: readonly string[];
  disabled: boolean;
  render: (file: string) => React.ReactNode;
  onChange: (next: { file: string | undefined; rejects: string[]; draft: boolean }) => void;
}) {
  const [adding, setAdding] = useState("");
  const count = (props.file === undefined ? 0 : 1) + props.rejects.length;
  return (
    <section className="variant-strip" aria-label="Takes">
      <h3>
        Takes <span className="muted">({count > 1 ? `N = ${count}` : count})</span>
      </h3>
      <ol>
        {props.file !== undefined && (
          <li className="current">
            {props.render(props.file)}
            <span className="mono small">{props.file}</span> <span className="badge">current</span>
          </li>
        )}
        {props.rejects.map((file) => (
          <li key={file}>
            {props.render(file)}
            <span className="mono small">{file}</span>{" "}
            <button
              type="button"
              disabled={props.disabled}
              onClick={() =>
                props.onChange({
                  file,
                  rejects: [
                    ...(props.file === undefined ? [] : [props.file]),
                    ...props.rejects.filter((other) => other !== file),
                  ],
                  draft: true,
                })
              }
            >
              Use
            </button>
          </li>
        ))}
      </ol>
      <form
        className="row-form"
        onSubmit={(event) => {
          event.preventDefault();
          const file = adding.trim();
          if (file === "") return;
          props.onChange({
            file,
            rejects: [...(props.file === undefined ? [] : [props.file]), ...props.rejects],
            draft: true,
          });
          setAdding("");
        }}
      >
        <input
          aria-label="New take file"
          placeholder="vo/line-take2.ogg"
          value={adding}
          disabled={props.disabled}
          onChange={(event) => setAdding(event.target.value)}
        />
        <button type="submit" disabled={props.disabled || adding.trim() === ""}>
          Add take
        </button>
      </form>
    </section>
  );
}

/** Prompt and seed editing with the saved history, newest first. */
export function PromptHistory(props: {
  ctx: EditorContext;
  label: string;
  prompt: string | undefined;
}) {
  const { ctx } = props;
  const [prompt, setPrompt] = useState(props.prompt ?? "");
  const [seed, setSeed] = useState("");
  const history = [...(own(ctx.authoring.history, ctx.row.id) ?? [])].reverse();
  return (
    <section aria-label={props.label}>
      <h3>{props.label}</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void ctx.authoringOp({ op: "prompt", row: ctx.row.key, prompt, seed });
        }}
      >
        <label className="field">
          <span>Prompt</span>
          <textarea
            rows={3}
            value={prompt}
            disabled={!ctx.editable}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </label>
        <label className="field inline">
          <span>Seed</span>
          <input
            value={seed}
            placeholder="optional"
            disabled={!ctx.editable}
            onChange={(event) => setSeed(event.target.value)}
          />
        </label>
        <button type="submit" disabled={!ctx.editable || ctx.busy}>
          Save prompt
        </button>
      </form>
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
                onClick={() => {
                  setPrompt(entry.prompt);
                  setSeed(entry.seed ?? "");
                }}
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
