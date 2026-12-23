"use client";

// Talking a piece through (#1249), beside its brief. The conversation belongs to the piece: it is there
// after a restart, and what it settles goes into the brief only as a suggestion.
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Talk } from "../../../lib/server/concept.ts";
import { asNotice, call } from "../../api.ts";
import { Shown } from "../explore/Explore.tsx";
import { isPicture } from "../takes.ts";
import type { EaselView } from "../view.ts";
import "./concept.css";

export function Concept({
  view,
  onSuggest,
  onClose,
}: {
  view: EaselView;
  onSuggest: (idea: NonNullable<Talk["concept"]>) => void;
  onClose: () => void;
}) {
  const { ctx, row, board } = view;
  const [talk, setTalk] = useState<Talk | null>(null);
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const pack = ctx.packId;
  const ask = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        const next = await call<Talk>("/api/concept", "POST", { pack, row: row.key, ...body });
        setTalk(next);
        setError("");
        return next;
      } catch (failure) {
        const notice = asNotice(failure);
        console.error(`[${notice.code}] concept: ${notice.message}`);
        setError(`${notice.message} (${notice.code})`);
        return null;
      }
    },
    [pack, row.key],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once; the piece's name only starts it
  useEffect(() => {
    void ask({ action: "read" }).then((found) => {
      if (!found) return;
      if (found.pending) setTyped(found.pending.text);
      else if (!found.concept)
        setTyped(
          view.words?.startsWith(view.title) ? view.words : `${view.title}. ${view.words ?? ""}`,
        );
    });
  }, [ask]);
  const thinking = talk?.thinking === true;
  // An answer asked for in another tab, or before a reload, is looked for until it is here.
  useEffect(() => {
    if (!thinking || sending) return;
    const timer = setInterval(() => void ask({ action: "read" }), 3000);
    return () => clearInterval(timer);
  }, [thinking, sending, ask]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = typed.trim();
    if (!text || sending || thinking) return;
    setSending(true);
    // The words stay in the box until they are answered.
    if (await ask({ action: "say", text })) setTyped("");
    setSending(false);
  };
  const over = async () => {
    if (!window.confirm("Start a new conversation? This one leaves the piece.")) return;
    const next = await ask({ action: "over" });
    if (next) setTyped(`${view.title}. `);
  };
  const concept = talk?.concept ?? null;
  const waiting = sending || thinking;
  const facts: [string, string[]][] = concept
    ? [
        ["Shows", [...new Set([concept.brief.subject, ...concept.brief.traits])]],
        ["Mood", concept.brief.mood],
        ["Colours", concept.brief.palette],
        ["Style", concept.brief.style],
        ["Sound", concept.brief.sound],
        ["Keep out", concept.brief.avoid],
      ]
    : [];
  const kind = isPicture(row) ? "image" : "audio";
  const finds = concept?.candidates.filter((item) => item.kind === kind).slice(0, 6) ?? [];

  return (
    <section className="talk" aria-label="Talk it through">
      <header>
        <h2>Talk it through</h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      {concept && (
        <>
          <ol aria-label="What you said">
            {concept.turns.map((turn, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: turns are only ever added
              <li key={at}>{turn.input}</li>
            ))}
          </ol>
          <div className="talk-idea">
            <h3>Where it stands</h3>
            {!concept.byModel && (
              <p className="easel-note">
                {concept.tooSlow
                  ? "Sorted by keyword. The language model took too long, so nothing here was thought about. Say more to ask it again."
                  : "Sorted by keyword. No language model was running, so nothing here was thought about."}
              </p>
            )}
            <dl>
              {facts
                .filter(([, words]) => words.some(Boolean))
                .map(([name, words]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{words.filter(Boolean).join(", ")}</dd>
                  </div>
                ))}
            </dl>
            <button
              type="button"
              className="quiet"
              disabled={waiting}
              onClick={() => onSuggest(concept)}
            >
              Suggest this for the brief
            </button>
          </div>
          {finds.length > 0 && (
            <div>
              <h3>Open art that may help</h3>
              <ul className="finds open" aria-label="Open art that may help">
                {finds.map((item) => {
                  const ref = { from: "open", id: item.id } as const;
                  const pinned = board.has(ref);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-pressed={pinned !== undefined}
                        aria-label={`${pinned ? "Unpin" : "Pin"} ${item.title}`}
                        title={item.credit.line}
                        disabled={board.working !== null}
                        onClick={() => void (pinned ? board.unpin(pinned.id) : board.pin(ref))}
                      >
                        {item.previews[0] && kind === "image" ? (
                          <Shown url={item.previews[0]} title="" />
                        ) : (
                          <span className="find-words">
                            <b>{item.title}</b>
                          </span>
                        )}
                        {pinned && <span className="find-pinned">Pinned</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {board.error && <p role="alert">{board.error}</p>}
            </div>
          )}
        </>
      )}
      <form onSubmit={(event) => void send(event)}>
        <textarea
          aria-label={concept ? "Say more" : "What is this piece about?"}
          placeholder={concept ? "Colder. Less heroic. The mill is empty." : undefined}
          rows={4}
          maxLength={8000}
          value={typed}
          disabled={talk === null && error === ""}
          readOnly={waiting}
          onChange={(event) => setTyped(event.target.value)}
        />
        <button type="submit" className="quiet" disabled={waiting || typed.trim() === ""}>
          {waiting
            ? "Thinking…"
            : talk?.pending || error
              ? "Send again"
              : concept
                ? "Send"
                : "Start"}
        </button>
      </form>
      <p role="status">
        {waiting
          ? "This can take a few minutes on this computer. You can keep working."
          : talk?.pending && !error
            ? "This was not answered last time. Your words are still here."
            : ""}
      </p>
      {error && <p role="alert">{error} Your words are still here.</p>}
      {concept && (
        <button type="button" disabled={waiting} onClick={() => void over()}>
          Start a new conversation
        </button>
      )}
    </section>
  );
}
