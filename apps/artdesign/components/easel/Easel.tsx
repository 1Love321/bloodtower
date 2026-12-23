"use client";

// One piece on the easel (issue #1245, DESIGN.md "The easel"): the artwork fills the window, its takes
// lie in a tray under it, and there is one main action. Everything the editors can do is one step
// away, in Details.
import {
  type DragEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Authoring, type AuthoringOp, own } from "../../lib/authoring.ts";
import type { AutoCompile } from "../../lib/compile-report.ts";
import { NEED_WORDS, needOf } from "../../lib/names.ts";
import type { Row } from "../../lib/rows.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { call } from "../api.ts";
import { MediaPreview } from "../MediaPreview.tsx";
import { type Opened, useFollow } from "../opened.ts";
import type { StudioContext } from "../studio-context.ts";
import { Compare } from "./compare/Compare.tsx";
import { createWith } from "./create/Create.tsx";
import { Opinion } from "./critique/Opinion.tsx";
import { Develop } from "./develop/Develop.tsx";
import { useBrief } from "./develop/useBrief.ts";
import { Explore } from "./explore/Explore.tsx";
import { useBoard } from "./explore/useBoard.ts";
import { useMarks } from "./marks.ts";
import { TakePicture } from "./TakePicture.tsx";
import { isPicture, type Take, useTakes } from "./takes.ts";
import { type EaselPart, type EaselView, VIEWS, type ViewName } from "./view.ts";
import "./easel.css";

/** The words of a piece that has no picture to show yet. */
function Words({ title, words }: EaselView) {
  return <p className="easel-words">{words ?? title}</p>;
}

const Stage: EaselPart = (view) => (
  <div className="easel-stage">
    {!isPicture(view.row) ? (
      <div className="easel-sound">
        <Words {...view} />
        {view.row.media && <MediaPreview media={view.row.media} />}
      </div>
    ) : view.take ? (
      <TakePicture key={view.take.url} url={view.take.url} alt={view.take.name} />
    ) : (
      <Words {...view} />
    )}
  </div>
);

const PICTURE: Partial<Record<ViewName, EaselPart>> = {
  Explore,
  Develop,
  Create: createWith(Stage),
  Compare,
};
const SOUND: Partial<Record<ViewName, EaselPart>> = { Explore, Develop };

export function Easel(props: {
  ctx: StudioContext;
  /** The asset on the easel. A character's is its portrait. */
  row: Row;
  title: string;
  words: string | undefined;
  authoring: Authoring;
  opened: Opened;
  authoringOp: (op: AuthoringOp) => Promise<boolean>;
  /** Nothing typed here is unsaved any more. */
  settled: () => void;
  /** The T3 session, when it is paired with this piece. */
  session: string | undefined;
  direction: string;
  /** The T3 conversation, when one is paired. */
  conversation: ReactNode;
  /** The view to open in; null follows what the piece needs. */
  start: ViewName | null;
  onWall: () => void;
  onDetails: () => void;
  saveEntry: (row: Row, next: unknown, touched: readonly string[]) => Promise<boolean>;
}) {
  const { ctx, row, title } = props;
  const board = useBoard(ctx.packId, row.key);
  const brief = useBrief(ctx.packId, row, props.authoringOp);
  useFollow(props.opened, !brief.dirty, ctx.rows, props.authoring);
  const { settled } = props;
  useLayoutEffect(() => {
    if (!brief.dirty) settled();
  }, [brief.dirty, settled]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const { takes, loading, error, unreadable, reload } = useTakes(ctx.packId, row);
  const marks = useMarks(ctx.packId, row.key);
  const [chosen, setChosen] = useState<ViewName | null>(props.start);
  const [picked, setPicked] = useState<string | null>(null);
  /** A second opinion stands beside the picture only when asked for. */
  const [asking, setAsking] = useState(false);
  const [seen, setSeen] = useState("");
  const root = useRef<HTMLElement>(null);

  const need = needOf(row);
  const now = takes.find((take) => take.now);
  const take = takes.find((item) => item.id === picked) ?? now ?? takes.at(-1);
  // Until the author chooses, the view follows what the piece needs next.
  const view: ViewName =
    chosen ??
    (now ? "Review" : takes.length > 1 ? "Compare" : takes.length > 0 ? "Review" : "Create");
  const editable = !row.readOnly && row.editPath !== undefined && !row.suppressed;
  const revision = ctx.revisions?.[row.key];
  /** Reviewing the file in use: exactly the bytes an approval is for. */
  const proof =
    view === "Review" && take?.now && take.file && revision
      ? `${packMediaUrl(ctx.packId, take.file)}&revision=${revision}`
      : null;

  useEffect(() => root.current?.focus(), []);
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    const at = event.target as HTMLElement;
    if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]"))
      return;
    if (at.closest("input:not([type=range]),textarea,select,[contenteditable],audio,.menu")) return;
    // A slider has the arrow keys while it is focused.
    if (at.matches("input") && event.key.startsWith("Arrow")) return;
    const step = VIEWS[Number(event.key) - 1];
    if (step) setChosen(step);
    else if (event.key === "Escape") props.onWall();
    else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && take) {
      const by = event.key === "ArrowRight" ? 1 : -1;
      const next = takes[(takes.indexOf(take) + by + takes.length) % takes.length];
      if (next) setPicked(next.id);
    } else return;
    event.preventDefault();
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);

  const asset = row.value as { status?: string; file?: string; rejects?: string[] };
  const isFinal = !row.standIn && row.status === "final" && row.media !== undefined;
  /** A picture added here is copied into a story; an earlier file is only pointed at again. */
  const usable = (item: Take) =>
    editable && !item.now && !item.missing && (item.candidate ? ctx.mode === "story" : true);

  const adopt = (item: Take) => {
    const question = isFinal
      ? `${title} is final. Use ${item.name} as its new draft? The final file is kept.`
      : `Use ${item.name} as the draft for ${title}? ${row.media && !row.standIn ? "The earlier file is kept." : ""}`;
    if (!window.confirm(question.trim())) return;
    const done = (ok: boolean) => {
      if (!ok) return;
      setPicked(null);
      setChosen("Review");
    };
    if (item.candidate) {
      const { id } = item.candidate;
      void ctx
        .run("use as draft", async () => {
          ctx.afterWrite(
            await call<{ compile?: AutoCompile }>("/api/workbench", "POST", {
              action: "adopt",
              pack: ctx.packId,
              row: row.key,
              id,
              expected: row.value,
              // The pack may call a flat stand-in final. The author has just said to replace it.
              final: asset.file !== undefined && asset.status !== "draft",
            }),
          );
        })
        .then(done);
      return;
    }
    const rejects = (asset.rejects ?? []).filter((file) => file !== item.file);
    void props
      .saveEntry(
        row,
        {
          ...asset,
          file: item.file,
          status: "draft",
          rejects: asset.file && !row.standIn ? [...rejects, asset.file] : rejects,
        },
        ["file", "status", "rejects"],
      )
      .then(done);
  };

  const approve = () => {
    if (!window.confirm(`Approve ${title} as final? It ships in the next release.`)) return;
    void ctx.run("approve", async () => {
      ctx.afterWrite(
        await call<{ compile?: AutoCompile }>("/api/studio/approve", "POST", {
          pack: ctx.packId,
          row: row.key,
          confirm: "final",
          revision,
        }),
      );
    });
  };

  let action: ReactNode = null;
  const working = ctx.busy ? "Saving…" : null;
  if (view === "Compare" || view === "Review" || view === "Create") {
    if (take && usable(take)) {
      action = (
        <button type="button" className="main" disabled={ctx.busy} onClick={() => adopt(take)}>
          {working ?? "Use as draft"}
        </button>
      );
    } else if (view === "Review" && take?.now && editable && row.status === "draft") {
      action = (
        <button
          type="button"
          className="main"
          // Only what was seen can be approved.
          disabled={ctx.busy || !proof || seen !== proof}
          onClick={approve}
        >
          {working ?? "Approve as final"}
        </button>
      );
    } else if (view !== "Create" && takes.length === 0 && !loading && isPicture(row)) {
      action = (
        <button type="button" className="main" onClick={() => setChosen("Create")}>
          Add a take
        </button>
      );
    }
  }

  const mark =
    need === "art" || need === "missing"
      ? NEED_WORDS[need]
      : row.status === "draft"
        ? "Draft"
        : isFinal
          ? "Final"
          : null;
  const shared: EaselView = {
    ctx,
    row,
    title,
    words: props.words,
    takes,
    take,
    pick: setPicked,
    marks,
    brief,
    board,
    history: own(props.authoring.history, row.id) ?? [],
    direction: props.direction,
    session: props.session,
    slot,
    go: setChosen,
    reload,
  };
  const Part = (isPicture(row) ? PICTURE : SOUND)[view] ?? Stage;

  /** A picture dragged over any view goes to Create: a drop elsewhere would leave the app. */
  const drag = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (isPicture(row) && view !== "Create") setChosen("Create");
  };

  return (
    <main
      className="easel"
      aria-label="Easel"
      ref={root}
      tabIndex={-1}
      data-dirty={brief.dirty}
      onDragOver={drag}
      onDrop={drag}
    >
      <header className="easel-bar">
        <div className="easel-name">
          <button type="button" onClick={props.onWall} aria-label="Back to the wall">
            ‹ Wall
          </button>
          <h1>{title}</h1>
          {mark && (
            <span className={`need need-${need ?? (isFinal ? "final" : "draft")}`}>{mark}</span>
          )}
        </div>
        <nav aria-label="Views">
          {VIEWS.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={name === view ? "step" : undefined}
              onClick={() => setChosen(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="easel-act">
          <button type="button" onClick={props.onDetails}>
            Details
          </button>
          <span className="easel-slot" ref={setSlot} />
          {action}
        </div>
      </header>

      {proof ? (
        <div className="easel-stage">
          {row.media?.type === "audio" ? (
            <div className="easel-sound">
              <Words {...shared} />
              {/* biome-ignore lint/a11y/useMediaCaption: its words are written above it */}
              <audio controls src={proof} onCanPlay={() => setSeen(proof)} />
            </div>
          ) : (
            <TakePicture key={proof} url={proof} alt={title} onReady={() => setSeen(proof)} />
          )}
        </div>
      ) : (
        <Part {...shared} />
      )}

      {view === "Review" && asking && (
        <aside className="easel-side" aria-label="Beside the piece">
          <Opinion view={shared} />
        </aside>
      )}

      <footer className="easel-tray">
        {isPicture(row) && takes.length > 0 && (
          <ul aria-label="Takes">
            {takes.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={item === take}
                  aria-label={[
                    item.name,
                    item.now && item.name !== "In use" && "in use",
                    marks.of(item.id).favourite && "favourite",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  onClick={() => setPicked(item.id)}
                >
                  {item.missing ? (
                    <span className="easel-gone">Missing</span>
                  ) : (
                    // biome-ignore lint/performance/noImgElement: a local take at tray size
                    <img src={item.small} alt="" loading="lazy" />
                  )}
                  {marks.of(item.id).favourite && <span className="easel-star">★</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p role="status">
          {loading
            ? "Looking for takes…"
            : take && isPicture(row)
              ? take.now && take.name !== "In use"
                ? `${take.name} · In use`
                : take.name
              : ""}
          {take?.candidate?.credit?.line && ` · ${take.candidate.credit.line}`}
          {row.readOnly &&
            ` Shared from ${ctx.mode === "story" ? "the base pack" : "another pack"}.`}
        </p>
        {error && (
          <p role="alert">
            The added takes could not be read. <span className="code">{error}</span>{" "}
            <button type="button" onClick={() => void reload()}>
              Try again
            </button>
          </p>
        )}
        {unreadable > 0 && (
          <p role="alert">
            {unreadable === 1 ? "1 added take" : `${unreadable} added takes`} cannot be read.
          </p>
        )}
        {view === "Review" && (
          <button
            type="button"
            className="easel-opinion"
            aria-pressed={asking}
            onClick={() => setAsking(!asking)}
          >
            Second opinion
          </button>
        )}
        <span className="easel-t3">{props.conversation}</span>
      </footer>
    </main>
  );
}
