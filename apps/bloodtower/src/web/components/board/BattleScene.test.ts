import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type BoardView,
  battleSceneSchema,
  type LogPayload,
  PAGE_LOG_CODE,
  type BattleScene as Scene,
} from "bloodtower-protocols";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { pushErrorToast } from "../../lib/errorToasts.ts";
import { setPageLogSocket } from "../../lib/pageLog.ts";
import { BattleScene, beatLine } from "./BattleScene.tsx";
import { CoreStoryBoard } from "./CoreStoryBoard.tsx";
import { FOE_PAINTING, FoePanel, foePaintingFile } from "./FoePanel.tsx";
import { FALLBACK_PAINTING, failPainting, paintingSrc, ScenePainting } from "./ScenePainting.tsx";
import { StoryToasts } from "./StoryToasts.tsx";

/** C4/09: the battle on the Story board, drawn from the structured scene the host sends. */

const hero = (id: string, name: string, over: Partial<Scene["heroes"][number]> = {}) => ({
  heroId: id,
  name,
  hp: { hp: 10, max: 10 },
  out: false,
  corruptions: 0,
  picked: false,
  pickLabel: null,
  canGuard: false,
  spells: [],
  cursed: null,
  marked: false,
  ...over,
});

const scene = (over: Partial<Scene> = {}): Scene =>
  battleSceneSchema.parse({
    battleId: "hero-a-day-1",
    groupId: "hero-a",
    stage: "choice",
    round: 0,
    canRetreat: true,
    guard: null,
    foe: {
      id: "foe-level-2",
      name: "Moor Raiders",
      level: 2,
      wounds: 8,
      start: 8,
      traits: ["Undead", "Melee"],
    },
    heroes: [hero("hero-a", "Hero A"), hero("hero-b", "Hero B")],
    waiting: [],
    choice: null,
    warn: [],
    pickFor: [],
    beat: null,
    horn: true,
    lastRound: null,
    end: null,
    ...over,
  });

const html = (s: Scene) => renderToStaticMarkup(createElement(BattleScene, { scene: s }));
/** The page's words: tags dropped with no space left, so a number inside a span reads in its line. */
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

describe("C4/09 EV-01, EV-12 the foe panel", () => {
  it("shows the painting, name, two trait chips, the strength bar and every present hero", () => {
    const markup = html(scene());
    expect(markup).toContain('data-foe-painting="level-2"');
    expect(markup).toMatch(/<img src="[^"]*\/packs\/test\/assets\/foe\.level-2\.webp" alt=""/);
    expect(markup).not.toContain("data-placeholder");
    expect(markup).toContain('data-foe-name=""');
    expect(markup.match(/data-foe-trait=/g)).toHaveLength(2);
    expect(markup).toMatch(/data-foe-trait="undead"[^>]*>Undead</);
    expect(markup).toMatch(/data-foe-trait="melee"[^>]*>Melee</);
    expect(markup).toContain('data-foe-strength="8"');
    expect(markup).toContain('data-battle-hero="hero-a"');
    expect(markup).toContain('data-battle-hero="hero-b"');
    expect(text(markup)).toContain("Foe: Moor Raiders. Strength left: 8.");
  });
});

describe("C4/09 EV-03 a Cursed hero's panel", () => {
  it('says "4 of 6 count" and carries the chip', () => {
    const cursed = { total: 6, limit: 4, counted: ["adv-1", "adv-2"], dimmed: ["adv-5"] };
    const markup = html(scene({ heroes: [hero("hero-a", "Hero A", { cursed })] }));
    expect(text(markup)).toContain("Hero A is Cursed: 4 of 6 count.");
    expect(markup).toContain('data-cursed-chip="6"');
    expect(markup).toContain('data-cursed-dimmed="adv-5"');
  });
  it("a hero who is not Cursed has no such line", () => {
    expect(html(scene())).not.toContain("Cursed");
  });
});

describe("C4/09 EV-05, EV-13 the round result lines", () => {
  const won = scene({
    stage: "beat",
    round: 1,
    heroes: [hero("hero-a", "Hero A")],
    beat: {
      kind: "round-won",
      round: 1,
      heroId: "hero-a",
      cut: 2,
      hit: null,
      holdMs: 4000,
      lineId: null,
      waitsForPick: false,
    },
  });
  const lost = scene({
    stage: "beat",
    round: 2,
    heroes: [hero("hero-a", "Hero A", { hp: { hp: 8, max: 10 } })],
    beat: {
      kind: "round-lost",
      round: 2,
      heroId: "hero-a",
      cut: null,
      hit: 2,
      holdMs: 4000,
      lineId: null,
      waitsForPick: false,
    },
  });
  it("a won round reads exactly `Round 1: {hero} struck for 2.`", () => {
    expect(text(html(won))).toContain("Round 1: Hero A struck for 2.");
  });
  it("a lost round names the hit hero, shows −2 hit points beside them and their HP", () => {
    const markup = html(lost);
    expect(text(markup)).toContain("Round 2: the foe hit Hero A.");
    expect(markup).toContain('data-hit-chip="2"');
    expect(text(markup)).toContain("−2 hit points");
    expect(markup).toContain('data-hp="8/10"');
  });
  it("a Falter round (nobody struck) never prints `the foe hit .` with no hero", () => {
    const faltered = scene({
      stage: "beat",
      round: 1,
      heroes: [hero("hero-a", "Hero A")],
      beat: {
        kind: "round-lost",
        round: 1,
        heroId: null,
        cut: null,
        hit: 0,
        holdMs: 4000,
        lineId: null,
        waitsForPick: false,
      },
    });
    expect(beatLine(faltered)).toBe("Round 1: the foe faltered.");
    expect(text(html(faltered))).not.toContain("the foe hit");
  });
  it("has no Next button on any beat and says it moves on by itself (EV-10)", () => {
    for (const beat of [won, lost]) {
      const markup = html(beat);
      expect(markup).not.toMatch(/<button/);
      expect(text(markup)).toContain("Moves on by itself.");
    }
  });
  it("heads the words with the result over the party, and keeps the strength readable", () => {
    for (const beat of [won, lost]) {
      const markup = html(beat);
      expect(markup).toMatch(
        /data-foe-heading=""[\s\S]*data-battle-result=""[\s\S]*data-foe-heroes/,
      );
      expect(markup).not.toContain("data-foe-caption");
      expect(markup).toContain('data-foe-strength="8"');
    }
  });
  it("keeps the whole party in view on a result, and marks only the hero the foe hit (#1190)", () => {
    expect(html(won)).toContain('data-battle-hero="hero-a"');
    expect(html(won)).not.toContain("data-hit");
    expect(html(lost)).toMatch(
      /data-battle-hero="hero-a" data-hit=""[\s\S]*bt-row__title">Hero A<[\s\S]*data-hit-chip="2"/,
    );
  });
  it("shows what a won round cut at the end of the bar, and nothing on a lost one (#1190)", () => {
    expect(html(won)).toContain('data-foe-cut="2"');
    expect(html(lost)).not.toContain("data-foe-cut");
  });
  it("marks a hero in danger at a third of their hit points, never one who is out (#1190)", () => {
    const at = (hp: number, out = false) =>
      html(scene({ heroes: [hero("hero-a", "Hero A", { hp: { hp, max: 12 }, out })] }));
    expect(at(5)).not.toContain("data-danger");
    expect(at(4)).toContain("data-danger");
    expect(at(0, true)).not.toContain("data-danger");
  });
  it("shows the foe, not the sum behind its strength (#1190)", () => {
    expect(text(html(scene()))).not.toContain("per level");
  });
  it.each([2, 0])("a Howl round reads the round and the %i regrown, with no hit (#905)", (n) => {
    const markup = html(
      scene({
        stage: "beat",
        round: 3,
        beat: {
          kind: "round-lost",
          round: 3,
          heroId: null,
          cut: null,
          hit: null,
          regrown: n,
          holdMs: 4000,
          lineId: null,
          waitsForPick: false,
        },
      }),
    );
    expect(markup).toMatch(
      new RegExp(`data-battle-result=""[^>]*>Round 3: the foe regrows ${n}\\.<`),
    );
    expect(markup).not.toContain("data-hit-chip");
  });
  it("victory reads `The foe falls. Victory.`", () => {
    const markup = html(
      scene({
        stage: "beat",
        beat: {
          kind: "victory",
          round: 1,
          heroId: null,
          cut: null,
          hit: null,
          holdMs: 4000,
          lineId: null,
          waitsForPick: false,
        },
      }),
    );
    expect(text(markup)).toContain("The foe falls. Victory.");
  });
});

describe("C4/09 EV-17 to EV-20, EV-25 the near-defeat warning (PT-17)", () => {
  const marked = (id: string, name: string) => hero(id, name, { corruptions: 2, marked: true });
  it("Fight or Retreat? keeps its line and adds the warning naming the marked hero only", () => {
    const markup = html(
      scene({
        heroes: [marked("hero-a", "Hero A"), hero("hero-b", "Hero B", { corruptions: 1 })],
        warn: ["hero-a"],
      }),
    );
    expect(text(markup)).toContain("Fight or Retreat?");
    expect(markup.match(/data-corruption-warning/g)).toHaveLength(1);
    expect(text(markup)).toContain("Hero A: two corruptions. A third ends the game.");
    expect(markup.match(/data-corruption-mark/g)).toHaveLength(1);
    expect(markup).toMatch(/data-battle-hero="hero-a"[\s\S]*data-corruption-mark/);
    expect(markup).toContain('aria-label="Hero A has two corruptions. A third ends the game."');
  });
  it("heads the words with Fight or Retreat? and the warning, and marks the hero with a line under the name", () => {
    const markup = html(scene({ heroes: [marked("hero-a", "Hero A")], warn: ["hero-a"] }));
    expect(markup).toMatch(
      /data-foe-heading=""[\s\S]*data-battle-prompt[\s\S]*data-corruption-warning[\s\S]*data-foe-heroes/,
    );
    expect(markup).not.toContain("data-foe-caption");
    expect(markup).toMatch(
      /class="bt-foe-sub" data-corruption-mark=""[^>]*>Hero A has two corruptions\. A third ends the game\.</,
    );
  });
  it("names every marked hero in one line, one element", () => {
    const markup = html(
      scene({
        heroes: [marked("hero-a", "Hero A"), marked("hero-b", "Hero B"), hero("hero-c", "Hero C")],
        warn: ["hero-a", "hero-b"],
      }),
    );
    expect(markup.match(/data-corruption-warning/g)).toHaveLength(1);
    expect(text(markup)).toContain("Hero A and Hero B: two corruptions. A third ends the game.");
    expect(text(markup)).not.toContain("Hero C:");
  });
  it("no warning without a marked hero, and none for a hero sat out at 0 HP", () => {
    expect(html(scene())).not.toContain("data-corruption-warning");
    const out = hero("hero-a", "Hero A", { corruptions: 2, out: true, hp: { hp: 0, max: 10 } });
    const markup = html(scene({ heroes: [out, hero("hero-b", "Hero B")], warn: [] }));
    expect(markup).not.toContain("data-corruption-warning");
    expect(markup).not.toContain("data-corruption-mark");
  });
  it("the warning shows at Fight or Retreat only, not while picks wait", () => {
    const markup = html(
      scene({
        stage: "actions",
        round: 1,
        heroes: [marked("hero-a", "Hero A")],
        warn: ["hero-a"],
        waiting: ["hero-a"],
      }),
    );
    expect(markup).not.toContain("data-corruption-warning");
    expect(text(markup)).toContain("Waiting on: Hero A.");
  });
});

describe("C4/10 DEC-928 a solo hero's Pick for shows on the Story board", () => {
  const offer = (shownTo: string[]) => ({
    heroId: "hero-a",
    name: "Hero A",
    promptId: "battle-pickfor--hero-a--r1",
    shownTo,
  });
  const solo = (shownTo: string[]) =>
    scene({
      stage: "actions",
      round: 1,
      heroes: [hero("hero-a", "Hero A")],
      waiting: ["hero-a"],
      pickFor: [offer(shownTo)],
    });
  // Bob, 2026-11-29 (#670): the board is never input, so it names the hero and offers nothing.
  it("reads `Waiting on {hero}` once, and offers nothing, when no iPad can show it", () => {
    const markup = html(solo([]));
    expect(markup).toContain('data-board-pick-for=""');
    expect(text(markup)).toContain("Waiting on Hero A");
    expect(text(markup).split("Waiting on")).toHaveLength(2);
    expect(text(markup)).not.toContain("Pick for");
    expect(text(markup)).not.toContain("Guard, or a normal attack");
  });
  it("keeps the waiting line for a hero another iPad can still be waited on for", () => {
    const markup = html(
      scene({
        stage: "actions",
        round: 1,
        heroes: [hero("hero-a", "Hero A"), hero("hero-b", "Hero B")],
        waiting: ["hero-a", "hero-b"],
        pickFor: [offer([])],
      }),
    );
    expect(text(markup)).toContain("Waiting on: Hero B.");
    expect(text(markup)).toContain("Waiting on Hero A");
  });
  it("draws nothing extra when another iPad shows it", () => {
    expect(html(solo(["hero-b"]))).not.toContain("data-board-pick-for");
  });
});

describe("C4/10 the board ticks each hero who has picked (Q-C4-16)", () => {
  it("names who is waited on and who has picked", () => {
    const markup = html(
      scene({
        stage: "actions",
        round: 1,
        heroes: [
          hero("hero-a", "Hero A", { picked: true, pickLabel: "Attack" }),
          hero("hero-b", "Hero B"),
        ],
        waiting: ["hero-b"],
      }),
    );
    expect(text(markup)).toContain("Waiting on: Hero B.");
    expect(text(markup)).toContain("Hero A has picked.");
    expect(markup).toMatch(/data-battle-hero="hero-a"[^>]*data-picked="true"/);
  });
});

describe("C4/11 the fall result's cost and the heroes' gold (DEC-177)", () => {
  const fall = (lost: number, gold: number) =>
    scene({
      stage: "beat",
      round: 1,
      heroes: [hero("hero-a", "Hero A")],
      beat: {
        kind: "fall",
        round: 1,
        heroId: null,
        cut: null,
        hit: null,
        holdMs: 4000,
        lineId: null,
        waitsForPick: false,
      },
      end: {
        kind: "fallen",
        gold: 0,
        card: null,
        takenBy: null,
        give: [],
        lost,
        lastHit: null,
        moveSpent: false,
        fallen: ["hero-a"],
        foeLevel: null,
        purse: [{ heroId: "hero-a", gold }],
      },
    });
  it("a fall that costs 0 gold reads `nothing`, never `0 gold`", () => {
    const words = text(html(fall(0, 3)));
    expect(words).toContain("Hero A fell. It cost nothing.");
    expect(words).not.toContain("It cost 0 gold");
  });
  it("a fall that costs gold names the amount", () => {
    expect(text(html(fall(5, 3)))).toContain("Hero A fell. It cost 5 gold.");
  });
  it("a hero's row reads the gold they have left", () => {
    expect(html(fall(5, 22))).toMatch(/data-hero-gold="hero-a"[\s\S]*<span>22 gold left<\/span>/);
  });
});

describe("Q-C4-15 the foe painting is the pack's still for the foe's level", () => {
  it("levels 1 to 4 name a file the test pack holds; another level has none", () => {
    const assets = join(import.meta.dirname, "../../../../../../packs/fixture/story/assets");
    for (const level of [1, 2, 3, 4]) {
      const file = foePaintingFile(level);
      expect(file).toBe(`foe.level-${level}.webp`);
      expect(existsSync(join(assets, file ?? "")), file ?? "").toBe(true);
    }
    expect(foePaintingFile(5)).toBeNull();
  });
});

/** C5/08 (Q-C5-02): The Warden has one painting per phase, at whatever level he fights. */
describe("C5/08 EV-01 The Warden's painting is the one of his phase", () => {
  const warden = (level: number, phase: number) =>
    scene({
      foe: {
        id: "warden",
        name: "The Warden",
        level,
        wounds: 20,
        start: 20,
        traits: ["Melee", "Humanoid"],
        boss: { phase, cardsLeft: 8, rendsLeft: 2, abilities: ["Crushing blow", "Ward"] },
      },
    });
  it("shows foe.warden~phase-N at the levels 4, 5 and 6 (easy, normal, hard)", () => {
    for (const level of [4, 5, 6]) {
      for (const phase of [1, 2, 3]) {
        const markup = html(warden(level, phase));
        expect(markup, `level ${level} phase ${phase}`).toContain(
          `data-foe-painting="warden-phase-${phase}"`,
        );
        expect(markup).toMatch(
          new RegExp(`<img src="[^"]*/assets/foe\\.warden~phase-${phase}\\.webp" alt=""`),
        );
      }
    }
  });
  it("names the Warden's two abilities as chips apart from the two trait chips (DEC-688)", () => {
    const markup = html(warden(5, 1));
    expect(markup.match(/data-foe-trait=/g)).toHaveLength(2);
    expect(markup).toMatch(/data-foe-ability="crushing-blow"[^>]*>Crushing blow</);
    expect(markup).toMatch(/data-foe-ability="ward"[^>]*>Ward</);
  });
  it("an ordinary foe has no ability chip", () => {
    expect(html(scene())).not.toContain("data-foe-ability");
  });
  const beatOf = (kind: NonNullable<Scene["beat"]>["kind"], extra = {}) => ({
    kind,
    round: 1,
    heroId: null,
    cut: null,
    hit: null,
    holdMs: 4000,
    lineId: null,
    waitsForPick: false,
    ...extra,
  });
  it("heads the opening with the locked board.foe line, not `Foe:` (screen-spec)", () => {
    expect(text(html(warden(5, 1)))).toContain("The Warden. Strength left: 20.");
    expect(text(html(warden(5, 1)))).not.toContain("Foe:");
  });
  it("speaks his opening line at the first Fight or Retreat, and not in a later round", () => {
    const opening =
      'The Warden waits at the top, in what is left of his armour. "I kept it forty years," he says. "Then it spoke."';
    // The engine counts a round when it is fought, so the arrival is round 0.
    const first = { ...warden(5, 1), stage: "choice" as const, round: 0, beat: null };
    expect(text(html(first)).replaceAll("&quot;", '"')).toContain(opening);
    expect(html({ ...first, round: 1 })).not.toContain("data-boss-opening");
    expect(html(scene({ stage: "choice", round: 0 }))).not.toContain("data-boss-opening");
  });
  it("with no Retreat there is no choice step, so the first picks carry the opening (EV-22)", () => {
    const picks = { ...warden(5, 1), stage: "actions" as const, round: 1, canRetreat: false };
    expect(html(picks)).toContain("data-boss-opening");
    expect(html({ ...picks, round: 2 })).not.toContain("data-boss-opening");
    expect(html({ ...picks, canRetreat: true })).not.toContain("data-boss-opening");
  });
  it("keeps his foe line above a round result, as the mockup's round result tab draws it", () => {
    for (const kind of ["round-won", "round-lost"] as const) {
      const markup = html({ ...warden(5, 1), stage: "beat", beat: beatOf(kind, { cut: 4 }) });
      expect(markup, kind).toMatch(
        /data-foe-caption=""[^>]*>The Warden\. Strength left: 20\.<[\s\S]*data-battle-result=""/,
      );
    }
    // A phase change and an ordinary foe's result still stand in the foe line's place.
    const phased = { ...warden(5, 2), stage: "beat" as const, beat: beatOf("boss-phase") };
    expect(html(phased)).not.toContain("data-foe-caption");
    const ordinary = scene({ stage: "beat", beat: beatOf("round-won", { cut: 4 }) });
    expect(html(ordinary)).not.toContain("data-foe-caption");
  });
  it("EV-01, EV-08: a phase beat reads `The Warden changes.`, with no button and the tick", () => {
    const markup = html({
      ...warden(5, 2),
      stage: "beat",
      beat: beatOf("boss-phase", { phase: 2, show: "board" }),
    });
    expect(markup).toMatch(
      /data-foe-heading=""[\s\S]*data-battle-result=""[^>]*>The Warden changes\./,
    );
    expect(markup).not.toMatch(/<button/);
    expect(text(markup)).toContain("Moves on by itself.");
    expect(markup).toContain('data-foe-painting="warden-phase-2"');
  });
  it("EV-11: the victory beat reads `The Warden falls.`, an ordinary foe's `The foe falls. Victory.`", () => {
    const falls = html({ ...warden(5, 3), stage: "beat", beat: beatOf("victory") });
    expect(text(falls)).toContain("The Warden falls.");
    expect(text(falls)).not.toContain("The foe falls.");
    const plain = html(scene({ stage: "beat", beat: beatOf("victory") }));
    expect(text(plain)).toContain("The foe falls. Victory.");
  });
  it("EV-02, Q-C5-08: with no tower the board shakes and plays the sound; with a tower it does neither", () => {
    const phaseOn = (show: "tower" | "board") =>
      html({ ...warden(5, 2), stage: "beat", beat: beatOf("boss-phase", { phase: 2, show }) });
    expect(phaseOn("board")).toContain("data-boss-shake");
    expect(phaseOn("tower")).not.toContain("data-boss-shake");
    // Only the Warden's scene has the sound element, whatever beat it is on.
    expect(phaseOn("board")).toMatch(/<audio[^>]*data-boss-cue=/);
    expect(html(warden(5, 1))).not.toContain("data-boss-shake");
    expect(html(scene())).not.toContain("data-boss-cue");
  });
  it("#463: the phase sound is the story pack's snd.warden-phase, not the horn", () => {
    const markup = html({
      ...warden(5, 2),
      stage: "beat",
      beat: beatOf("boss-phase", { phase: 2, show: "board" }),
    });
    expect(markup).toMatch(
      /<audio[^>]*data-boss-cue="snd\.warden-phase"[^>]*src="[^"]*\/packs\/test\/by-id\/snd\.warden-phase"/,
    );
    expect(markup).not.toContain("snd.battle_start");
    const assets = join(import.meta.dirname, "../../../../../../packs/fixture/story/assets");
    expect(existsSync(join(assets, "snd.warden-phase.m4a"))).toBe(true);
  });
  it("#463 EV-09, EV-11: a beat with a packed line plays it; one with a test seed's line does not", () => {
    const voiced = (kind: "boss-phase" | "victory", lineId: string, clip: boolean) =>
      html({
        ...warden(5, 2),
        stage: "beat",
        beat: beatOf(kind, { phase: 2, show: "board", lineId, ...(clip ? { clip: true } : {}) }),
      });
    expect(voiced("boss-phase", "board.phase~vo-01", true)).toMatch(
      /<audio[^>]*data-outcome-audio="board\.phase~vo-01"[^>]*src="[^"]*\/packs\/test\/by-id\/board\.phase~vo-01"/,
    );
    expect(voiced("victory", "board.falls~vo-01", true)).toContain(
      'data-outcome-audio="board.falls~vo-01"',
    );
    // The host still waits on a seed's line; the board has no file for it, so it plays nothing.
    expect(voiced("boss-phase", "boss.beat.01", false)).not.toContain("data-outcome-audio");
    expect(html({ ...warden(5, 2), stage: "beat", beat: beatOf("round-won") })).not.toContain(
      "data-outcome-audio",
    );
    // The caption is the same with or without the voice.
    expect(text(voiced("victory", "board.falls~vo-01", true))).toContain("The Warden falls.");
  });
  it("the packed phase paintings exist in the test pack", () => {
    const assets = join(import.meta.dirname, "../../../../../../packs/fixture/story/assets");
    for (const phase of [1, 2, 3]) {
      expect(existsSync(join(assets, `foe.warden~phase-${phase}.webp`))).toBe(true);
    }
  });
});

const findImages = (
  node: ReactNode,
  out: ReactElement<Record<string, unknown>>[] = [],
): ReactElement<Record<string, unknown>>[] => {
  if (Array.isArray(node)) {
    for (const child of node) findImages(child, out);
  } else if (node && typeof node === "object" && "props" in node) {
    const element = node as ReactElement<Record<string, unknown>>;
    if (element.type === "img") out.push(element);
    findImages(element.props.children as ReactNode, out);
  }
  return out;
};

const findElements = (node: ReactNode, type: unknown): ReactElement<Record<string, unknown>>[] => {
  if (Array.isArray(node)) return node.flatMap((child) => findElements(child, type));
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  return [
    ...(element.type === type ? [element] : []),
    ...findElements(element.props.children as ReactNode, type),
  ];
};

describe("#827 decision 0003: failed board images log an error and toast with their code", () => {
  let clearSocket: (() => void) | null = null;

  afterEach(() => {
    clearSocket?.();
    clearSocket = null;
  });

  it("logs an error and shows a toast when a foe painting fails to load", () => {
    const logged: LogPayload[] = [];
    clearSocket = setPageLogSocket((entry) => {
      logged.push(entry);
      return true;
    });

    // The panel hands its painting to ScenePainting with its own file and code.
    const paintings = findElements(FoePanel({ scene: scene() }), ScenePainting);
    const [painting] = paintings;
    if (!painting || paintings.length > 1) throw new Error("Expected one foe painting.");
    const { file, code } = painting.props as { file: string; code: string };
    const failed = failPainting(code, [], file);
    expect(paintingSrc(failed, file)).toBe(FALLBACK_PAINTING);
    expect(code).toBe(FOE_PAINTING);

    expect(logged).toHaveLength(1);
    const entry = logged[0];
    if (!entry) throw new Error("Expected a logged error entry.");
    expect(entry.level).toBe("error");
    expect(entry.source).toBe("board");
    expect(entry.code).toBe("foe-painting");
    expect(PAGE_LOG_CODE.test(entry.code)).toBe(true);
    expect(entry.message).toContain("foe.level-2.webp");

    const toasts = pushErrorToast([], { code: entry.code, message: entry.message }, 1_000);
    const toastHtml = renderToStaticMarkup(createElement(StoryToasts, { toasts }));
    expect(toastHtml).toContain('data-error-code="foe-painting"');
    expect(toastHtml).toContain("foe-painting");
  });

  it("says so when the place's own picture replaces a lost one (#1260)", () => {
    const logged: LogPayload[] = [];
    clearSocket = setPageLogSocket((entry) => {
      logged.push(entry);
      return true;
    });
    failPainting("travel-painting", [], "story.lost.webp", "The place's own picture shows.");
    expect(logged.map((entry) => entry.message)).toEqual([
      expect.stringMatching(/story\.lost\.webp.*The place's own picture shows/),
    ]);
  });

  it("logs a stand-in that fails too, shows nothing then, and says each only once", () => {
    const logged: LogPayload[] = [];
    clearSocket = setPageLogSocket((entry) => {
      logged.push(entry);
      return true;
    });
    const once = failPainting("travel-painting", [], "painting.lost.webp");
    const twice = failPainting("travel-painting", once, "painting.lost.webp");
    expect(paintingSrc(twice, "painting.lost.webp")).toBeNull();
    expect(logged.map((entry) => entry.message)).toEqual([
      expect.stringContaining("painting.lost.webp"),
      expect.stringMatching(/hero\.webp.*No picture shows/),
    ]);
    // The scene comes back with the same picture still missing.
    failPainting("travel-painting", [], "painting.lost.webp");
    expect(logged).toHaveLength(2);
  });

  it("logs an error and shows a toast when a place still fails to load", () => {
    const logged: LogPayload[] = [];
    clearSocket = setPageLogSocket((entry) => {
      logged.push(entry);
      return true;
    });

    const placeView = {
      screen: "play",
      levels: [],
      heroes: [],
      narration: null,
      actions: [],
      place: {
        building: "village",
        stillId: "place.village",
        caption: "Quiet roofs. A well, a few doors. Nothing stirs.",
      },
    } as BoardView;

    const images = findImages(CoreStoryBoard({ view: placeView }));
    expect(images).toHaveLength(1);
    const onError = images[0]?.props.onError;
    expect(typeof onError).toBe("function");
    (onError as () => void)();

    expect(logged).toHaveLength(1);
    const entry = logged[0];
    if (!entry) throw new Error("Expected a logged error entry.");
    expect(entry.level).toBe("error");
    expect(entry.source).toBe("board");
    expect(entry.code).toBe("place-still");
    expect(PAGE_LOG_CODE.test(entry.code)).toBe(true);
    expect(entry.message).toContain("place.village");
    expect(entry.message).toContain("place-village.jpg");

    const toasts = pushErrorToast([], { code: entry.code, message: entry.message }, 1_000);
    const toastHtml = renderToStaticMarkup(createElement(StoryToasts, { toasts }));
    expect(toastHtml).toContain('data-error-code="place-still"');
    expect(toastHtml).toContain("place-still");
  });
});
