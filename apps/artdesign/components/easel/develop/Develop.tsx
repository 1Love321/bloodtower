"use client";

// The brief at reading size (#1247). The headings are for reading: what is saved is still the one
// prompt, and a section nobody touched is saved exactly as it was.
import { type KeyboardEvent, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { withBody, withIdea, withSection } from "../../../lib/brief.ts";
import type { WriteResult } from "../../../lib/compile-report.ts";
import type { reviewBrief } from "../../../lib/server/brief.ts";
import type { Concept as Idea } from "../../../lib/server/gamefoundry/contract.ts";
import { asNotice, call } from "../../api.ts";
import { Recovery } from "../../editors/Recovery.tsx";
import { Concept } from "../concept/Concept.tsx";
import { Opinion } from "../critique/Opinion.tsx";
import { Toward } from "../explore/Explore.tsx";
import { isPicture } from "../takes.ts";
import type { EaselPart, EaselView } from "../view.ts";
import { Suggestion } from "./Suggestion.tsx";
import "./develop.css";

type Proposal = NonNullable<Awaited<ReturnType<typeof reviewBrief>>>;

/** T3's suggestion for the paired piece: read on request, taken through its own journalled save. */
function useT3({ ctx, row, session, brief }: EaselView) {
  const [item, setItem] = useState<Proposal | null>(null);
  const [said, setSaid] = useState("");
  const [working, setWorking] = useState(false);
  const ask = async (action: "review" | "accept" | "discard", text?: string) => {
    if (!session || working) return;
    if (action === "accept" && brief.dirty) {
      setSaid("Save or discard your own changes first.");
      return;
    }
    setWorking(true);
    setSaid("");
    try {
      const { proposal, result } = await call<{
        proposal: Proposal | null;
        result: WriteResult | null;
      }>("/api/workbench", "POST", {
        pack: ctx.packId,
        row: row.key,
        key: session,
        action,
        id: item?.id,
        revision: item?.revision,
        text,
      });
      setItem(proposal);
      if (!proposal)
        setSaid(
          action === "review"
            ? "Nothing yet. Look again after T3 sends one."
            : action === "discard"
              ? "Suggestion discarded."
              : "Brief saved.",
        );
      if (result) ctx.afterWrite(result);
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] T3 suggestion: ${notice.message}`);
      setSaid(`${notice.message} (${notice.code})`);
    } finally {
      setWorking(false);
    }
  };
  return { item, said, working, ask, close: () => setItem(null) };
}

export const Develop: EaselPart = (view) => {
  const { ctx, row, brief } = view;
  const t3 = useT3(view);
  const [talking, setTalking] = useState(false);
  const [idea, setIdea] = useState<Idea | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const editable = !row.readOnly && row.editPath !== undefined && !row.suppressed;
  const busy = ctx.busy || t3.working;
  const missing = brief.headings.filter(
    (name) => !brief.sections.some(({ heading }) => heading === name),
  );
  const add = (heading: string) => {
    flushSync(() => brief.edit(withSection(brief.sections, heading)));
    sheet.current?.querySelector<HTMLElement>("label:last-of-type textarea")?.focus();
  };
  const keys = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "s") {
      event.preventDefault();
      if (brief.dirty && !busy) void brief.save();
    }
  };
  const history = [...view.history].reverse().filter(({ prompt }) => prompt !== brief.saved);

  return (
    <>
      <div className="easel-stage develop">
        {t3.item ? (
          <Suggestion
            key={`${t3.item.id}:${t3.item.revision}`}
            from="T3"
            saved={t3.item.saved ?? ""}
            text={t3.item.text}
            busy={busy}
            note={
              t3.item.interrupted
                ? "These words were saved. Use them once more to finish their history."
                : t3.item.conflict
                  ? "The brief changed after T3 wrote this. The changes shown are against what is saved now."
                  : undefined
            }
            takeLabel={t3.item.interrupted ? "Finish saving" : "Use this brief"}
            onTake={(text) => void t3.ask("accept", t3.item?.interrupted ? t3.item.text : text)}
            onDiscard={() => void t3.ask("discard")}
            onClose={t3.close}
          />
        ) : idea ? (
          <Suggestion
            key={JSON.stringify(idea.brief)}
            from="The conversation"
            saved={brief.text}
            text={withIdea(brief.text, idea.brief, isPicture(row))}
            busy={busy}
            note={
              idea.byModel
                ? undefined
                : `Sorted by keyword from what you said. ${idea.tooSlow ? "The language model took too long." : "No language model was running."}`
            }
            takeLabel="Put this in the brief"
            onTake={(text) => {
              brief.write(text);
              setIdea(null);
            }}
            onDiscard={() => setIdea(null)}
          />
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: Save by keyboard from any section
          <div className="brief-sheet" ref={sheet} onKeyDown={keys}>
            {brief.sections.length === 0 && (
              <p className="brief-empty">
                {editable ? "No brief yet. Start with what it should show." : "No brief yet."}
              </p>
            )}
            {brief.sections.map((section, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a section is its place in the brief
              <label key={at}>
                <span>{section.heading}</span>
                <textarea
                  rows={Math.max(1, Math.ceil(section.body.length / 64))}
                  value={section.body}
                  readOnly={!editable}
                  onChange={(event) => brief.edit(withBody(brief.sections, at, event.target.value))}
                />
              </label>
            ))}
            {editable && missing.length > 0 && (
              <fieldset className="brief-add">
                <legend>Add to the brief</legend>
                {missing.map((name) => (
                  <button key={name} type="button" onClick={() => add(name)}>
                    + {name}
                  </button>
                ))}
              </fieldset>
            )}
          </div>
        )}
      </div>
      <aside className="easel-side" aria-label="Beside the brief">
        {!editable && (
          <p className="easel-note">
            This piece is shared. To change its brief here, override it in Details first.
          </p>
        )}
        <Recovery piece={brief.piece} parts={brief.parts} dirty={brief.dirty} />
        {brief.dirty && (
          <p className="easel-note" role="status">
            Not saved yet.
            {brief.kept
              ? " A copy is kept in this browser."
              : " This browser cannot keep a copy, so save before you leave."}{" "}
            <button type="button" onClick={brief.discard}>
              Discard changes
            </button>
          </p>
        )}
        {talking ? (
          <Concept view={view} onSuggest={setIdea} onClose={() => setTalking(false)} />
        ) : (
          <>
            <Toward view={view} />
            {editable && (
              <button type="button" className="quiet" onClick={() => setTalking(true)}>
                Talk it through
              </button>
            )}
            <Opinion view={view} />
          </>
        )}
        {view.session && editable && !t3.item && (
          <section>
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => void t3.ask("review")}
            >
              {t3.working ? "Looking…" : "See T3’s suggestion"}
            </button>
          </section>
        )}
        {t3.said && <p role="status">{t3.said}</p>}
        {history.length > 0 && (
          <details className="brief-history">
            <summary>Earlier versions ({history.length})</summary>
            <ol>
              {history.map((entry) => (
                <li key={`${entry.at}:${entry.prompt}`}>
                  <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
                  <p>{entry.prompt || "(empty)"}</p>
                  {editable && (
                    <button type="button" onClick={() => brief.write(entry.prompt)}>
                      Bring this back
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )}
      </aside>
      {view.slot &&
        editable &&
        !t3.item &&
        !idea &&
        createPortal(
          <button
            type="button"
            className="main"
            disabled={!brief.dirty || busy}
            onClick={() => void brief.save()}
          >
            {ctx.busy ? "Saving…" : "Save brief"}
          </button>,
          view.slot,
        )}
    </>
  );
};
