"use client";

// The focus editor a row opens: a header with origin and status, the read-only base note (Extend /
// Override / Switch to base) in story mode, the editor for the row's game type, and raw JSON. The
// editor draws on the shell's Center Stage and saves from the bottom of the inspector column; a row
// opened from inside it ("Used in Beats", a related sound) shows in its place, with a way back.
import { type BeatTemplate, getBeat } from "@dark-tower/pack-core";
import { useLayoutEffect, useRef, useState } from "react";
import { asAsset, editableEntry, storageOf } from "../../lib/edit-target.ts";
import { bucketOf } from "../../lib/entities.ts";
import { ERROR_CODES } from "../../lib/errors.ts";
import { forget } from "../../lib/recovery.ts";
import type { Row } from "../../lib/rows.ts";
import { saveRow } from "../api.ts";
import { useFollow } from "../opened.ts";
import { StatusBadges } from "../Review.tsx";
import { AudioEditor, CueEditor, PoolStudio } from "./AudioEditor.tsx";
import { BeatEditor } from "./BeatEditor.tsx";
import { CharacterEditor } from "./CharacterEditor.tsx";
import { ImageEditor } from "./ImageEditor.tsx";
import { LocationEditor, type LocationVariant } from "./LocationEditor.tsx";
import {
  recall,
  remember,
  type Shell,
  ShellProvider,
  send,
  useMemoryLifetime,
} from "./MediaTakesTab.tsx";
import type { EditorContext } from "./parts.tsx";
import { pieceOf } from "./Recovery.tsx";
import { SequenceEditor } from "./SequenceEditor.tsx";

const IMAGE_KINDS = new Set(["image", "portrait", "mouth_set"]);
const AUDIO_KINDS = new Set(["voice", "sfx", "ambient", "music"]);

type EditorKind =
  | "character"
  | "image"
  | "location"
  | "audio"
  | "cue"
  | "atomic"
  | "pool"
  | "sequence"
  | "beat"
  | "json";

/** Which editor a row opens. */
export function editorKind(row: Row): EditorKind {
  if (row.section === "characters") return "character";
  if (row.section === "beats") return "beat";
  if (row.section !== "assets") return "json";
  const asset = asAsset(editableEntry(row));
  switch (asset?.type) {
    case "atomic": {
      if (AUDIO_KINDS.has(asset.kind)) return "audio";
      if (asset.kind === "tower_cue") return "cue";
      if (!IMAGE_KINDS.has(asset.kind)) return "atomic";
      const bucket = bucketOf(row);
      if (bucket === "foes") return "location";
      if (bucket === "items" || bucket === "characters") return "image";
      return asset.kind === "image" ? "location" : "image";
    }
    case "pool":
      return "pool";
    case "composite":
    case "chain":
      return "sequence";
    default:
      return "json";
  }
}

const variantOf = (row: Row): LocationVariant => {
  const bucket = bucketOf(row);
  if (bucket === "foes") return "foe";
  return bucket === "locations" ? "location" : "picture";
};

function NodeEditor({
  ctx,
  onOpenRow,
}: {
  ctx: EditorContext;
  onOpenRow: ((key: string) => void) | undefined;
}) {
  const kind = editorKind(ctx.row);
  const asset = asAsset(editableEntry(ctx.row));
  switch (kind) {
    case "character":
      return <CharacterEditor ctx={ctx} />;
    case "beat": {
      const beat = getBeat(ctx.row.id) as BeatTemplate | undefined;
      return beat ? (
        <BeatEditor ctx={ctx} beat={beat} onOpenRow={onOpenRow} />
      ) : (
        <p className="alert">Unknown beat.</p>
      );
    }
    case "image":
      return asset?.type === "atomic" ? <ImageEditor ctx={ctx} asset={asset} /> : null;
    case "location":
      return asset?.type === "atomic" ? (
        <LocationEditor ctx={ctx} asset={asset} variant={variantOf(ctx.row)} />
      ) : null;
    case "audio":
      return asset?.type === "atomic" ? <AudioEditor ctx={ctx} asset={asset} /> : null;
    case "cue":
      return asset?.type === "atomic" ? <CueEditor ctx={ctx} asset={asset} /> : null;
    case "pool":
      return asset?.type === "pool" ? <PoolStudio ctx={ctx} pool={asset} /> : null;
    case "sequence":
      return asset?.type === "chain" || asset?.type === "composite" ? (
        <SequenceEditor ctx={ctx} asset={asset} />
      ) : null;
    default:
      return null;
  }
}

function RawJson({ ctx }: { ctx: EditorContext }) {
  const { row } = ctx;
  const [text, setText] = useState(() => JSON.stringify(row.editValue ?? row.value, null, 2));
  const kind = editorKind(row);
  return (
    <details className="raw-json" open={kind === "json" || kind === "atomic"}>
      <summary>Raw JSON</summary>
      {!ctx.editable ? (
        <pre className="json">{JSON.stringify(row.value, null, 2)}</pre>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            let value: unknown;
            try {
              value = JSON.parse(text);
            } catch (error) {
              const message = `not JSON: ${String(error)}`;
              console.error(`[GF_BAD_REQUEST] save: ${message}`);
              ctx.notify({ code: "GF_BAD_REQUEST", message });
              return;
            }
            void ctx.saveStored(value);
          }}
        >
          <label className="field">
            <span>
              Value in <b>{ctx.packId}</b>
              {row.editPath ? <span className="mono"> · {row.editPath.join(".")}</span> : null}
            </span>
            <textarea
              className="json"
              value={text}
              spellCheck={false}
              onChange={(event) => setText(event.target.value)}
              rows={14}
            />
          </label>
          <button type="submit" disabled={ctx.busy}>
            Save JSON
          </button>
        </form>
      )}
    </details>
  );
}

/** The context for a row opened inside another row's inspector: its writes name that row. */
function nestedContext(ctx: EditorContext, row: Row): EditorContext {
  const put = (value: () => Promise<Awaited<ReturnType<typeof send>>>) =>
    ctx.run("save", async () => ctx.afterWrite(await value()));
  return {
    ...ctx,
    row,
    editable: !row.readOnly && row.editPath !== undefined,
    save: (next, touched) => put(() => send(ctx, { kind: "entry", row, value: next, touched })),
    saveStored: (value) => put(() => saveRow(ctx.packId, row, value, ctx.opened)),
  };
}

export function FocusEditor(props: {
  ctx: EditorContext;
  onClose: () => void;
  onAction: (action: "extend" | "override") => void;
  /** Set when the row was opened from a beat: returns to that beat. */
  onBack?: (() => void) | undefined;
  /** A beat opens one of its bound assets (a row key) in this inspector. */
  onOpenRow?: ((key: string) => void) | undefined;
}) {
  const { ctx } = props;
  const { row, mode } = ctx;
  const owner = `${ctx.packId}:${row.key}`;
  useMemoryLifetime(owner);
  const aside = useRef<HTMLElement>(null);
  /** The shell's slots, found once the inspector is on the page; editors wait for them. */
  const [slots, setSlots] = useState<{ stage: Element | null; column: Element | null }>();
  useLayoutEffect(() => {
    const element = aside.current;
    const shell = element?.closest(".studio-shell");
    setSlots({
      stage: shell?.querySelector(":scope > main.stage-area") ?? null,
      column: element?.closest(".inspector-col") ?? null,
    });
  }, []);
  const [tab, setTab] = useState<string | undefined>(undefined);
  const [dirty, setDirty] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const clean = !dirty && !waiting;
  useFollow(ctx.opened, clean, ctx.rows, ctx.authoring);
  const { settled } = ctx;
  useLayoutEffect(() => {
    if (clean) settled();
  }, [clean, settled]);
  const [nestedKey, setNestedKey] = useState(() => recall<string | null>(owner, "nested", null));
  const openRow = (key: string) => {
    if (nestedKey && dirty) {
      if (!window.confirm("Discard unsaved changes and leave this editor?")) return;
      const inner = ctx.rows.find((item) => item.key === nestedKey);
      if (inner) forget(pieceOf({ packId: ctx.packId, row: inner }));
    }
    const next = key === row.key ? null : key;
    remember(owner, "nested", next);
    setNestedKey(next);
  };
  const nested = ctx.rows.find((item) => item.key === nestedKey);
  const storage = storageOf(row);
  const inheritedBase = mode === "story" && row.readOnly && row.section !== "beats";
  const canExtend =
    row.section !== "assets" ||
    (typeof row.value === "object" && row.value !== null && "type" in row.value
      ? row.value.type === "pool"
      : false);
  const shellFor = (scope: string, active: boolean): Shell => ({
    stage: slots?.stage ?? null,
    column: slots?.column ?? null,
    active,
    owner,
    scope,
    openRow,
    setTab,
    setDirty,
    setWaiting,
    blocked:
      active && waiting && scope !== "row"
        ? `Save or discard ${row.id} first: saving here would drop its unsaved changes.`
        : undefined,
  });
  const inner = nested === undefined ? undefined : nestedContext(ctx, nested);
  return (
    <aside
      ref={aside}
      className="inspector focus-editor"
      aria-label={`Editor: ${row.id}`}
      data-tab={tab}
      data-dirty={dirty}
      data-waiting={waiting}
      data-nested={nested === undefined ? undefined : true}
    >
      <style href="artdesign-inspector" precedence="medium">
        {CSS}
      </style>
      {props.onBack && (
        <button type="button" className="back" onClick={props.onBack}>
          Back to beat
        </button>
      )}
      <header>
        <h2 className="mono">{row.id}</h2>
        <button
          type="button"
          onClick={() => {
            props.onClose();
          }}
          aria-label="Close editor"
        >
          ×
        </button>
      </header>
      <div hidden={nested !== undefined}>
        <p>
          <span className={`badge origin-${row.origin}`}>{row.origin}</span>{" "}
          <StatusBadges row={row} /> {row.suppressed && <span className="badge">suppressed</span>}{" "}
          {row.section} · {row.kind}
          {row.detail ? ` · ${row.detail}` : ""}
          {storage.kind === "extend" && <span className="muted small"> · extend override</span>}
          {storage.kind === "replace" && <span className="muted small"> · replace override</span>}
        </p>
        {inheritedBase && (
          <div className="readonly-note" role="note">
            <p>
              Inherited from <b>{ctx.baseId}</b>. Base is read-only while a story is open.
            </p>
            <div className="actions">
              <button
                type="button"
                disabled={ctx.busy || !canExtend}
                title={canExtend ? undefined : ERROR_CODES.GF_EXTEND_ASSET}
                onClick={() => props.onAction("extend")}
              >
                Extend in this story
              </button>
              <button type="button" disabled={ctx.busy} onClick={() => props.onAction("override")}>
                Override in this story
              </button>
              <a
                className="button"
                href={`/?pack=${encodeURIComponent(ctx.baseId)}&row=${encodeURIComponent(row.key)}&details=1`}
              >
                Switch to <code>{ctx.baseId}</code> to edit
              </a>
            </div>
          </div>
        )}
        {storage.kind === "suppressed" ? (
          <p className="readonly-note" role="note">
            Suppressed in this story: nothing plays. Edit the override in Raw JSON to switch it back
            on.
          </p>
        ) : (
          slots && (
            <ShellProvider value={shellFor("row", nested === undefined)}>
              <NodeEditor ctx={ctx} onOpenRow={props.onOpenRow} />
            </ShellProvider>
          )
        )}
        {row.section !== "beats" && <RawJson ctx={ctx} />}
      </div>
      {inner !== undefined && slots && (
        <section
          key={`${inner.row.key}:${JSON.stringify(inner.row.editValue ?? inner.row.value)}:${JSON.stringify({ ...ctx.authoring, tags: undefined, artDirection: undefined })}`}
          aria-label={`Editing ${inner.row.id}`}
        >
          <button type="button" className="back" onClick={() => openRow(row.key)}>
            ← Back to {row.id}
          </button>
          <h3 className="mono">{inner.row.id}</h3>
          <p>
            <span className={`badge origin-${inner.row.origin}`}>{inner.row.origin}</span>{" "}
            <StatusBadges row={inner.row} />
            {!inner.editable && inner.row.section !== "beats" && (
              <span className="muted small"> · read-only here</span>
            )}
          </p>
          <ShellProvider value={shellFor(`nested:${inner.row.key}`, true)}>
            <NodeEditor ctx={inner} onOpenRow={openRow} />
          </ShellProvider>
          {inner.row.section !== "beats" && <RawJson ctx={inner} />}
        </section>
      )}
    </aside>
  );
}

// The Row studio (Render, Redo, the confirmed Approve to final) is the shell's section under this
// inspector. With tabs it belongs to Media & Takes, and waits while there are unsaved changes.
const CSS = `
.inspector-col:has(> .focus-editor) { display: flex; flex-direction: column; }
.inspector-col:has(> .focus-editor) > * { flex-shrink: 0; }
.inspector-col:has(> .focus-editor[data-tab]) > .row-studio { display: none; }
.inspector-col:has(> .focus-editor[data-tab="media"][data-dirty="false"]:not([data-nested])) > .row-studio { display: block; }
.inspector-col:has(> .focus-editor[data-nested]) > .row-studio { display: none; }
`;
