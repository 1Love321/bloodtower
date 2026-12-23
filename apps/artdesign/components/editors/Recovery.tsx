"use client";

// Unsaved edits that outlived their editor (#1240): each editor says what it changed in parts, the
// save bar keeps a copy while they are unsaved, and offers a copy left by a reload or a crash.
import { useEffect, useRef, useState } from "react";
import {
  type Copy,
  changes,
  copies,
  copyKey,
  drop,
  type Edits,
  endLive,
  fieldOf,
  isLive,
  keep,
  lockName,
  PAGE,
  same,
  setLive,
  withChanges,
} from "../../lib/recovery.ts";
import type { EditorContext } from "./parts.tsx";

/** One kind of edit an editor holds: its entry, its prompt, the captions of its related rows. */
export type Part = {
  edits: Edits;
  /** What is saved now, for one of the edits. */
  now: (key: string) => unknown;
  /** The edit is saved already. Without this, what is saved now is compared with it. */
  done?: ((key: string, mine: unknown) => boolean) | undefined;
  /** The thing this edit was for is no longer in the pack. */
  gone?: ((key: string) => boolean) | undefined;
  restore: (edits: Edits) => void;
  label?: ((key: string) => string) | undefined;
};
export type Parts = Record<string, Part>;

export const pieceOf = (ctx: Pick<EditorContext, "packId" | "row">): string =>
  `${ctx.packId} ${ctx.row.key}`;

const FIELDS: Record<string, string> = { text: "words", camera: "camera move", cue: "cue name" };
const fieldLabel = (key: string) => FIELDS[key] ?? key.replaceAll("_", " ");

/** A whole entry the editor edits in place. `restore` also gets the fields that changed. */
export const entryPart = <T,>(
  saved: T,
  mine: T,
  restore: (next: T, fields: string[]) => void,
): Part => ({
  edits: changes(saved, mine),
  now: (key) => fieldOf(saved, key),
  restore: (edits) => restore(withChanges(saved, edits), Object.keys(edits)),
  label: fieldLabel,
});

/** Edited entries of other rows, by row key. */
export const entriesPart = <T,>(
  mine: Readonly<Record<string, T>>,
  saved: (key: string) => T | undefined,
  restore: (next: Record<string, T>) => void,
): Part => {
  const split = (key: string) => key.split(" ") as [string, string];
  return {
    edits: Object.fromEntries(
      Object.entries(mine).flatMap(([row, entry]) =>
        Object.entries(changes(saved(row), entry)).map(([field, edit]) => [
          `${row} ${field}`,
          edit,
        ]),
      ),
    ),
    now: (key) => fieldOf(saved(split(key)[0]), split(key)[1]),
    gone: (key) => saved(split(key)[0]) === undefined,
    restore: (edits) => {
      const rows: Record<string, Edits> = {};
      for (const [key, edit] of Object.entries(edits)) {
        const [row, field] = split(key);
        rows[row] = { ...rows[row], [field]: edit };
      }
      restore(
        Object.fromEntries(
          Object.entries(rows).flatMap(([row, changed]) => {
            const entry = saved(row);
            return entry === undefined ? [] : [[row, withChanges(entry, changed)]];
          }),
        ),
      );
    },
    label: (key) => `${split(key)[0].replace(/^assets:/, "")}: ${fieldLabel(split(key)[1])}`,
  };
};

/** Single values by name, held only while they differ from what is saved. */
export const valuesPart = <T,>(
  mine: Readonly<Record<string, T>>,
  saved: (key: string) => unknown,
  restore: (next: Record<string, T>) => void,
  options: Pick<Part, "done" | "gone" | "label"> = {},
): Part => ({
  edits: Object.fromEntries(
    Object.entries(mine).map(([key, value]) => [key, { was: saved(key), mine: value }]),
  ),
  now: saved,
  restore: (edits) =>
    restore(Object.fromEntries(Object.entries(edits).map(([key, edit]) => [key, edit.mine as T]))),
  ...options,
});

/** The prompt and seed fields, which have their own state beside the entry. */
export const promptPart = (
  stored: string | undefined,
  value: { prompt: string; seed: string },
  set: (next: { prompt: string; seed: string }) => void,
): Part =>
  valuesPart(
    {
      ...(value.prompt === (stored ?? "") ? {} : { prompt: value.prompt }),
      ...(value.seed === "" ? {} : { seed: value.seed }),
    },
    (key) => (key === "prompt" ? (stored ?? "") : ""),
    (next) => set({ prompt: next.prompt ?? stored ?? "", seed: next.seed ?? "" }),
  );

const all = (parts: Parts): Edits =>
  Object.fromEntries(
    Object.entries(parts).flatMap(([name, part]) =>
      Object.entries(part.edits).map(([key, edit]) => [`${name}/${key}`, edit]),
    ),
  );

const locate = (parts: Parts, path: string): [Part | undefined, string, string] => {
  const at = path.indexOf("/");
  const name = path.slice(0, at);
  return [Object.hasOwn(parts, name) ? parts[name] : undefined, path.slice(at + 1), name];
};

const say = (value: unknown): string =>
  value === undefined || value === "" || value === null
    ? "nothing"
    : typeof value === "string"
      ? value
      : JSON.stringify(value);

/** Holds this page's lock until the page is gone. Asked for once, by the first copy it keeps. */
let held = false;
function holdPage(): void {
  if (held || !navigator.locks) return;
  held = true;
  navigator.locks
    .request(lockName(PAGE), () => new Promise(() => {}))
    .catch((error: unknown) => {
      held = false;
      console.error(`[GF_INTERNAL] unsaved edits: cannot mark this page as open: ${String(error)}`);
    });
}

/** Keep a copy while the editor is dirty. False when this browser cannot. */
export function useKept(piece: string, parts: Parts, dirty: boolean): boolean {
  const [key] = useState(() => copyKey(piece));
  const [kept, setKept] = useState(true);
  const had = useRef(false);
  const edits = JSON.stringify(dirty ? all(parts) : {});
  useEffect(() => {
    if (edits === "{}") {
      if (had.current) drop(key);
      had.current = false;
      return;
    }
    holdPage();
    had.current = true;
    setLive(piece, key);
    setKept(keep(key, JSON.parse(edits)));
  }, [piece, key, edits]);
  useEffect(() => () => endLive(piece, key), [piece, key]);
  return kept;
}

/** The copies nobody is editing any more: from a page that is gone, or an editor this page closed. */
function useLeft(piece: string): [Copy[], (key: string) => void] {
  const [left, setLeft] = useState<Copy[]>([]);
  useEffect(() => {
    const gone = new AbortController();
    const add = (copy: Copy) => {
      if (gone.signal.aborted) return;
      setLeft((now) => [...now, copy].sort((a, b) => b.at - a.at));
    };
    setLeft([]);
    for (const copy of copies(piece)) {
      if (isLive(copy.key)) continue;
      if (copy.page === PAGE || !navigator.locks) {
        add(copy);
        continue;
      }
      // Granted once the page that holds it is closed. Its words may have been saved by then.
      navigator.locks
        .request(lockName(copy.page), { signal: gone.signal }, () => {
          const last = copies(piece).find((item) => item.key === copy.key);
          if (last) add(last);
        })
        .catch((error: unknown) => {
          if (gone.signal.aborted) return;
          console.error(`[GF_INTERNAL] unsaved edits: cannot tell open pages: ${String(error)}`);
          add(copy);
        });
    }
    return () => gone.abort();
  }, [piece]);
  return [
    left,
    (key) => {
      drop(key);
      setLeft((now) => now.filter((copy) => copy.key !== key));
    },
  ];
}

/** Offers the newest copy left behind. Nothing goes back into the editor without a click. */
export function Recovery({ piece, parts, dirty }: { piece: string; parts: Parts; dirty: boolean }) {
  const [left, done] = useLeft(piece);
  const found = left.map((copy) => ({
    copy,
    fields: Object.entries(copy.edits).flatMap(([path, edit]) => {
      const [part, key, name] = locate(parts, path);
      if (part?.done?.(key, edit.mine)) return [];
      const gone = part === undefined || part.gone?.(key) === true;
      const now = gone ? undefined : part.now(key);
      if (!gone && same(now, edit.mine)) return []; // Already saved.
      return [
        {
          path,
          key,
          name,
          edit,
          now,
          gone,
          changed: !gone && !same(now, edit.was),
          label: part?.label?.(key) ?? key,
        },
      ];
    }),
  }));
  const spent = found.find(({ fields }) => fields.length === 0)?.copy.key;
  useEffect(() => {
    if (spent !== undefined) done(spent);
  });
  const offer = found.find(({ fields }) => fields.length > 0);
  if (dirty || offer === undefined) return null;
  const { copy, fields } = offer;
  const moved = fields.some((field) => field.changed);
  const lost = fields.some((field) => field.gone);
  const restore = () => {
    const back: Record<string, Edits> = {};
    for (const { name, key, edit, gone } of fields) {
      if (!gone) back[name] = { ...back[name], [key]: edit };
    }
    for (const [name, edits] of Object.entries(back)) parts[name]?.restore(edits);
    done(copy.key);
  };
  return (
    <section className="recovery" aria-label="Unsaved work">
      <p role="status">
        You have unsaved work here from {new Date(copy.at).toLocaleString()}.
        {moved && " This piece was saved again since. Look at both before you choose."}
        {lost && " Some of it was for something no longer in this pack."}
      </p>
      <details key={copy.key} open={moved || lost}>
        <summary>See what changed</summary>
        <dl>
          {fields.map(({ path, label, edit, now, changed, gone }) => (
            <div key={path}>
              <dt>{label}</dt>
              <dd>
                <b>Yours</b> {say(edit.mine)}
              </dd>
              <dd>
                <b>{changed ? "Saved since" : "Saved"}</b>{" "}
                {gone ? "no longer in this pack" : say(now)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <button
        type="button"
        className="primary"
        disabled={fields.every((field) => field.gone)}
        onClick={restore}
      >
        Restore
      </button>{" "}
      <button type="button" onClick={() => done(copy.key)}>
        Discard this copy
      </button>
    </section>
  );
}

export const RECOVERY_CSS = `
.save-bar { flex-wrap: wrap; }
.save-bar .recovery { flex: 1 0 100%; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
.save-bar .recovery p { margin: 0 0 8px; }
.save-bar .recovery details { margin-bottom: 8px; }
.save-bar .recovery dl { max-height: 30vh; overflow: auto; margin: 8px 0; }
.save-bar .recovery dt { color: var(--secondary); }
.save-bar .recovery dd { margin: 0 0 4px; overflow-wrap: anywhere; white-space: pre-wrap; }
`;
