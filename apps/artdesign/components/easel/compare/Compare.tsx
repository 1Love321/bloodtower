"use client";

// Two takes in the same frame (#1246): slide between them, or lay them side by side. Each is shown
// whole and never stretched, and a pair of different shapes is said to be one.
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { TakePicture } from "../TakePicture.tsx";
import type { Take } from "../takes.ts";
import type { EaselPart, EaselView } from "../view.ts";
import "./compare.css";

type Size = { width: number; height: number };

/** The take to hold the chosen one against: the one in use, else its neighbour. */
export function otherOf(takes: readonly Take[], take: Take | undefined): Take | undefined {
  const at = take ? takes.indexOf(take) : -1;
  return takes.find((item) => item.now && item !== take) ?? takes[at - 1] ?? takes[at + 1];
}

const NAMED: readonly [number, string][] = [
  [16 / 9, "16:9"],
  [3 / 2, "3:2"],
  [4 / 3, "4:3"],
  [1, "square"],
  [3 / 4, "3:4"],
  [2 / 3, "2:3"],
  [9 / 16, "9:16"],
];
const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.02;
const shape = ({ width, height }: Size): string =>
  NAMED.find(([ratio]) => near(width / height, ratio))?.[1] ?? `${width} × ${height}`;

/** What to say about two pictures that do not cover the same frame. */
export function shapesNote(a: Size | undefined, b: Size | undefined): string | null {
  if (!a || !b || near(a.width / a.height, b.width / b.height)) return null;
  return `Different shapes: ${shape(a)} and ${shape(b)}. Each is shown whole, so they do not line up edge to edge.`;
}

export const Compare: EaselPart = (view) => {
  const { takes, take } = view;
  const [against, setAgainst] = useState<string | null>(null);
  const [beside, setBeside] = useState(false);
  const [at, setAt] = useState(50);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const other = takes.find((item) => item.id === against && item !== take) ?? otherOf(takes, take);

  if (!take || !other) {
    return (
      <div className="easel-stage">
        {take ? (
          <TakePicture key={take.url} url={take.url} alt={take.name} />
        ) : (
          <p className="easel-words">{view.words ?? view.title}</p>
        )}
        {take && <p className="compare-say">One take so far. Add another to compare them.</p>}
      </div>
    );
  }
  const picture = (item: Take) => (
    <TakePicture
      key={item.url}
      url={item.url}
      alt={item.name}
      onReady={(img) => {
        const size = { width: img.naturalWidth, height: img.naturalHeight };
        setSizes((now) =>
          now[item.id]?.width === size.width && now[item.id]?.height === size.height
            ? now
            : { ...now, [item.id]: size },
        );
      }}
    />
  );
  const note = shapesNote(sizes[other.id], sizes[take.id]);
  const pickOther = (
    <select
      aria-label="Compare with"
      value={other.id}
      onChange={(event) => setAgainst(event.target.value)}
    >
      {takes
        .filter((item) => item !== take)
        .map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
            {item.now && item.name !== "In use" ? ", in use" : ""}
          </option>
        ))}
    </select>
  );
  return (
    <>
      <div className="easel-stage compare">
        <div
          className={beside ? "compare-beside" : "compare-slide"}
          style={{ "--at": `${at}%` } as CSSProperties}
        >
          <figure>
            {picture(other)}
            <figcaption>{pickOther}</figcaption>
          </figure>
          <figure>
            {picture(take)}
            <figcaption>{take.name}</figcaption>
          </figure>
          {!beside && (
            <>
              <i aria-hidden="true" />
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={at}
                aria-label={`Slide between ${other.name} and ${take.name}`}
                aria-valuetext={`${at}% ${other.name}`}
                onChange={(event) => setAt(Number(event.target.value))}
              />
            </>
          )}
        </div>
      </div>
      <aside className="easel-side" aria-label="Compare">
        <fieldset className="easel-choice">
          <legend>How to compare</legend>
          <button type="button" aria-pressed={!beside} onClick={() => setBeside(false)}>
            Slide
          </button>
          <button type="button" aria-pressed={beside} onClick={() => setBeside(true)}>
            Side by side
          </button>
        </fieldset>
        {note && <p className="easel-note">{note}</p>}
        <MarkTake key={take.id} view={view} take={take} />
      </aside>
    </>
  );
};

/** A favourite and a note on the chosen take. Kept on this computer; the pack never changes. */
export function MarkTake({ view, take }: { view: EaselView; take: Take }) {
  const { marks } = view;
  const mark = marks.of(take.id);
  const [typed, setTyped] = useState<string | null>(null);
  const [state, setState] = useState<"" | "saving" | "kept">("");
  const note = typed ?? mark.note ?? "";
  const waiting = typed !== null && typed !== (mark.note ?? "");
  const save = useRef<() => Promise<void>>(async () => {});
  save.current = async () => {
    if (!waiting) return;
    setState("saving");
    setState((await marks.set(take.id, { note: typed })) ? "kept" : "");
  };
  // Kept shortly after the last key, and at once when the take or the view changes.
  useEffect(() => {
    if (typed === null) return;
    const timer = setTimeout(() => void save.current(), 600);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => () => void save.current(), []);
  return (
    <section className="easel-mark" aria-label={`Your view of ${take.name}`}>
      <header>
        <h2>{take.name}</h2>
        <button
          type="button"
          aria-pressed={mark.favourite === true}
          disabled={!marks.ready}
          onClick={() => void marks.set(take.id, { favourite: !mark.favourite })}
        >
          {mark.favourite ? "★ Favourite" : "☆ Favourite"}
        </button>
      </header>
      <textarea
        aria-label={`Note on ${take.name}`}
        placeholder="What works, and what doesn’t"
        rows={5}
        maxLength={4000}
        value={note}
        disabled={!marks.ready}
        data-dirty={waiting && marks.error !== ""}
        onChange={(event) => {
          setTyped(event.target.value);
          setState("");
        }}
        onBlur={() => void save.current()}
      />
      <p role="status">
        {state === "saving"
          ? "Saving…"
          : state === "kept" && !waiting
            ? "Saved on this computer"
            : ""}
      </p>
      {marks.error && (
        <p role="alert">
          Your notes could not be kept. <span className="code">{marks.error}</span>
        </p>
      )}
    </section>
  );
}
