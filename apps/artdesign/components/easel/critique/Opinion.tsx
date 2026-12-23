"use client";

// A second opinion beside the work (#1250). It says first that it has not seen the picture, then what
// it read, and goes stale when any of that changes. It never edits, ranks or approves.
import { useEffect, useState } from "react";
import type { Opinion as Note } from "../../../lib/server/critique.ts";
import { asNotice, call } from "../../api.ts";
import { isPicture } from "../takes.ts";
import type { EaselView } from "../view.ts";
import "./opinion.css";

/** What has changed since the note was made, in plain words. */
export function changedSince(
  note: Note,
  now: { take: string | undefined; brief: string; board: readonly string[]; direction: string },
): string[] {
  const { read } = note;
  return [
    ...(read.take?.id !== now.take ? ["the take"] : []),
    ...(read.brief !== now.brief ? ["the brief"] : []),
    ...(read.board.join() !== now.board.join() ? ["the board"] : []),
    ...(read.direction !== now.direction ? ["the art direction"] : []),
  ];
}

const list = (words: readonly string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

export function Opinion({ view }: { view: EaselView }) {
  const { ctx, row, take, brief, board } = view;
  const [note, setNote] = useState<Note | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const send = async (body: Record<string, unknown>) => {
    try {
      setNote(
        await call<Note | null>("/api/critique", "POST", {
          pack: ctx.packId,
          row: row.key,
          ...body,
        }),
      );
      setError("");
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] second opinion: ${notice.message}`);
      setError(`${notice.message} (${notice.code})`);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once for each piece
  useEffect(() => {
    void send({});
  }, [ctx.packId, row.key]);
  const changed = note
    ? changedSince(note, {
        take: take?.id,
        brief: brief.saved,
        board: board.pins.map((pin) => pin.id),
        direction: view.direction,
      })
    : [];
  return (
    <section className="opinion" aria-label="Second opinion">
      <h2>Second opinion</h2>
      {note && (
        <article data-stale={changed.length > 0 || undefined}>
          <p>
            <b>
              {isPicture(row)
                ? "This note has not seen the picture."
                : "This note has not heard the recording."}
            </b>{" "}
            It read the brief saved then, the board and the art direction
            {note.read.take ? `, with ${note.read.take.name} on the easel` : ""}.{" "}
            <time dateTime={note.at}>{new Date(note.at).toLocaleString()}</time>
          </p>
          {changed.length > 0 && (
            <p className="opinion-stale" role="status">
              Out of date: {list(changed)} changed since.
            </p>
          )}
          <p>{note.summary}</p>
          {note.findings.length > 0 && (
            <ul>
              {note.findings.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {note.recommendations.length > 0 && (
            <>
              <h3>To consider</h3>
              <ul>
                {note.recommendations.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </article>
      )}
      <button
        type="button"
        className="quiet"
        disabled={asking || brief.dirty}
        onClick={() => {
          setAsking(true);
          void send({
            ask: true,
            title: view.title,
            take: take ? { id: take.id, name: take.name } : null,
          }).finally(() => setAsking(false));
        }}
      >
        {asking ? "Reading…" : note ? "Ask again" : "Get a second opinion"}
      </button>
      {brief.dirty && (
        <p className="find-note">Save the brief first, so it reads your latest words.</p>
      )}
      {asking && <p role="status">This can take a few minutes on this computer.</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
