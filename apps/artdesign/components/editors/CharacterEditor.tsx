"use client";

// Characters & NPCs (#1047): the live portrait with its Mouth Anchor on the Center Stage, and the
// Identity & Voice, Moods & Lip-Sync, Dialog, Media & Takes and Used in Beats tabs. Every edit,
// the anchor and the lines included, waits for the one Save.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { useMemo, useRef, useState } from "react";
import { type Anchor, own } from "../../lib/authoring.ts";
import {
  addMood,
  type Delivery,
  type MatrixCell,
  moodMatrix,
  moodsOf,
  PROFILE_FIELDS,
  removeMood,
  SLOTS,
  type Slot,
  setMoodDelivery,
  setMoodSlot,
  setProfile,
  slotRefs,
  speakersByLine,
} from "../../lib/character.ts";
import { asAsset, asCharacter, editableEntry } from "../../lib/edit-target.ts";
import { bucketOf } from "../../lib/entities.ts";
import type { Row } from "../../lib/rows.ts";
import { ownerOf, PREVIEW_ID, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import { MediaPreview } from "../MediaPreview.tsx";
import { MediaCanvas } from "../MediaProblem.tsx";
import { AnalysisView, Audition } from "./AudioEditor.tsx";
import {
  InspectorTabs,
  MediaTakesTab,
  SaveBar,
  StageCanvas,
  saveAll,
  UsedInBeats,
  useRemembered,
  type Write,
} from "./MediaTakesTab.tsx";
import { MouthAnchorCanvas } from "./MouthAnchorCanvas.tsx";
import { type EditorContext, TakeStrip } from "./parts.tsx";
import { entriesPart, entryPart, type Parts, valuesPart } from "./Recovery.tsx";
import { StagePreview, useAnchors } from "./StagePreview.tsx";
import { TalkingAvatar } from "./TalkingAvatar.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;
type Composite = Extract<SourceAsset, { type: "composite" }>;

const MOOD_ID = /^[a-z0-9][a-z0-9._-]*$/;
const SLOT_LABELS: Record<Slot, string> = {
  portrait: "Portrait",
  mouths: "Mouth Set",
  anchor: "Anchor mask",
};
const SLOT_KINDS: Record<Slot, readonly string[]> = {
  portrait: ["portrait", "image"],
  mouths: ["mouth_set"],
  anchor: ["portrait", "image"],
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Set one slot's refs, keeping the pool's draw mode and a weight for each ref. */
export function setSlotRefs(
  character: SourceCharacter,
  mood: string | null,
  slot: Slot,
  refs: string[],
): SourceCharacter {
  const previous =
    mood === null
      ? character.presentation.default[slot]
      : character.presentation.moods?.[mood]?.[slot];
  const next = setMoodSlot(character, mood, slot, refs);
  const pool =
    mood === null ? next.presentation.default[slot] : next.presentation.moods?.[mood]?.[slot];
  if (pool === undefined || previous === undefined) return next;
  pool.mode = previous.mode;
  pool.replace = previous.replace;
  if (previous.weights) {
    pool.weights = refs.map((ref) => previous.weights?.[previous.refs.indexOf(ref)] ?? 1);
  }
  return next;
}

const atomicOf = (row: Row): Atomic | undefined => {
  const asset = asAsset(editableEntry(row));
  return asset?.type === "atomic" ? asset : undefined;
};

/** The voice lines a character speaks: by a sequence, a drop-in tag or a `vo.<id>.` id. */
export function linesOf(ctx: EditorContext): Row[] {
  const speakers = speakersByLine(stageLibraryOf(ctx.rows, ctx.packId).assets);
  return ctx.rows.filter((row) => {
    if (row.section !== "assets" || row.suppressed || row.detail !== "voice") return false;
    return (
      speakers.get(row.id)?.some((speaker) => speaker.character === ctx.row.id) === true ||
      own(ctx.authoring.tags, row.id)?.character === ctx.row.id ||
      row.id.startsWith(`vo.${ctx.row.id}.`)
    );
  });
}

/** The sequences that have this character speak this line. */
function sequencesFor(ctx: EditorContext, lineId: string): { row: Row; asset: Composite }[] {
  const { assets } = stageLibraryOf(ctx.rows, ctx.packId);
  const reaches = (ref: string, seen = new Set<string>()): boolean => {
    if (ref === lineId) return true;
    if (seen.has(ref)) return false;
    seen.add(ref);
    const node = own(assets, ref);
    return node?.type === "pool" && node.refs.some((next) => reaches(next, seen));
  };
  return ctx.rows.flatMap((row) => {
    const asset = row.section === "assets" ? asAsset(editableEntry(row)) : undefined;
    if (asset?.type !== "composite") return [];
    const { speaker, voice } = asset.layers;
    if (speaker?.character !== ctx.row.id || voice === undefined || !reaches(voice)) return [];
    return [{ row, asset }];
  });
}

/** Thumbnails to pick a slot's pool from, instead of typing ids. */
function SlotPicker(props: {
  ctx: EditorContext;
  cell: MatrixCell;
  disabled: boolean;
  onChange: (refs: string[]) => void;
  onUseDefault: () => void;
}) {
  const { ctx, cell } = props;
  const slot = cell.column as Slot;
  const mood = cell.mood ?? "default";
  const refs = cell.refs ?? [];
  // Backdrops and other pictures share the `image` kind, so one is offered only when its id is a
  // character's or the slot already holds it.
  const options = ctx.rows.filter(
    (row) =>
      row.section === "assets" &&
      !row.suppressed &&
      row.kind === "atomic" &&
      SLOT_KINDS[slot].includes(row.detail ?? "") &&
      (row.detail !== "image" || bucketOf(row) === "characters" || refs.includes(row.id)),
  );
  // A ref that points at nothing stays listed, so it is seen and can be taken out.
  const dangling = refs.filter((ref) => !options.some((row) => row.id === ref));
  // A mood that shows the default's pool starts its own from the one picked.
  const toggle = (id: string) => {
    if (cell.mood !== null && !cell.own) props.onChange([id]);
    else props.onChange(refs.includes(id) ? refs.filter((ref) => ref !== id) : [...refs, id]);
  };
  return (
    <fieldset
      className={`picker ${cell.own ? "own" : "fallback"} ${cell.layer ? `layer-${cell.layer}` : ""}`}
      data-testid={`cell-${mood}-${slot}`}
      data-layer={cell.layer}
      aria-label={`${mood} ${SLOT_LABELS[slot]}`}
    >
      <legend>
        {SLOT_LABELS[slot]}
        <span className="muted small">
          {" "}
          {cell.mood === null ? "" : cell.own ? "own" : "from default"}
          {cell.layer ? ` · ${cell.layer}` : ""}
        </span>
      </legend>
      {options.length === 0 && dangling.length === 0 ? (
        <p className="muted small">None in this pack yet.</p>
      ) : (
        <div className="thumbs">
          {options.map((row) => (
            <button
              key={row.id}
              type="button"
              className="thumb-option"
              aria-label={row.id}
              aria-pressed={refs.includes(row.id)}
              disabled={props.disabled}
              onClick={() => toggle(row.id)}
            >
              <MediaPreview media={row.media} onError={ctx.notify} brief />
              <span className="mono small">{row.id}</span>
              {row.status !== "final" && (
                <span className={`badge status-${row.status}`}>{row.status}</span>
              )}
            </button>
          ))}
          {dangling.map((id) => (
            <button
              key={id}
              type="button"
              className="thumb-option"
              aria-label={id}
              aria-pressed
              disabled={props.disabled}
              onClick={() => toggle(id)}
            >
              <span className="mono small">{id}</span>
              <span className="badge status-missing">missing</span>
            </button>
          ))}
        </div>
      )}
      {cell.mood !== null && cell.own && (
        <button type="button" disabled={props.disabled} onClick={props.onUseDefault}>
          Use default
        </button>
      )}
    </fieldset>
  );
}

/** Style, pace and pitch for one mood; the default row has only the base voice style. */
function DeliveryFields(props: {
  cell: MatrixCell;
  disabled: boolean;
  onChange: (delivery: Delivery | null) => void;
}) {
  const { cell } = props;
  const value = cell.mood === null || cell.own ? (cell.delivery ?? {}) : {};
  const [pace, setPace] = useState(value.pace?.toString() ?? "");
  const [pitch, setPitch] = useState(value.pitch?.toString() ?? "");
  const mood = cell.mood ?? "default";
  const number = (text: string) => (text.trim() === "" ? undefined : Number(text));
  const put = (patch: Delivery) =>
    props.onChange({ style: value.style, pace: value.pace, pitch: value.pitch, ...patch });
  return (
    <fieldset
      className={`delivery ${cell.own ? "own" : "fallback"}`}
      data-testid={`cell-${mood}-delivery`}
      data-layer={cell.layer}
      aria-label={`${mood} delivery`}
    >
      <legend>
        Voice delivery
        <span className="muted small">
          {" "}
          {cell.mood === null ? "base voice" : cell.own ? "own" : "from the base voice"}
          {cell.layer ? ` · ${cell.layer}` : ""}
        </span>
      </legend>
      <label className="field">
        <span>Style</span>
        <input
          value={value.style ?? ""}
          placeholder={cell.own ? "unset" : (cell.delivery?.style ?? "unset")}
          disabled={props.disabled}
          onChange={(event) => put({ style: event.target.value })}
        />
      </label>
      {cell.mood !== null && (
        <>
          <label className="field inline">
            <span>Pace</span>
            <input
              type="number"
              step={0.05}
              min={0.05}
              value={pace}
              placeholder="unset"
              disabled={props.disabled}
              onChange={(event) => {
                setPace(event.target.value);
                put({ pace: number(event.target.value) });
              }}
            />
          </label>
          <label className="field inline">
            <span>Pitch</span>
            <input
              type="number"
              step={0.5}
              value={pitch}
              placeholder="unset"
              disabled={props.disabled}
              onChange={(event) => {
                setPitch(event.target.value);
                put({ pitch: number(event.target.value) });
              }}
            />
          </label>
          {cell.own && cell.delivery !== undefined && (
            <button
              type="button"
              disabled={props.disabled}
              onClick={() => {
                setPace("");
                setPitch("");
                props.onChange(null);
              }}
            >
              Use base voice
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}

/** The mood pills, then the picked mood's portrait, mouth set and delivery. */
export function MoodsPanel(props: {
  ctx: EditorContext;
  draft: SourceCharacter;
  base: SourceCharacter | undefined;
  disabled: boolean;
  /** `""` is the default row. */
  mood: string;
  /** Changes on Discard, so typed values start over. */
  revision: number;
  onMood: (mood: string) => void;
  onChange: (next: SourceCharacter, touched: readonly string[]) => void;
}) {
  const { ctx, draft, disabled, mood } = props;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const matrix = moodMatrix(draft, ctx.mode === "story" ? props.base : undefined);
  const cells = matrix.find((row) => (row[0]?.mood ?? "") === mood) ?? matrix[0] ?? [];
  const valid = MOOD_ID.test(name.trim());
  const add = () => {
    if (!valid) return;
    props.onChange(addMood(draft, name.trim()), ["presentation"]);
    props.onMood(name.trim());
    setName("");
    setAdding(false);
  };
  return (
    <section aria-label="Moods">
      <style href="artdesign-moods" precedence="medium">
        {CSS}
      </style>
      <fieldset className="mood-pills" aria-label="Mood">
        {["", ...moodsOf(draft)].map((item) => (
          <button
            key={item || "default"}
            type="button"
            className="chip"
            aria-pressed={item === mood}
            onClick={() => props.onMood(item)}
          >
            {item || "Default"}
          </button>
        ))}
        <button
          type="button"
          className="chip"
          disabled={disabled}
          aria-expanded={adding}
          onClick={() => setAdding((open) => !open)}
        >
          + Add Mood
        </button>
      </fieldset>
      {adding && (
        <div className="row-form">
          <input
            aria-label="New mood"
            placeholder="new mood id"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") add();
            }}
          />
          <button type="button" disabled={!valid} onClick={add}>
            Add mood
          </button>
        </div>
      )}
      {cells.map((cell) =>
        cell.column === "delivery" ? (
          <DeliveryFields
            key={`${mood}:delivery:${props.revision}`}
            cell={cell}
            disabled={disabled}
            onChange={(delivery) =>
              props.onChange(setMoodDelivery(draft, cell.mood, delivery), ["voice"])
            }
          />
        ) : (
          <SlotPicker
            key={`${mood}:${cell.column}`}
            ctx={ctx}
            cell={cell}
            disabled={disabled}
            onChange={(refs) =>
              props.onChange(setSlotRefs(draft, cell.mood, cell.column as Slot, refs), [
                "presentation",
              ])
            }
            onUseDefault={() =>
              props.onChange(setMoodSlot(draft, cell.mood, cell.column as Slot, null), [
                "presentation",
              ])
            }
          />
        ),
      )}
      {mood !== "" && (
        <button
          type="button"
          disabled={disabled}
          aria-label={`Remove mood ${mood}`}
          onClick={() => {
            props.onChange(removeMood(draft, mood), ["presentation", "voice"]);
            props.onMood("");
          }}
        >
          Remove mood
        </button>
      )}
      <p className="muted small">
        {SLOTS.map((slot) => SLOT_LABELS[slot]).join(", ")} are pools; a mood names only what it
        changes, the rest comes from Default.
        {ctx.mode === "story" && props.base
          ? " Marked story differs from base; inherited matches it."
          : ""}
      </p>
    </section>
  );
}

/** One spoken line: its mood, text and delivery, with audition and takes. */
function DialogLine(props: {
  ctx: EditorContext;
  row: Row;
  asset: Atomic;
  sequences: readonly { row: Row; asset: Composite }[];
  moods: readonly string[];
  onAsset: (asset: Atomic) => void;
  onSequence: (row: Row, asset: Composite) => void;
}) {
  const { ctx, row, asset } = props;
  const [open, setOpen] = useState(false);
  const locked = row.readOnly || row.editPath === undefined;
  const url = (file: string) => packMediaUrl(ownerOf(ctx.rows, ctx.packId, file), file);
  return (
    <li className="dialog-line" aria-label={row.id}>
      <p>
        <span className="mono">{row.id}</span>{" "}
        <span className={`badge status-${row.status}`}>{row.status}</span>
        {locked && <span className="muted small"> · inherited, read-only</span>}
      </p>
      {props.sequences.length === 0 ? (
        <p className="muted small">No sequence gives this line a mood.</p>
      ) : (
        props.sequences.map(({ row: sequence, asset: composite }) => (
          <label className="field inline" key={sequence.key}>
            <span>Mood in {sequence.id}</span>
            <select
              value={composite.layers.speaker?.mood ?? ""}
              disabled={sequence.readOnly || sequence.editPath === undefined}
              onChange={(event) => {
                const speaker = composite.layers.speaker;
                if (speaker === undefined) return;
                const next = { character: speaker.character };
                props.onSequence(sequence, {
                  ...composite,
                  layers: {
                    ...composite.layers,
                    speaker:
                      event.target.value === "" ? next : { ...next, mood: event.target.value },
                  },
                });
              }}
            >
              <option value="">default</option>
              {props.moods.map((mood) => (
                <option key={mood} value={mood}>
                  {mood}
                </option>
              ))}
            </select>
          </label>
        ))
      )}
      <label className="field">
        <span>Spoken text of {row.id}</span>
        <textarea
          aria-label={`Spoken text of ${row.id}`}
          rows={2}
          value={asset.text ?? ""}
          disabled={locked}
          onChange={(event) => {
            const next = { ...asset };
            if (event.target.value === "") delete next.text;
            else next.text = event.target.value;
            props.onAsset(next);
          }}
        />
      </label>
      <label className="field">
        <span>Delivery of {row.id}</span>
        <input
          value={asset.prompt ?? ""}
          placeholder="unset: the mood's delivery"
          disabled={locked}
          onChange={(event) => {
            const next = { ...asset };
            if (event.target.value === "") delete next.prompt;
            else next.prompt = event.target.value;
            props.onAsset(next);
          }}
        />
      </label>
      {asset.file === undefined ? (
        <p className="muted small">No take yet. Waveform and LUFS unavailable.</p>
      ) : (
        <Audition src={url(asset.file)} label={asset.file} onError={ctx.notify} />
      )}
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Waveform & takes
      </button>
      {open && (
        <>
          {asset.file !== undefined && (
            <AnalysisView key={asset.file} url={url(asset.file)} onError={ctx.notify} />
          )}
          <TakeStrip
            file={asset.file}
            rejects={asset.rejects ?? []}
            disabled={locked || ctx.busy}
            render={(file) => <Audition src={url(file)} label={file} onError={ctx.notify} />}
            onChange={({ file, rejects, draft }) => {
              const next: Atomic = { ...asset, status: draft ? "draft" : asset.status };
              if (file === undefined) delete next.file;
              else next.file = file;
              if (rejects.length > 0) next.rejects = rejects;
              else delete next.rejects;
              props.onAsset(next);
            }}
          />
        </>
      )}
    </li>
  );
}

export function CharacterEditor({ ctx }: { ctx: EditorContext }) {
  const start = asCharacter(ctx.row.value);
  const base = asCharacter(ctx.row.baseValue);
  const [draft, setDraft] = useState<SourceCharacter | undefined>(start);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<Record<string, Atomic>>({});
  const [sequences, setSequences] = useState<Record<string, Composite>>({});
  const [points, setPoints] = useState<Record<string, Anchor>>({});
  const [revision, setRevision] = useState(0);
  const [picked, setPicked] = useRemembered("mood", "");
  const [showAnchor, setShowAnchor] = useRemembered("anchor", true);
  const [portraitAt, setPortraitAt] = useState(0);
  const [line, setLine] = useState("");
  const [audition, setAudition] = useState(0);
  const [artMood, setArtMood] = useState("");
  const [artSlot, setArtSlot] = useState<Slot | "">("portrait");
  const saved = useAnchors(ctx);
  const anchors = useMemo(() => ({ ...saved, ...points }), [saved, points]);
  // A mood removed from the draft is no longer the picked one.
  const mood = draft !== undefined && moodsOf(draft).includes(picked) ? picked : "";
  /** What an import fills the slot from when it finishes: the editor as it is then. */
  const latest = useRef({ artMood, artSlot });
  latest.current = { artMood, artSlot };
  const library = useMemo(
    () =>
      draft === undefined
        ? stageLibraryOf(ctx.rows, ctx.packId)
        : stageLibraryOf(ctx.rows, ctx.packId, {
            characters: { [ctx.row.id]: draft },
            assets: {
              [PREVIEW_ID]: {
                type: "composite",
                layers: {
                  speaker: { character: ctx.row.id, ...(mood === "" ? {} : { mood }) },
                  ...(line === "" ? {} : { voice: line }),
                },
              },
            },
          }),
    [ctx.rows, ctx.packId, ctx.row.id, draft, mood, line],
  );
  if (draft === undefined || start === undefined) {
    return <p className="alert">This character has no voice or presentation to edit.</p>;
  }
  const disabled = !ctx.editable;
  const change = (next: SourceCharacter, keys: readonly string[]) => {
    setDraft(next);
    setTouched((current) => new Set([...current, ...keys]));
  };
  const spoken = linesOf(ctx);
  const lineAsset = (row: Row): Atomic | undefined => lines[row.key] ?? atomicOf(row);
  const sequenceAsset = (row: Row, stored: Composite): Composite => sequences[row.key] ?? stored;

  // The portrait on the stage: the picked mood's, one of its pool.
  const portraits = slotRefs(draft, mood === "" ? null : mood, "portrait").refs;
  const portraitId = portraits[portraitAt % Math.max(portraits.length, 1)];
  const portraitRow = ctx.rows.find((row) => row.key === `assets:${portraitId}`);
  const masked = slotRefs(draft, mood === "" ? null : mood, "anchor").refs.length > 0;
  const anchorEditable = portraitRow !== undefined && portraitRow.editPath !== undefined;

  const dirty =
    !same(draft, start) ||
    Object.keys(lines).length > 0 ||
    Object.keys(sequences).length > 0 ||
    Object.keys(points).length > 0;

  const discard = () => {
    setDraft(start);
    setTouched(new Set());
    setLines({});
    setSequences({});
    setPoints({});
    setRevision((n) => n + 1);
  };
  const atomicAt = (key: string) => {
    const row = spoken.find((item) => item.key === key);
    return row === undefined ? undefined : atomicOf(row);
  };
  const sequenceAt = (key: string): Composite | undefined => {
    const row = ctx.rows.find((item) => item.key === key);
    const entry = row === undefined ? undefined : asAsset(editableEntry(row));
    return entry?.type === "composite" ? entry : undefined;
  };
  const parts: Parts = {
    entry: entryPart(start, draft, (next, fields) => {
      setDraft(next);
      setTouched(new Set(fields));
      setRevision((n) => n + 1);
    }),
    lines: entriesPart(lines, atomicAt, setLines),
    sequences: entriesPart(sequences, sequenceAt, setSequences),
    anchors: valuesPart(points, (id) => own(ctx.authoring.anchors, id), setPoints, {
      gone: (id) => !ctx.rows.some((row) => row.key === `assets:${id}`),
      label: (id) => `Mouth anchor ${id}`,
    }),
  };
  const without =
    <T,>(key: string) =>
    (current: Record<string, T>) => {
      const next = { ...current };
      delete next[key];
      return next;
    };
  const save = () => {
    const writes: Write[] = [];
    for (const row of spoken) {
      const next = lines[row.key];
      const stored = atomicOf(row);
      if (next === undefined || stored === undefined) continue;
      const { prompt, ...entry } = next;
      // The text and takes first; the delivery then goes through the prompt history.
      const before = { ...stored };
      delete before.prompt;
      const done = () => setLines(without<Atomic>(row.key));
      const promptChanged = (prompt ?? "") !== (stored.prompt ?? "");
      if (!same(entry, before)) {
        writes.push({
          kind: "entry",
          row,
          value: stored.prompt === undefined ? entry : { ...entry, prompt: stored.prompt },
          ...(promptChanged ? {} : { done }),
        });
      }
      if (promptChanged) {
        writes.push({
          kind: "authoring",
          op: { op: "prompt", row: row.key, prompt: prompt ?? "" },
          done,
        });
      }
    }
    for (const row of ctx.rows) {
      const next = sequences[row.key];
      if (next !== undefined) {
        writes.push({
          kind: "entry",
          row,
          value: next,
          done: () => setSequences(without<Composite>(row.key)),
        });
      }
    }
    for (const [id, point] of Object.entries(points)) {
      writes.push({
        kind: "authoring",
        op: { op: "anchor", row: `assets:${id}`, ...point },
        done: () => setPoints(without<Anchor>(id)),
      });
    }
    // The character last: its new value is what reloads this editor.
    if (!same(draft, start)) {
      writes.push({ kind: "entry", row: ctx.row, value: draft, touched: [...touched] });
    }
    void saveAll(ctx, writes);
  };

  /** Put a new asset in the chosen slot's own refs; the footer saves it. */
  const addToSlot = (id: string) => {
    const { artMood, artSlot } = latest.current;
    if (!ctx.editable || artSlot === "") return;
    const target = artMood === "" ? null : artMood;
    setDraft((current) => {
      if (current === undefined) return current;
      const pool =
        target === null
          ? current.presentation.default[artSlot]
          : current.presentation.moods?.[target]?.[artSlot];
      return setSlotRefs(current, target, artSlot, [...(pool?.refs ?? []), id]);
    });
    setTouched((current) => new Set([...current, "presentation"]));
  };

  const testMood = () => {
    const all = ["", ...moodsOf(draft)];
    setPicked(all[(all.indexOf(mood) + 1) % all.length] ?? "");
  };
  const auditionVoice = () => {
    const speakers = speakersByLine(library.assets);
    const inMood = spoken.find((row) =>
      speakers
        .get(row.id)
        ?.some((speaker) => speaker.character === ctx.row.id && (speaker.mood ?? "") === mood),
    );
    const next = line !== "" ? line : (inMood ?? spoken.find((row) => row.media))?.id;
    if (next === undefined) {
      ctx.notify({
        code: "GF_MEDIA_PLAY",
        message: `${ctx.row.id} has no voice line with a take to audition.`,
      });
      return;
    }
    setLine(next);
    setAudition((n) => n + 1);
  };

  const profile = (field: (typeof PROFILE_FIELDS)[number]) => {
    const props = {
      value: draft.profile?.[field]?.toString() ?? "",
      disabled,
      onChange: (event: { target: { value: string } }) =>
        change(setProfile(draft, field, event.target.value), ["profile"]),
    };
    return field === "notes" || field === "motivation" ? (
      <label className="field" key={field}>
        <span>{field}</span>
        <textarea rows={2} {...props} />
      </label>
    ) : (
      <label className="field" key={field}>
        <span>{field}</span>
        <input {...props} />
      </label>
    );
  };

  return (
    <div className="editor character-editor">
      <StageCanvas label="Portrait stage">
        {portraitRow?.media ? (
          <MediaCanvas
            key={`${portraitRow.media.pack}/${portraitRow.media.file}`}
            url={packMediaUrl(portraitRow.media.pack, portraitRow.media.file)}
            onError={ctx.notify}
          >
            {(src, onLoadError) => (
              <MouthAnchorCanvas
                src={src}
                alt={`Portrait of ${draft.name}`}
                anchor={portraitId === undefined ? undefined : own(anchors, portraitId)}
                show={showAnchor}
                editable={anchorEditable}
                onChange={(point) => {
                  if (portraitId !== undefined) {
                    setPoints((current) => ({ ...current, [portraitId]: point }));
                  }
                }}
                onLoadError={onLoadError}
              />
            )}
          </MediaCanvas>
        ) : (
          <p className="card muted">
            No portrait picture for {mood || "the default mood"} yet: pick one under Moods &
            Lip-Sync.
          </p>
        )}
        {portraits.length > 1 && (
          <fieldset className="transport" aria-label="Portraits in this pool">
            {portraits.map((id, index) => (
              <button
                key={id}
                type="button"
                className="chip"
                aria-pressed={id === portraitId}
                onClick={() => setPortraitAt(index)}
              >
                {id}
              </button>
            ))}
          </fieldset>
        )}
        {masked && (
          <p className="muted small">An anchor mask is set here, and it wins over the point.</p>
        )}
        <div className="transport" role="toolbar" aria-label="Portrait controls">
          <button type="button" onClick={testMood}>
            Test Mood
          </button>
          <span className="muted small mono">{mood || "default"}</span>
          <button type="button" onClick={auditionVoice}>
            Audition Voice
          </button>
          <button
            type="button"
            aria-pressed={showAnchor}
            onClick={() => setShowAnchor(!showAnchor)}
          >
            Mouth Anchor
          </button>
        </div>
        <div className="character-preview">
          <StagePreview
            key={audition}
            library={library}
            refFor={() => PREVIEW_ID}
            moods={[]}
            anchors={anchors}
            onError={ctx.notify}
          />
        </div>
      </StageCanvas>
      <InspectorTabs
        tabs={[
          {
            id: "identity",
            label: "Identity & Voice",
            content: (
              <>
                <section aria-label="Profile">
                  <h3>Profile</h3>
                  <label className="field">
                    <span>Name</span>
                    <input
                      value={draft.name}
                      disabled={disabled}
                      onChange={(e) => change({ ...draft, name: e.target.value }, ["name"])}
                    />
                  </label>
                  <div className="profile-grid">{PROFILE_FIELDS.map(profile)}</div>
                </section>
                <section aria-label="Voice">
                  <h3>Base voice</h3>
                  <div className="profile-grid">
                    <label className="field">
                      <span>Engine</span>
                      <input
                        value={draft.voice.engine ?? ""}
                        disabled={disabled}
                        onChange={(e) => {
                          const voice = { ...draft.voice };
                          if (e.target.value === "") delete voice.engine;
                          else voice.engine = e.target.value;
                          change({ ...draft, voice }, ["voice"]);
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Voice</span>
                      <input
                        value={draft.voice.voice}
                        disabled={disabled}
                        onChange={(e) =>
                          change({ ...draft, voice: { ...draft.voice, voice: e.target.value } }, [
                            "voice",
                          ])
                        }
                      />
                    </label>
                  </div>
                </section>
              </>
            ),
          },
          {
            id: "moods",
            label: "Moods & Lip-Sync",
            content: (
              <MoodsPanel
                ctx={ctx}
                draft={draft}
                base={base}
                disabled={disabled}
                mood={mood}
                revision={revision}
                onMood={setPicked}
                onChange={change}
              />
            ),
          },
          {
            id: "dialog",
            label: "Dialog",
            content: (
              <section aria-label="Dialog">
                <h3>Lines ({spoken.length})</h3>
                {spoken.length === 0 ? (
                  <p className="muted small">No voice line is spoken by this character yet.</p>
                ) : (
                  <ul className="dialog-lines">
                    {spoken.map((row) => {
                      const asset = lineAsset(row);
                      if (asset === undefined) return null;
                      return (
                        <DialogLine
                          key={row.key}
                          ctx={ctx}
                          row={row}
                          asset={asset}
                          sequences={sequencesFor(ctx, row.id).map((found) => ({
                            row: found.row,
                            asset: sequenceAsset(found.row, found.asset),
                          }))}
                          moods={moodsOf(draft)}
                          onAsset={(next) =>
                            setLines((current) => ({ ...current, [row.key]: next }))
                          }
                          onSequence={(sequence, next) =>
                            setSequences((current) => ({ ...current, [sequence.key]: next }))
                          }
                        />
                      );
                    })}
                  </ul>
                )}
              </section>
            ),
          },
          {
            id: "media",
            label: "Media & Takes",
            content: (open) => (
              <>
                <MediaTakesTab
                  ctx={ctx}
                  open={open}
                  dirty={dirty}
                  kinds={["portrait", "mouth_set"]}
                  modalities={["image"]}
                  stem={`por.${ctx.row.id}`}
                  onAdded={addToSlot}
                >
                  <fieldset className="art-target">
                    <legend>A new picture goes in</legend>
                    <label className="field inline">
                      <span>Put it in mood</span>
                      <select value={artMood} onChange={(event) => setArtMood(event.target.value)}>
                        <option value="">default</option>
                        {moodsOf(draft).map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field inline">
                      <span>Slot</span>
                      <select
                        value={artSlot}
                        onChange={(event) => setArtSlot(event.target.value as Slot | "")}
                      >
                        {SLOTS.map((slot) => (
                          <option key={slot} value={slot}>
                            {slot}
                          </option>
                        ))}
                        <option value="">none</option>
                      </select>
                    </label>
                    {disabled && (
                      <p className="muted small">
                        The asset is added but not put in a slot: this character is read-only.
                      </p>
                    )}
                  </fieldset>
                </MediaTakesTab>
                <TalkingAvatar
                  ctx={ctx}
                  character={draft}
                  library={library}
                  mood={mood}
                  line={line}
                  onMood={setPicked}
                  onLine={setLine}
                />
              </>
            ),
          },
          { id: "beats", label: "Used in Beats", content: <UsedInBeats ctx={ctx} /> },
        ]}
      />
      <SaveBar
        ctx={ctx}
        parts={parts}
        dirty={dirty}
        busy={ctx.busy}
        onSave={save}
        onDiscard={discard}
      />
    </div>
  );
}

const CSS = `
.mood-pills, .art-target, .picker, .delivery { border: 0; padding: 0; margin: 0 0 16px; min-width: 0; }
.mood-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.picker legend, .delivery legend, .art-target legend { font-weight: 600; padding: 0 0 8px; }
.delivery > * + * { margin-top: 8px; }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; margin-bottom: 8px; }
.thumb-option { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 4px; overflow-wrap: anywhere; }
.thumb-option[aria-pressed="true"] { border-color: var(--accent); background: rgb(94 106 210 / 12%); }
.thumb-option .thumb { width: 64px; height: 64px; }
.thumb-option .media-error { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 64px; }
.thumb-option .media-error .code { font-size: 9px; padding: 0; overflow-wrap: normal; }
.picker.layer-story, .delivery.layer-story { box-shadow: inset 3px 0 0 var(--accent); padding-left: 8px; }
.dialog-lines { list-style: none; padding: 0; margin: 0; }
.dialog-line { border: 1px solid var(--line); border-radius: 8px; padding: 12px; margin-bottom: 12px; display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
.dialog-line p { margin: 0; }
.character-preview .preview-bar .field { display: none; }
`;
