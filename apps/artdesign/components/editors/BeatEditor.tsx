"use client";

// Beats & Scenes (#1049): the live stage for a test context on the Center Stage; the channel slot
// cards and bindings, the specificity fallback chain (story -> base) and the timing as tabs; one
// Save. A binding is limited to the beat's scoped modifiers (no `venue`).
import {
  type BeatContext,
  type BeatTemplate,
  captionCapMessage,
  type SourceAsset,
  type SourceCharacter,
  selectFromPool,
  tierOf,
} from "@dark-tower/pack-core";
import { planAsset } from "@dark-tower/stage-player";
import { useMemo, useRef, useState } from "react";
import {
  BINDABLE_GUARDS,
  BINDABLE_SCOPES,
  bindingIssues,
  bindingsFor,
  fallbackChain,
  own,
  type StoredBinding,
} from "../../lib/authoring.ts";
import { moodsOf } from "../../lib/character.ts";
import { asAsset, editableEntry } from "../../lib/edit-target.ts";
import type { Row } from "../../lib/rows.ts";
import { stageLibraryOf } from "../../lib/stage.ts";
import { timelineOf } from "../../lib/timeline.ts";
import { GameArtButton } from "./GameArtModal.tsx";
import {
  InspectorTabs,
  SaveBar,
  StageCanvas,
  saveAll,
  useRemembered,
  type Write,
} from "./MediaTakesTab.tsx";
import { assetIds, type EditorContext } from "./parts.tsx";
import { type Parts, valuesPart } from "./Recovery.tsx";
import { effectiveAssets, TimelineView } from "./SequenceEditor.tsx";
import { StagePreview, useAnchors } from "./StagePreview.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;

type Form = {
  id: string;
  scope: Record<string, string>;
  chapter: string;
  firstVisit: "" | "true" | "false";
  refs: string;
  mode: "shuffle-bag" | "random";
};

const emptyForm = (beat: BeatTemplate, taken: readonly StoredBinding[]): Form => ({
  id: nextId(beat, taken),
  scope: {},
  chapter: "",
  firstVisit: "",
  refs: "",
  mode: "shuffle-bag",
});

function nextId(beat: BeatTemplate, taken: readonly StoredBinding[]): string {
  const stem = beat.id.replaceAll(".", "-");
  let n = 1;
  while (taken.some((binding) => binding.id === `${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

const formOf = (binding: StoredBinding): Form => ({
  id: binding.id,
  scope: { ...binding.scope } as Record<string, string>,
  chapter: binding.guard?.chapter ?? "",
  firstVisit:
    binding.guard?.first_visit === undefined ? "" : binding.guard.first_visit ? "true" : "false",
  refs: binding.refs.join(", "),
  mode: binding.mode ?? "shuffle-bag",
});

/** The binding a form describes. Empty fields are left out. */
export function bindingOf(beatId: string, form: Form): StoredBinding {
  const scope: StoredBinding["scope"] = {};
  for (const key of BINDABLE_SCOPES) {
    const value = form.scope[key]?.trim();
    if (value) scope[key] = value;
  }
  const guard: NonNullable<StoredBinding["guard"]> = {};
  if (form.chapter.trim() !== "") guard.chapter = form.chapter.trim();
  if (form.firstVisit !== "") guard.first_visit = form.firstVisit === "true";
  return {
    id: form.id.trim(),
    beat: beatId,
    scope,
    ...(Object.keys(guard).length > 0 ? { guard } : {}),
    refs: form.refs
      .split(",")
      .map((ref) => ref.trim())
      .filter((ref) => ref !== ""),
    ...(form.mode === "random" ? { mode: "random" as const } : {}),
  };
}

const describe = (binding: StoredBinding): string => {
  const parts = [
    ...Object.entries(binding.scope).map(([k, v]) => `${k}=${v}`),
    ...(binding.guard?.chapter ? [`chapter=${binding.guard.chapter}`] : []),
    ...(binding.guard?.first_visit === undefined
      ? []
      : [`first_visit=${binding.guard.first_visit}`]),
  ];
  return parts.length > 0 ? parts.join(" · ") : "global";
};

/** Every asset the beat plays, once each, with its type and status; a click opens its editor. */
function BoundAssets({
  ctx,
  onOpenRow,
}: {
  ctx: EditorContext;
  onOpenRow: ((key: string) => void) | undefined;
}) {
  const bound = ctx.row.beat?.bound ?? [];
  return (
    <section aria-label="Bound assets">
      <h3>Bound assets ({bound.length})</h3>
      {bound.length === 0 ? (
        <p className="muted small">Nothing is bound: the base default plays.</p>
      ) : (
        <ul className="bindings">
          {bound.map((asset) => {
            const target =
              asset.key === undefined ? undefined : ctx.rows.find((r) => r.key === asset.key);
            return (
              <li key={asset.key ?? `missing:${asset.id}`}>
                <span className="mono">{asset.id}</span> <span className="badge">{asset.type}</span>{" "}
                <span className={`badge status-${asset.status}`}>{asset.status}</span>
                {!asset.direct && <span className="muted small"> · via a pool or sequence</span>}
                {target?.readOnly && ctx.mode === "story" && (
                  <span className="muted small"> · inherited, read-only</span>
                )}{" "}
                {asset.key !== undefined && onOpenRow !== undefined && (
                  <button
                    type="button"
                    aria-label={`Open ${asset.id}`}
                    onClick={() => onOpenRow(asset.key as string)}
                  >
                    Open
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const unique = (values: readonly (string | undefined)[]): string[] => [
  ...new Set(values.filter((value) => value !== undefined)),
];

const rowOf = (ctx: EditorContext, id: string): Row | undefined =>
  ctx.rows.find((row) => row.key === `assets:${id}`);

/** One channel of what plays: the assets in it, each openable. */
function SlotCard(props: {
  ctx: EditorContext;
  name: string;
  ids: readonly string[];
  onOpenRow: ((key: string) => void) | undefined;
  children?: React.ReactNode;
}) {
  const { ctx, name, ids, onOpenRow } = props;
  return (
    <section className="slot-card" aria-label={`${name} slot`}>
      <h4>{name}</h4>
      {ids.length === 0 && <p className="muted small">Nothing plays in this channel.</p>}
      {ids.map((id) => {
        const row = rowOf(ctx, id);
        return (
          <p key={id}>
            <span className="mono">{id}</span>{" "}
            <span className={`badge status-${row?.status ?? "missing"}`}>
              {row?.status ?? "missing"}
            </span>{" "}
            {row !== undefined && onOpenRow !== undefined && (
              <button
                type="button"
                aria-label={`Open ${id} from ${name}`}
                onClick={() => onOpenRow(row.key)}
              >
                Open
              </button>
            )}
          </p>
        );
      })}
      {props.children}
    </section>
  );
}

export function BeatEditor({
  ctx,
  beat,
  onOpenRow,
}: {
  ctx: EditorContext;
  beat: BeatTemplate;
  onOpenRow?: ((key: string) => void) | undefined;
}) {
  const layers = useMemo(
    () =>
      ctx.mode === "story"
        ? { story: ctx.authoring.bindings, base: ctx.baseAuthoring.bindings }
        : { story: [] as StoredBinding[], base: ctx.authoring.bindings },
    [ctx.mode, ctx.authoring, ctx.baseAuthoring],
  );
  /** The layer the open pack writes. */
  const writable = ctx.mode === "story" ? "story" : "base";
  const allowedScopes = BINDABLE_SCOPES.filter((key) => beat.scopes.includes(key));
  const allowedGuards = BINDABLE_GUARDS.filter((key) => beat.scopes.includes(key));
  const ids = useMemo(() => new Set(assetIds(ctx.rows)), [ctx.rows]);
  const [form, setForm] = useState<Form>(() => emptyForm(beat, layers[writable]));
  /** The form as it was last filled: a change from it is a binding to save. */
  const [baseline, setBaseline] = useState<Form>(form);
  const [deletes, setDeletes] = useState<readonly string[]>([]);
  const [lines, setLines] = useState<Record<string, string>>({});
  const [context, setContext] = useRemembered<Record<string, string>>("context", {});
  const [bindAdded, setBindAdded] = useState(true);
  /** What an import binds with when it finishes: the editor as it is then, not at the click. */
  const latest = useRef({ layers, bindAdded });
  latest.current = { layers, bindAdded };
  const draftBinding = bindingOf(beat.id, form);
  const issues = bindingIssues(draftBinding, ids);
  const formDirty = JSON.stringify(form) !== JSON.stringify(baseline);

  const testCtx: BeatContext = {};
  for (const key of BINDABLE_SCOPES) if (context[key]) testCtx[key] = context[key];
  if (context.chapter) testCtx.chapter = context.chapter;
  if (context.first_visit) testCtx.first_visit = context.first_visit === "true";
  const chain = fallbackChain(layers, beat.id, testCtx);
  const winner = chain[0];

  const library = useMemo(() => stageLibraryOf(ctx.rows, ctx.packId), [ctx.rows, ctx.packId]);
  const anchors = useAnchors(ctx);
  const moods = useMemo(
    () => [
      ...new Set(
        ctx.rows
          .filter((row) => row.section === "characters")
          .flatMap((row) => moodsOf(row.value as SourceCharacter)),
      ),
    ],
    [ctx.rows],
  );
  const refFor = (variant: number) =>
    winner === undefined
      ? undefined
      : selectFromPool(winner.binding.pool, {
          seed: "artdesign",
          poolId: `${winner.layer}:${winner.binding.id}`,
          drawCount: variant,
        });

  // What the first draw plays, by channel.
  const ref = refFor(0);
  const steps =
    ref === undefined ? [] : planAsset(library, ref, { seed: "artdesign", variant: 0 }).steps;
  const visuals = unique(steps.flatMap((step) => [step.backdrop?.id, step.portrait?.id]));
  const voices = unique(steps.map((step) => step.voice?.id));
  const captions = unique(steps.map((step) => step.ref)).filter(
    (id) => rowOf(ctx, id)?.detail === "caption",
  );
  const speakers = unique(steps.map((step) => step.speaker?.character));
  const beds = unique(steps.flatMap((step) => [step.ambient?.id, step.music?.id]));
  const sounds = unique(steps.map((step) => step.sfx?.id));
  const cues = unique(steps.map((step) => step.towerCue?.id));
  const assets = useMemo(() => effectiveAssets(ctx), [ctx]);
  const played = ref === undefined ? undefined : own(assets, ref);

  const storedLine = (row: Row): Atomic | undefined => {
    const entry = asAsset(editableEntry(row));
    return entry?.type === "atomic" ? entry : undefined;
  };
  const lineRows = [...captions, ...voices].flatMap((id) => rowOf(ctx, id) ?? []);
  const capProblem = Object.entries(lines)
    .map(([key, text]) => {
      const row = ctx.rows.find((item) => item.key === key);
      return row?.detail === "caption" ? captionCapMessage(text, row.id) : undefined;
    })
    .find((message) => message !== undefined);
  const problem =
    capProblem ??
    (formDirty && issues.length > 0 ? "The binding below has problems to fix." : undefined);
  const dirty = formDirty || deletes.length > 0 || Object.keys(lines).length > 0;

  const reset = (next: Form) => {
    setForm(next);
    setBaseline(next);
  };
  const save = () => {
    const writes: Write[] = [];
    for (const [key, text] of Object.entries(lines)) {
      const row = ctx.rows.find((item) => item.key === key);
      const stored = row === undefined ? undefined : storedLine(row);
      if (row === undefined || stored === undefined) continue;
      const value = { ...stored };
      if (text === "") delete value.text;
      else value.text = text;
      writes.push({
        kind: "entry",
        row,
        value,
        done: () =>
          setLines((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          }),
      });
    }
    for (const id of deletes) {
      if (formDirty && id === draftBinding.id) continue;
      writes.push({
        kind: "authoring",
        op: { op: "binding.delete", id },
        once: true,
        done: () => setDeletes((current) => current.filter((item) => item !== id)),
      });
    }
    if (formDirty) {
      writes.push({
        kind: "authoring",
        op: { op: "binding.put", binding: draftBinding },
        done: () => reset(emptyForm(beat, [...layers[writable], draftBinding])),
      });
    }
    void saveAll(ctx, writes);
  };
  const storedBinding = (id: string) => layers[writable].find((binding) => binding.id === id);
  const rowAt = (key: string) => ctx.rows.find((row) => row.key === key);
  const parts: Parts = {
    lines: valuesPart(
      lines,
      (key) => {
        const row = rowAt(key);
        return row === undefined ? undefined : (storedLine(row)?.text ?? "");
      },
      setLines,
      { gone: (key) => rowAt(key) === undefined, label: (key) => key.replace(/^assets:/, "") },
    ),
    deleted: valuesPart(
      Object.fromEntries(deletes.map((id) => [id, "deleted"])),
      storedBinding,
      (next) => setDeletes(Object.keys(next)),
      { done: (id) => storedBinding(id) === undefined, label: (id) => `Binding ${id}` },
    ),
    binding: valuesPart(
      formDirty ? { [draftBinding.id]: draftBinding } : {},
      storedBinding,
      (next) => {
        const [mine] = Object.values(next);
        if (mine === undefined) return;
        const now = storedBinding(mine.id);
        setBaseline(now === undefined ? emptyForm(beat, layers[writable]) : formOf(now));
        setForm(formOf(mine));
      },
      { label: (id) => `Binding ${id}` },
    ),
  };
  const discard = () => {
    setForm(baseline);
    setDeletes([]);
    setLines({});
  };

  const layerList = (name: "story" | "base") => {
    const list = bindingsFor(layers[name], beat.id);
    const editable = name === writable;
    return (
      <section aria-label={`${name} bindings`}>
        <h4>
          {name === "story"
            ? `Story (${ctx.packId})`
            : `Base (${ctx.mode === "story" ? ctx.baseId : ctx.packId})`}
          {!editable && <span className="muted small"> · read-only</span>}
        </h4>
        {list.length === 0 ? (
          <p className="muted small">No bindings.</p>
        ) : (
          <ul className="bindings">
            {list.map((binding) => {
              const removed = editable && deletes.includes(binding.id);
              return (
                <li key={binding.id}>
                  <span className={removed ? "mono removed" : "mono"}>{binding.id}</span>{" "}
                  <span className="muted">{describe(binding)}</span> →{" "}
                  <span className="mono">{binding.refs.join(", ")}</span>
                  {binding.mode === "random" && <span className="muted small"> (random)</span>}{" "}
                  {removed && <span className="small">deleted on Save </span>}
                  {editable && (
                    <>
                      <button
                        type="button"
                        disabled={ctx.busy}
                        onClick={() => {
                          reset(formOf(binding));
                          setDeletes(deletes.filter((id) => id !== binding.id));
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={ctx.busy || removed}
                        onClick={() => setDeletes([...deletes, binding.id])}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  };

  const slots = (
    <section className="slots" aria-label="Plays now">
      <h3>Plays now</h3>
      {ref === undefined && (
        <p className="muted small">Nothing bound matches this context: the base default plays.</p>
      )}
      <SlotCard ctx={ctx} name="Visual" ids={visuals} onOpenRow={onOpenRow} />
      <SlotCard ctx={ctx} name="Speaker & Dialog" ids={voices} onOpenRow={onOpenRow}>
        {speakers.map((id) => (
          <p key={id} className="small">
            Speaker:{" "}
            <span className="mono">
              {ctx.rows.find((r) => r.key === `characters:${id}`)?.name ?? id}
            </span>
          </p>
        ))}
        {lineRows.map((row) => {
          const stored = storedLine(row);
          const text = lines[row.key] ?? stored?.text ?? "";
          const caption = row.detail === "caption";
          const over = caption ? captionCapMessage(text, row.id) : undefined;
          return (
            <label className="field" key={row.key}>
              <span>
                {caption ? "Caption" : "Line of"} {row.id}
              </span>
              <textarea
                aria-label={`${caption ? "Caption" : "Line of"} ${row.id}`}
                rows={2}
                value={text}
                disabled={row.readOnly || row.editPath === undefined}
                onChange={(event) =>
                  setLines((current) => ({ ...current, [row.key]: event.target.value }))
                }
              />
              {over !== undefined && <span className="small error">{over}</span>}
            </label>
          );
        })}
      </SlotCard>
      <SlotCard ctx={ctx} name="Ambient / Music Bed" ids={beds} onOpenRow={onOpenRow} />
      <SlotCard ctx={ctx} name="SFX" ids={sounds} onOpenRow={onOpenRow} />
      <SlotCard ctx={ctx} name="Tower Cue" ids={cues} onOpenRow={onOpenRow}>
        {steps.flatMap((step) =>
          step.towerCue ? (
            <p key={step.towerCue.id} className="small">
              Cue <span className="mono">{step.towerCue.cue}</span> · preview only, the tower is not
              driven
            </p>
          ) : (
            []
          ),
        )}
      </SlotCard>
    </section>
  );

  const bindForm = (
    <form
      className="binding-form"
      aria-label="Bind beat"
      onSubmit={(event) => event.preventDefault()}
    >
      <h3>Bind in {ctx.packId}</h3>
      <label className="field">
        <span>Binding id</span>
        <input value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
      </label>
      <div className="profile-grid">
        {allowedScopes.map((key) => (
          <label className="field" key={key}>
            <span>{key}</span>
            <input
              value={form.scope[key] ?? ""}
              placeholder="any"
              onChange={(e) =>
                setForm({ ...form, scope: { ...form.scope, [key]: e.target.value } })
              }
            />
          </label>
        ))}
        {allowedGuards.includes("chapter") && (
          <label className="field">
            <span>chapter</span>
            <input
              value={form.chapter}
              placeholder="any"
              onChange={(e) => setForm({ ...form, chapter: e.target.value })}
            />
          </label>
        )}
        {allowedGuards.includes("first_visit") && (
          <label className="field">
            <span>first_visit</span>
            <select
              value={form.firstVisit}
              onChange={(e) =>
                setForm({ ...form, firstVisit: e.target.value as Form["firstVisit"] })
              }
            >
              <option value="">any</option>
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          </label>
        )}
      </div>
      <label className="field">
        <span>Assets (comma-separated)</span>
        <input value={form.refs} onChange={(e) => setForm({ ...form, refs: e.target.value })} />
      </label>
      <label className="field inline">
        <span>Draw mode</span>
        <select
          value={form.mode}
          onChange={(e) => setForm({ ...form, mode: e.target.value as Form["mode"] })}
        >
          <option value="shuffle-bag">shuffle-bag</option>
          <option value="random">random</option>
        </select>
      </label>
      {issues.length > 0 && (
        <ul className="issues" aria-label="Binding problems">
          {issues.map((issue) => (
            <li key={issue} className="error">
              <span className="code">GF_BINDING_INVALID</span> {issue}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">
        Specificity tier {tierOf(draftBinding.scope)} (0 is most specific, 8 global)
      </p>
    </form>
  );

  const contextSelector = (
    <fieldset className="context-bar" aria-label="Test context">
      {allowedScopes.map((key) => (
        <label className="field inline" key={key}>
          <span>ctx {key}</span>
          <input
            value={context[key] ?? ""}
            onChange={(e) => setContext({ ...context, [key]: e.target.value })}
          />
        </label>
      ))}
      <label className="field inline">
        <span>ctx chapter</span>
        <input
          value={context.chapter ?? ""}
          onChange={(e) => setContext({ ...context, chapter: e.target.value })}
        />
      </label>
      <label className="field inline">
        <span>ctx first_visit</span>
        <select
          value={context.first_visit ?? ""}
          onChange={(e) => setContext({ ...context, first_visit: e.target.value })}
        >
          <option value="">false</option>
          <option value="true">true</option>
        </select>
      </label>
    </fieldset>
  );

  return (
    <div className="editor beat-editor">
      <style href="artdesign-beat" precedence="medium">
        {CSS}
      </style>
      <StageCanvas label="Beat stage">
        <StagePreview
          library={library}
          beatId={beat.id}
          refFor={refFor}
          moods={moods}
          anchors={anchors}
          onError={ctx.notify}
        />
        {contextSelector}
      </StageCanvas>
      <InspectorTabs
        tabs={[
          {
            id: "bindings",
            label: "Stage & Bindings",
            content: (open) => (
              <>
                {slots}
                <BoundAssets ctx={ctx} onOpenRow={onOpenRow} />
                <section aria-label="Bindings">
                  <h3>Bindings</h3>
                  {ctx.mode === "story" && layerList("story")}
                  {layerList("base")}
                </section>
                <label className="field inline">
                  <input
                    type="checkbox"
                    checked={bindAdded}
                    onChange={(event) => setBindAdded(event.target.checked)}
                  />
                  <span>Bind it to this beat, with the scope of the form below</span>
                </label>
                <GameArtButton
                  ctx={ctx}
                  open={open}
                  modalities={["image", "audio"]}
                  onAdded={(id) => {
                    const now = latest.current;
                    if (!now.bindAdded) return;
                    // The form's scope and guard, on a binding that plays only the new asset.
                    setForm((current) => ({
                      ...current,
                      id: now.layers[writable].some((b) => b.id === current.id)
                        ? nextId(beat, now.layers[writable])
                        : current.id,
                      refs: id,
                    }));
                  }}
                />
                {bindForm}
              </>
            ),
          },
          {
            id: "context",
            label: "Context & Fallbacks",
            content: (
              <>
                <section aria-label="Beat template">
                  <p className="when">{beat.when}</p>
                  <dl className="facts">
                    <dt>Pacing</dt>
                    <dd>{beat.pacing}</dd>
                    <dt>Channels</dt>
                    <dd>{beat.channels.join(", ")}</dd>
                    <dt>Expected kinds</dt>
                    <dd>{beat.expectedKinds.join(", ")}</dd>
                    <dt>Base default</dt>
                    <dd>{beat.baseDefault}</dd>
                    <dt>Modifiers</dt>
                    <dd>{[...allowedScopes, ...allowedGuards].join(", ") || "global only"}</dd>
                  </dl>
                </section>
                <section aria-label="Fallback chain">
                  <h3>Resolved fallback chain</h3>
                  {chain.length === 0 ? (
                    <p className="muted">
                      Nothing bound matches: the base default plays ({beat.baseDefault}).
                    </p>
                  ) : (
                    <ol className="chain" aria-label="Candidates">
                      {chain.map((candidate, index) => (
                        <li
                          key={`${candidate.layer}:${candidate.binding.id}`}
                          className={index === 0 ? "winner" : ""}
                        >
                          <span className={`badge origin-${candidate.layer}`}>
                            {candidate.layer}
                          </span>{" "}
                          <span className="mono">{candidate.binding.id}</span> · tier{" "}
                          {candidate.tier}
                          {index === 0 ? " · wins" : " · fallback"}
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </>
            ),
          },
          {
            id: "timing",
            label: "Timing",
            content: (
              <section aria-label="Timing">
                <p>
                  Pacing: <span className="mono">{beat.pacing}</span>
                </p>
                {ref !== undefined && (played?.type === "chain" || played?.type === "composite") ? (
                  <TimelineView timeline={timelineOf(played, assets, ref)} />
                ) : (
                  <p className="muted small">
                    Timeline unavailable: what wins is not a sequence or a composite.
                  </p>
                )}
              </section>
            ),
          },
        ]}
      />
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
.context-bar { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 16px; border: 0; margin: 0; padding: 0; }
.context-bar input { width: 9em; }
.slot-card { border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; margin-bottom: 8px; }
.slot-card h4 { margin: 0 0 8px; }
.slot-card p { margin: 4px 0; overflow-wrap: anywhere; }
.bindings .removed { text-decoration: line-through; }
`;
