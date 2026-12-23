"use client";

// Audio & Tower (#1049): voice, sfx, ambient and music with their waveform, loudness and audition;
// a tower cue's name; a pool's variants. Every edit waits for the one Save.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatLufs, integratedLufs, peaks } from "../../lib/audio.ts";
import { type AuthoringOp, own } from "../../lib/authoring.ts";
import { moodsOf, speakersByLine } from "../../lib/character.ts";
import { asAsset, editableEntry } from "../../lib/edit-target.ts";
import type { Row } from "../../lib/rows.ts";
import { ownerOf, PREVIEW_ID, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import type { Notice } from "../api.ts";
import { MediaPreview } from "../MediaPreview.tsx";
import { poolsWith } from "./GameArtModal.tsx";
import {
  assetWrites,
  InspectorTabs,
  MediaTakesTab,
  PromptFields,
  promptDirty,
  promptless,
  promptStart,
  SaveBar,
  StageCanvas,
  saveAll,
  useShell,
  type Write,
} from "./MediaTakesTab.tsx";
import { PoolEditor } from "./PoolEditor.tsx";
import type { EditorContext } from "./parts.tsx";
import { entryPart, type Parts, promptPart, valuesPart } from "./Recovery.tsx";
import { LineTimingNote, StagePreview, useAnchors } from "./StagePreview.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;
type Pool = Extract<SourceAsset, { type: "pool" }>;

const MEDIA_ERRORS: Record<number, string> = {
  1: "MEDIA_ERR_ABORTED",
  2: "MEDIA_ERR_NETWORK",
  3: "MEDIA_ERR_DECODE",
  4: "MEDIA_ERR_SRC_NOT_SUPPORTED",
};

type Analysis =
  | { state: "loading" }
  | { state: "unavailable"; reason: string }
  | { state: "error"; code: string; message: string }
  | { state: "ready"; peaks: number[]; lufs: number | undefined; seconds: number };

type AudioContextClass = new () => {
  decodeAudioData: (data: ArrayBuffer) => Promise<{
    numberOfChannels: number;
    sampleRate: number;
    duration: number;
    getChannelData: (channel: number) => Float32Array;
  }>;
  close: () => Promise<void>;
};

/** Fetch and decode a file for its waveform and loudness. Failures carry their error code. */
function useAnalysis(url: string, onError: (notice: Notice) => void): Analysis {
  const [analysis, setAnalysis] = useState<Analysis>({ state: "loading" });
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    let live = true;
    const Ctx = (globalThis as { AudioContext?: AudioContextClass }).AudioContext;
    if (Ctx === undefined) {
      setAnalysis({ state: "unavailable", reason: "this browser has no Web Audio" });
      return;
    }
    const fail = (code: string, message: string) => {
      if (!live) {
        console.error(`[${code}] ${message}`);
        return;
      }
      setAnalysis({ state: "error", code, message });
      report.current({ code, message, inline: true });
    };
    (async () => {
      let data: ArrayBuffer;
      try {
        const response = await fetch(url);
        if (!response.ok) {
          const reason =
            response.status === 404
              ? "Recording not found. Check the source pack."
              : response.status >= 500
                ? "Media service unavailable. Check the local server."
                : "Cannot load this recording.";
          fail("GF_MEDIA_LOAD", `${reason} HTTP ${response.status} · ${url}`);
          return;
        }
        data = await response.arrayBuffer();
      } catch (error) {
        fail("GF_MEDIA_LOAD", `cannot load ${url}: ${String(error)}`);
        return;
      }
      const ctx = new Ctx();
      try {
        const buffer = await ctx.decodeAudioData(data);
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
          buffer.getChannelData(i),
        );
        if (live) {
          setAnalysis({
            state: "ready",
            peaks: peaks(channels, 160),
            lufs: integratedLufs(channels, buffer.sampleRate),
            seconds: buffer.duration,
          });
        }
      } catch (error) {
        fail("GF_MEDIA_DECODE", `cannot decode ${url}: ${String(error)}`);
      } finally {
        await ctx.close().catch((error: unknown) => {
          console.error(`[GF_MEDIA_DECODE] cannot close the audio context: ${String(error)}`);
        });
      }
    })().catch((error: unknown) => fail("GF_INTERNAL", `audio analysis: ${String(error)}`));
    return () => {
      live = false;
    };
  }, [url]);
  return analysis;
}

function Waveform({ analysis }: { analysis: Analysis }) {
  switch (analysis.state) {
    case "loading":
      return <p className="muted small">Measuring…</p>;
    case "unavailable":
      return <p className="muted small">Waveform and LUFS unavailable: {analysis.reason}.</p>;
    case "error":
      return (
        <p className="media-error" role="alert">
          <span className="code">{analysis.code}</span> {analysis.message}
        </p>
      );
    case "ready": {
      const w = analysis.peaks.length;
      return (
        <figure className="waveform">
          <svg
            viewBox={`0 0 ${Math.max(w, 1)} 40`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Waveform"
          >
            {analysis.peaks.map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: peaks are positional.
              <rect key={i} x={i} y={20 - p * 20} width={0.8} height={Math.max(p * 40, 0.5)} />
            ))}
          </svg>
          <figcaption className="mono small">
            LUFS {formatLufs(analysis.lufs)} · {analysis.seconds.toFixed(2)} s
          </figcaption>
        </figure>
      );
    }
  }
}

export function AnalysisView({ url, onError }: { url: string; onError: (notice: Notice) => void }) {
  return <Waveform analysis={useAnalysis(url, onError)} />;
}

/** An inline audition player. Load and play failures are reported with their codes. */
export function Audition(props: { src: string; label: string; onError: (notice: Notice) => void }) {
  return <TakePlayer key={props.src} {...props} />;
}

function TakePlayer(props: { src: string; label: string; onError: (notice: Notice) => void }) {
  const audio = useRef<HTMLAudioElement>(null);
  const attempt = useRef(0);
  const reported = useRef<Notice | null>(null);
  const [failed, setFailed] = useState<Notice>();
  const report = (el: HTMLAudioElement, rejection?: unknown) => {
    if (el !== audio.current) return;
    const code = el.error?.code;
    const media = code === undefined ? "unknown" : (MEDIA_ERRORS[code] ?? String(code));
    const problem = {
      code: code !== undefined || !rejection ? "GF_MEDIA_LOAD" : "GF_MEDIA_PLAY",
      message:
        props.label +
        " · " +
        media +
        (el.error?.message ? ` · ${el.error.message}` : "") +
        (rejection ? ` · ${String(rejection)}` : ""),
      inline: true,
    };
    if (reported.current) {
      const first = reported.current;
      if (first.code === "GF_MEDIA_PLAY" && problem.code === "GF_MEDIA_LOAD") {
        console.error(`[${problem.code}] ${problem.message}`);
        reported.current = problem;
        setFailed({ ...problem, message: `${problem.message} · ${first.message}` });
      }
      return;
    }
    reported.current = problem;
    setFailed(problem);
    props.onError(problem);
  };
  const play = () => {
    const el = audio.current;
    if (!el) return;
    const token = ++attempt.current;
    reported.current = null;
    if (failed) el.load();
    el.currentTime = 0;
    el.play().catch((error: unknown) => {
      if (token === attempt.current) report(el, error);
    });
  };
  return (
    <span className="audition">
      <button type="button" onClick={play}>
        {failed ? "Retry" : "Audition"}
      </button>
      {/* biome-ignore lint/a11y/useMediaCaption: raw audio take */}
      <audio
        ref={audio}
        controls
        preload="none"
        src={props.src}
        onPlay={() => {
          reported.current = null;
        }}
        onPlaying={() => {
          reported.current = null;
          setFailed(undefined);
        }}
        onError={(e) => report(e.currentTarget)}
      />
      {failed && (
        <span className="audition-error" role="alert">
          {failed.message.includes("MEDIA_ERR_DECODE")
            ? "This browser couldn’t decode the recording. Try again or check the source file."
            : failed.message.includes("MEDIA_ERR_NETWORK")
              ? "The connection was interrupted. Check the local server."
              : failed.message.includes("MEDIA_ERR_SRC_NOT_SUPPORTED")
                ? "Check the file and its audio format."
                : "This take couldn’t play. Check the file and try again."}
          <details>
            <summary>Reveal details</summary>
            <code>
              {failed.code} · {failed.message}
            </code>
          </details>
        </span>
      )}
    </span>
  );
}

/** Related sounds of a picture: each auditions here and opens in place. */
export function RelatedAudio(props: {
  ctx: EditorContext;
  title: string;
  rows: readonly Row[];
  empty: string;
}) {
  const { ctx } = props;
  const shell = useShell();
  return (
    <section aria-label={props.title}>
      <h3>{props.title}</h3>
      {props.rows.length === 0 ? (
        <p className="muted small">{props.empty}</p>
      ) : (
        <ul className="bindings">
          {props.rows.map((row) => {
            const asset = asAsset(row.value);
            const text = asset?.type === "atomic" ? asset.text : undefined;
            return (
              <li key={row.key}>
                <span className="mono">{row.id}</span>{" "}
                <span className="muted small">{row.detail ?? row.kind}</span>{" "}
                <span className={`badge status-${row.status}`}>{row.status}</span>
                {text !== undefined && <div className="small">{text}</div>}
                {row.media && <MediaPreview media={row.media} onError={ctx.notify} />}
                <button
                  type="button"
                  aria-label={`Open ${row.id}`}
                  onClick={() => shell.openRow(row.key)}
                >
                  Open
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function AudioEditor({ ctx, asset }: { ctx: EditorContext; asset: Atomic }) {
  const [draft, setDraft] = useState<Atomic>(asset);
  const [prompt, setPrompt] = useState(() => promptStart(asset.prompt));
  // A voice line auditions as its speaker's talking avatar: the one a composite names, or the
  // author's pick.
  const authored = useMemo(
    () => speakersByLine(stageLibraryOf(ctx.rows, ctx.packId).assets).get(ctx.row.id)?.[0],
    [ctx.rows, ctx.packId, ctx.row.id],
  );
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const speaker = picked ?? authored?.character ?? "";
  const mood = speaker === authored?.character ? authored?.mood : undefined;
  const characters = ctx.rows.filter((row) => row.section === "characters" && !row.suppressed);
  const isVoice = draft.kind === "voice";
  const voiced = isVoice && speaker !== "";
  const library = useMemo(
    () =>
      stageLibraryOf(ctx.rows, ctx.packId, {
        assets: {
          [ctx.row.id]: draft,
          ...(voiced
            ? {
                [PREVIEW_ID]: {
                  type: "composite" as const,
                  layers: {
                    speaker: { character: speaker, ...(mood === undefined ? {} : { mood }) },
                    voice: ctx.row.id,
                  },
                },
              }
            : {}),
        },
      }),
    [ctx.rows, ctx.packId, ctx.row.id, draft, voiced, speaker, mood],
  );
  const anchors = useAnchors(ctx);
  const shown = characters.find((row) => row.id === speaker);
  const url = (file: string) => packMediaUrl(ownerOf(ctx.rows, ctx.packId, file), file);
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(asset) || promptDirty(prompt, asset.prompt);
  const parts: Parts = {
    entry: entryPart(promptless(asset), promptless(draft), (next) =>
      setDraft(asset.prompt === undefined ? next : { ...next, prompt: asset.prompt }),
    ),
    prompt: promptPart(asset.prompt, prompt, setPrompt),
  };
  return (
    <div className="editor audio-editor">
      <StageCanvas label="Audio stage">
        {draft.file === undefined ? (
          <p className="card muted">No file yet (missing). Waveform and LUFS unavailable.</p>
        ) : (
          <div className="card">
            <AnalysisView key={draft.file} url={url(draft.file)} onError={ctx.notify} />
            <Audition src={url(draft.file)} label={draft.file} onError={ctx.notify} />
          </div>
        )}
        {isVoice && (
          <section aria-label="Talking avatar">
            <label className="field inline">
              <span>Speaker</span>
              <select value={speaker} onChange={(event) => setPicked(event.target.value)}>
                <option value="">none</option>
                {characters.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <LineTimingNote library={library} file={draft.file} onError={ctx.notify} />
          </section>
        )}
        <StagePreview
          library={library}
          refFor={() => (voiced ? PREVIEW_ID : ctx.row.id)}
          moods={voiced && shown ? moodsOf(shown.value as SourceCharacter) : []}
          anchors={anchors}
          onError={ctx.notify}
        />
      </StageCanvas>
      <InspectorTabs
        tabs={[
          {
            id: "media",
            label: "Media & Takes",
            content: (open) => (
              <>
                {isVoice && (
                  <label className="field">
                    <span>Spoken text</span>
                    <textarea
                      aria-label={"Spoken text"}
                      rows={3}
                      value={draft.text ?? ""}
                      disabled={!ctx.editable}
                      onChange={(event) => {
                        const next = { ...draft };
                        if (event.target.value === "") delete next.text;
                        else next.text = event.target.value;
                        setDraft(next);
                      }}
                    />
                  </label>
                )}
                <PromptFields
                  ctx={ctx}
                  label={isVoice ? "TTS delivery style & seed" : "Prompt & seed"}
                  value={prompt}
                  onChange={setPrompt}
                />
                <MediaTakesTab
                  ctx={ctx}
                  open={open}
                  dirty={dirty}
                  kinds={[draft.kind]}
                  modalities={["audio"]}
                  stem={ctx.row.id}
                  pools={poolsWith(ctx.rows, ctx.row.id)}
                  takes={{
                    file: draft.file,
                    rejects: draft.rejects ?? [],
                    render: (file) => (
                      <Audition src={url(file)} label={file} onError={ctx.notify} />
                    ),
                    onChange: ({ file, rejects, draft: isDraft }) => {
                      const next: Atomic = { ...draft, status: isDraft ? "draft" : draft.status };
                      if (file === undefined) delete next.file;
                      else next.file = file;
                      if (rejects.length > 0) next.rejects = rejects;
                      else delete next.rejects;
                      setDraft(next);
                    },
                  }}
                />
              </>
            ),
          },
        ]}
      />
      <SaveBar
        ctx={ctx}
        parts={parts}
        dirty={dirty}
        busy={ctx.busy}
        onSave={() => void saveAll(ctx, assetWrites(ctx.row, asset, draft, prompt))}
        onDiscard={() => {
          setDraft(asset);
          setPrompt(promptStart(asset.prompt));
        }}
      />
    </div>
  );
}

/** A tower cue: its name. The preview never drives the tower. */
export function CueEditor({ ctx, asset }: { ctx: EditorContext; asset: Atomic }) {
  const [cue, setCue] = useState(asset.cue ?? "");
  const dirty = cue !== (asset.cue ?? "");
  return (
    <div className="editor cue-editor">
      <StageCanvas label="Tower cue stage">
        <div className="card">
          <p className="muted small">Tower cue</p>
          <p className="mono">{cue === "" ? "unavailable" : cue}</p>
          <p className="muted small">This preview never drives the tower.</p>
        </div>
      </StageCanvas>
      <InspectorTabs
        tabs={[
          {
            id: "cue",
            label: "Tower Cue",
            content: (
              <label className="field">
                <span>Cue name</span>
                <input
                  className="mono"
                  value={cue}
                  disabled={!ctx.editable}
                  onChange={(event) => setCue(event.target.value)}
                />
              </label>
            ),
          },
        ]}
      />
      <SaveBar
        ctx={ctx}
        parts={{
          entry: entryPart({ cue: asset.cue ?? "" }, { cue }, (next) => setCue(next.cue)),
        }}
        dirty={dirty}
        busy={ctx.busy}
        problem={dirty && cue.trim() === "" ? "A tower cue needs a name." : undefined}
        onSave={() =>
          void saveAll(ctx, [{ kind: "entry", row: ctx.row, value: { ...asset, cue } }])
        }
        onDiscard={() => setCue(asset.cue ?? "")}
      />
    </div>
  );
}

type VariantOp = Extract<AuthoringOp, { op: "variant" }>;
type PoolEdit = { pool: Pool; ops: readonly VariantOp[] };

/** The server's variant rule, applied to the draft so it shows before it is saved. */
export function applyVariant(
  pool: Pool,
  disabled: readonly string[],
  ref: string,
  enabled: boolean,
): { pool: Pool; disabled: string[] } {
  if (enabled) {
    return {
      pool: {
        ...pool,
        refs: [...pool.refs, ref],
        ...(pool.weights ? { weights: [...pool.weights, 1] } : {}),
      },
      disabled: disabled.filter((item) => item !== ref),
    };
  }
  const index = pool.refs.indexOf(ref);
  return {
    pool: {
      ...pool,
      refs: pool.refs.filter((_, at) => at !== index),
      ...(pool.weights ? { weights: pool.weights.filter((_, at) => at !== index) } : {}),
    },
    disabled: [...disabled.filter((item) => item !== ref), ref],
  };
}

/** A pool's variants: the picked one plays on the stage, and the edits wait for Save. */
export function PoolStudio({ ctx, pool }: { ctx: EditorContext; pool: Pool }) {
  const stored = own(ctx.authoring.disabled, ctx.row.id) ?? [];
  const [draft, setDraft] = useState<Pool>(pool);
  const [off, setOff] = useState<readonly string[]>(stored);
  const [ops, setOps] = useState<readonly VariantOp[]>([]);
  /** The entry as it is after the queued ops, so an edit on top of them is what gets written. */
  const [base, setBase] = useState<Pool>(pool);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const effective = ctx.row.value as Pool;
  const inherited = effective.refs.slice(0, Math.max(0, effective.refs.length - pool.refs.length));
  const merged = [...inherited, ...draft.refs];
  const current = picked !== undefined && merged.includes(picked) ? picked : merged[0];
  const row = ctx.rows.find((item) => item.key === `assets:${current}`);
  const dirty = ops.length > 0 || JSON.stringify(draft) !== JSON.stringify(base);

  const staged: EditorContext = {
    ...ctx,
    row: { ...ctx.row, value: { ...draft, refs: merged } },
    authoring: {
      ...ctx.authoring,
      disabled: { ...ctx.authoring.disabled, [ctx.row.id]: [...off] },
    },
    save: async (next) => {
      setDraft(next as Pool);
      return true;
    },
    authoringOp: async (op) => {
      if (op.op !== "variant") return ctx.authoringOp(op);
      const applied = applyVariant(draft, off, op.ref, op.enabled);
      setDraft(applied.pool);
      setBase(applyVariant(base, off, op.ref, op.enabled).pool);
      setOff(applied.disabled);
      setOps([...ops, op]);
      return true;
    },
  };

  const save = () => {
    // Each op leaves the queue as it is written: sending one twice is refused.
    const writes: Write[] = ops.map((op) => ({
      kind: "authoring",
      op,
      once: true,
      done: () => setOps((queued) => queued.filter((other) => other !== op)),
    }));
    // The entry goes last: it holds the draft's order, weights and mode over the ops.
    if (JSON.stringify(draft) !== JSON.stringify(base)) {
      writes.push({ kind: "entry", row: ctx.row, value: draft, opened: base });
    }
    void saveAll(ctx, writes);
  };

  return (
    <div className="editor pool-studio">
      <StageCanvas label="Variant stage">
        <fieldset className="transport" aria-label="Variant to show">
          {merged.map((ref, index) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: a pool may list the same ref twice.
              key={`${ref}:${index}`}
              type="button"
              className="chip"
              aria-pressed={ref === current}
              onClick={() => setPicked(ref)}
            >
              {ref}
            </button>
          ))}
        </fieldset>
        {row === undefined ? (
          <p className="card muted">
            {current === undefined ? "This pool is empty." : `${current} is unavailable.`}
          </p>
        ) : (
          <div className="card">
            <p className="mono">{row.id}</p>
            {row.media && /\.(m4a|mp3|wav|ogg|opus)$/i.test(row.media.file) ? (
              <>
                <AnalysisView
                  key={row.media.file}
                  url={packMediaUrl(row.media.pack, row.media.file)}
                  onError={ctx.notify}
                />
                <Audition
                  key={`audition:${row.media.file}`}
                  src={packMediaUrl(row.media.pack, row.media.file)}
                  label={row.media.file}
                  onError={ctx.notify}
                />
              </>
            ) : (
              <MediaPreview media={row.media} onError={ctx.notify} />
            )}
          </div>
        )}
      </StageCanvas>
      <InspectorTabs
        tabs={[
          { id: "variants", label: "Variants", content: <PoolEditor ctx={staged} pool={draft} /> },
          {
            id: "media",
            label: "Media & Takes",
            content: (
              <p className="muted small" role="note">
                {dirty
                  ? "Save or discard first to use the AI helper's variant ideas."
                  : "The AI helper's variant ideas show below. Add and reorder under Variants."}
              </p>
            ),
          },
        ]}
      />
      <SaveBar
        ctx={ctx}
        parts={{
          variants: valuesPart<PoolEdit>(
            dirty ? { variants: { pool: draft, ops } } : {},
            () => ({ pool, off: stored }),
            ({ variants }) => {
              if (variants === undefined) return;
              // The switches go over the pool as it is saved now, where they still apply.
              let now = { pool, disabled: [...stored] };
              const still = variants.ops.filter((op) => {
                const applies = op.enabled
                  ? now.disabled.includes(op.ref)
                  : now.pool.refs.includes(op.ref);
                if (applies) now = applyVariant(now.pool, now.disabled, op.ref, op.enabled);
                return applies;
              });
              setDraft(variants.pool);
              setBase(now.pool);
              setOff(now.disabled);
              setOps(still);
            },
          ),
        }}
        dirty={dirty}
        busy={ctx.busy}
        onSave={save}
        onDiscard={() => {
          setDraft(pool);
          setBase(pool);
          setOff(stored);
          setOps([]);
        }}
      />
    </div>
  );
}

/** The pool's own entry, when the row is one. */
export const poolOf = (row: Row): Pool | undefined => {
  const asset = asAsset(editableEntry(row));
  return asset?.type === "pool" ? asset : undefined;
};
