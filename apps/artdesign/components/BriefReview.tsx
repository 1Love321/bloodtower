"use client";
import { useEffect, useRef, useState } from "react";
import type { WriteResult } from "../lib/compile-report.ts";
import type { reviewBrief } from "../lib/server/brief.ts";
import type { Pin } from "../lib/server/pair.ts";
import { asNotice, call } from "./api.ts";
import "./brief.css";

type Proposal = NonNullable<Awaited<ReturnType<typeof reviewBrief>>>;
type ResponseBody = { proposal: Proposal | null; result: WriteResult | null };

export function BriefReview({
  target,
  session,
  busy,
  dirty,
  readOnly,
  afterWrite,
}: {
  target: Pin;
  session: string;
  busy: boolean;
  dirty: () => boolean;
  readOnly: boolean;
  afterWrite: (result: WriteResult) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [item, setItem] = useState<Proposal | null>(null);
  const [text, setText] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const locked = useRef(false);
  const id = target.row.slice(7);
  async function request(action: "review" | "accept" | "discard") {
    if (locked.current || busy) return;
    if (action === "accept" && dirty()) {
      setError("GF_NOT_EDITABLE · Save or discard the editor changes before accepting this brief.");
      return;
    }
    locked.current = true;
    setWorking(true);
    setError("");
    setStatus("");
    try {
      const response = await call<ResponseBody>("/api/workbench", "POST", {
        ...target,
        key: session,
        action,
        id: item?.id,
        revision: item?.revision,
        text,
      });
      const proposal = response.proposal;
      if (proposal) {
        if (proposal.id !== item?.id || proposal.interrupted) setText(proposal.text);
        setItem(proposal);
        if (!dialog.current?.open) dialog.current?.showModal();
      } else {
        dialog.current?.close();
        setItem(null);
        setText("");
        setStatus(
          action === "review"
            ? "No proposal yet. Check again after T3 sends one."
            : action === "discard"
              ? "Proposal discarded."
              : "Brief saved.",
        );
        if (response.result) afterWrite(response.result);
      }
    } catch (e) {
      const notice = asNotice(e);
      console.error(notice.code, notice.message);
      setError(`${notice.code} · ${notice.message}`);
    } finally {
      locked.current = false;
      setWorking(false);
    }
  }
  useEffect(() => {
    const el = dialog.current;
    return () => el?.close();
  }, []);
  if (readOnly)
    return (
      <p className="brief-launch">Read-only image · Override it in this story to edit the brief.</p>
    );
  return (
    <section className="brief-launch" aria-label="T3 brief">
      <button type="button" disabled={working || busy} onClick={() => request("review")}>
        Review T3 brief
      </button>
      {status && <span role="status">{status}</span>}
      {error && !dialog.current?.open && <span role="alert">{error}</span>}
      <dialog
        className="brief-dialog"
        ref={dialog}
        aria-label="Review T3 brief"
        onCancel={(e) => {
          if (working) e.preventDefault();
        }}
      >
        {item && (
          <>
            <header>
              <h2>Review brief</h2>
              <span>
                {target.pack} / {id}
              </span>
            </header>
            {item.conflict && (
              <p role="alert">
                The saved brief changed. Compare the latest version with your edits before using
                this brief.
              </p>
            )}
            {item.interrupted && <p role="alert">The text was saved. Finish saving its history.</p>}
            <div className="brief-pair">
              <section>
                <h3>Saved brief</h3>
                <p>{item.saved || "No saved brief yet."}</p>
              </section>
              <label>
                Proposal from T3
                <textarea
                  value={text}
                  readOnly={item.interrupted || working}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
            </div>
            {error && <p role="alert">{error}</p>}
            <footer>
              <button
                type="button"
                disabled={working || item.interrupted}
                onClick={() => request("discard")}
              >
                Discard proposal
              </button>
              <button type="button" disabled={working} onClick={() => dialog.current?.close()}>
                Close
              </button>
              <button
                className="primary"
                type="button"
                disabled={working || busy || !text.trim()}
                onClick={() => request("accept")}
              >
                {working ? "Saving…" : item.interrupted ? "Finish saving" : "Use this brief"}
              </button>
            </footer>
          </>
        )}
      </dialog>
    </section>
  );
}
