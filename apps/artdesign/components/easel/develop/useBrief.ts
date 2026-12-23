"use client";

// The brief being edited on the easel (#1247). It lives above the views, so looking at a take or the
// board in the middle of a sentence loses nothing.
import { useEffect, useMemo, useState } from "react";
import type { AuthoringOp } from "../../../lib/authoring.ts";
import {
  briefText,
  HEADINGS,
  type Section,
  SOUND_HEADINGS,
  sectionsOf,
  tidy,
} from "../../../lib/brief.ts";
import { editableEntry } from "../../../lib/edit-target.ts";
import { isObject } from "../../../lib/objects.ts";
import { forget } from "../../../lib/recovery.ts";
import type { Row } from "../../../lib/rows.ts";
import { type Parts, pieceOf, promptPart, useKept } from "../../editors/Recovery.tsx";
import { isPicture } from "../takes.ts";

export type BriefDraft = {
  /** What the pack has now. */
  saved: string;
  sections: Section[];
  /** The one prompt the sections make. */
  text: string;
  dirty: boolean;
  headings: readonly string[];
  edit: (next: Section[]) => void;
  /** Put a whole text in the editor, unsaved: an earlier version, or a suggestion. */
  write: (text: string) => void;
  discard: () => void;
  save: () => Promise<boolean>;
  piece: string;
  parts: Parts;
  /** False when this browser cannot keep a copy of unsaved words. */
  kept: boolean;
};

export function useBrief(
  packId: string,
  row: Row,
  authoringOp: (op: AuthoringOp) => Promise<boolean>,
): BriefDraft {
  const entry = editableEntry(row);
  const saved = isObject(entry) && typeof entry.prompt === "string" ? entry.prompt : "";
  const headings = isPicture(row) ? HEADINGS : SOUND_HEADINGS;
  const [typed, setTyped] = useState<Section[] | null>(null);
  const sections = useMemo(() => typed ?? sectionsOf(saved, headings[0]), [typed, saved, headings]);
  const text = briefText(tidy(sections));
  const dirty = typed !== null && text !== saved;
  // Once the pack has these words, the page follows the pack again.
  const same = typed !== null && text === saved && sections.every(({ body }) => body !== "");
  useEffect(() => {
    if (same) setTyped(null);
  }, [same]);
  const write = (next: string) => setTyped(sectionsOf(next, headings[0]));
  const piece = pieceOf({ packId, row });
  const parts: Parts = {
    prompt: promptPart(saved, { prompt: text, seed: "" }, ({ prompt }) => write(prompt)),
  };
  return {
    saved,
    sections,
    text,
    dirty,
    headings,
    edit: setTyped,
    write,
    discard: () => {
      forget(piece);
      setTyped(null);
    },
    save: () => authoringOp({ op: "prompt", row: row.key, prompt: text }),
    piece,
    parts,
    kept: useKept(piece, parts, dirty),
  };
}
