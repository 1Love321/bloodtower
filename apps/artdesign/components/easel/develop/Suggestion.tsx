"use client";

// A suggested brief, marked up against the saved one (#1247). Each change is taken or left on its
// own, and nothing is saved by looking.
import { useMemo, useState } from "react";
import { briefChanges, takeChanges, wordChanges } from "../../../lib/brief.ts";

function Marked({ was, now, taken }: { was: string; now: string; taken: boolean }) {
  const words = useMemo(() => wordChanges({ was, now }), [was, now]);
  if (!taken) return <span>{was || "(left out)"}</span>;
  if (words === null)
    return (
      <>
        {was && <del>{was}</del>}
        {was && now && " "}
        {now && <ins>{now}</ins>}
      </>
    );
  return words.map((item, at) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: the words are positional
    if ("same" in item) return <span key={at}>{item.same}</span>;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the words are positional
      <span key={at}>
        {item.was && <del>{item.was}</del>}
        {item.was && item.now && " "}
        {item.now && <ins>{item.now}</ins>}
      </span>
    );
  });
}

export function Suggestion(props: {
  from: string;
  saved: string;
  text: string;
  busy: boolean;
  /** Said above the changes: the brief moved, or how the suggestion was made. */
  note?: string | undefined;
  takeLabel: string;
  onTake: (text: string) => void;
  onDiscard: () => void;
  onClose?: () => void;
}) {
  const changes = useMemo(() => briefChanges(props.saved, props.text), [props.saved, props.text]);
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const at = changes.flatMap((item, i) => ("was" in item ? [i] : []));
  const taken = at.filter((i) => !left.has(i));
  const toggle = (i: number) => {
    const next = new Set(left);
    if (!next.delete(i)) next.add(i);
    setLeft(next);
  };
  return (
    <section className="suggestion" aria-label={`Suggestion from ${props.from}`}>
      <header>
        <h2>{props.from} suggests</h2>
        <p>
          {at.length === 0
            ? "The same words as your brief."
            : `${at.length === 1 ? "1 change" : `${at.length} changes`}. Press one to leave it out.`}
        </p>
      </header>
      {props.note && <p className="easel-note">{props.note}</p>}
      <div className="suggestion-text">
        {changes.map((item, i) =>
          "same" in item ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the stretches are positional
            <span key={i}>{item.same}</span>
          ) : (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the stretches are positional
              key={i}
              type="button"
              aria-pressed={!left.has(i)}
              aria-label={`Change ${at.indexOf(i) + 1}: ${left.has(i) ? "left out" : "taken"}. ${item.now.trim() || `Remove: ${item.was.trim()}`}`}
              onClick={() => toggle(i)}
            >
              <Marked {...item} taken={!left.has(i)} />
            </button>
          ),
        )}
      </div>
      <footer>
        <button type="button" disabled={props.busy} onClick={props.onDiscard}>
          Discard the suggestion
        </button>
        {props.onClose && (
          <button type="button" disabled={props.busy} onClick={props.onClose}>
            Decide later
          </button>
        )}
        <button
          type="button"
          className="main"
          disabled={props.busy || (at.length > 0 && taken.length === 0)}
          onClick={() => props.onTake(takeChanges(changes, (i) => !left.has(i)))}
        >
          {props.busy
            ? "Saving…"
            : taken.length === at.length
              ? props.takeLabel
              : `${props.takeLabel} (${taken.length} of ${at.length})`}
        </button>
      </footer>
    </section>
  );
}
