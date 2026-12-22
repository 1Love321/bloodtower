import type { NightSave } from "bloodtower-protocols";
import type { ReactNode } from "react";

/**
 * The iPad when there is nothing to do on it (#1195, #1189): the landing's painting and a few words,
 * so the iPad and the TV show the same hill before the night, after it, and when the game is lost.
 */
export type StandbyKind = "joining" | "waiting-tv" | "lost" | "farewell";

const COPY: Record<StandbyKind, { kicker: string; title: string; line: string }> = {
  joining: {
    kicker: "Blood Tower",
    title: "Finding the table",
    line: "One moment.",
  },
  "waiting-tv": {
    kicker: "This iPad is ready",
    title: "Waiting for the TV",
    line: "Open the Story board on the TV. The night begins there.",
  },
  lost: {
    kicker: "Hold on",
    title: "Out of reach",
    line: "This iPad lost the server. It keeps looking, and comes back by itself.",
  },
  farewell: {
    kicker: "Done for tonight",
    title: "The night is over",
    line: "To play again, open the Story board on the TV and scan its code.",
  },
};

/** What happened to the game, in words. A save that failed is never called saved (#1189). */
export const nightSaveLine = (save: NightSave | undefined): string | null => {
  if (!save) return null;
  const story = save.story ?? "Your game";
  if (save.status === "saved") {
    return save.day
      ? `${story} is saved on day ${save.day}. Continue it next time.`
      : `${story} is saved. Continue it next time.`;
  }
  if (save.status === "failed") {
    return `The last save of ${save.story ?? "your game"} did not work. Next time it may be further back, or gone.`;
  }
  return "No game is left unfinished.";
};

export function Standby({
  kind,
  save,
  children,
}: {
  kind: StandbyKind;
  save?: NightSave | undefined;
  children?: ReactNode;
}) {
  const copy = COPY[kind];
  const saved = nightSaveLine(save);
  return (
    <div className="bt-standby" data-standby={kind}>
      <div className="bt-standby-art" aria-hidden="true" />
      <div className="bt-standby-words" role={kind === "lost" ? "alert" : "status"}>
        <p className="bt-kicker">{copy.kicker}</p>
        <h1>{copy.title}</h1>
        {/* @bt-visual-ignore: the save line belongs to the farewell only; its words are the state */}
        {saved ? (
          <p className="bt-standby-save" data-night-save={save?.status}>
            {saved}
          </p>
        ) : null}
        <p>{copy.line}</p>
        {children}
      </div>
    </div>
  );
}
