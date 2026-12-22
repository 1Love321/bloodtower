import type { BattleScene } from "bloodtower-protocols";

type Attack = NonNullable<BattleScene["attack"]>;

/**
 * DEC-979: the face-up attack in plain words, before anyone picks: who is at risk, or what the foe
 * stands to gain. No numbers. `Guard` always turns the hit on the guard, so only Sweep says it.
 */
export const attackWords = (
  attack: Attack,
  boss: boolean,
): { name: string; consequence: string } => {
  const foe = boss ? "the Warden" : "the foe";
  // A trait card is named for its trait, and the placeholder deck numbers its Strikes.
  const plain = attack.name.replace(/\s+\d+$/, "");
  const ofTrait =
    attack.kind === "trait" || (attack.kind === "claw" && !/^(claw|strike|card)$/i.test(plain));
  const name = ofTrait ? `${plain} strike` : plain;
  return { name, consequence: `If you lose, ${lost(attack, ofTrait, foe)}` };
};

const lost = (attack: Attack, ofTrait: boolean, foe: string): string => {
  switch (attack.kind) {
    case "sweep":
      return "everyone still standing takes a hit unless someone guards.";
    case "rend":
      return "one hero takes a heavy hit.";
    case "falter":
      return "nobody takes a hit.";
    case "howl":
      return attack.regrows
        ? `${foe} can recover strength. Nobody takes a hit.`
        : `${foe} only wins back what you cut this round. Nobody takes a hit.`;
    default:
      if (attack.consequence === "gold") return "one hero takes a hit and the party loses gold.";
      if (attack.consequence) return "one hero takes a hit and a skull falls.";
      return ofTrait ? "one hero takes a harder hit." : "one hero takes a hit.";
  }
};

/** #1192: what the way into the room did before the first round, or null. */
export const firstStrikeWords = (scene: BattleScene): string | null => {
  const strike = scene.firstStrike;
  if (!strike) return null;
  if (strike.by === "party") return `You strike first and cut ${strike.cut} from its strength.`;
  const name = (heroId: string) => scene.heroes.find((row) => row.heroId === heroId)?.name ?? "";
  if (strike.hits.length === 0) return "You go in on guard. It moves first, and touches nobody.";
  return `You go in on guard. It moves first: ${strike.hits
    .map((row) => `${name(row.heroId)} loses ${row.hit}`)
    .join(", ")}.`;
};
