import type { SkullCountView } from "bloodtower-protocols";
import { skullCountLine } from "../../lib/skullCount.ts";

/** Stop for tonight on the TV (#1223): the counts as an iPad enters them. No control. */
export function SkullCountPanel({ count }: { count: SkullCountView }) {
  return (
    <div className="bt-count" data-startup-panel="skull-count">
      <p className="bt-kicker">Stop for tonight</p>
      <h1 className="bt-startup-title bt-title">How many skulls are on each building?</h1>
      <div className="bt-count-kingdoms">
        {count.kingdoms.map((kingdom) => (
          <section key={kingdom.id} data-count-kingdom={kingdom.id}>
            <h2>{kingdom.label}</h2>
            <dl>
              {kingdom.buildings.map((building) => (
                <div
                  key={building.spaceId}
                  data-count-building={building.spaceId}
                  data-count-skulls={building.fallen ? "fallen" : (building.skulls ?? "blank")}
                >
                  <dt>{building.name}</dt>
                  <dd>{building.fallen ? "fallen" : (building.skulls ?? "–")}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p
        className={count.problem ? "bt-startup-cue bt-count-problem" : "bt-startup-cue"}
        data-count-line=""
        role="status"
      >
        {skullCountLine(count)}
      </p>
    </div>
  );
}
