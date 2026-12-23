"use client";

// Every piece as a list, for work the wall is too loose for: the game buckets, search, filters and
// ids, beside the release checks. Client code: imports only pure modules.
import { type ReactNode, useMemo, useState } from "react";
import { BUCKETS, rowsInView, VIEW_LABELS, type View } from "../lib/entities.ts";
import { BEAT_ORIGINS, type Mode, ORIGINS, type Row, STATUSES } from "../lib/rows.ts";
import {
  ALL,
  BEAT_CHANNEL_FILTERS,
  type BeatFilter,
  beatCharacters,
  emptyBeatFilter,
  filterBeats,
  filterRows,
  GROUP_BYS,
  type GroupBy,
  groupRows,
  kindsOf,
  type RowGroup,
  type ViewFilter,
} from "../lib/view.ts";
import { MediaPreview } from "./MediaPreview.tsx";
import { StatusBadges } from "./Review.tsx";

const VIEWS: readonly View[] = [...BUCKETS, "all"];

export function AllPieces(props: {
  rows: readonly Row[];
  mode: Mode;
  selected: string | null;
  returnTo: string | null;
  onSelect: (key: string) => void;
  children: ReactNode;
}) {
  const select = props.onSelect;
  const [view, setView] = useState<View>("all");
  const [filter, setFilter] = useState<ViewFilter>({
    section: ALL,
    origin: ALL,
    status: ALL,
    kind: ALL,
    query: "",
  });
  const [beatFilter, setBeatFilter] = useState<BeatFilter>(emptyBeatFilter);
  const [groupBy, setGroupBy] = useState<GroupBy>("none");
  const kinds = useMemo(() => kindsOf(props.rows), [props.rows]);
  const viewRows = useMemo(() => rowsInView(props.rows, view), [props.rows, view]);
  /** Beats & Scenes has two lists: the registry beats, then the quests and scene assets. */
  const beatRows = useMemo(
    () => props.rows.filter((item) => item.section === "beats"),
    [props.rows],
  );
  const sceneRows = useMemo(
    () => rowsInView(props.rows, "beats").filter((item) => item.section !== "beats"),
    [props.rows],
  );
  const visibleBeats = useMemo(() => filterBeats(beatRows, beatFilter), [beatRows, beatFilter]);
  const visibleScenes = useMemo(
    () =>
      filterRows(sceneRows, {
        section: ALL,
        origin: ALL,
        status: beatFilter.status,
        kind: ALL,
        query: beatFilter.query,
      }),
    [sceneRows, beatFilter.status, beatFilter.query],
  );
  const visible = useMemo(() => filterRows(viewRows, filter), [viewRows, filter]);
  const groups = useMemo(() => groupRows(visible, groupBy), [visible, groupBy]);
  const characters = useMemo(() => beatCharacters(beatRows), [beatRows]);
  const setBeat = <K extends keyof BeatFilter>(key: K, value: BeatFilter[K]) =>
    setBeatFilter((current) => ({ ...current, [key]: value }));

  const set = <K extends keyof ViewFilter>(key: K, value: ViewFilter[K]) =>
    setFilter((current) => ({ ...current, [key]: value }));

  return (
    <div className="list-shell">
      <div className="sidebar">
        <div className="views" role="tablist" aria-label="Views" aria-orientation="vertical">
          {VIEWS.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-label={VIEW_LABELS[name]}
              aria-selected={view === name}
              className={name === "all" ? "view view-all" : "view"}
              onClick={() => setView(name)}
            >
              <span>{VIEW_LABELS[name]}</span>
              <span className="count">{rowsInView(props.rows, name).length}</span>
            </button>
          ))}
        </div>

        {view === "beats" ? (
          <section className="filters" aria-label="Beat filters">
            <input
              type="search"
              placeholder="Search beat, when, binding, asset, character…"
              value={beatFilter.query}
              onChange={(event) => setBeat("query", event.target.value)}
              aria-label="Search beats"
            />
            <details className="filter-options">
              <summary>Filters</summary>
              <div>
                <Select
                  label="Beat status"
                  value={beatFilter.status}
                  options={STATUSES}
                  onChange={(v) => setBeat("status", v as BeatFilter["status"])}
                />
                <Select
                  label="Channel"
                  value={beatFilter.channel}
                  options={BEAT_CHANNEL_FILTERS}
                  onChange={(v) => setBeat("channel", v)}
                />
                <Select
                  label="Beat character"
                  value={beatFilter.character}
                  options={characters}
                  onChange={(v) => setBeat("character", v)}
                />
                <Select
                  label="Beat origin"
                  value={beatFilter.origin}
                  options={BEAT_ORIGINS}
                  onChange={(v) => setBeat("origin", v as BeatFilter["origin"])}
                />
              </div>
            </details>
            <span className="muted small">
              {visibleBeats.length} of {beatRows.length} beats
            </span>
          </section>
        ) : (
          <section className="filters" aria-label="Filters">
            <input
              type="search"
              placeholder="Search id, name, kind, character, mood…"
              value={filter.query}
              onChange={(event) => set("query", event.target.value)}
              aria-label="Search"
            />
            <details className="filter-options">
              <summary>Filters</summary>
              <div>
                <Select
                  label="Origin"
                  value={filter.origin}
                  options={ORIGINS}
                  onChange={(v) => set("origin", v as ViewFilter["origin"])}
                />
                <Select
                  label="Status"
                  value={filter.status}
                  options={STATUSES}
                  onChange={(v) => set("status", v as ViewFilter["status"])}
                />
                <Select
                  label="Kind"
                  value={filter.kind}
                  options={kinds}
                  onChange={(v) => set("kind", v)}
                />
                <label className="field">
                  <span>Group</span>
                  <select
                    value={groupBy}
                    onChange={(event) => setGroupBy(event.target.value as GroupBy)}
                  >
                    {GROUP_BYS.map((by) => (
                      <option key={by} value={by}>
                        {by}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
            <span className="muted small">
              {visible.length} of {viewRows.length}
            </span>
          </section>
        )}

        <div className="item-list">
          {view === "beats" ? (
            <>
              <table className="list" aria-label="Beats">
                <tbody>
                  {visibleBeats.map((item) => (
                    <tr
                      key={item.key}
                      className={
                        item.key === props.selected || item.key === props.returnTo ? "selected" : ""
                      }
                      onClick={() => select(item.key)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") select(item.key);
                      }}
                      tabIndex={0}
                    >
                      <td className="item">
                        <span className="mono">{item.id}</span>
                        <div className="muted small">{item.name}</div>
                        <div className="muted small">
                          {[
                            item.beat?.channels.join(", "),
                            `${item.beat?.bound.length ?? 0} bound`,
                            item.beat?.origin,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </td>
                      <td className="marks">
                        <StatusBadges row={item} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h2 className="list-title">Quests &amp; scenes</h2>
              <ItemTable
                mode={props.mode}
                selected={props.selected}
                onSelect={select}
                label="Quests & scenes"
                groups={[{ label: "all", rows: visibleScenes }]}
                grouped={false}
              />
            </>
          ) : (
            <ItemTable
              mode={props.mode}
              selected={props.selected}
              onSelect={select}
              label={VIEW_LABELS[view]}
              groups={groups}
              grouped={groupBy !== "none"}
            />
          )}
        </div>
      </div>

      <section className="inspector-col" aria-label="Release">
        {props.children}
      </section>
    </div>
  );
}

/** A row's facts in one line: its kind, who and which mood, how many variants, where it is from. */
export const factsOf = (row: Row): string =>
  [
    row.kind,
    row.detail,
    row.character,
    row.mood,
    `${row.variants} ${row.variants === 1 ? "variant" : "variants"}`,
    row.origin,
  ]
    .filter(Boolean)
    .join(" · ");

/** The sidebar's compact item list: thumbnail, id with its facts, status. */
function ItemTable(props: {
  label: string;
  groups: RowGroup[];
  grouped: boolean;
  mode: Mode;
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <table className="list" aria-label={props.label}>
      {/* The fixed layout reads these: a group header row spans all three and sets no width. */}
      <colgroup>
        <col className="preview" />
        <col />
        <col className="marks" />
      </colgroup>
      {props.groups.map((group) => (
        <tbody key={group.label}>
          {props.grouped && (
            <tr className="group">
              <th colSpan={3}>
                {group.label} <span className="muted">({group.rows.length})</span>
              </th>
            </tr>
          )}
          {group.rows.map((item) => (
            <tr
              key={item.key}
              className={`${item.key === props.selected ? "selected" : ""} ${item.readOnly ? "ro" : ""} ${item.suppressed ? "suppressed" : ""}`}
              onClick={() => props.onSelect(item.key)}
              onKeyDown={(event) => {
                if (event.key === "Enter") props.onSelect(item.key);
              }}
              tabIndex={0}
            >
              <td className="preview">
                {item.media?.type === "audio" ? (
                  <span className="muted" title="audio">
                    ♪
                  </span>
                ) : (
                  <MediaPreview
                    key={item.media ? `${item.media.pack}/${item.media.file}` : "none"}
                    media={item.media}
                    brief
                  />
                )}
              </td>
              <td className="item" title={factsOf(item)}>
                <span className="mono">{item.id}</span>
                {item.name !== item.id && <div className="muted small">{item.name}</div>}
                <div className="muted small">
                  {factsOf(item)}
                  {item.readOnly && props.mode === "story" && " · read-only"}
                </div>
              </td>
              <td className="marks">
                <StatusBadges row={item} />
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

function Select(props: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        <option value={ALL}>all</option>
        {props.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
