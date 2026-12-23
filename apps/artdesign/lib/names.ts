// What a piece is called and where it hangs on the wall (issue #1244). Names come from text saved in
// the packs: a character's name, a spoken line, an item's label, the opening of an asset's lore. An
// id is only reworded when a pack has no words for the piece. Pure, so the tests and page share it.
import { bucketOf } from "./entities.ts";
import { isObject } from "./objects.ts";
import type { Row } from "./rows.ts";

export type PieceLook = "picture" | "portrait" | "voice" | "sound" | "plain";

export type Piece = {
  key: string;
  title: string;
  look: PieceLook;
  /** The words saved with it: a line as it is spoken, or its lore. */
  words?: string | undefined;
};

export type WallGroup = {
  title: string;
  /** Parts and shared pieces: reachable here, but folded away until asked for. */
  folded?: true;
  pieces: Piece[];
};

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const field = (value: unknown, name: string): unknown =>
  isObject(value) ? value[name] : undefined;

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** `painting.blade-tomb~left-wall` as "Blade tomb, left wall": for a piece no pack has words for. */
export const spoken = (id: string): string => {
  const [, ...rest] = id.split(".");
  const name = (rest.length > 0 ? rest.join(" ") : id)
    .replace(/~vo-\d+(\.\w+)?$/, "")
    .replace(/~/g, ", ")
    .replace(/[-_.]+/g, " ")
    .replace(/^ch(\d+) /, "chapter $1, ")
    .replace(/^n\d+ /, "")
    .trim();
  return capital(name || id);
};

/** A chapter's id as a heading: `the-roads` is The Roads. */
const heading = (id: unknown): string =>
  spoken(String(id)).replace(/(^| )[a-z]/g, (at) => at.toUpperCase());

const LONGEST = 48;

/** The opening of a saved sentence, when it is short enough to be a name. */
const opening = (words: string | undefined): string | undefined => {
  const lead = words?.split(/[,:;(]|\.(?=\s|$)/)[0]?.trim();
  return lead && lead.length <= LONGEST ? capital(lead) : undefined;
};

const shorten = (words: string): string => {
  if (words.length <= 72) return words;
  const cut = words.slice(0, 71);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).replace(/[\s.,;:!?…-]+$/, "")}…`;
};

type Facts = {
  characters: Map<string, string>;
  /** Saved names by asset id: heroes' portraits, items, building types, chapter paintings. */
  named: Map<string, string>;
  lines: Map<string, string>;
  /** The ids of characters named for themselves, such as `lenka`. */
  people: Set<string>;
};

const lookOf = (row: Row): PieceLook => {
  if (row.section === "characters") return "portrait";
  if (row.detail === "voice") return "voice";
  if (row.media?.type === "audio" || ["sfx", "ambient", "music"].includes(row.detail ?? ""))
    return "sound";
  if (row.detail === "portrait") return "portrait";
  if (row.detail === "image") return /^(por|portrait|item)\./.test(row.id) ? "portrait" : "picture";
  return "plain";
};

function factsOf(rows: readonly Row[], packs: readonly unknown[]): Facts {
  const characters = new Map<string, string>();
  const lines = new Map<string, string>();
  const named = new Map<string, string>();
  for (const row of rows) {
    if (row.section === "characters") characters.set(row.id, row.name);
    const words = text(field(row.value, "text"));
    if (row.section === "assets" && words) lines.set(row.id.replace(/\.caption$/, ""), words);
  }
  for (const pack of packs) {
    for (const hero of list(field(pack, "heroes"))) {
      const [portrait, name] = [text(hero.portrait), text(hero.name)];
      if (portrait && name) named.set(portrait, name);
    }
    for (const item of list(field(pack, "items"))) {
      const label = text(item.label);
      if (label) named.set(`item.${item.id}`, label);
    }
    for (const type of list(field(pack, "building_types"))) {
      const name = text(type.name);
      if (name) named.set(`place.${type.id}`, name);
    }
    for (const chapter of list(field(pack, "chapters")))
      named.set(`painting.ch${chapter.index}-${chapter.id}`, heading(chapter.id));
  }
  const people = new Set(
    [...characters].flatMap(([id, name]) =>
      name.toLowerCase().includes(id) && !/^The /.test(name) ? [id] : [],
    ),
  );
  return { characters, named, lines, people };
}

/** Reworded from the id, with the names of the story's people as they are written. */
const reworded = (id: string, facts: Facts): string =>
  spoken(id).replace(/[a-z]{3,}/g, (word) => (facts.people.has(word) ? capital(word) : word));

/** A piece's plain name. */
function titleOf(row: Row, facts: Facts): string {
  if (row.section === "quests" || row.section === "characters") return row.name;
  if (row.section === "beats") return capital(row.name);
  const known = facts.named.get(row.id);
  if (known) return known;
  const line = facts.lines.get(row.id.replace(/\.(caption|say)$/, ""));
  if (line) return shorten(line);
  const lore = text(field(row.value, "lore"));
  const who = /^(por|portrait|mouth|anchor)\.([^~]+)(?:~(.+))?$/.exec(row.id);
  const name = who?.[2] ? facts.characters.get(who[2]) : undefined;
  if (name && who) {
    const part = who[1] === "mouth" ? "mouth shapes" : who[1] === "anchor" ? "face position" : null;
    return [name, who[3] && spoken(who[3]).toLowerCase(), part].filter(Boolean).join(", ");
  }
  if (row.detail === "voice") {
    // A line's lore opens with who speaks it. What it is for comes next.
    const [, use] = lore?.split(/[,:.]\s+/) ?? [];
    return opening(use) ?? reworded(row.id, facts);
  }
  return opening(lore) ?? reworded(row.id, facts);
}

const escaped = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Which chapter a piece belongs to, from the ids a story gives its chapters, quests and spaces. */
function chapterTest(chapter: Record<string, unknown>, items: Record<string, unknown>[]): RegExp {
  const n = `0?${escaped(String(chapter.index))}`;
  const quests = list(chapter.quests);
  const ids = quests.flatMap((quest) => [quest.id, quest.scene].flatMap((id) => text(id) ?? []));
  const spaces = quests.flatMap((quest) => {
    const space = text(field(quest.place, "space"));
    return space ? [space.replace(/^[A-Z]-/, "")] : [];
  });
  const given = items.flatMap((item) =>
    ids.includes(String(field(item.from, "quest"))) ? [String(item.id)] : [],
  );
  const parts = [
    `painting\\.ch${n}-.*`,
    `(chapter-card|chapter-win|seal-break)\\.${n}`,
    ...[...new Set(ids)].map((id) => `(painting\\.quest-)?${escaped(id)}(\\.[^~]+)?`),
    ...spaces.map((space) => `bd\\.${escaped(space)}`),
    ...given.map((id) => `item\\.${escaped(id)}`),
  ];
  return new RegExp(`^(${parts.join("|")})(~.*)?$`);
}

/** Within a chapter: its opening place, its painting, then each quest's pictures and lines. */
const rankIn = (chapter: Record<string, unknown>, row: Row): number => {
  if (row.id.startsWith("bd.")) return 0;
  if (/^painting\.ch/.test(row.id)) return 1;
  if (row.id.startsWith("chapter-card")) return 2;
  if (/^(chapter-win|seal-break)/.test(row.id)) return 90;
  const quests = list(chapter.quests).map((quest) => String(quest.id));
  const at = quests.findIndex((id) => row.id.includes(id));
  return 10 + (at === -1 ? 40 : at * 2) + (row.media?.type === "audio" ? 1 : 0);
};

/** Two pieces under one heading never share a name: each adds what its id says of it. */
function distinct(pieces: Piece[]): Piece[] {
  const count = new Map<string, number>();
  for (const { title } of pieces) count.set(title, (count.get(title) ?? 0) + 1);
  return pieces.map((piece) => {
    if (piece.look === "voice" || (count.get(piece.title) ?? 0) < 2) return piece;
    const id = piece.key.slice(piece.key.indexOf(":") + 1);
    const [, variant] = /~(.+)$/.exec(id) ?? [];
    const title = variant ? `${piece.title}, ${spoken(variant).toLowerCase()}` : spoken(id);
    return { ...piece, title };
  });
}

const PARTS = /^(glow|mouth|anchor)\./;

/** The wall: every row once, in story order, under plain headings. */
export function wallOf(input: {
  rows: readonly Row[];
  /** The open pack as stored, and the base under it. */
  pack: unknown;
  base: unknown;
  story: boolean;
}): WallGroup[] {
  const { rows, pack } = input;
  const facts = factsOf(rows, [input.base, pack]);
  const pieceOf = (row: Row): Piece => ({
    key: row.key,
    title: titleOf(row, facts),
    look: lookOf(row),
    words: facts.lines.get(row.id) ?? text(field(row.value, "lore")),
  });
  const chapters = list(field(pack, "chapters")).sort((a, b) => Number(a.index) - Number(b.index));
  const items = list(field(pack, "items"));
  const tests = chapters.map((chapter) => chapterTest(chapter, items));
  // A character stands for its own first portrait, which stays with the parts.
  const faces = new Set(
    rows.flatMap((row) =>
      row.section === "characters" && row.media ? [`${row.media.pack}/${row.media.file}`] : [],
    ),
  );
  const portraits = new Set(
    rows.flatMap((row) => /^assets:(?:por|portrait)\.([^~]+)$/.exec(row.key)?.[1] ?? []),
  );

  const groups = new Map<string, { rows: Row[]; folded: boolean }>();
  const under = (title: string, folded = false) => {
    const found = groups.get(title) ?? { rows: [], folded };
    groups.set(title, found);
    return found.rows;
  };
  // Named up front, so they stand in this order whatever order the pack lists its pieces in.
  under("Opening");
  const chapterNames = chapters.map(
    (chapter) => `Chapter ${chapter.index} · ${heading(chapter.id)}`,
  );
  for (const title of chapterNames) under(title);
  for (const title of ["Endings", "People", "Foes", "Places", "Treasures", "Paintings"])
    under(title);
  for (const title of ["Voices", "Sound and music"]) under(title);
  under("Shared by every story", true);
  under("Moments and parts", true);

  for (const row of rows) {
    const look = lookOf(row);
    const face = row.media ? faces.has(`${row.media.pack}/${row.media.file}`) : false;
    // A character with no picture of its own yet, whose portrait hangs here already.
    const double = row.section === "characters" && !row.media && portraits.has(row.id);
    const part =
      double ||
      look === "plain" ||
      row.suppressed ||
      PARTS.test(row.id) ||
      (row.section === "assets" && look === "portrait" && face);
    const at = tests.findIndex((test) => test.test(row.id));
    const bucket = bucketOf(row);
    let title: string;
    if (part) title = "Moments and parts";
    else if (input.story && row.readOnly) title = "Shared by every story";
    else if (row.id === "painting.cover") title = "Opening";
    else if (at !== -1) title = chapterNames[at] ?? "Paintings";
    else if (/^(painting\.)?(finale|last-choice|tie|seal-break)/.test(row.id)) title = "Endings";
    else if (look === "voice") title = "Voices";
    else if (look === "sound") title = "Sound and music";
    else if (bucket === "characters") title = "People";
    else if (bucket === "foes") title = "Foes";
    else if (bucket === "locations") title = "Places";
    else if (bucket === "items") title = "Treasures";
    else title = "Paintings";
    under(title).push(row);
  }
  chapterNames.forEach((title, at) => {
    const chapter = chapters[at];
    if (chapter) under(title).sort((a, b) => rankIn(chapter, a) - rankIn(chapter, b));
  });
  return [...groups].flatMap(([title, group]) =>
    group.rows.length === 0
      ? []
      : [
          {
            title,
            ...(group.folded ? { folded: true as const } : {}),
            pieces: distinct(group.rows.map(pieceOf)),
          },
        ],
  );
}

/** Does a piece need its author: no file, a flat stand-in, or a draft waiting for a decision? */
export function needOf(row: Row): "art" | "missing" | "draft" | null {
  if (row.section !== "assets" || row.readOnly || row.suppressed) return null;
  if (row.standIn) return "art";
  if (row.status === "missing" && lookOf(row) !== "plain") return "missing";
  return row.status === "draft" && row.media ? "draft" : null;
}

export const NEED_WORDS = { art: "Needs art", missing: "Nothing yet", draft: "Draft" } as const;

/** The pieces whose title or saved words hold every word typed. Their ids count too. */
export function findPieces(groups: readonly WallGroup[], query: string): WallGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...groups];
  return groups.flatMap((group) => {
    const pieces = group.pieces.filter((piece) => {
      const all =
        `${piece.title}\n${piece.words ?? ""}\n${piece.key}\n${group.title}`.toLowerCase();
      return words.every((word) => all.includes(word));
    });
    return pieces.length > 0 ? [{ title: group.title, pieces }] : [];
  });
}
