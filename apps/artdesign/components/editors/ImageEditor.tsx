"use client";

// A portrait or mouth set (with its Mouth Anchor) and an item or relic (#1048): the art on the
// Center Stage, tailored tabs in the inspector, one Save.
import { captionCapMessage, refsOf, type SourceAsset } from "@dark-tower/pack-core";
import { useState } from "react";
import { type Anchor, own } from "../../lib/authoring.ts";
import { asAsset, editableEntry } from "../../lib/edit-target.ts";
import { bucketOf } from "../../lib/entities.ts";
import type { Row } from "../../lib/rows.ts";
import { ownerOf, packMediaUrl } from "../../lib/stage.ts";
import { MediaPreview } from "../MediaPreview.tsx";
import { MediaCanvas } from "../MediaProblem.tsx";
import { RelatedAudio } from "./AudioEditor.tsx";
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
  type Tab,
  UsedInBeats,
  useRemembered,
  type Write,
} from "./MediaTakesTab.tsx";
import { MouthAnchorCanvas } from "./MouthAnchorCanvas.tsx";
import type { EditorContext } from "./parts.tsx";
import { entryPart, type Parts, promptPart, valuesPart } from "./Recovery.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;

const tokens = (id: string) => id.split(/[.~_-]/).filter((token) => token !== "");

/** An asset id without its first part and variant: `foe.warden~phase-1` is `warden`. */
export function slugOf(id: string): string {
  const dot = id.indexOf(".");
  return dot === -1 ? "" : (id.slice(dot + 1).split("~")[0] ?? "");
}

/**
 * What goes with a picture: what plays in the sequences that reach it, and the assets whose id
 * names it (`snd.warden-phase` for `foe.warden~phase-1`).
 */
export function relatedAssets(rows: readonly Row[], row: Pick<Row, "id">): Row[] {
  const nodes = rows.flatMap((item) => {
    if (item.section !== "assets" || item.suppressed) return [];
    const asset = asAsset(item.value);
    return asset === undefined ? [] : [{ row: item, asset }];
  });
  const reaching = new Set([row.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { row: item, asset } of nodes) {
      if (asset.type !== "pool" || reaching.has(item.id)) continue;
      if (!asset.refs.some((ref) => reaching.has(ref))) continue;
      reaching.add(item.id);
      grew = true;
    }
  }
  const played = new Set<string>();
  const play = (id: string) => {
    if (played.has(id)) return;
    played.add(id);
    const node = nodes.find((item) => item.row.id === id);
    if (node !== undefined) for (const ref of refsOf(node.asset)) play(ref);
  };
  for (const { asset } of nodes) {
    if (asset.type !== "composite" && asset.type !== "chain") continue;
    const refs = refsOf(asset);
    if (refs.some((ref) => reaching.has(ref))) for (const ref of refs) play(ref);
  }
  const slug = tokens(slugOf(row.id));
  return nodes.flatMap(({ row: item, asset }) => {
    if (asset.type !== "atomic" || item.id === row.id) return [];
    const named = slug.length > 0 && slug.every((token) => tokens(item.id).includes(token));
    return played.has(item.id) || named ? [item] : [];
  });
}

export const isSound = (row: Row): boolean =>
  ["voice", "sfx", "ambient", "music"].includes(row.detail ?? "");

export function ImageEditor({ ctx, asset }: { ctx: EditorContext; asset: Atomic }) {
  const item = bucketOf(ctx.row) === "items";
  const [draft, setDraft] = useState<Atomic>(asset);
  const [prompt, setPrompt] = useState(() => promptStart(asset.prompt));
  const [point, setPoint] = useState<Anchor | undefined>(undefined);
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [showAnchor, setShowAnchor] = useRemembered("anchor", true);
  const anchored = !item && (asset.kind === "portrait" || asset.kind === "image");
  const owner = draft.file === undefined ? ctx.packId : ownerOf(ctx.rows, ctx.packId, draft.file);
  const related = item ? relatedAssets(ctx.rows, ctx.row) : [];
  const captionRows = related.filter((row) => row.detail === "caption");
  const storedCaption = (row: Row): Atomic | undefined => {
    const entry = asAsset(editableEntry(row));
    return entry?.type === "atomic" ? entry : undefined;
  };

  const problem = Object.entries(captions)
    .map(([key, text]) => captionCapMessage(text, key.replace(/^assets:/, "")))
    .find((message) => message !== undefined);
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(asset) ||
    promptDirty(prompt, asset.prompt) ||
    point !== undefined ||
    Object.keys(captions).length > 0;

  const parts: Parts = {
    entry: entryPart(promptless(asset), promptless(draft), (next) =>
      setDraft(asset.prompt === undefined ? next : { ...next, prompt: asset.prompt }),
    ),
    prompt: promptPart(asset.prompt, prompt, setPrompt),
    anchor: valuesPart(
      point === undefined ? {} : { "mouth anchor": point },
      () => own(ctx.authoring.anchors, ctx.row.id),
      (next) => setPoint(next["mouth anchor"]),
    ),
    captions: valuesPart(
      captions,
      (key) => {
        const row = captionRows.find((item) => item.key === key);
        return row === undefined ? undefined : (storedCaption(row)?.text ?? "");
      },
      setCaptions,
      {
        gone: (key) => !captionRows.some((row) => row.key === key),
        label: (key) => `Caption ${key.replace(/^assets:/, "")}`,
      },
    ),
  };
  const save = () => {
    const writes: Write[] = [];
    for (const row of captionRows) {
      const text = captions[row.key];
      const stored = storedCaption(row);
      if (text === undefined || stored === undefined) continue;
      writes.push({
        kind: "entry",
        row,
        value: { ...stored, text },
        done: () =>
          setCaptions((current) => {
            const next = { ...current };
            delete next[row.key];
            return next;
          }),
      });
    }
    if (point !== undefined) {
      writes.push({
        kind: "authoring",
        op: { op: "anchor", row: ctx.row.key, ...point },
        done: () => setPoint(undefined),
      });
    }
    writes.push(...assetWrites(ctx.row, asset, draft, prompt));
    void saveAll(ctx, writes);
  };
  const discard = () => {
    setDraft(asset);
    setPrompt(promptStart(asset.prompt));
    setPoint(undefined);
    setCaptions({});
  };

  const thumb = (file: string) => (
    <MediaPreview
      key={file}
      media={{ type: "image", pack: ownerOf(ctx.rows, ctx.packId, file), file }}
      onError={ctx.notify}
    />
  );

  const lore = (
    <label className="field">
      <span>Lore</span>
      <textarea
        aria-label={"Lore"}
        rows={3}
        value={draft.lore ?? ""}
        disabled={!ctx.editable}
        onChange={(event) => {
          const next = { ...draft };
          if (event.target.value === "") delete next.lore;
          else next.lore = event.target.value;
          setDraft(next);
        }}
      />
    </label>
  );

  const media: Tab = {
    id: "media",
    label: "Media & Takes",
    content: (open) => (
      <>
        <PromptFields ctx={ctx} label="Prompt & seed" value={prompt} onChange={setPrompt} />
        <MediaTakesTab
          ctx={ctx}
          open={open}
          dirty={dirty}
          kinds={[draft.kind]}
          modalities={["image"]}
          stem={ctx.row.id}
          pools={poolsWith(ctx.rows, ctx.row.id)}
          takes={{
            file: draft.file,
            rejects: draft.rejects ?? [],
            render: thumb,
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
  };
  const beats: Tab = { id: "beats", label: "Used in Beats", content: <UsedInBeats ctx={ctx} /> };

  const tabs: Tab[] = item
    ? [
        {
          id: "lore",
          label: "Lore & Caption",
          content: (
            <>
              {lore}
              <section aria-label="Captions">
                <h3>Captions</h3>
                {captionRows.length === 0 ? (
                  <p className="muted small">Caption unavailable: no sequence gives this one.</p>
                ) : (
                  captionRows.map((row) => {
                    const stored = storedCaption(row);
                    const text = captions[row.key] ?? stored?.text ?? "";
                    const locked = row.readOnly || row.editPath === undefined;
                    return (
                      <label className="field" key={row.key}>
                        <span>Caption {row.id}</span>
                        <textarea
                          aria-label={`Caption ${row.id}`}
                          rows={2}
                          value={text}
                          disabled={locked}
                          onChange={(event) =>
                            setCaptions((current) => ({
                              ...current,
                              [row.key]: event.target.value,
                            }))
                          }
                        />
                        {captionCapMessage(text, row.id) !== undefined && (
                          <span className="small error">{captionCapMessage(text, row.id)}</span>
                        )}
                      </label>
                    );
                  })
                )}
              </section>
            </>
          ),
        },
        {
          id: "sfx",
          label: "Discovery SFX",
          content: (
            <RelatedAudio
              ctx={ctx}
              title="Discovery SFX"
              rows={related.filter(isSound)}
              empty="No sound goes with this yet: a sequence, or an id that names it, ties one in."
            />
          ),
        },
        media,
        beats,
      ]
    : [{ id: "art", label: "Art", content: lore }, media, beats];

  const file = draft.file;
  return (
    <div className="editor image-editor">
      <StageCanvas label="Art stage">
        {file === undefined ? (
          <p className="card muted">
            No file yet (missing). Add a take{anchored ? " to place a mouth anchor" : ""}.
          </p>
        ) : anchored ? (
          <>
            <MediaCanvas key={file} url={packMediaUrl(owner, file)} onError={ctx.notify}>
              {(src, onLoadError) => (
                <MouthAnchorCanvas
                  src={src}
                  alt={ctx.row.name}
                  anchor={point ?? own(ctx.authoring.anchors, ctx.row.id)}
                  show={showAnchor}
                  editable={ctx.editable}
                  onChange={setPoint}
                  onLoadError={onLoadError}
                />
              )}
            </MediaCanvas>
            <div className="transport" role="toolbar" aria-label="Portrait controls">
              <button
                type="button"
                aria-pressed={showAnchor}
                onClick={() => setShowAnchor(!showAnchor)}
              >
                Mouth Anchor
              </button>
            </div>
          </>
        ) : (
          <MediaCanvas key={file} url={packMediaUrl(owner, file)} onError={ctx.notify}>
            {(src, onLoadError) => (
              <div className="art-preview">
                {/* biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media. */}
                <img src={src} alt={ctx.row.name} onError={onLoadError} />
              </div>
            )}
          </MediaCanvas>
        )}
      </StageCanvas>
      <InspectorTabs tabs={tabs} />
      <SaveBar
        ctx={ctx}
        parts={parts}
        dirty={dirty}
        busy={ctx.busy}
        problem={problem}
        onSave={save}
        onDiscard={discard}
      />
    </div>
  );
}
