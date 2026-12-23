"use client";

// The Studio panel: asset-studio needs and render for the open pack, the local AI helper's state,
// the pack's art direction and the drop zone for new files. Client code: it reaches the studio and
// the AI helper only through the API routes. Nothing here approves an asset (DEC-384): every
// render and every drop is a draft.
import { useState } from "react";
import type { DropSuggestion } from "../lib/ai-types.ts";
import type { Authoring, AuthoringOp } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import { guessDrop, kindsForMime } from "../lib/drop.ts";
import type { Row } from "../lib/rows.ts";
import { call } from "./api.ts";
import { type Opened, openedAt, useFollow } from "./opened.ts";
import { addDraft, aiReady, askAi, type StudioContext } from "./studio-context.ts";

type Need = { gap: string; id?: string; path: string; message: string };
type RenderResult = {
  made: { id: string; file: string }[];
  failed: { id: string; code: string; message: string }[];
  skipped: { id: string; reason: string }[];
  log: string[];
};

/** Images up to this size go to a vision model as a data URL. */
const VISION_MAX_BYTES = 1.5 * 1024 * 1024;

const dataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error(`cannot read ${file.name}`));
    reader.readAsDataURL(file);
  });

function compileLabel(compile: AutoCompile): string {
  if (compile.status === "off") return "off";
  if (compile.status === "error") return `did not run (${compile.error.code})`;
  return compile.status === "ok" ? "compiled" : `failed (${compile.report.errors.length} errors)`;
}

type Dropped = {
  key: string;
  file: File;
  suggestion: DropSuggestion;
  tags: string;
  fromAi: boolean;
};

function ArtDirection(props: {
  rows: readonly Row[];
  busy: boolean;
  authoring: Authoring;
  authoringOp: (op: AuthoringOp, from?: Opened) => Promise<boolean>;
}) {
  const stored = props.authoring.artDirection ?? "";
  const [text, setText] = useState(stored);
  const [shown, setShown] = useState(stored);
  // Someone else's text replaces this one only while nothing here is unsaved.
  if (shown !== stored) {
    setShown(stored);
    if (text === shown) setText(stored);
  }
  const [opened] = useState(() => openedAt(props.rows, props.authoring));
  useFollow(opened, text === stored, props.rows, props.authoring);
  return (
    <>
      <label className="field">
        <span>Art direction (feeds prompt drafts)</span>
        <textarea rows={3} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <button
        type="button"
        disabled={props.busy || text === stored}
        onClick={() => void props.authoringOp({ op: "art", text }, opened)}
      >
        Save art direction
      </button>
    </>
  );
}

export function StudioPanel(props: {
  ctx: StudioContext;
  rendererSet: boolean;
  autoCompile: boolean;
  lastCompile: AutoCompile | null;
  authoring: Authoring;
  /** Changes when the author discards their art direction for a newer one. */
  artKey: number;
  authoringOp: (op: AuthoringOp, from?: Opened) => Promise<boolean>;
  onModel: (model: string) => void;
  onRecheckAi: () => void;
}) {
  const { ctx } = props;
  const [needs, setNeeds] = useState<Need[] | null>(null);
  const [only, setOnly] = useState<"" | "voice" | "picture">("");
  const [dryRun, setDryRun] = useState(false);
  const [render, setRender] = useState<RenderResult | null>(null);
  const [dropped, setDropped] = useState<Dropped[]>([]);
  const [hover, setHover] = useState(false);

  const taken = new Set(ctx.rows.filter((row) => row.section === "assets").map((row) => row.id));
  const characters = ctx.rows.filter((row) => row.section === "characters").map((row) => row.id);

  const loadNeeds = () =>
    ctx.run("studio needs", async () => {
      const body = await call<{ needs: Need[] }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "needs",
      });
      setNeeds(body.needs);
    });

  const runRender = () =>
    ctx.run("studio render", async () => {
      const body = await call<{ result: RenderResult; compile: AutoCompile }>(
        "/api/studio",
        "POST",
        { pack: ctx.packId, action: "render", ...(only ? { only } : {}), dryRun },
      );
      setRender(body.result);
      if (!dryRun) ctx.afterWrite(body);
    });

  /** Name each dropped file: the AI helper when it is up, else the file name. */
  const onFiles = (files: FileList | File[]) =>
    ctx.run("drop", async () => {
      const next: Dropped[] = [];
      for (const file of Array.from(files)) {
        const guess = guessDrop(file, taken);
        if (guess === undefined) {
          throw {
            code: "GF_DROP_INVALID",
            message: `${file.name} (${file.type || "no type"}) is not an image or audio file.`,
          };
        }
        let suggestion = guess;
        let fromAi = false;
        if (aiReady(ctx)) {
          const image =
            file.type.startsWith("image/") && file.size <= VISION_MAX_BYTES
              ? await dataUrl(file)
              : undefined;
          suggestion = await askAi<DropSuggestion>(ctx, "identify", {
            file: { name: file.name, type: file.type, size: file.size, image },
          });
          fromAi = true;
        }
        taken.add(suggestion.id);
        next.push({
          key: `${file.name}:${Date.now()}:${next.length}`,
          file,
          suggestion,
          tags: suggestion.tags.join(", "),
          fromAi,
        });
      }
      setDropped((current) => [...current, ...next]);
    });

  const update = (index: number, patch: Partial<DropSuggestion>, tags?: string) =>
    setDropped((current) =>
      current.map((item, i) =>
        i === index
          ? {
              ...item,
              suggestion: { ...item.suggestion, ...patch },
              tags: tags ?? item.tags,
            }
          : item,
      ),
    );

  const accept = (index: number) => {
    const item = dropped[index];
    if (item === undefined) return;
    const { suggestion } = item;
    const tags = item.tags
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag !== "");
    void ctx
      .run("add dropped asset", () =>
        addDraft(ctx, {
          id: suggestion.id,
          kind: suggestion.kind,
          file: item.file,
          tags: {
            tags,
            character: suggestion.character || undefined,
            mood: suggestion.mood || undefined,
            caption: suggestion.caption || undefined,
          },
        }),
      )
      .then((ok) => {
        if (ok) setDropped((current) => current.filter((_, i) => i !== index));
      });
  };

  const compile = props.lastCompile;

  return (
    <details className="studio" aria-label="Studio">
      <summary>
        Studio
        <span className="muted small">
          {" "}
          · compile on save {props.autoCompile ? "on" : "off"}
          {compile && compile.status !== "off" && (
            <>
              {" "}
              · <span className={`compile-${compile.status}`}>last {compileLabel(compile)}</span>
            </>
          )}{" "}
          · AI {ctx.ai === null ? "on demand" : ctx.ai.available ? `on (${ctx.ai.model})` : "off"}
        </span>
      </summary>

      <div className="studio-grid">
        <section aria-label="Asset studio">
          <h3>Assets</h3>
          <div className="row-actions">
            <button type="button" disabled={ctx.busy} onClick={() => void loadNeeds()}>
              Needs
            </button>
            <label className="field inline">
              <span>Only</span>
              <select value={only} onChange={(event) => setOnly(event.target.value as typeof only)}>
                <option value="">all</option>
                <option value="voice">voice</option>
                <option value="picture">picture</option>
              </select>
            </label>
            <label className="field inline">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(event) => setDryRun(event.target.checked)}
              />
              <span>Dry run</span>
            </label>
            <button
              type="button"
              disabled={ctx.busy || (!props.rendererSet && !dryRun)}
              title={
                props.rendererSet ? "Render missing media as drafts" : "Set PACK_STUDIO_RENDERER"
              }
              onClick={() => void runRender()}
            >
              Render
            </button>
          </div>
          {!props.rendererSet && (
            <p className="muted small">
              No renderer: set <code>PACK_STUDIO_RENDERER</code> to render. Renders are always
              drafts.
            </p>
          )}
          {needs && (
            <ul className="needs" aria-label="Needs">
              {needs.length === 0 && <li className="muted">Nothing missing.</li>}
              {needs.map((need) => (
                <li key={`${need.gap}:${need.path}`}>
                  <span className="code">{need.gap}</span> {need.message}
                </li>
              ))}
            </ul>
          )}
          {render && (
            <section aria-label="Render result" className="small">
              <p>
                {render.made.length} made (draft), {render.failed.length} failed,{" "}
                {render.skipped.length} skipped.
              </p>
              <ul className="issues">
                {render.failed.map((failure) => (
                  <li key={failure.id} className="error">
                    <span className="code">{failure.code}</span>{" "}
                    <span className="mono">{failure.id}</span> {failure.message}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>

        <section aria-label="AI helper">
          <h3>AI helper</h3>
          {ctx.ai === null ? (
            <p className="muted small">Connect only when you want assistance.</p>
          ) : ctx.ai.available ? (
            <label className="field inline">
              <span>Model</span>
              <select
                value={ctx.aiModel || ctx.ai.model}
                onChange={(e) => props.onModel(e.target.value)}
              >
                {[...new Set([ctx.ai.model, ...ctx.ai.models])].map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="muted small">
              Off: {ctx.ai.reason}. Start Gamefoundry (set <code>GAMEFOUNDRY_URL</code> if it is not
              on port 8000) or point <code>ARTDESIGN_AI_URL</code> at another OpenAI-compatible
              server.
            </p>
          )}
          <button type="button" disabled={ctx.busy} onClick={props.onRecheckAi}>
            Check again
          </button>
          <ArtDirection
            key={props.artKey}
            rows={ctx.rows}
            busy={ctx.busy}
            authoring={props.authoring}
            authoringOp={props.authoringOp}
          />
        </section>

        <section aria-label="Drop files">
          <h3>Drop in</h3>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the file input below is the accessible path */}
          <div
            className={`dropzone ${hover ? "hover" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setHover(true);
            }}
            onDragLeave={() => setHover(false)}
            onDrop={(event) => {
              event.preventDefault();
              setHover(false);
              void onFiles(event.dataTransfer.files);
            }}
          >
            Drop images or audio here
            {aiReady(ctx) ? " (the AI helper suggests a name and tags)" : ""}, or{" "}
            <label className="link">
              pick files
              <input
                type="file"
                multiple
                accept="image/*,audio/*"
                hidden
                onChange={(event) => {
                  if (event.target.files) void onFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </label>
            .
          </div>
          {dropped.map((item, index) => (
            <fieldset key={item.key} className="drop-item">
              <legend className="mono">
                {item.file.name}
                {item.fromAi && <span className="muted small"> · AI suggestion</span>}
              </legend>
              <label className="field">
                <span>Id</span>
                <input
                  value={item.suggestion.id}
                  onChange={(event) => update(index, { id: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Kind</span>
                <select
                  value={item.suggestion.kind}
                  onChange={(event) => update(index, { kind: event.target.value })}
                >
                  {kindsForMime(item.file.type).map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Character</span>
                <select
                  value={item.suggestion.character ?? ""}
                  onChange={(event) =>
                    update(index, { character: event.target.value || undefined })
                  }
                >
                  <option value="">none</option>
                  {characters.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Mood</span>
                <input
                  value={item.suggestion.mood ?? ""}
                  onChange={(event) => update(index, { mood: event.target.value || undefined })}
                />
              </label>
              <label className="field">
                <span>Tags (comma separated)</span>
                <input
                  value={item.tags}
                  onChange={(event) => update(index, {}, event.target.value)}
                />
              </label>
              <label className="field">
                <span>Caption</span>
                <input
                  value={item.suggestion.caption ?? ""}
                  maxLength={120}
                  onChange={(event) => update(index, { caption: event.target.value || undefined })}
                />
              </label>
              <div className="row-actions">
                <button type="button" disabled={ctx.busy} onClick={() => accept(index)}>
                  Add as draft
                </button>
                <button
                  type="button"
                  onClick={() => setDropped((current) => current.filter((_, i) => i !== index))}
                >
                  Discard
                </button>
              </div>
            </fieldset>
          ))}
        </section>
      </div>
    </details>
  );
}
