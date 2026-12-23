"use client";

// References on a piece's board (#1248): find them in one place, keep them beside the work. What is
// pinned has its own copy here, so the board never needs GameFoundry.
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Found, Pin, Place, Results } from "../../../lib/server/board.ts";
import type { Candidate } from "../../../lib/server/candidates.ts";
import { asNotice, call } from "../../api.ts";
import { isPicture } from "../takes.ts";
import type { EaselPart, EaselView } from "../view.ts";
import { refKey } from "./useBoard.ts";
import "./explore.css";

const PLACES: readonly [Place, string][] = [
  ["packs", "Your packs"],
  ["library", "Library"],
  ["open", "Open art"],
];
const NOTES: Record<Place, string> = {
  packs: "Everything in your packs.",
  library: "Library pages are for looking only. They never go into a pack.",
  open: "Free art from OpenGameArt. Its credit line stays with it.",
};

/** A picture that says so when it does not load, instead of a broken frame. */
export function Shown({
  url,
  title,
  className,
}: {
  url: string;
  title: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="board-gone">This picture did not load.</span>;
  return (
    // biome-ignore lint/performance/noImgElement: a local copy, or a catalog preview shown as it is
    <img
      className={className}
      src={url}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        console.error(`[GF_MEDIA_LOAD] cannot load board picture ${url}`);
        setFailed(true);
      }}
    />
  );
}

function Pinned({ view, pin, onOpen }: { view: EaselView; pin: Pin; onOpen: () => void }) {
  const { board, ctx, row } = view;
  const [state, setState] = useState<"" | "adding" | "added">("");
  const [error, setError] = useState("");
  const take = async () => {
    setState("adding");
    setError("");
    try {
      const made = await call<Candidate>("/api/board", "POST", {
        pack: ctx.packId,
        row: row.key,
        action: "take",
        id: pin.id,
      });
      await view.reload();
      view.pick(made.id);
      setState("added");
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] take from the board: ${notice.message}`);
      setError(`${notice.message} (${notice.code})`);
      setState("");
    }
  };
  return (
    <figure>
      {pin.shows === "picture" ? (
        <button type="button" className="board-open" onClick={onOpen}>
          <Shown url={board.urlOf(pin)} title={pin.title} />
        </button>
      ) : (
        <>
          {pin.words && <blockquote>{pin.words}</blockquote>}
          {pin.shows === "sound" && (
            // biome-ignore lint/a11y/useMediaCaption: a reference sound with no words
            <audio controls preload="none" src={board.urlOf(pin)} aria-label={pin.title} />
          )}
        </>
      )}
      <figcaption>
        <span>{pin.title}</span>
        {pin.ref.from === "library" && <span>For looking only</span>}
        {pin.credit && (
          <span>
            {pin.credit.line || pin.credit.licenses.join(", ")}
            {pin.credit.page && (
              <>
                {" · "}
                <a href={pin.credit.page} target="_blank" rel="noreferrer">
                  Source
                </a>
              </>
            )}
          </span>
        )}
        {pin.ref.from === "open" && pin.shows === (isPicture(row) ? "picture" : "sound") && (
          <button type="button" disabled={state !== ""} onClick={() => void take()}>
            {state === "adding"
              ? "Adding…"
              : state === "added"
                ? "Added to your takes"
                : "Add as a take"}
          </button>
        )}
        {error && <span role="alert">{error}</span>}
      </figcaption>
      <button
        type="button"
        className="board-remove"
        aria-label={`Remove ${pin.title}`}
        disabled={board.working !== null}
        onClick={() => void board.unpin(pin.id)}
      >
        Remove
      </button>
    </figure>
  );
}

function Result({ view, item }: { view: EaselView; item: Found }) {
  const { board } = view;
  const pinned = board.has(item.ref);
  const working = board.working === refKey(item.ref);
  return (
    <li>
      <button
        type="button"
        aria-pressed={pinned !== undefined}
        aria-label={`${pinned ? "Unpin" : "Pin"} ${item.title}`}
        title={item.credit?.line || item.title}
        disabled={board.working !== null}
        onClick={() => void (pinned ? board.unpin(pinned.id) : board.pin(item.ref))}
      >
        {item.shows === "picture" && item.url ? (
          <Shown url={item.url} title="" />
        ) : (
          <span className="find-words">
            <b>{item.title}</b>
            {item.why ?? item.words}
          </span>
        )}
        {(pinned || working) && (
          <span className="find-pinned">{working ? "Pinning…" : "Pinned"}</span>
        )}
      </button>
      {item.shows === "sound" && item.url && (
        // biome-ignore lint/a11y/useMediaCaption: a sound to audition
        <audio controls preload="none" src={item.url} aria-label={item.title} />
      )}
    </li>
  );
}

/** Search in one of the three places. The words stay when the place changes. */
function Find({ view }: { view: EaselView }) {
  const { ctx, row } = view;
  const [place, setPlace] = useState<Place>("packs");
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const [found, setFound] = useState<Results | null>(null);
  const [state, setState] = useState<"idle" | "looking">("idle");
  const [error, setError] = useState("");
  const latest = useRef(0);
  const look = async (where: Place, q: string, offset = 0) => {
    const mine = ++latest.current;
    setState("looking");
    setError("");
    try {
      const next = await call<Results>("/api/board", "POST", {
        pack: ctx.packId,
        row: row.key,
        action: "search",
        place: where,
        q,
        offset,
      });
      if (mine !== latest.current) return;
      setFound((now) =>
        offset > 0 && now ? { ...next, items: [...now.items, ...next.items] } : next,
      );
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] board search: ${notice.message}`);
      if (mine === latest.current) setError(`${notice.message} (${notice.code})`);
    } finally {
      if (mine === latest.current) setState("idle");
    }
  };
  const go = useRef(look);
  go.current = look;
  useEffect(() => {
    setFound(null);
    void go.current(place, asked);
  }, [place, asked]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (typed.trim() === asked) void look(place, asked);
    else setAsked(typed.trim());
  };
  return (
    <section className="find" aria-label="Find references">
      <h2>References</h2>
      <form onSubmit={submit}>
        <input
          type="search"
          aria-label="Find references"
          placeholder="village at dusk"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </form>
      <fieldset className="easel-choice">
        <legend>Where to look</legend>
        {PLACES.map(([name, label]) => (
          <button
            key={name}
            type="button"
            aria-pressed={place === name}
            onClick={() => {
              setAsked(typed.trim());
              setPlace(name);
            }}
          >
            {label}
          </button>
        ))}
      </fieldset>
      {found?.off ? (
        <div className="easel-note">
          <p>
            {found.off} Everything you pinned is saved here, and your packs still work, so you can
            keep going.
          </p>
          <button type="button" onClick={() => void look(place, asked)}>
            Try again
          </button>
        </div>
      ) : (
        <ul className={`finds ${place}`} aria-label="Found">
          {found?.items.map((item) => (
            <Result key={refKey(item.ref)} view={view} item={item} />
          ))}
        </ul>
      )}
      {error && (
        <p role="alert">
          The search did not work. {error}{" "}
          <button type="button" onClick={() => void look(place, asked)}>
            Try again
          </button>
        </p>
      )}
      <p role="status">
        {state === "looking"
          ? "Looking…"
          : found && !found.off && found.items.length === 0
            ? `Nothing found${asked ? ` for “${asked}”` : ""}.`
            : ""}
      </p>
      {found?.next !== undefined && (
        <button
          type="button"
          className="quiet"
          disabled={state === "looking"}
          onClick={() => void look(place, asked, found.next)}
        >
          More
        </button>
      )}
      <p className="find-note">{NOTES[place]}</p>
    </section>
  );
}

export const Explore: EaselPart = (view) => {
  const { board } = view;
  const [open, setOpen] = useState<Pin | null>(null);
  const large = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) large.current?.showModal();
  }, [open]);
  return (
    <>
      <div className="easel-stage explore">
        {board.pins.length === 0 && !board.loading && !board.error && (
          <div className="board-empty">
            <p>Nothing pinned yet.</p>
            <p>Find something to paint toward, and press it to pin it here.</p>
          </div>
        )}
        {board.pins.length > 0 && (
          <section className="board" aria-label="Board">
            {board.pins.map((pin) => (
              <Pinned key={pin.id} view={view} pin={pin} onOpen={() => setOpen(pin)} />
            ))}
          </section>
        )}
        <dialog
          className="board-large"
          ref={large}
          aria-label={open?.title}
          onClose={() => setOpen(null)}
        >
          {open && (
            <button type="button" aria-label="Close" onClick={() => large.current?.close()}>
              <Shown url={board.urlOf(open)} title={open.title} />
            </button>
          )}
        </dialog>
      </div>
      <aside className="easel-side" aria-label="References">
        {board.error && (
          <p role="alert">
            {board.error}{" "}
            <button type="button" onClick={() => void board.reload()}>
              Look again
            </button>
          </p>
        )}
        <Find view={view} />
      </aside>
    </>
  );
};

/** The pinned pictures at a glance, beside the brief. */
export function Toward({ view }: { view: EaselView }) {
  const { board } = view;
  if (board.pins.length === 0)
    return (
      <section>
        <h2>Painting toward</h2>
        <p className="find-note">
          No references pinned.{" "}
          <button type="button" onClick={() => view.go("Explore")}>
            Find some
          </button>
        </p>
      </section>
    );
  return (
    <section aria-label="Painting toward">
      <h2>{isPicture(view.row) ? "Painting toward" : "Working toward"}</h2>
      <ul className="toward">
        {board.pins.map((pin) => (
          <li key={pin.id}>
            {pin.shows === "picture" ? (
              <Shown url={board.urlOf(pin)} title={pin.title} />
            ) : (
              <blockquote>{pin.words ?? pin.title}</blockquote>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
