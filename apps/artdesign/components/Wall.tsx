"use client";

// The pack as its artwork (issue #1244, DESIGN.md "The wall"): every picture and voice in story
// order under plain names. Only a piece that needs its author carries a mark, and one of those leads.
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { findPieces, NEED_WORDS, needOf, type Piece, type WallGroup } from "../lib/names.ts";
import type { Row } from "../lib/rows.ts";
import { MediaPreview } from "./MediaPreview.tsx";
import "./wall.css";

type Need = keyof typeof NEED_WORDS;
type Hung = Piece & { row: Row; need: Need | null };

const LEAD_WORDS: Record<Need, string> = {
  art: "It is still one flat colour.",
  missing: "It has no file yet.",
  draft: "A draft is waiting for your decision.",
};

/** Move between tiles with the arrow keys, by where they are on screen. */
function roam(event: KeyboardEvent<HTMLElement>): void {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    event.key
  ];
  const from = (event.target as HTMLElement).closest<HTMLElement>(".tile");
  if (!step || !from) return;
  const [dx = 0, dy = 0] = step;
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>(".tile")].filter((tile) =>
    tile.checkVisibility(),
  );
  const at = tiles.indexOf(from);
  const here = from.getBoundingClientRect();
  const middle = here.left + here.width / 2;
  let next: HTMLElement | undefined;
  if (dx !== 0) next = tiles[at + dx];
  else {
    const beyond = tiles
      .map((tile) => ({ tile, box: tile.getBoundingClientRect() }))
      .filter(({ box }) => (dy > 0 ? box.top >= here.bottom - 1 : box.bottom <= here.top + 1))
      .sort(
        (a, b) =>
          (a.box.top - b.box.top) * dy ||
          Math.abs(a.box.left + a.box.width / 2 - middle) -
            Math.abs(b.box.left + b.box.width / 2 - middle),
      );
    next = beyond[0]?.tile;
  }
  if (!next) return;
  event.preventDefault();
  next.focus();
}

function Tile({
  piece,
  wide,
  onOpen,
}: {
  piece: Hung;
  /** Alone in its row, so it is drawn larger than the tile-size copy. */
  wide: boolean;
  onOpen: (key: string) => void;
}) {
  const { row, look, need } = piece;
  const picture = row.media?.type === "image" && look !== "plain";
  return (
    <button
      type="button"
      className={`tile ${look} ${picture ? "" : "bare"}`}
      data-need={need ?? undefined}
      onClick={() => onOpen(piece.key)}
    >
      {picture && <MediaPreview media={row.media} brief small={!wide} />}
      <span className="tile-name">
        <span>
          {look === "voice" && piece.title === piece.words ? `“${piece.title}”` : piece.title}
        </span>
        {need && <small className={`need need-${need}`}>{NEED_WORDS[need]}</small>}
        {!need && row.standIn && (
          <small>{row.readOnly ? "Stand-in from the base pack" : "Stand-in"}</small>
        )}
        {!need && !row.standIn && look === "sound" && <small>Sound</small>}
      </span>
    </button>
  );
}

function Tiles({
  group,
  onOpen,
}: {
  group: { folded?: true; pieces: Hung[] };
  onOpen: (key: string) => void;
}) {
  return (
    <ul className={group.folded ? "tiles small" : "tiles"}>
      {group.pieces.map((piece) => (
        <li key={piece.key} className={piece.look}>
          <Tile piece={piece} wide={group.pieces.length === 1} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

const FILTERS = [
  { need: "art", label: "Needs art" },
  { need: "missing", label: "Nothing yet" },
  { need: "draft", label: "Drafts" },
] as const;

export function Wall(props: {
  /** The pack's name, as the control that changes packs. */
  title: ReactNode;
  tools: ReactNode;
  rows: readonly Row[];
  groups: readonly WallGroup[];
  /** The piece last opened, by row key. */
  recent: string | null;
  onOpen: (key: string) => void;
  onList: () => void;
  /** Drafts to review, by the pack they belong to. */
  drafts: readonly (readonly [string, Row[]])[];
  onReview: (pack: string, items: Row[]) => void;
}) {
  const { groups, rows, recent, onOpen } = props;
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<Need | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const hung = useMemo(() => {
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return groups.map((group) => ({
      ...group,
      pieces: group.pieces.flatMap((piece): Hung[] => {
        const row = byKey.get(piece.key);
        return row ? [{ ...piece, row, need: needOf(row) }] : [];
      }),
    }));
  }, [groups, rows]);
  const all = hung.flatMap((group) => group.pieces);
  const needy = all.filter((piece) => piece.need);
  const last = all.find((piece) => piece.key === recent);
  // The piece last worked on leads while it still needs its author. Then the next one that does.
  const lead = last?.need ? last : needy.find((piece) => piece.key !== recent);
  const shown = (findPieces(hung, query) as typeof hung)
    .map((group) => ({
      ...group,
      pieces: only ? group.pieces.filter((piece) => piece.need === only) : group.pieces,
    }))
    .filter((group) => group.pieces.length > 0);
  const looking = query.trim() !== "" || only !== null;

  useEffect(() => {
    const find = (event: globalThis.KeyboardEvent) => {
      const at = event.target as HTMLElement;
      if (event.key !== "/" || at.closest("input,textarea,select,[contenteditable],dialog")) return;
      event.preventDefault();
      search.current?.focus();
    };
    document.addEventListener("keydown", find);
    return () => document.removeEventListener("keydown", find);
  }, []);

  return (
    <main className="wall" aria-label="Wall">
      <header className="wall-top">
        <h1>{props.title}</h1>
        <input
          ref={search}
          type="search"
          placeholder="Find a piece"
          aria-label="Find a piece"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
          }}
        />
        {props.tools}
      </header>

      {!looking && lead && (
        <button
          type="button"
          className="lead"
          aria-label={`${lead === last ? "Resume" : "Next"} · ${lead.title}`}
          onClick={() => onOpen(lead.key)}
        >
          <span className="lead-art">
            {lead.row.media?.type === "image" && !lead.row.standIn ? (
              <MediaPreview media={lead.row.media} brief small />
            ) : (
              <span className="lead-words">{lead.words}</span>
            )}
          </span>
          <span className="lead-say">
            <span className="muted">
              {lead === last ? "Pick up where you left off" : "Next to make"}
            </span>
            <strong>{lead.title}</strong>
            <span>{LEAD_WORDS[lead.need as Need]}</span>
            <span className="lead-go">{lead.need === "draft" ? "Look at it" : "Start"}</span>
          </span>
        </button>
      )}

      <div className="wall-bar">
        {!looking && last && last !== lead && (
          <button type="button" onClick={() => onOpen(last.key)}>
            Resume · {last.title}
          </button>
        )}
        {FILTERS.map(({ need, label }) => {
          const count = needy.filter((piece) => piece.need === need).length;
          return count === 0 ? null : (
            <button
              key={need}
              type="button"
              aria-pressed={only === need}
              onClick={() => setOnly(only === need ? null : need)}
            >
              {label} · {count}
            </button>
          );
        })}
        {props.drafts.map(([pack, items]) => (
          <button key={pack} type="button" onClick={() => props.onReview(pack, items)}>
            Review {items.length} {pack} {items.length === 1 ? "draft" : "drafts"}
          </button>
        ))}
      </div>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys between the buttons inside */}
      <div onKeyDown={roam}>
        {shown.map((group) => {
          return group.folded && !looking ? (
            <details key={group.title}>
              <summary>
                <h2>{group.title}</h2> <span className="muted">{group.pieces.length}</span>
              </summary>
              <Tiles group={group} onOpen={onOpen} />
            </details>
          ) : (
            <section key={group.title} aria-label={group.title}>
              <h2>{group.title}</h2>
              <Tiles group={group} onOpen={onOpen} />
            </section>
          );
        })}
      </div>
      {looking && shown.length === 0 && <p role="status">No piece has those words.</p>}
      {looking && (
        <button type="button" className="quiet" onClick={props.onList}>
          See everything as a list
        </button>
      )}
    </main>
  );
}
