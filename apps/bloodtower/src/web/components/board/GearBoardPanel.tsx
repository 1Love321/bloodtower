"use client";

import type { GearView } from "bloodtower-protocols";
import { JoinQr } from "../../lib/qr.ts";
import { ITEMS_TITLE, PartyItemsPanel } from "./PartyItemsPanel.tsx";

const TITLE: Record<string, string> = {
  "current-party": "Current party",
  "game-board-setup": "Game board setup",
  volume: "Volume",
  "look-up": "Look up",
  "change-who-holds-whom": "Change who holds whom",
  "join-another-ipad": "Join another iPad",
  tower: "Tower",
  split: "Split party",
  items: ITEMS_TITLE,
  "check-the-board": "Check the Board",
};

const count = (value: number | "unavailable"): string => String(value);

/**
 * DEC-978: the table as the game holds it now, in words. Display only; the iPad's Close ends it.
 * A count the game does not hold reads "unavailable", never 0.
 */
function BoardCheckPanel({ check }: { check: NonNullable<GearView["boardCheck"]> }) {
  return (
    <div data-board-check="">
      <h3>Groups</h3>
      <ul data-board-groups="">
        {check.groups.map((group) => (
          <li key={group.id} data-group={group.id} data-in-tower={group.inTower}>
            {group.heroes.map((hero) => hero.name).join(" and ")} · {group.place}
          </li>
        ))}
      </ul>
      <p data-board-warden={check.warden.onBoard ? "on" : "off"}>{check.warden.line}</p>
      <h3>Quests</h3>
      <ul data-board-quests="">
        {check.quests.map((quest) => (
          <li key={`${quest.id}-${quest.status}`} data-quest={quest.id} data-status={quest.status}>
            {quest.name} · {quest.place}
            {quest.kind === "detour" ? " (optional)" : ""}
            {quest.status === "removed" ? " · removed from the Board" : ""}
          </li>
        ))}
      </ul>
      <h3>Skulls</h3>
      <ul data-board-buildings="">
        {check.buildings.map((building) => (
          <li key={building.id} data-building={building.id} data-fallen={building.fallen}>
            {building.name} · {count(building.skulls)}
            {building.fallen ? " · fallen" : ""}
          </li>
        ))}
      </ul>
      <p data-board-reserve={check.reserve}>Skulls in the reserve: {count(check.reserve)}</p>
      <p data-board-inside={check.inside}>Skulls inside the Tower: {count(check.inside)}</p>
    </div>
  );
}

/** Display only. The iPad presses; this panel never has a button. */
export function GearBoardPanel({ gear }: { gear: GearView }) {
  if (!gear.panel) return null;
  const title =
    gear.panel === "split" && gear.partySplit ? "Rejoin party" : (TITLE[gear.panel] ?? gear.panel);
  return (
    <section data-panel={gear.panel} data-piece-checks={gear.pieceChecks} data-volume={gear.volume}>
      <p>Game paused.</p>
      <h2>{title}</h2>
      {gear.panel === "tower" ? (
        <p data-tower-state={gear.towerConnected ? "in-play" : "without"}>
          {gear.towerConnected ? "tower: in play" : "without the tower"}
        </p>
      ) : null}
      {gear.picked ? <p data-picked={gear.picked}>{gear.picked}</p> : null}
      {gear.panel === "current-party" ? (
        <ul data-party>
          {gear.party.map((hero) => (
            <li key={hero.id} data-hero={hero.id} data-holder={hero.holder ?? ""}>
              <span data-name>{hero.name}</span>
              <span data-hp>HP {hero.hp}</span>
              <span data-gold>Gold {hero.gold}</span>
              <span data-items>Items {hero.items}</span>
              {(hero.storyItems ?? []).length > 0 ? (
                <span data-story-items>
                  {(hero.storyItems ?? []).map((item) => item.name).join(", ")}
                </span>
              ) : null}
              <span data-corruptions>Corruptions {hero.corruptions}</span>
              <span data-holder-name>Holder {hero.holder ?? "nobody"}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {gear.panel === "items" ? <PartyItemsPanel party={gear.party} /> : null}
      {gear.panel === "check-the-board" && gear.boardCheck ? (
        <BoardCheckPanel check={gear.boardCheck} />
      ) : null}
      {gear.panel === "game-board-setup" ? (
        <ol data-setup-steps>
          {gear.setupSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {gear.panel === "game-board-setup" && gear.fixPosition ? (
        <p data-copy="fix-position-help">
          Use this if a piece was moved by mistake. Pick whose group it is and where it really
          stands. It costs no moves and nothing starts.
        </p>
      ) : null}
      {gear.panel === "volume" ? <p>How loud should the tower be? Press one to hear it.</p> : null}
      {gear.panel === "look-up" ? (
        gear.card && gear.cardPage ? (
          // A Rules page (CU/09): the title and its words. Display only, no button (DEC-278).
          <div data-card={gear.card}>
            <h3>{gear.cardTitle}</h3>
            <p data-card-page>{gear.cardPage}</p>
          </div>
        ) : (
          <ul data-cards>
            {gear.cards.map((card) => (
              <li key={card.id}>{card.title}</li>
            ))}
          </ul>
        )
      ) : null}
      {gear.panel === "change-who-holds-whom" ? (
        <ul>
          {gear.party.map((hero) => (
            <li key={hero.id} data-hero={hero.id} data-holder={hero.holder ?? ""}>
              {hero.name} · {hero.holder ?? "nobody"}
            </li>
          ))}
        </ul>
      ) : null}
      {gear.panel === "split" ? (
        // The queue in pick order (Q4.2); it applies at the next day start, before the moves are set.
        <ol data-regroup-queue="">
          {(gear.regroup?.queue ?? []).map((row) => (
            <li key={`${row.kind}-${row.heroId}`} data-queued={row.kind} data-hero={row.heroId}>
              {row.kind === "split" ? `Split ${row.name} off` : `Rejoin ${row.name}`}
            </li>
          ))}
        </ol>
      ) : null}
      {gear.panel === "join-another-ipad" && gear.joinUrl ? (
        <div data-qr>
          <JoinQr url={gear.joinUrl} />
          <p data-join-url>{gear.joinUrl}</p>
        </div>
      ) : null}
    </section>
  );
}
