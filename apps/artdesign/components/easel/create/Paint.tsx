"use client";

// One picture from the saved brief (#1251). It can cost money, so every request has its own terms on
// screen and its own confirmation. Nothing is sent twice: after an unclear answer the author checks the
// provider first and says so.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Candidate } from "../../../lib/server/candidates.ts";
import type { GenerationState } from "../../../lib/server/generation.ts";
import type { Capability } from "../../../lib/server/providers.ts";
import { asNotice, call } from "../../api.ts";
import type { EaselView } from "../view.ts";

type Quote = { state: GenerationState; report: Capability };

export function Paint({
  view,
  onPainted,
}: {
  view: EaselView;
  onPainted: (id: string) => Promise<void>;
}) {
  const { ctx, row, brief } = view;
  const [painters, setPainters] = useState<Capability[] | null>(null);
  const [state, setState] = useState<GenerationState | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [ack, setAck] = useState(false);
  const [working, setWorking] = useState<"" | "asking" | "painting">("");
  const [error, setError] = useState("");
  const submitted = useRef<string | null>(null);
  const pack = ctx.packId;
  const post = useCallback(
    <T,>(body: Record<string, unknown>) =>
      call<T>("/api/workbench", "POST", { pack, row: row.key, ...body }),
    [pack, row.key],
  );
  const fail = useCallback((failure: unknown) => {
    const notice = asNotice(failure);
    console.error(`[${notice.code}] paint: ${notice.message}`);
    setError(`${notice.message} (${notice.code})`);
  }, []);
  const look = useCallback(async () => {
    try {
      const next = await post<GenerationState>({ action: "generation" });
      setState(next);
      return next;
    } catch (failure) {
      fail(failure);
      return null;
    }
  }, [post, fail]);
  useEffect(() => {
    void look();
    post<Capability[]>({ action: "tools" }).then(setPainters, fail);
  }, [look, post, fail]);
  // Asked for in another tab, or before this view was left: it joins the takes when it is done.
  const elsewhere = state?.status === "busy" && working !== "painting";
  const { reload } = view;
  useEffect(() => {
    if (!elsewhere) return;
    const timer = setInterval(() => {
      void look().then((next) => {
        if (next && next.status !== "busy") return reload();
      });
    }, 4000);
    return () => clearInterval(timer);
  }, [elsewhere, look, reload]);

  /** Ask the provider whether the model answers, which costs nothing, and show the terms. */
  const review = async (tool: Capability["tool"]) => {
    setWorking("asking");
    setError("");
    setQuote(null);
    setAck(false);
    try {
      const reports = await post<Capability[]>({ action: "check", tool });
      setPainters(reports);
      const report = reports.find((item) => item.tool === tool);
      if (report?.state !== "verified") throw { code: "GF_AI_OFFLINE", message: report?.note };
      const next = await post<GenerationState>({ action: "generation" });
      setState(next);
      if (next.brief !== brief.saved)
        throw {
          code: "GF_NOT_EDITABLE",
          message: "The brief changed after you opened it. Reload the page to see it.",
        };
      submitted.current = null;
      setQuote({ state: next, report });
    } catch (failure) {
      fail(failure);
    } finally {
      setWorking("");
    }
  };

  const paint = async ({ state: terms, report }: Quote) => {
    // Two clicks can land before the button goes away.
    if (submitted.current === terms.id) return;
    submitted.current = terms.id;
    setQuote(null);
    setWorking("painting");
    setError("");
    try {
      const made = await post<Candidate>({
        action: "generate",
        tool: report.tool,
        model: report.model,
        cost: report.cost,
        confirm: true,
        id: terms.id,
        pictureKind: terms.pictureKind,
        brief: terms.brief,
        revision: terms.revision,
        acknowledge: ack ? terms.previous?.id : null,
      });
      await onPainted(made.id);
    } catch (failure) {
      fail(failure);
    } finally {
      await look();
      setWorking("");
    }
  };

  const ready = painters?.filter((item) => item.state !== "unavailable") ?? [];
  const closed = painters?.filter((item) => item.state === "unavailable") ?? [];
  const uncertain = state?.status === "uncertain";
  const words = brief.saved.trim() !== "";
  return (
    <section className="create-paint" aria-label="Paint one from the brief">
      <h2>Paint one from the brief</h2>
      {working === "painting" || elsewhere ? (
        <p role="status">
          One picture is being painted. It can take a few minutes, and it joins the takes when it is
          done. You can keep working.
        </p>
      ) : quote ? (
        <div className="create-terms">
          <dl>
            <dt>Painter</dt>
            <dd>
              {quote.report.tool} · {quote.report.model}
            </dd>
            <dt>Picture</dt>
            <dd>{quote.state.pictureKind === "portrait" ? "One, portrait" : "One, landscape"}</dd>
            <dt>Cost</dt>
            <dd>{quote.report.cost}</dd>
            <dt>What is sent</dt>
            <dd>Only the saved brief and the shape. Your board and your packs stay here.</dd>
          </dl>
          <details>
            <summary>Read the brief it gets</summary>
            <p className="create-brief">{quote.state.brief}</p>
          </details>
          {uncertain && (
            <label className="create-ack" role="alert">
              <input
                type="checkbox"
                checked={ack}
                onChange={(event) => setAck(event.target.checked)}
              />
              <span>
                The last {quote.state.previous?.tool} request may have been charged. I checked the
                takes and the provider, and want a new one.
              </span>
            </label>
          )}
          <p className="create-row">
            <button type="button" onClick={() => setQuote(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="main"
              disabled={uncertain && !ack}
              onClick={() => void paint(quote)}
            >
              Paint one picture
            </button>
          </p>
        </div>
      ) : painters === null ? (
        !error && <p role="status">Looking for painters…</p>
      ) : ready.length === 0 ? (
        <p className="easel-note">
          No painter is set up on this computer. You can still drop, paste or choose a picture.
        </p>
      ) : !words ? (
        <p className="easel-note">
          There is no brief yet.{" "}
          <button type="button" onClick={() => view.go("Develop")}>
            Write it
          </button>
        </p>
      ) : (
        <>
          <p className="find-note">You see the cost and confirm before anything is sent.</p>
          {ready.map((item) => (
            <button
              key={item.tool}
              type="button"
              className="quiet"
              disabled={working !== "" || brief.dirty}
              onClick={() => void review(item.tool)}
            >
              {working === "asking" ? "Checking…" : `Review a request to ${item.tool}`}
            </button>
          ))}
          {brief.dirty && <p className="find-note">Save the brief first.</p>}
        </>
      )}
      {uncertain && !quote && working === "" && (
        <p className="easel-note">
          The last request to {state?.previous?.tool} has no clear answer and may have been charged.
          Check the takes and the provider before asking again.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {closed.length > 0 && !quote && (
        <details className="create-closed">
          <summary>{ready.length === 0 ? "Why not?" : "Painters that are not set up"}</summary>
          {closed.map((item) => (
            <p key={item.tool}>
              {item.tool}: {item.note}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
