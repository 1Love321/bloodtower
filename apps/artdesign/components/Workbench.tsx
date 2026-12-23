"use client";
import { useEffect, useRef, useState } from "react";
import type { WriteResult } from "../lib/compile-report.ts";
import type { Row } from "../lib/rows.ts";
import type { candidates } from "../lib/server/candidates.ts";
import type { GenerationState } from "../lib/server/generation.ts";
import type { Pin } from "../lib/server/pair.ts";
import type { Capability } from "../lib/server/providers.ts";
import { asNotice, call } from "./api.ts";
import { Gallery } from "./Gallery.tsx";

const post = <T,>(body: unknown) => call<T>("/api/workbench", "POST", body);
const message = (error: unknown) => {
  const notice = asNotice(error);
  console.error(notice.code, notice.message);
  return `${notice.code} · ${notice.message}`;
};
export type Tab = { session: string; thread: string; expires: number; pin: Pin | null };
const storage = "artdesign.t3";
export function Conversation({
  pack,
  row,
  tab,
  setTab,
}: {
  pack: string;
  row: Row | undefined;
  tab: Tab | null;
  setTab: React.Dispatch<React.SetStateAction<Tab | null>>;
}) {
  const [saving, setSaving] = useState(false);
  const started = useRef(false);

  const [error, setError] = useState("");
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    async function connect() {
      const url = new URL(location.href);
      const token = new URLSearchParams(url.hash.slice(1)).get("pair");
      if (token) {
        url.searchParams.delete("visit");
        history.replaceState(history.state, "", url.pathname + url.search);
        sessionStorage.removeItem(storage);
      }
      const key = token || sessionStorage.getItem(storage);
      if (!key) return;
      const result = await post<Tab>({
        action: token ? "pair" : "resume",
        key,
        pack: url.searchParams.get("pack"),
        row: url.searchParams.get("row"),
      });
      sessionStorage.setItem(storage, result.session);
      setTab(result);
    }
    connect().catch((e) => {
      if (asNotice(e).code === "GF_BAD_REQUEST") sessionStorage.removeItem(storage);
      setError(message(e));
    });
  }, [setTab]);
  useEffect(() => {
    if (!tab) return;
    const timer = setTimeout(() => {
      sessionStorage.removeItem(storage);
      setTab(null);
      setError("GF_BAD_REQUEST · Session expired. Ask T3 for a fresh link.");
    }, tab.expires - Date.now());
    return () => clearTimeout(timer);
  }, [tab, setTab]);
  async function disconnect() {
    if (!tab) return;
    await post({ action: "disconnect", key: tab.session });
    sessionStorage.removeItem(storage);
    setTab(null);
    setError("");
  }
  async function pin() {
    if (!tab || !row) return;
    setSaving(true);
    try {
      const target = await post<Pin>({ action: "pin", key: tab.session, pack, row: row.key });
      setTab((current) =>
        current?.session === tab.session ? { ...current, pin: target } : current,
      );
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  const selected = tab?.pin?.pack === pack && tab.pin.row === row?.key;
  return (
    <>
      {tab?.pin && (
        <strong role="status">
          Pinned · {tab.pin.pack} / {tab.pin.row.slice(7)}
        </strong>
      )}
      {tab &&
        row?.kind === "atomic" &&
        !row.suppressed &&
        (row.detail === "image" || row.detail === "portrait") &&
        !selected && (
          <button type="button" disabled={saving} onClick={pin}>
            {tab.pin ? `Switch T3 to ${row.id}` : "Work with T3"}
          </button>
        )}
      {tab && (
        <button
          type="button"
          title={tab.thread}
          disabled={saving}
          onClick={() => disconnect().catch((e) => setError(message(e)))}
        >
          T3 · {tab.thread.slice(0, 8)} · Disconnect
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </>
  );
}

type Items = Awaited<ReturnType<typeof candidates>>;
export function Workbench({
  expected,
  afterWrite,
  pack,
  row,
  brief,
  session,
  dirty,
}: {
  expected: unknown;
  afterWrite: (result: WriteResult) => void;
  session?: string;
  dirty: () => boolean;
  pack: string;
  row: string;
  brief: string | null;
}) {
  const [adopted, setAdopted] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ state: GenerationState; report: Capability } | null>(null);
  const [ack, setAck] = useState(false);
  const queue = useRef(Promise.resolve());
  const submitted = useRef<string | null>(null);
  async function prepare(report: Capability) {
    setQuote(null);
    setAck(false);
    if (dirty())
      throw {
        code: "GF_NOT_EDITABLE",
        message: "Save or discard editor changes before generating.",
      };
    const state = await post<GenerationState>({ action: "generation", pack, row, key: session });
    if (state.brief !== brief)
      throw { code: "GF_NOT_EDITABLE", message: "Reopen the image to see the latest saved brief." };
    submitted.current = null;
    setQuote({ state, report });
  }
  const [items, setItems] = useState<Items>([]);
  const [tools, setTools] = useState<Capability[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(task: () => Promise<void>) {
    // File selection may finish while the initial gallery read is still pending.
    // Keep it behind that read so neither result gets lost.
    const previous = queue.current;
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    queue.current = current;
    setBusy(true);
    await previous;
    setError("");
    try {
      await task();
    } catch (e) {
      setError(message(e));
    } finally {
      release();
      if (queue.current === current) setBusy(false);
    }
  }
  async function load() {
    setQuote(null);
    const [list, reports] = await Promise.all([
      post<Items>({ action: "list", pack, row }),
      post<Capability[]>({ action: "tools", pack, row }),
    ]);
    setItems(list);
    setTools(reports);
  }
  return (
    <details
      className="candidates"
      onToggle={(e) => {
        if (e.target === e.currentTarget && e.currentTarget.open && !busy) void run(load);
      }}
    >
      <summary>Image candidates</summary>
      <p>
        {expected
          ? "Only Use as draft changes the story."
          : "Explore alternatives here. The pack stays unchanged."}
      </p>
      {adopted && <p role="status">Saved {adopted} as a draft.</p>}
      <label>
        Import image
        <input
          type="file"
          disabled={busy}
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const form = new FormData();
            form.set("action", "import");
            form.set("pack", pack);
            form.set("row", row);
            form.set("file", file);
            void run(async () => {
              const item = await post<Items[number]>(form);
              setItems((old) => [item, ...old]);
              setOpened(item.id);
            });
          }}
        />
      </label>
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      <ul>
        {items.map((item) =>
          "unreadable" in item && item.unreadable ? (
            <li role="alert" key={item.id}>
              GF_DROP_INVALID · Cannot read candidate {item.id.slice(0, 8)}. Check its local files.
            </li>
          ) : (
            <li key={item.id}>
              <button type="button" disabled={item.missing} onClick={() => setOpened(item.id)}>
                {item.source} · {item.width} × {item.height}
              </button>{" "}
              {item.generation && (
                <details>
                  <summary>Request details</summary>
                  <p>{item.generation.cost}</p>
                  <p style={{ overflowWrap: "anywhere" }}>Request {item.generation.id}</p>
                  <p style={{ overflowWrap: "anywhere" }}>
                    Brief revision {item.generation.revision}
                  </p>
                </details>
              )}
              {item.missing && (
                <strong role="alert">GF_MEDIA_READ · File missing or incomplete</strong>
              )}
            </li>
          ),
        )}
      </ul>
      {opened && (
        <Gallery
          adopt={
            expected
              ? async (item) => {
                  if (dirty())
                    throw {
                      code: "GF_NOT_EDITABLE",
                      message: "Save or discard editor changes first.",
                    };
                  const asset = expected as { file?: string; status?: string };
                  const final =
                    asset.status === "final" ||
                    (typeof asset.file === "string" && asset.status !== "draft");
                  const question = final
                    ? `Replace the final image for ${row.slice(7)} with ${item.source} as a draft? The previous file will be kept.`
                    : `Use ${item.source} as the draft for ${row.slice(7)}?`;
                  if (!window.confirm(question)) return;
                  const result = await post<WriteResult>({
                    action: "adopt",
                    pack,
                    row,
                    id: item.id,
                    expected,
                    final,
                  });
                  setOpened(null);
                  setAdopted(item.source);
                  afterWrite(result);
                }
              : undefined
          }
          items={items.filter(
            (item): item is Extract<Items[number], { source: string }> =>
              "source" in item && !item.missing,
          )}
          initial={opened}
          brief={brief}
          close={() => setOpened(null)}
        />
      )}
      <h3>Image tools</h3>
      {tools.map((t) => (
        <div key={t.tool}>
          <strong>
            {t.tool} · {t.model || "No model selected"}
          </strong>
          <p>{t.note}</p>
          <p>{t.cost}</p>
          {t.state !== "unavailable" && (
            <button
              disabled={busy}
              type="button"
              onClick={() =>
                run(async () => {
                  setQuote(null);
                  const reports = await post<Capability[]>({
                    action: "check",
                    pack,
                    row,
                    tool: t.tool,
                  });
                  const report = reports.find((item) => item.tool === t.tool);
                  if (!report) throw new Error("Missing tool status.");
                  setTools((previous) =>
                    previous.map((item) => (item.tool === t.tool ? report : item)),
                  );
                  if (report.state !== "verified")
                    setError(message({ code: "GF_AI_OFFLINE", message: report.note }));
                })
              }
            >
              Check {t.tool} connection
            </button>
          )}
          {session && brief?.trim() && t.state === "verified" && (
            <button type="button" disabled={busy} onClick={() => run(() => prepare(t))}>
              Choose {t.tool}
            </button>
          )}
        </div>
      ))}
      {session && !brief?.trim() && <p>Save a brief to generate a candidate.</p>}
      {session && quote && (
        <section aria-label="One image">
          <h3>
            {quote.report.tool} · {quote.report.model}
          </h3>
          <p>{quote.state.pictureKind === "portrait" ? "Portrait · 4:5" : "Landscape · 16:9"}</p>
          <p>{quote.report.cost}</p>
          <p>Only the saved brief and framing will be sent to {quote.report.tool}.</p>
          <details>
            <summary>Saved brief</summary>
            <p style={{ whiteSpace: "pre-wrap" }}>{quote.state.brief}</p>
          </details>
          {quote.state.status === "uncertain" && (
            <label role="alert">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> The
              last {quote.state.previous?.tool} request may have been charged. I checked the gallery
              and provider and want a new request.
            </label>
          )}
          {quote.state.status === "busy" ? (
            <p role="status">One request is in progress. Reopen Image candidates to refresh.</p>
          ) : !quote.state.available.includes(quote.report.tool) ? (
            <p>Connection verified. Generation is unavailable for this tool.</p>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy || (quote.state.status === "uncertain" && !ack)}
              onClick={() => {
                // Reject duplicates before run() can queue a second error reset.
                const { state, report } = quote;
                if (submitted.current === state.id) return;
                submitted.current = state.id;
                return run(async () => {
                  if (dirty()) {
                    submitted.current = null;
                    throw {
                      code: "GF_NOT_EDITABLE",
                      message: "Save or discard editor changes before generating.",
                    };
                  }
                  setQuote(null);
                  const item = await post<Items[number]>({
                    action: "generate",
                    key: session,
                    pack,
                    row,
                    tool: report.tool,
                    model: report.model,
                    cost: report.cost,
                    confirm: true,
                    id: state.id,
                    pinId: state.pinId,
                    pictureKind: state.pictureKind,
                    brief: state.brief,
                    revision: state.revision,
                    acknowledge: ack ? state.previous?.id : null,
                  });
                  setItems((old) => [item, ...old]);
                  setOpened(item.id);
                });
              }}
            >
              Generate one candidate
            </button>
          )}
        </section>
      )}
    </details>
  );
}
