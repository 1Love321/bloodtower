"use client";

// Studio controls for the selected asset row: redo with a note, the author's Approve to final
// (DEC-384: a confirmed, direct author action), and the AI helper's prompt draft (atomic media)
// or variant ideas (pools). AI answers are suggestions: the author saves them, and they save as a
// prompt or as new draft assets, never as final.
import { useState } from "react";
import type { PromptDraft, VariantIdea } from "../lib/ai-types.ts";
import type { AuthoringOp } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { Row } from "../lib/rows.ts";
import { packMediaUrl } from "../lib/stage.ts";
import { call } from "./api.ts";
import { StatusBadges } from "./Review.tsx";
import { addDraft, aiReady, askAi, type StudioContext } from "./studio-context.ts";

const MEDIA = new Set(["image", "portrait", "mouth_set", "voice", "sfx", "ambient", "music"]);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The moods the row's character has, for the prompt draft's mood picker. */
function moodsFor(rows: readonly Row[], row: Row): string[] {
  const character = rows.find((item) => item.key === `characters:${row.character ?? ""}`);
  const value = character?.value;
  if (!isObject(value)) return [];
  const presentation = isObject(value.presentation) ? value.presentation.moods : undefined;
  const voice = isObject(value.voice) ? value.voice.moods : undefined;
  return [
    ...new Set([
      ...Object.keys(isObject(presentation) ? presentation : {}),
      ...Object.keys(isObject(voice) ? voice : {}),
    ]),
  ];
}

const PICTURES = new Set(["image", "portrait", "mouth_set"]);

type TakeMode = "studio" | "ai";
type Failed = { id: string; code: string; message: string };

/** Keep a failed take on screen with its own `AS-*`/`A1-*` code, and tell the author. */
function useFailure(ctx: StudioContext) {
  const [failure, setFailure] = useState<Failed | null>(null);
  return {
    failure,
    clear: () => setFailure(null),
    report: (failed: Failed) => {
      console.error(`[${failed.code}] ${failed.id}: ${failed.message}`);
      setFailure(failed);
      ctx.notify({ code: failed.code, message: `${failed.id}: ${failed.message}` });
    },
  };
}

function Failure({ failure }: { failure: Failed | null }) {
  if (failure === null) return null;
  return (
    <p className="small error" role="alert">
      <span className="code">{failure.code}</span> {failure.message}
    </p>
  );
}

function ModePicker(props: { label: string; mode: TakeMode; onChange: (mode: TakeMode) => void }) {
  return (
    <label className="field inline">
      <span>{props.label}</span>
      <select
        value={props.mode}
        onChange={(event) => props.onChange(event.target.value as TakeMode)}
      >
        <option value="studio">asset-studio</option>
        <option value="ai">AI image (--ai)</option>
      </select>
    </label>
  );
}

/** One new take of this asset from the renderer. It costs money at a paid provider, so it asks. */
function RenderTake(props: {
  ctx: StudioContext;
  id: string;
  picture: boolean;
  isFinal: boolean;
  confirm: (message: string) => boolean;
}) {
  const { ctx, id } = props;
  const [mode, setMode] = useState<TakeMode>("studio");
  const [final, setFinal] = useState(false);
  const { failure, clear, report } = useFailure(ctx);

  const render = () => {
    const how = mode === "ai" ? "AI image mode" : "asset-studio";
    if (
      !props.confirm(
        `Render a new take of ${id} with ${how}? A provider render can cost money. The take is saved as a draft.`,
      )
    ) {
      return;
    }
    clear();
    void ctx.run("render", async () => {
      const body = await call<{ failed?: Failed; compile?: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "renderAsset",
        id,
        mode,
        confirm: "paid",
        ...(props.isFinal ? { final } : {}),
      });
      if (body.failed) report(body.failed);
      else ctx.afterWrite(body);
    });
  };

  return (
    <div className="render-take">
      {props.picture && <ModePicker label="Render mode" mode={mode} onChange={setMode} />}
      {props.isFinal && (
        <label className="field inline">
          <input
            type="checkbox"
            checked={final}
            onChange={(event) => setFinal(event.target.checked)}
          />
          <span>Render over a final asset</span>
        </label>
      )}
      <button type="button" disabled={ctx.busy || (props.isFinal && !final)} onClick={render}>
        Render new take
      </button>
      <Failure failure={failure} />
    </div>
  );
}

type Glow = { file: string; pack: string; exists: boolean; status?: "draft" | "final" };

/** The picture's glow mask: look at it, attach your own, or have one rendered. */
function GlowMask(props: {
  ctx: StudioContext;
  id: string;
  editable: boolean;
  confirm: (message: string) => boolean;
}) {
  const { ctx, id } = props;
  const [glow, setGlow] = useState<Glow | null>(null);
  const [mode, setMode] = useState<TakeMode>("studio");
  const [final, setFinal] = useState(false);
  const [version, setVersion] = useState(0);
  const { failure, clear, report } = useFailure(ctx);
  const isFinal = glow?.status === "final";

  const show = (next: Glow) => {
    setGlow(next);
    setVersion((n) => n + 1);
  };
  const open = () =>
    void ctx.run("glow mask", async () => {
      const body = await call<{ glow: Glow }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "glow",
        id,
      });
      show(body.glow);
    });

  const attach = (file: File) => {
    clear();
    void ctx.run("attach mask", async () => {
      const form = new FormData();
      form.set("pack", ctx.packId);
      form.set("id", id);
      form.set("file", file);
      if (final) form.set("final", "true");
      const body = await call<{ glow: Glow; compile?: AutoCompile }>(
        "/api/studio/glow",
        "POST",
        form,
      );
      show(body.glow);
      ctx.afterWrite(body);
    });
  };

  const render = () => {
    const paid = mode === "ai";
    if (
      paid &&
      !props.confirm(
        `Render a glow mask for ${id} in AI image mode? A provider render can cost money. The mask is saved as a draft.`,
      )
    ) {
      return;
    }
    clear();
    void ctx.run("glow mask", async () => {
      const body = await call<{ made?: Glow; failed?: Failed; compile?: AutoCompile }>(
        "/api/studio",
        "POST",
        {
          pack: ctx.packId,
          action: "renderGlow",
          id,
          mode,
          ...(paid ? { confirm: "paid" } : {}),
          ...(isFinal ? { final } : {}),
        },
      );
      if (body.failed) report(body.failed);
      else if (body.made) {
        show(body.made);
        ctx.afterWrite(body);
      }
    });
  };

  if (glow === null) {
    return (
      <button type="button" disabled={ctx.busy} onClick={open}>
        Glow mask
      </button>
    );
  }
  return (
    <div className="glow-mask">
      <h4>Glow mask</h4>
      {glow.exists ? (
        <>
          {/* biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media. */}
          <img
            className="thumb"
            src={`${packMediaUrl(glow.pack, glow.file)}&v=${version}`}
            alt={`Glow mask of ${id}`}
            onError={() =>
              ctx.notify({ code: "GF_MEDIA_LOAD", message: `cannot load ${glow.file}` })
            }
          />
          <p className="small">{glow.status ?? "not listed in pack.json yet"}</p>
        </>
      ) : (
        <p className="muted small">No mask yet. asset-studio mode needs one at {glow.file}.</p>
      )}
      {props.editable && (
        <>
          {isFinal && (
            <label className="field inline">
              <input
                type="checkbox"
                checked={final}
                onChange={(event) => setFinal(event.target.checked)}
              />
              <span>Replace a final mask</span>
            </label>
          )}
          <label className="field">
            <span>Attach mask (PNG)</span>
            <input
              type="file"
              accept="image/png"
              disabled={ctx.busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) attach(file);
              }}
            />
          </label>
          <ModePicker label="Mask mode" mode={mode} onChange={setMode} />
          <button type="button" disabled={ctx.busy} onClick={render}>
            {mode === "ai" ? "Render glow mask" : "Use hand-placed mask"}
          </button>
        </>
      )}
      <Failure failure={failure} />
    </div>
  );
}

export function RowStudio(props: {
  ctx: StudioContext;
  row: Row;
  /** The row can be written in the open pack. */
  editable: boolean;
  authoringOp: (op: AuthoringOp) => Promise<boolean>;
  /** Ask the author to confirm; `window.confirm` in the app. */
  confirm?: (message: string) => boolean;
}) {
  const { ctx, row } = props;
  const [decoded, setDecoded] = useState("");
  const [note, setNote] = useState("");
  const [redoFinal, setRedoFinal] = useState(false);
  const [mood, setMood] = useState(row.mood ?? "");
  const [draft, setDraft] = useState<PromptDraft | null>(null);
  const [count, setCount] = useState(3);
  const [ideas, setIdeas] = useState<VariantIdea[]>([]);
  const [session, setSession] = useState("");

  if (row.section !== "assets") return null;
  const asset = isObject(row.value) ? row.value : {};
  const atomicMedia = asset.type === "atomic" && MEDIA.has(String(asset.kind));
  const pool = asset.type === "pool";
  if (!atomicMedia && !pool) return null;

  const hasFile = typeof asset.file === "string";
  const version = ctx.revisions?.[row.key];
  const isDraft = asset.status === "draft";
  const isFinal = hasFile && !isDraft;
  const ai = aiReady(props.ctx);
  const moods = moodsFor(ctx.rows, row);
  const confirm = props.confirm ?? ((message: string) => window.confirm(message));

  const redo = () =>
    ctx.run("redo", async () => {
      const body = await call<{ compile: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "redo",
        id: row.id,
        note,
        ...(isFinal ? { final: redoFinal } : {}),
      });
      setNote("");
      ctx.afterWrite(body);
    });

  /** DEC-384: approving to final is the author's own, confirmed action. */
  const approve = () => {
    if (!confirm(`Approve ${row.id} to final? It ships in the next release.`)) return;
    void ctx.run("approve", async () => {
      ctx.afterWrite(
        await call<{ compile: AutoCompile }>("/api/studio/approve", "POST", {
          pack: ctx.packId,
          row: row.key,
          confirm: "final",
          revision: ctx.revisions?.[row.key],
        }),
      );
    });
  };

  const draftPrompt = () =>
    ctx.run("AI prompt", async () => {
      setDraft(await askAi<PromptDraft>(ctx, "prompt", { row: row.key, mood: mood || undefined }));
    });

  const brainstorm = () =>
    ctx.run("AI variants", async () => {
      const body = await askAi<{ variants: VariantIdea[] }>(ctx, "variants", {
        row: row.key,
        count,
      });
      setIdeas(body.variants);
    });

  /** A new draft take from Gamefoundry's Concept Lab: never final (DEC-384). */
  const pullConcept = () =>
    ctx.run("concept sample", async () => {
      ctx.afterWrite(
        await askAi<{ compile?: AutoCompile }>(ctx, "concept", {
          row: row.key,
          session: session.trim(),
        }),
      );
      setSession("");
    });

  const addIdea = (idea: VariantIdea) =>
    void ctx
      .run("add variant", () =>
        addDraft(ctx, {
          id: idea.id,
          kind: idea.kind,
          text: idea.text,
          prompt: idea.prompt,
          pool: row.key,
        }),
      )
      .then((ok) => {
        if (ok) setIdeas((current) => current.filter((item) => item.id !== idea.id));
      });

  return (
    <section className="row-studio" aria-label="Row studio">
      <h3>Studio</h3>
      {atomicMedia && (
        <>
          <p className="small">
            Status: <StatusBadges row={row} />
            {typeof asset.redo === "string" && (
              <span className="muted"> · redo note: {asset.redo}</span>
            )}
          </p>
          {props.editable && !row.id.startsWith("glow.") && (
            <RenderTake
              key={row.key}
              ctx={ctx}
              id={row.id}
              picture={PICTURES.has(String(asset.kind))}
              isFinal={isFinal}
              confirm={confirm}
            />
          )}
          {(asset.kind === "image" || asset.kind === "portrait") && !row.id.startsWith("glow.") && (
            <GlowMask
              key={`glow:${row.key}`}
              ctx={ctx}
              id={row.id}
              editable={props.editable}
              confirm={confirm}
            />
          )}
          {props.editable && hasFile && isDraft && (
            <div className="row-actions">
              {version && row.media?.type === "image" && (
                // biome-ignore lint/performance/noImgElement: verify the exact approved source bytes
                <img
                  key={version}
                  alt={`${row.id} draft`}
                  width="60"
                  src={`${packMediaUrl(ctx.packId, row.media.file)}&revision=${version}`}
                  ref={(image) => {
                    if (image?.complete && image.naturalWidth > 0 && decoded !== version)
                      setDecoded(version);
                  }}
                  onLoad={() => setDecoded(version)}
                  onError={() => {
                    setDecoded("");
                    ctx.notify({
                      code: "GF_MEDIA_LOAD",
                      message: "Cannot review this image. Check the file and reload.",
                    });
                  }}
                />
              )}
              <button
                type="button"
                disabled={
                  ctx.busy ||
                  (!!ctx.revisions &&
                    (!version || (row.media?.type === "image" && decoded !== version)))
                }
                onClick={approve}
              >
                Approve to final
              </button>
              <span className="muted small">Your call only (DEC-384).</span>
            </div>
          )}
          {props.editable && (
            <div className="redo">
              <label className="field">
                <span>Redo note</span>
                <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
              </label>
              {isFinal && (
                <label className="field inline">
                  <input
                    type="checkbox"
                    checked={redoFinal}
                    onChange={(event) => setRedoFinal(event.target.checked)}
                  />
                  <span>Redo a final asset</span>
                </label>
              )}
              <button
                type="button"
                disabled={ctx.busy || note.trim() === "" || (isFinal && !redoFinal)}
                onClick={() => void redo()}
              >
                Redo
              </button>
            </div>
          )}
          {ai && props.editable && (
            <div className="ai-concept">
              <label className="field inline">
                <span>Concept session</span>
                <input
                  type="text"
                  value={session}
                  placeholder="Concept Lab session id"
                  onChange={(event) => setSession(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={ctx.busy || session.trim() === ""}
                onClick={() => void pullConcept()}
              >
                Pull concept sample as draft
              </button>
              <span className="muted small">Saved as a draft take; you approve it (DEC-384).</span>
            </div>
          )}
          {ai && (
            <div className="ai-prompt">
              <label className="field inline">
                <span>Mood</span>
                <select value={mood} onChange={(event) => setMood(event.target.value)}>
                  <option value="">default</option>
                  {moods.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={ctx.busy} onClick={() => void draftPrompt()}>
                Draft prompt with AI
              </button>
              {draft && (
                <div className="ai-draft">
                  <p className="mono small">{draft.prompt}</p>
                  <details>
                    <summary className="small">Built from</summary>
                    <ul className="small">
                      {draft.context.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </details>
                  {props.editable && (
                    <button
                      type="button"
                      disabled={ctx.busy}
                      onClick={() =>
                        void props
                          .authoringOp({ op: "prompt", row: row.key, prompt: draft.prompt })
                          .then((ok) => {
                            if (ok) setDraft(null);
                          })
                      }
                    >
                      Use as {draft.target === "voice" ? "delivery style" : "prompt"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
      {pool && ai && (
        <div className="ai-variants">
          <label className="field inline">
            <span>Ideas</span>
            <input
              type="number"
              min={1}
              max={8}
              value={count}
              onChange={(event) => setCount(Number(event.target.value) || 1)}
            />
          </label>
          <button type="button" disabled={ctx.busy} onClick={() => void brainstorm()}>
            Suggest variants with AI
          </button>
          <ul className="ideas">
            {ideas.map((idea) => (
              <li key={idea.id}>
                <span className="mono">{idea.id}</span>{" "}
                <span className="muted small">{idea.kind}</span> {idea.text ?? idea.prompt}
                {props.editable && (
                  <button
                    type="button"
                    className="idea-add"
                    disabled={ctx.busy}
                    onClick={() => addIdea(idea)}
                  >
                    Add as draft
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!ai && ctx.ai !== null && (
        <p className="muted small">AI helper off; prompt drafts and variant ideas are hidden.</p>
      )}
    </section>
  );
}
