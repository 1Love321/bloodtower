import type { BoardView } from "bloodtower-protocols";
import { useState } from "react";
import { leadDistance, signOnTheRoad } from "../../lib/questLeads.ts";
import {
  followedGroup,
  movesText,
  storyPainting,
  terrainOf,
  travelPainting,
} from "../../lib/travelScene.ts";
import { joinNames } from "./FoePanel.tsx";
import { ScenePainting } from "./ScenePainting.tsx";

type Table = NonNullable<BoardView["table"]>;

/** A place's painting could not be loaded. Logged and toasted on the Story board (decision 0003). */
export const TRAVEL_PAINTING = "travel-painting";

/** The hour a day phase plays in, for the light on the painting. */
const LIGHT: Partial<Record<NonNullable<Table["phase"]>, string>> = {
  roll: "dawn",
  skull: "dusk",
  "skull-sim": "dusk",
  effects: "night",
};

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The road on the TV (#1187): the country the acting party stands in fills the frame, and while a
 * party travels a plate names the place and counts the moves left. Without the plate it is the
 * backdrop of the day's panels and of an event. On a first arrival the story's own picture of the
 * place wins over the place's (#1260). Display only.
 */
export function TravelScene({
  table,
  stage,
  plate,
  waiting,
}: {
  table: Table;
  /** The beat on stage, for the story's picture of a first arrival. */
  stage: BoardView["stage"];
  plate: boolean;
  /** Say who the table waits for: on the plate, or along the foot under a day panel. */
  waiting: boolean;
}) {
  const [lost, setLost] = useState<readonly string[]>([]);
  const group = followedGroup(table);
  if (!group) {
    return waiting && table.waitingFor ? (
      <div className="bt-travel">
        <div className="bt-travel-foot">
          <WaitingLine text={table.waitingFor} />
        </div>
      </div>
    ) : null;
  }
  const story = storyPainting(stage, group);
  const own = story !== null && !lost.includes(story.file);
  const { file, grade } = own ? story : travelPainting(group, table.leads);
  const terrain = terrainOf(group.spaceId);
  const light = table.phase ? LIGHT[table.phase] : undefined;
  const moves = movesText(table.movesLeft);
  const names = joinNames(group.heroes?.map((hero) => hero.heroName) ?? [group.heroName]);
  const sign = plate ? signOnTheRoad(table.leads) : null;
  const where = [
    group.kingdomLabel,
    ...(group.building
      ? [`${group.fallen ? "Fallen " : ""}${group.building}`]
      : terrain
        ? [terrain]
        : []),
  ].map(capital);
  const leads = plate ? (table.leads ?? []).slice(0, 3) : [];
  const foes = plate ? (table.standingFoes ?? []) : [];
  return (
    <div
      className="bt-travel"
      data-travel={group.spaceId}
      data-terrain={terrain ?? "unavailable"}
      data-light={light}
      data-plate={plate ? "" : undefined}
      data-story-painting={own ? "" : undefined}
    >
      <ScenePainting
        file={file}
        code={TRAVEL_PAINTING}
        grade={grade}
        onLost={own ? (failed) => setLost((now) => [...now, failed]) : undefined}
      />
      {/* @bt-visual-ignore: the quests on the Board are optional copy on the travelling look */}
      {leads.length + foes.length > 0 ? (
        <ul className="bt-list bt-travel-leads" data-travel-leads="" aria-label="On the Board">
          {leads.map((lead) => (
            <li
              key={lead.questId}
              data-lead={lead.questId}
              data-lead-spaces={lead.spaces ?? "unavailable"}
              data-lead-here={lead.spaces === 0 ? "" : undefined}
            >
              <b>{lead.name}</b>
              <span>
                {lead.spaceName}, {lead.kingdomLabel} · {leadDistance(lead.spaces)}
              </span>
            </li>
          ))}
          {foes.map((foe) => (
            <li key={`${foe.foeId}-${foe.spaceId}-${foe.level}`} data-road-foe={foe.foeId}>
              <span>
                <b>{foe.name}</b> · level {foe.level} · {foe.spaceName}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {plate ? (
        <div className="bt-travel-plate" data-travel-plate="">
          <div className="bt-travel-where">
            <p className="bt-travel-kicker" data-travel-kingdom="">
              {where.join(" · ")}
            </p>
            <p className="bt-travel-name" data-travel-place="">
              {group.spaceName}
            </p>
            {/* @bt-visual-ignore: a quest's sign is optional copy on the plate */}
            {sign ? (
              <p className="bt-travel-sign" data-travel-sign={sign.at} data-sign-of={sign.questId}>
                {sign.text}
              </p>
            ) : null}
            {table.waitingFor ? (
              <WaitingLine text={table.waitingFor} />
            ) : (
              <p data-travel-party="">{names}</p>
            )}
          </div>
          <p className="bt-travel-moves" data-travel-moves={table.movesLeft ?? "unavailable"}>
            <b aria-hidden={table.movesLeft == null ? "true" : undefined}>{moves.count}</b>{" "}
            <span>{moves.words}</span>
          </p>
        </div>
      ) : waiting && table.waitingFor ? (
        <div className="bt-travel-foot">
          <WaitingLine text={table.waitingFor} />
        </div>
      ) : null}
    </div>
  );
}

function WaitingLine({ text }: { text: string }) {
  return (
    <div data-play-waiting="">
      <p className="bt-waiting-pulse" data-waiting="" role="status">
        {text}
      </p>
    </div>
  );
}
