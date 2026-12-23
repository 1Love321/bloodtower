// What every view of the easel is given. A view draws the stage and, when it needs one, a side.
import type { ReactNode } from "react";
import type { HistoryEntry } from "../../lib/authoring.ts";
import type { Row } from "../../lib/rows.ts";
import type { StudioContext } from "../studio-context.ts";
import type { BriefDraft } from "./develop/useBrief.ts";
import type { Board } from "./explore/useBoard.ts";
import type { TakeMarks } from "./marks.ts";
import type { Take } from "./takes.ts";

export const VIEWS = ["Explore", "Develop", "Create", "Compare", "Review"] as const;
export type ViewName = (typeof VIEWS)[number];

export type EaselView = {
  ctx: StudioContext;
  /** The asset on the easel. */
  row: Row;
  /** Its plain name. */
  title: string;
  /** The words saved with it: its line, or its lore. */
  words: string | undefined;
  takes: readonly Take[];
  /** The take on the stage. */
  take: Take | undefined;
  pick: (id: string) => void;
  /** Favourites and notes on the takes. */
  marks: TakeMarks;
  go: (view: ViewName) => void;
  /** The brief, with what is typed but not saved. */
  brief: BriefDraft;
  /** The pack's art direction, or the base's when it has none. */
  direction: string;
  /** Every brief saved for it, oldest first. */
  history: readonly HistoryEntry[];
  /** The T3 session, when it is paired with this piece. */
  session: string | undefined;
  /** Where a view puts its one main action. */
  slot: HTMLElement | null;
  /** The references pinned to it. */
  board: Board;
  /** Read the added pictures again. */
  reload: () => Promise<void>;
};

export type EaselPart = (props: EaselView) => ReactNode;
