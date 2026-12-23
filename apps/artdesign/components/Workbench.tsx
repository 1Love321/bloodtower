"use client";
import { useEffect, useRef, useState } from "react";
import type { WriteResult } from "../lib/compile-report.ts";
import type { Row } from "../lib/rows.ts";
import type { candidates } from "../lib/server/candidates.ts";
import type { Pin } from "../lib/server/pair.ts";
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
  onAdd,
  dirty,
}: {
  expected: unknown;
  afterWrite: (result: WriteResult) => void;
  /** Go to the one place takes are added (#1251). */
  onAdd: () => void;
  dirty: () => boolean;
  pack: string;
  row: string;
  brief: string | null;
}) {
  const [adopted, setAdopted] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const [items, setItems] = useState<Items>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      setItems(await post<Items>({ action: "list", pack, row }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="candidates"
      onToggle={(e) => {
        if (e.target === e.currentTarget && e.currentTarget.open && !busy) void load();
      }}
    >
      <summary>Image candidates</summary>
      <p>
        {expected
          ? "Only Use as draft changes the story."
          : "Explore alternatives here. The pack stays unchanged."}
      </p>
      {adopted && <p role="status">Saved {adopted} as a draft.</p>}
      <button type="button" onClick={onAdd}>
        Add a take
      </button>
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
    </details>
  );
}
