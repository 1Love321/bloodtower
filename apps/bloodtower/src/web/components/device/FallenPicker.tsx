"use client";

import type { DeviceView } from "bloodtower-protocols";
import { useState } from "react";
import { FightHeading } from "./TowerMark.tsx";

export type FallenPick = NonNullable<NonNullable<DeviceView["table"]>["fallenPick"]>;

/**
 * "A building fell" on the iPad (DEC-1003): a kingdom, then one of its buildings, then the press
 * that says so. Both picks stay on this iPad; nothing is sent until the last press, because it
 * closes the building for the game. A building that has already fallen is greyed.
 */
export function FallenPicker({
  pick,
  live,
  onAct,
  onClose,
}: {
  pick: FallenPick;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
  onClose: () => void;
}) {
  const [kingdomId, setKingdomId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const kingdom = pick.kingdoms.find((row) => row.id === kingdomId) ?? null;
  // A building another iPad reported since it was tapped is no longer a choice.
  const target = kingdom?.buildings.find((row) => row.promptId && row.promptId === chosen) ?? null;
  return (
    <section className="bt-skull-picker" data-fallen-pick={kingdom ? "building" : "kingdom"}>
      <FightHeading label="Fallen building">
        <h1 className="bt-title" data-fight-title="" data-fallen-title="">
          {kingdom ? "Which building fell?" : "Which kingdom is it in?"}
        </h1>
      </FightHeading>
      <div className="flex w-full flex-col gap-3">
        {kingdom
          ? kingdom.buildings.map((building) => (
              <button
                key={building.name}
                type="button"
                className="bt-secondary"
                data-fallen-building={building.name}
                aria-pressed={target !== null && building.promptId === target.promptId}
                disabled={!live || building.promptId === null}
                onClick={() => setChosen(building.promptId)}
              >
                {building.name}
              </button>
            ))
          : pick.kingdoms.map((row) => (
              <button
                key={row.id}
                type="button"
                className="bt-secondary"
                data-fallen-kingdom={row.id}
                disabled={!live || row.buildings.every((building) => building.promptId === null)}
                onClick={() => setKingdomId(row.id)}
              >
                {row.label}
              </button>
            ))}
      </div>
      <div className="flex w-full flex-col gap-3">
        {kingdom ? (
          <button
            type="button"
            className="bt-primary"
            data-prompt-id={target?.promptId ?? undefined}
            data-action-id="record"
            data-fallen-confirm=""
            disabled={!live || target === null}
            onClick={() => {
              if (!target?.promptId) return;
              onAct(target.promptId, "record");
              onClose();
            }}
          >
            {target ? `${target.name} fell` : "Choose a building"}
          </button>
        ) : null}
        <button
          type="button"
          className="bt-secondary"
          data-fallen-back=""
          onClick={() => {
            if (!kingdom) return onClose();
            setKingdomId(null);
            setChosen(null);
          }}
        >
          Back
        </button>
      </div>
    </section>
  );
}
