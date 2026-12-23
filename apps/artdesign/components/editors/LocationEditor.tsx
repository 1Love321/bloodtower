"use client";

// Locations and Foes & Bosses (#1048), and any other painting: the 16:9 art with its Camera Motion
// on the Center Stage, tailored tabs in the inspector, one Save. A location has no lip-sync
// controls; a foe has them only when a character speaks for it.
import {
  CAMERA_KEYFRAMES_MAX,
  type CameraMove,
  cameraMoveSchema,
  refsOf,
  type SourceAsset,
  type SourceCharacter,
} from "@dark-tower/pack-core";
import { useMemo, useState } from "react";
import { slotRefs } from "../../lib/character.ts";
import { asAsset, asCharacter, editableEntry } from "../../lib/edit-target.ts";
import type { Row } from "../../lib/rows.ts";
import { ownerOf, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import { MediaPreview } from "../MediaPreview.tsx";
import { MediaCanvas } from "../MediaProblem.tsx";
import { RelatedAudio } from "./AudioEditor.tsx";
import { CameraCanvas } from "./CameraCanvas.tsx";
import { MoodsPanel } from "./CharacterEditor.tsx";
import { poolsWith } from "./GameArtModal.tsx";
import { isSound, relatedAssets, slugOf } from "./ImageEditor.tsx";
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
import type { EditorContext } from "./parts.tsx";
import { entriesPart, entryPart, type Parts, promptPart } from "./Recovery.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;
type Chain = Extract<SourceAsset, { type: "chain" }>;

export type LocationVariant = "location" | "foe" | "picture";

const NEW_MOVE: CameraMove = {
  durationMs: 8000,
  keyframes: [
    { at: 0, x: 0.5, y: 0.5, zoom: 1 },
    { at: 1, x: 0.5, y: 0.5, zoom: 1.2 },
  ],
};

const FIELDS = [
  { name: "at", label: "At", min: 0, max: 1, step: 0.05 },
  { name: "x", label: "X", min: 0, max: 1, step: 0.05 },
  { name: "y", label: "Y", min: 0, max: 1, step: 0.05 },
  { name: "zoom", label: "Zoom", min: 1, max: 4, step: 0.1 },
] as const;

/** An emptied field is not a number yet: the schema says so, and nothing is saved as 0. */
const typed = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text));
const shown = (value: number): number | string => (Number.isFinite(value) ? value : "");

/** Start and End (and any between) as cards of numbers. */
function KeyframeCards(props: {
  move: CameraMove | undefined;
  disabled: boolean;
  onChange: (move: CameraMove | undefined) => void;
}) {
  const { move, disabled, onChange } = props;
  if (move === undefined) {
    return (
      <section aria-label="Camera move">
        <h3>Camera move</h3>
        <p className="muted small">None: the painting holds still.</p>
        <button type="button" disabled={disabled} onClick={() => onChange(NEW_MOVE)}>
          Add camera move
        </button>
      </section>
    );
  }
  const frames = move.keyframes;
  const add = () => {
    const [from, to] = frames.slice(-2);
    if (from === undefined || to === undefined) return;
    const middle = { ...from, at: Math.round(((from.at + to.at) / 2) * 1000) / 1000 };
    onChange({ ...move, keyframes: [...frames.slice(0, -1), middle, to] });
  };
  return (
    <section aria-label="Camera move">
      <h3>Camera move</h3>
      <label className="field inline">
        <span>Move seconds</span>
        <input
          type="number"
          className="mono"
          min={1}
          step={0.5}
          value={shown(move.durationMs / 1000)}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...move, durationMs: Math.round(typed(event.target.value) * 1000) })
          }
        />
      </label>
      {frames.map((frame, index) => {
        const name =
          index === 0 ? "Start" : index === frames.length - 1 ? "End" : `Keyframe ${index + 1}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: keyframes have no id; order is identity.
          <fieldset className="keyframe" key={index}>
            <legend>{name}</legend>
            {FIELDS.map((field) => (
              <label className="field inline" key={field.name}>
                <span>{field.label}</span>
                <input
                  type="number"
                  className="mono"
                  aria-label={`Keyframe ${index + 1} ${field.name}`}
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={shown(frame[field.name])}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange({
                      ...move,
                      keyframes: frames.map((item, at) =>
                        at === index ? { ...item, [field.name]: typed(event.target.value) } : item,
                      ),
                    })
                  }
                />
              </label>
            ))}
            <button
              type="button"
              aria-label={`Remove keyframe ${index + 1}`}
              disabled={disabled || frames.length <= 2}
              onClick={() =>
                onChange({ ...move, keyframes: frames.filter((_, at) => at !== index) })
              }
            >
              Remove
            </button>
          </fieldset>
        );
      })}
      <div className="row-actions">
        <button
          type="button"
          disabled={disabled || frames.length >= CAMERA_KEYFRAMES_MAX}
          onClick={add}
        >
          + Add Keyframe
        </button>
        <button type="button" disabled={disabled} onClick={() => onChange(undefined)}>
          Remove camera move
        </button>
      </div>
    </section>
  );
}

/** The sequences that show this painting, directly or through a pool. */
function chainsShowing(rows: readonly Row[], id: string): { row: Row; chain: Chain }[] {
  const reaches = (ref: string, seen = new Set<string>()): boolean => {
    if (ref === id) return true;
    if (seen.has(ref)) return false;
    seen.add(ref);
    const node = asAsset(rows.find((row) => row.key === `assets:${ref}`)?.value);
    return node?.type === "pool" && node.refs.some((next) => reaches(next, seen));
  };
  return rows.flatMap((row) => {
    if (row.section !== "assets" || row.suppressed) return [];
    const chain = asAsset(editableEntry(row) ?? row.value);
    if (chain?.type !== "chain" || !refsOf(chain).some((ref) => reaches(ref))) return [];
    return [{ row, chain }];
  });
}

/** The character that speaks for a foe: named like it, or showing this art as its portrait. */
function speakerOf(
  rows: readonly Row[],
  id: string,
): { row: Row; character: SourceCharacter } | undefined {
  for (const row of rows) {
    if (row.section !== "characters" || row.suppressed) continue;
    const character = asCharacter(row.value);
    if (character === undefined) continue;
    if (row.id === slugOf(id) || slotRefs(character, null, "portrait").refs.includes(id)) {
      return { row, character };
    }
  }
  return undefined;
}

function Beds(props: {
  ctx: EditorContext;
  chains: readonly { row: Row; chain: Chain }[];
  drafts: Readonly<Record<string, Chain>>;
  onChange: (key: string, chain: Chain) => void;
}) {
  const { ctx } = props;
  const options = (kind: string) =>
    ctx.rows.filter((row) => row.section === "assets" && !row.suppressed && row.detail === kind);
  return (
    <section aria-label="Audio beds">
      <h3>Audio beds</h3>
      {props.chains.length === 0 ? (
        <p className="muted small">
          Audio beds unavailable: no sequence uses this painting. Beds belong to a sequence.
        </p>
      ) : (
        props.chains.map(({ row, chain }) => {
          const current = props.drafts[row.key] ?? chain;
          return (
            <fieldset className="keyframe" key={row.key}>
              <legend className="mono">{row.id}</legend>
              {(["ambient", "music"] as const).map((bed) => (
                <label className="field" key={bed}>
                  <span>
                    {bed === "ambient" ? "Ambient" : "Music"} bed of {row.id}
                  </span>
                  <select
                    value={current[bed] ?? ""}
                    disabled={row.readOnly || row.editPath === undefined}
                    onChange={(event) => {
                      const next = { ...current };
                      if (event.target.value === "") delete next[bed];
                      else next[bed] = event.target.value;
                      props.onChange(row.key, next);
                    }}
                  >
                    <option value="">none</option>
                    {options(bed).map((option) => (
                      <option key={option.key} value={option.id}>
                        {option.id}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
          );
        })
      )}
    </section>
  );
}

export function LocationEditor(props: {
  ctx: EditorContext;
  asset: Atomic;
  variant: LocationVariant;
}) {
  const { ctx, asset, variant } = props;
  const [draft, setDraft] = useState<Atomic>(asset);
  const [prompt, setPrompt] = useState(() => promptStart(asset.prompt));
  const [beds, setBeds] = useState<Record<string, Chain>>({});
  const speaker = variant === "foe" ? speakerOf(ctx.rows, ctx.row.id) : undefined;
  const [character, setCharacter] = useState<SourceCharacter | undefined>(undefined);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [mood, setMood] = useRemembered("mood", "");
  const [revision, setRevision] = useState(0);
  const painting = asset.kind === "image";
  const parsed = draft.camera === undefined ? undefined : cameraMoveSchema.safeParse(draft.camera);
  const problem =
    parsed?.success === false ? `Camera move: ${parsed.error.issues[0]?.message}` : undefined;
  const playable = parsed?.success === true;
  const owner = draft.file === undefined ? ctx.packId : ownerOf(ctx.rows, ctx.packId, draft.file);
  // The player gets the move being edited; an unfinished one is left out until it is valid.
  const library = useMemo(() => {
    const next: Atomic = { ...draft };
    if (!playable) delete next.camera;
    return stageLibraryOf(ctx.rows, ctx.packId, { assets: { [ctx.row.id]: next } });
  }, [ctx.rows, ctx.packId, ctx.row.id, draft, playable]);
  const chains = variant === "location" ? chainsShowing(ctx.rows, ctx.row.id) : [];

  const dirty =
    JSON.stringify(draft) !== JSON.stringify(asset) ||
    promptDirty(prompt, asset.prompt) ||
    Object.keys(beds).length > 0 ||
    character !== undefined;

  const parts: Parts = {
    entry: entryPart(promptless(asset), promptless(draft), (next) =>
      setDraft(asset.prompt === undefined ? next : { ...next, prompt: asset.prompt }),
    ),
    prompt: promptPart(asset.prompt, prompt, setPrompt),
    beds: entriesPart(
      beds,
      (key) => chains.find(({ row }) => row.key === key)?.chain,
      (next) => setBeds(next),
    ),
    character: {
      ...entryPart(speaker?.character, character ?? speaker?.character, (next, fields) => {
        setCharacter(next);
        setTouched(new Set(fields));
        setRevision((n) => n + 1);
      }),
      gone: () => speaker === undefined,
    },
  };
  const save = () => {
    const writes: Write[] = [];
    for (const { row } of chains) {
      const chain = beds[row.key];
      if (chain === undefined) continue;
      writes.push({
        kind: "entry",
        row,
        value: chain,
        done: () =>
          setBeds((current) => {
            const next = { ...current };
            delete next[row.key];
            return next;
          }),
      });
    }
    if (speaker !== undefined && character !== undefined) {
      writes.push({
        kind: "entry",
        row: speaker.row,
        value: character,
        touched: [...touched],
        done: () => setCharacter(undefined),
      });
    }
    writes.push(...assetWrites(ctx.row, asset, draft, prompt));
    void saveAll(ctx, writes);
  };
  const discard = () => {
    setDraft(asset);
    setPrompt(promptStart(asset.prompt));
    setBeds({});
    setCharacter(undefined);
    setTouched(new Set());
    setRevision((n) => n + 1);
  };

  const setMove = (camera: CameraMove | undefined) => {
    const next = { ...draft };
    if (camera === undefined) delete next.camera;
    else next.camera = camera;
    setDraft(next);
  };

  const visual: Tab = {
    id: "visual",
    label: "Visual & Motion",
    content: (
      <>
        {painting && (
          <KeyframeCards move={draft.camera} disabled={!ctx.editable} onChange={setMove} />
        )}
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
      </>
    ),
  };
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
            render: (file) => (
              <MediaPreview
                key={file}
                media={{ type: "image", pack: ownerOf(ctx.rows, ctx.packId, file), file }}
                onError={ctx.notify}
              />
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
  };
  const beats: Tab = { id: "beats", label: "Used in Beats", content: <UsedInBeats ctx={ctx} /> };

  const tabs: Tab[] = [visual];
  if (variant === "location") {
    tabs.push({
      id: "beds",
      label: "Audio Beds",
      content: (
        <Beds
          ctx={ctx}
          chains={chains}
          drafts={beds}
          onChange={(key, chain) => setBeds((current) => ({ ...current, [key]: chain }))}
        />
      ),
    });
  }
  if (variant === "foe") {
    tabs.push({
      id: "audio",
      label: "Battle & Taunt Audio",
      content: (
        <RelatedAudio
          ctx={ctx}
          title="Battle & Taunt Audio"
          rows={relatedAssets(ctx.rows, ctx.row).filter(isSound)}
          empty="No sound goes with this foe yet: a sequence, or an id that names it, ties one in."
        />
      ),
    });
    if (speaker !== undefined) {
      tabs.push({
        id: "moods",
        label: "Moods & Lip-Sync",
        content: (
          <>
            <p className="muted small">
              Character <span className="mono">{speaker.row.id}</span> speaks for this foe.
            </p>
            <MoodsPanel
              ctx={ctx}
              draft={character ?? speaker.character}
              base={asCharacter(speaker.row.baseValue)}
              disabled={speaker.row.readOnly || speaker.row.editPath === undefined}
              mood={mood}
              revision={revision}
              onMood={setMood}
              onChange={(next, keys) => {
                setCharacter(next);
                setTouched((current) => new Set([...current, ...keys]));
              }}
            />
          </>
        ),
      });
    }
  }
  tabs.push(media, beats);

  return (
    <div className={`editor location-editor ${variant}`}>
      <style href="artdesign-location" precedence="medium">
        {CSS}
      </style>
      <StageCanvas label="Painting stage">
        {draft.file === undefined ? (
          <p className="card muted">No file yet (missing). Add a take to see it here.</p>
        ) : painting ? (
          <MediaCanvas key={draft.file} url={packMediaUrl(owner, draft.file)} onError={ctx.notify}>
            {(src, onLoadError) => (
              <CameraCanvas
                src={src}
                alt={ctx.row.name}
                packId={ctx.packId}
                id={ctx.row.id}
                move={draft.camera}
                playable={playable}
                editable={ctx.editable}
                library={library}
                onChange={setMove}
                onLoadError={onLoadError}
                onError={ctx.notify}
              />
            )}
          </MediaCanvas>
        ) : (
          <MediaCanvas key={draft.file} url={packMediaUrl(owner, draft.file)} onError={ctx.notify}>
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

const CSS = `
.location-editor .keyframe { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; margin: 0 0 8px; min-width: 0; }
.location-editor .keyframe input { width: 6em; }
.location-editor .keyframe select { width: 100%; }
`;
