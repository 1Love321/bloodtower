"use client";

import type { BattleScene } from "bloodtower-protocols";
import type { ReactNode } from "react";
import { BOSS_COPY } from "./BossPhase.tsx";
import { ScenePainting } from "./ScenePainting.tsx";

/** A foe painting could not be loaded. Logged and toasted on the Story board (decision 0003). */
export const FOE_PAINTING = "foe-painting";

/** Copy table, C4/09 (Loremaster 2026-11-12; rows 23 and 24 filled 2026-11-16). Braces are filled in. */
export const FOE_COPY = {
  foe: (foe: string, left: number) => `Foe: ${foe}. Strength left: ${left}.`,
  /** Row 25 (Loremaster, 2026-12-05; DEC-563), over the bar. Row 26, how it is worked out, is the
   *  iPad's to explain: the TV shows the foe, not the sum (#1190). */
  strength: (left: number) => `Strength left: ${left}.`,
  cursedLine: (hero: string, total: number) => `${hero} is Cursed: 4 of ${total} count.`,
  cursedChip: (total: number) => `4 of ${total}`,
  corruptionMark: (hero: string) => `${hero} has two corruptions. A third ends the game.`,
} as const;

/** The names a line joins: "A", "A and B", "A, B and C". */
export const joinNames = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The foe levels with a packed painting, `foe.level-1` to `foe.level-4` (Q-C4-15, PR #653). */
const PAINTED_LEVELS: readonly number[] = [1, 2, 3, 4];

/** The packed painting file for a foe level, or null for a level with none. */
export const foePaintingFile = (level: number): string | null =>
  PAINTED_LEVELS.includes(level) ? `foe.level-${level}.webp` : null;

/** The pack's own painting of a Tomb's guardian, by quest id (DEC-608). */
const GUARDIAN_PAINTINGS: Record<string, string> = { barrow: "foe.keep-garrison.webp" };

/** The packed painting of The Warden's phase, `foe.warden~phase-1` to `phase-3` (Q-C5-02). */
export const wardenPaintingFile = (phase: number): string => `foe.warden~phase-${phase}.webp`;

/**
 * The painting a battle's foe stands in: the Tower's adversary's own, by phase, at whatever level
 * the difficulty makes him fight (C5/08); a guardian's own; else the one of the level it is.
 */
export const foePainting = (foe: BattleScene["foe"]): { key: string; file: string | null } => {
  if (foe.boss)
    return { key: `warden-phase-${foe.boss.phase}`, file: wardenPaintingFile(foe.boss.phase) };
  const guardian = foe.guardianOf ? GUARDIAN_PAINTINGS[foe.guardianOf] : undefined;
  if (guardian) return { key: `guardian-${foe.guardianOf}`, file: guardian };
  const level = foe.as ?? foe.level;
  return { key: `level-${level}`, file: foePaintingFile(level) };
};

/** Hit points at or under a third: one more hit may drop the hero, so the bar says so. */
const inDanger = (hp: { hp: number; max: number }): boolean => hp.hp > 0 && hp.hp * 3 <= hp.max;

/**
 * UI-026 on the TV (#1190): the foe's painting (the pack's still for its level, Q-C4-15) fills the
 * scene. Over it stand its name and trait chips (DEC-068, DEC-579) with the strength bar (DEC-563),
 * the step's words (`heading`, then `children`), and the party along the foot, each hero with the
 * hit points the game knows (a hero sat out at 0 is dimmed).
 * PT-17: a standing hero one corruption from the loss carries a mark with a text alternative.
 * Q-C4-05: a Cursed hero's row says "4 of N count".
 * The bar shows what a won round just cut, and a lost round marks each hero it hit.
 */
export function FoePanel({
  scene,
  heading,
  children,
}: {
  scene: BattleScene;
  heading?: ReactNode;
  children?: ReactNode;
}) {
  const { foe } = scene;
  const { key, file: painting } = foePainting(foe);
  const beat = scene.beat?.kind === "round-lost" ? scene.beat : null;
  /** The hit this hero took on the lost round now shown, or null: a Sweep strikes several. */
  const hitOn = (heroId: string): number | null =>
    beat?.swept?.find((row) => row.heroId === heroId)?.hit ??
    (beat?.heroId === heroId ? (beat.hit ?? 0) : null);
  // C5/08 mockup "Round result": his foe line stays with the result, which elsewhere replaces it.
  const bossResult =
    Boolean(foe.boss) && (scene.beat?.kind === "round-won" || scene.beat?.kind === "round-lost");
  const percent = (wounds: number): number =>
    foe.start > 0 ? Math.max(0, Math.min(100, (wounds / foe.start) * 100)) : 0;
  const cut = scene.beat?.kind === "round-won" ? (scene.beat.cut ?? 0) : 0;
  return (
    <div
      className="bt-foe-panel"
      data-foe-panel=""
      data-foe-phase={foe.boss?.phase}
      data-foe-cards-left={foe.boss?.cardsLeft}
      data-foe-rends-left={foe.boss?.rendsLeft}
    >
      <figure className="bt-foe-painting" data-foe-painting={key} aria-hidden="true">
        {painting ? <ScenePainting file={painting} code={FOE_PAINTING} /> : null}
      </figure>
      {/* The name and the bar say this on screen; the line is for a screen reader. */}
      {/* @bt-visual-ignore: the round beats and the steps without a heading, named by their variant */}
      {!heading || bossResult ? (
        <p className="bt-visually-hidden" data-foe-caption="">
          {foe.boss ? BOSS_COPY.foe(foe.wounds) : FOE_COPY.foe(foe.name, foe.wounds)}
        </p>
      ) : null}
      <div className="bt-foe-facts">
        <p className="bt-foe-name" data-foe-name="">
          {foe.name}
        </p>
        <div className="bt-foe-traits">
          {foe.traits.map((trait) => (
            <span key={trait} className="bt-chip" data-foe-trait={trait.toLowerCase()}>
              {trait}
            </span>
          ))}
          {/* DEC-688: the adversary's abilities, apart from the two trait chips (C5/08 `chip.ability`). */}
          {(foe.boss?.abilities ?? []).map((ability) => (
            <span
              key={ability}
              className="bt-chip"
              data-foe-ability={ability.toLowerCase().replace(/\s+/g, "-")}
            >
              {ability}
            </span>
          ))}
        </div>
        <div className="bt-foe-strength-row">
          <div className="bt-foe-bar" role="img" aria-label={`Strength left ${foe.wounds}`}>
            {cut > 0 ? (
              <div
                className="bt-foe-bar-cut"
                data-foe-cut={cut}
                style={{ width: `${percent(foe.wounds + cut)}%` }}
              />
            ) : null}
            <div className="bt-foe-bar-fill" style={{ width: `${percent(foe.wounds)}%` }} />
          </div>
          <p className="bt-foe-strength" data-foe-strength-line="" data-foe-strength={foe.wounds}>
            {FOE_COPY.strength(foe.wounds)}
          </p>
        </div>
      </div>
      <div className="bt-foe-words">
        {/* @bt-visual-ignore: a result or a warning, named by the battle's variant */}
        {heading ? (
          <div className="bt-foe-heading" data-foe-heading="">
            {heading}
          </div>
        ) : null}
        {children}
      </div>
      <ul className="bt-list bt-foe-heroes" data-foe-heroes="">
        {scene.heroes.map((hero) => {
          const hit = hitOn(hero.heroId);
          const share = hero.hp.max > 0 ? Math.min(100, (hero.hp.hp / hero.hp.max) * 100) : 0;
          return (
            <li
              key={hero.heroId}
              className="bt-foe-hero"
              data-battle-hero={hero.heroId}
              data-out={hero.out ? "true" : undefined}
              data-danger={!hero.out && inDanger(hero.hp) ? "" : undefined}
              data-hit={hit === null ? undefined : ""}
              data-picked={scene.stage === "actions" && hero.picked ? "true" : undefined}
            >
              <div className="bt-foe-hero-line">
                <span className="bt-row__title">{hero.name}</span>
                <span data-hp={`${hero.hp.hp}/${hero.hp.max}`}>
                  {hero.hp.hp}/{hero.hp.max}
                </span>
              </div>
              <div className="bt-foe-hero-bar" aria-hidden="true">
                <i style={{ width: `${share}%` }} />
              </div>
              {hit === null ? null : (
                <div className="bt-foe-sub" data-hit-chip={hit}>
                  −{hit} hit points
                </div>
              )}
              {hero.marked ? (
                <div
                  className="bt-foe-sub"
                  data-corruption-mark=""
                  role="img"
                  aria-label={FOE_COPY.corruptionMark(hero.name)}
                >
                  {FOE_COPY.corruptionMark(hero.name)}
                </div>
              ) : null}
              {hero.cursed ? (
                <span
                  className="bt-chip"
                  data-cursed-chip={hero.cursed.total}
                  data-cursed-counted={hero.cursed.counted.join(" ")}
                  data-cursed-dimmed={hero.cursed.dimmed.join(" ")}
                >
                  {FOE_COPY.cursedChip(hero.cursed.total)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
