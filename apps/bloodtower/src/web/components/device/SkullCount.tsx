"use client";

import type { SkullCountView } from "bloodtower-protocols";
import { SKULL_COUNT_PROMPT, type SkullCountAct } from "../../lib/skullCount.ts";
import { TowerMark } from "./TowerMark.tsx";

const ANSWERS = [0, 1, 2, 3] as const;

/**
 * Stop for tonight on the iPad (#1223, DEC-1003): how many skulls stand on each building. Every tap
 * goes to the table, so the TV and the other iPads show the same counts. Nothing is saved until the
 * last press, and that one opens only when every building has an answer and the counts can be right.
 */
export function SkullCount({
  count,
  live,
  onAct,
}: {
  count: SkullCountView;
  live: boolean;
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const act = (action: SkullCountAct, args?: Record<string, unknown>) =>
    onAct(SKULL_COUNT_PROMPT, action, args);
  const ready = count.blank === 0 && count.problem === null;
  return (
    <section className="bt-skull-count" data-skull-count={ready ? "ready" : "counting"}>
      <TowerMark />
      <h1 className="bt-title" data-step-instruction="">
        How many skulls are on each building?
      </h1>
      <div className="bt-skull-count-kingdoms">
        {count.kingdoms.map((kingdom) => (
          <fieldset key={kingdom.id} data-count-kingdom={kingdom.id}>
            <legend>{kingdom.label}</legend>
            {kingdom.buildings.map((building) => (
              <div
                key={building.spaceId}
                className="bt-skull-count-row"
                data-count-building={building.spaceId}
              >
                <span>{building.name}</span>
                {building.fallen ? (
                  <span data-count-fallen="">fallen</span>
                ) : (
                  <span className="bt-skull-count-answers">
                    {ANSWERS.map((answer) => (
                      <button
                        key={answer}
                        type="button"
                        className="bt-secondary"
                        data-count-answer={answer}
                        aria-label={`${building.name} in ${kingdom.label}: ${answer}`}
                        aria-pressed={building.skulls === answer}
                        disabled={!live}
                        onClick={() => act("set", { spaceId: building.spaceId, count: answer })}
                      >
                        {answer}
                      </button>
                    ))}
                  </span>
                )}
              </div>
            ))}
          </fieldset>
        ))}
      </div>
      {count.problem ? (
        <p className="bt-skull-count-problem" role="alert" data-count-problem="">
          {count.problem}
        </p>
      ) : null}
      <div className="bt-skull-count-presses">
        <button
          type="button"
          className={ready ? "bt-primary" : "bt-secondary"}
          data-count-done=""
          disabled={!live || !ready}
          onClick={() => act("done")}
        >
          Save and stop
        </button>
        {count.blank > 0 ? (
          <button
            type="button"
            className="bt-primary"
            data-count-rest=""
            disabled={!live}
            onClick={() => act("rest")}
          >
            No skulls on the rest
          </button>
        ) : null}
        <button
          type="button"
          className="bt-secondary"
          data-count-skip=""
          disabled={!live}
          onClick={() => act("skip")}
        >
          Stop without counts
        </button>
        <button
          type="button"
          className="bt-secondary"
          data-count-back=""
          disabled={!live}
          onClick={() => act("close")}
        >
          Back to the game
        </button>
      </div>
    </section>
  );
}
