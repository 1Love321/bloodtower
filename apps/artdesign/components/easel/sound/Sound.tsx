"use client";

// A sound on the easel (#1252): the line or the cue is the hero, with its waveform under it. Changing
// takes keeps the moment and, while comparing, the loudness, so only the performance changes. Review
// plays the file at its own level: that is what an approval is for.
import { useEffect, useRef, useState } from "react";
import { formatLufs } from "../../../lib/audio.ts";
import { freshUrl, MediaProblem, useMediaProblem } from "../../MediaProblem.tsx";
import { MarkTake } from "../compare/Compare.tsx";
import { CreateSide } from "../create/Create.tsx";
import type { Take } from "../takes.ts";
import type { EaselView, ViewName } from "../view.ts";
import { canDecode, decode, type Recording, Unopened } from "./decode.ts";
import { clock, levels } from "./levels.ts";
import { usePlayer } from "./usePlayer.ts";
import "./sound.css";

/** Open every take, the chosen one first. The others only have to be measured and ready. */
function useRecordings(takes: readonly Take[], chosen: string | null, urlOf: (t: Take) => string) {
  const [opened, setOpened] = useState<Record<string, Recording | "failed">>({});
  const trouble = useMediaProblem(chosen ?? "");
  const { fail, tries } = trouble;
  const pending = useRef(new Set<string>());
  const have = useRef(opened);
  have.current = opened;
  const ready = chosen === null || opened[chosen] !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new try reads the file again
  useEffect(() => {
    if (!chosen || !canDecode()) return;
    // Opening it again would start it again.
    const kept = have.current[chosen];
    if (kept && kept !== "failed") return;
    let live = true;
    decode(freshUrl(chosen, tries)).then(
      (recording) => setOpened((all) => ({ ...all, [chosen]: recording })),
      (error: unknown) => {
        if (!live) return;
        setOpened((all) => ({ ...all, [chosen]: "failed" }));
        if (error instanceof Unopened) fail(error.code, error.message, error.known);
        else fail("GF_INTERNAL", "open recording", { cause: "unknown", detail: String(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [chosen, tries, fail]);
  const rest = takes.filter((take) => !take.missing).map(urlOf);
  const list = rest.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list stands for the takes
  useEffect(() => {
    if (!ready || !canDecode()) return;
    void (async () => {
      for (const url of rest) {
        if (url === chosen || pending.current.has(url) || have.current[url]) continue;
        pending.current.add(url);
        try {
          const recording = await decode(url);
          setOpened((all) => ({ ...all, [url]: recording }));
        } catch (error) {
          // It says why when the author chooses it.
          console.error(`[GF_MEDIA_LOAD] cannot measure ${url}: ${String(error)}`);
        } finally {
          pending.current.delete(url);
        }
      }
    })();
  }, [ready, list]);
  return { opened, trouble };
}

export function Sound(props: {
  view: EaselView;
  name: ViewName;
  /** The address of exactly the bytes in use, for an approval. */
  exact: string | null;
  onOpened: (url: string) => void;
}) {
  const { view, name, exact, onOpened } = props;
  const { takes, take } = view;
  const [match, setMatch] = useState(true);
  const [error, setError] = useState("");
  const urlOf = (item: Take) => (item.now && exact ? exact : item.url);
  const url = take && !take.missing ? urlOf(take) : null;
  const { opened, trouble } = useRecordings(takes, url, urlOf);
  const found = url ? opened[url] : undefined;
  const recording = found && found !== "failed" ? found : null;
  useEffect(() => {
    if (recording && url) onOpened(url);
  }, [recording, url, onOpened]);

  const measured = levels(
    takes.map((item) => {
      const one = opened[urlOf(item)];
      return { id: item.id, lufs: one && one !== "failed" ? one.lufs : undefined };
    }),
  );
  const matching = match && name !== "Review";
  const turned = (matching && take && measured[take.id]) || 0;
  const player = usePlayer(recording, turned, (detail) => {
    console.error(`[GF_MEDIA_PLAY] ${detail} (${url})`);
    setError("The browser did not start this recording. Press play again. (GF_MEDIA_PLAY)");
  });
  const { toggle, stop } = player;
  // A take that did not open says why. Nothing is playing then, so the button must not say so.
  useEffect(() => {
    if (found === "failed") stop();
  }, [found, stop]);
  const press = () => {
    setError("");
    toggle();
  };
  const key = useRef(press);
  key.current = press;
  const can = recording !== null;
  useEffect(() => {
    if (!can) return;
    const space = (event: KeyboardEvent) => {
      const at = event.target as HTMLElement;
      if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey) return;
      if (at.closest("button,a,summary,select,textarea,[contenteditable],input:not([type=range])"))
        return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      key.current();
    };
    document.addEventListener("keydown", space);
    return () => document.removeEventListener("keydown", space);
  }, [can]);

  const at = recording ? Math.min(player.at, recording.seconds) : 0;
  const say = !recording
    ? ""
    : recording.lufs === undefined
      ? "Too short or too quiet to measure, so it plays as it is."
      : turned < -0.05
        ? `Played ${(-turned).toFixed(1)} dB quieter, to match the quietest take.`
        : name === "Review" && takes.length > 1
          ? "Played at its own level."
          : "";
  return (
    <>
      <div className="easel-stage">
        <div className="easel-sound">
          <p className="easel-words">{view.words ?? view.title}</p>
          {!take ? (
            <p className="sound-none">No recording yet.</p>
          ) : take.missing ? (
            <p role="alert">This recording’s file is gone from this computer.</p>
          ) : trouble.problem ? (
            <MediaProblem trouble={trouble} what="recording" />
          ) : !canDecode() ? (
            // biome-ignore lint/a11y/useMediaCaption: its words are written above it
            <audio controls src={url ?? undefined} />
          ) : (
            <div className="sound-player" aria-busy={!recording}>
              <div className="sound-wave">
                {recording && (
                  <>
                    <Bars peaks={recording.peaks} share={at / recording.seconds} />
                    <input
                      type="range"
                      min={0}
                      max={recording.seconds}
                      step={0.01}
                      value={at}
                      aria-label="Position"
                      aria-valuetext={`${clock(at)} of ${clock(recording.seconds)}`}
                      onChange={(event) => player.seek(Number(event.target.value))}
                    />
                  </>
                )}
              </div>
              <div className="sound-row">
                <button type="button" className="sound-play" disabled={!recording} onClick={press}>
                  {player.playing ? "Pause" : "Play"}
                </button>
                <span className="sound-time">
                  {recording ? `${clock(at)} of ${clock(recording.seconds)}` : "Opening…"}
                </span>
                {recording && (
                  <span className="sound-level">
                    Loudness{" "}
                    {recording.lufs === undefined ? "not measured" : formatLufs(recording.lufs)}
                  </span>
                )}
              </div>
              <p role="status">{say}</p>
              {error && <p role="alert">{error}</p>}
            </div>
          )}
        </div>
      </div>
      {name === "Create" && <CreateSide view={view} />}
      {name === "Compare" && take && (
        <aside className="easel-side" aria-label="Compare">
          {takes.length > 1 ? (
            <label className="sound-match">
              <input
                type="checkbox"
                checked={match}
                onChange={(event) => setMatch(event.target.checked)}
              />
              <span>Match loudness</span>
            </label>
          ) : (
            <p className="easel-note">One take so far. Add another to compare them.</p>
          )}
          <MarkTake key={take.id} view={view} take={take} />
        </aside>
      )}
    </>
  );
}

/** The waveform, brighter where it has played. */
function Bars({ peaks, share }: { peaks: readonly number[]; share: number }) {
  return (
    <svg viewBox={`0 0 ${Math.max(peaks.length, 1)} 100`} preserveAspectRatio="none" aria-hidden>
      {peaks.map((peak, at) => (
        <rect
          // biome-ignore lint/suspicious/noArrayIndexKey: peaks are positional
          key={at}
          x={at + 0.15}
          y={50 - Math.max(peak * 50, 0.6)}
          width={0.7}
          height={Math.max(peak * 100, 1.2)}
          opacity={at / peaks.length < share ? 1 : 0.42}
        />
      ))}
    </svg>
  );
}
