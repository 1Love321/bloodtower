// What an editor started from, so a save can say so (#1239). The page reloads the pack under an open
// editor, so what the page shows at the moment of saving is not what the author has been editing.
import { useLayoutEffect } from "react";
import type { Authoring } from "../lib/authoring.ts";
import type { Row } from "../lib/rows.ts";

export type Opened = {
  rows: readonly Row[];
  authoring: Authoring;
  /** What this editor has itself written since, by target: its own words are nobody else's edit. */
  wrote: Map<string, unknown>;
  /** The newer versions its author has seen and chosen to replace, by target. */
  over: Map<string, unknown>;
};

export const openedAt = (rows: readonly Row[], authoring: Authoring): Opened => ({
  rows,
  authoring,
  wrote: new Map(),
  over: new Map(),
});

/** Follow the page while there is nothing unsaved; hold still while there is. */
export function useFollow(
  opened: Opened,
  clean: boolean,
  rows: readonly Row[],
  authoring: Authoring,
): void {
  // A new editor starts afresh, whatever the last one wrote or chose.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per editor; the next effect follows.
  useLayoutEffect(() => {
    Object.assign(opened, openedAt(rows, authoring));
  }, [opened]);
  useLayoutEffect(() => {
    if (!clean) return;
    opened.over.clear();
    if (opened.rows !== rows || opened.authoring !== authoring) {
      Object.assign(opened, openedAt(rows, authoring));
    }
  }, [opened, clean, rows, authoring]);
}
