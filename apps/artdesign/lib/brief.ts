// A brief as sections to read and edit (#1247). It is still the one prompt every tool uses: the parts
// put back together are the prompt, character for character. A heading is only a guess at what a
// stretch is about, unless the author's own label says so.

/** One stretch of the brief. `lead` is a label ("Keep out: "); `tail` is the space after it. */
export type Section = { heading: string; lead: string; body: string; tail: string };

export const HEADINGS = ["The picture", "Must be there", "Light and paint", "Keep out"] as const;
export const SOUND_HEADINGS = ["The delivery", "Must be there", "Keep out"] as const;

export const briefText = (sections: readonly Section[]): string =>
  sections.map(({ lead, body, tail }) => lead + body + tail).join("");

const LABEL = /^(?:#+\s*)?([A-Z][A-Za-z]*(?: [A-Za-z]+){0,2}):\s+/;
const OURS = new Set<string>([...HEADINGS, ...SOUND_HEADINGS]);

/** The author's own label: one of ours, or a short one that opens a paragraph. "A keep at dusk:" is neither. */
function labelOf(passage: string, opens: boolean): RegExpMatchArray | null {
  const found = passage.match(LABEL);
  const name = found?.[1] ?? "";
  return OURS.has(name) || (opens && !/^(A|An|The|One|Two|In|On|At|From) /.test(name))
    ? found
    : null;
}

function headingFor(sentence: string, first: string): string {
  const text = sentence.toLowerCase();
  if (/^(no|never|avoid|without|nothing|hides?|keep out|do not|don.t)\b/.test(text))
    return "Keep out";
  if (/^(\d+\s*:\s*\d+|\d{3,}\s*[x×]\s*\d{3,}|square)\b/.test(text)) return "Size and shape";
  if (
    /\b(oils?|watercolou?rs?|gouache|engraving|palette|brush\w*|impasto|canvas|chiaroscuro|craquelure)\b/.test(
      text,
    )
  )
    return "Light and paint";
  if (/^(must|include|always)\b|\bmust (be|have|show)\b/.test(text)) return "Must be there";
  return first;
}

/** The brief in stretches that end where a sentence or a paragraph does. Joined, they are the brief. */
export function passages(text: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (const end of text.matchAll(/[.!?]["”’)]*\s+(?=["“‘(]?[A-Z0-9])|\s*\n\s*/g)) {
    const at = end.index + end[0].length;
    if (at < text.length) {
      found.push(text.slice(from, at));
      from = at;
    }
  }
  if (from < text.length) found.push(text.slice(from));
  return found;
}

export function sectionsOf(text: string, first: string = HEADINGS[0]): Section[] {
  const sections: Section[] = [];
  for (const passage of passages(text)) {
    const label = labelOf(passage, sections.at(-1)?.tail.includes("\n") ?? true);
    const lead = label?.[0] ?? "";
    const rest = passage.slice(lead.length);
    const body = rest.trimEnd();
    const part: Section = {
      heading: label?.[1] ?? headingFor(body, first),
      lead,
      body,
      tail: rest.slice(body.length),
    };
    const last = sections.at(-1);
    // What follows a label belongs to it until the paragraph ends.
    const labelled = last !== undefined && last.lead !== "" && !last.tail.includes("\n");
    if (
      last &&
      !lead &&
      (labelled || (last.heading === part.heading && !last.tail.includes("\n\n")))
    ) {
      last.body += last.tail + body;
      last.tail = part.tail;
    } else sections.push(part);
  }
  return sections;
}

/** The same brief with one section's words changed. An emptied section leaves with its label. */
export function withBody(sections: readonly Section[], at: number, body: string): Section[] {
  return sections.map((section, i) => (i === at ? { ...section, body } : section));
}

/** Without the sections left empty. */
export function tidy(sections: readonly Section[]): Section[] {
  const kept = sections.filter(({ body }) => body.trim() !== "");
  const last = kept.at(-1);
  // A new last section keeps the space that was before a removed one off the end.
  if (last && kept.length < sections.length && sections.at(-1) !== last)
    kept[kept.length - 1] = { ...last, tail: "" };
  return kept;
}

/** Add an empty section under its own label, so its words keep their meaning in the one prompt. */
export function withSection(sections: readonly Section[], heading: string): Section[] {
  const last = sections.at(-1);
  const before = last
    ? [...sections.slice(0, -1), { ...last, tail: last.tail.includes("\n") ? last.tail : "\n\n" }]
    : [];
  return [
    ...before,
    { heading, lead: before.length === 0 ? "" : `${heading}: `, body: "", tail: "" },
  ];
}

/** A stretch two briefs share, or one where they differ. */
export type Change = { same: string } | { was: string; now: string };

/** Longest common run, as steps. Both lists are short: sentences, or the words of one. */
function steps(a: readonly string[], b: readonly string[]): Change[] {
  const width = b.length + 1;
  const best = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      best[i * width + j] =
        a[i] === b[j]
          ? (best[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(best[(i + 1) * width + j] ?? 0, best[i * width + j + 1] ?? 0);
  const found: Change[] = [];
  const add = (kind: "same" | "was" | "now", text: string) => {
    const last = found.at(-1);
    if (kind === "same") {
      if (last && "same" in last) last.same += text;
      else found.push({ same: text });
    } else {
      const open = last && "was" in last ? last : { was: "", now: "" };
      if (open !== last) found.push(open);
      open[kind] += text;
    }
  };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]];
    if (x !== undefined && x === y) {
      add("same", x);
      i++;
      j++;
    } else if (
      y === undefined ||
      (x !== undefined && (best[(i + 1) * width + j] ?? 0) >= (best[i * width + j + 1] ?? 0))
    ) {
      add("was", x ?? "");
      i++;
    } else {
      add("now", y);
      j++;
    }
  }
  return found;
}

/** Sentences and the space after each, apart: a new paragraph is not a change to the sentence before it. */
const pieces = (text: string): string[] =>
  passages(text).flatMap((passage) => {
    const body = passage.trimEnd();
    return [body, passage.slice(body.length)].filter((part) => part !== "");
  });

/** Where a suggested brief differs from the saved one, sentence by sentence. Each new sentence is its own. */
export function briefChanges(was: string, now: string): Change[] {
  return steps(pieces(was), pieces(now)).flatMap((item) => {
    if (!("was" in item) || item.was !== "") return [item];
    const added: Change[] = [];
    let space = "";
    for (const part of pieces(item.now)) {
      if (part.trim() === "") space += part;
      else {
        added.push({ was: "", now: space + part });
        space = "";
      }
    }
    const last = added.at(-1);
    if (last && "now" in last) last.now += space;
    return added.length > 0 ? added : [item];
  });
}

/** The words that differ inside one change, to mark. Null when the two have too little in common. */
export function wordChanges({ was, now }: { was: string; now: string }): Change[] | null {
  const words = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];
  const [a, b] = [words(was), words(now)];
  if (a.length === 0 || b.length === 0 || a.length * b.length > 1_000_000) return null;
  const found = steps(a, b);
  const shared = found.reduce((n, item) => n + ("same" in item ? item.same.trim().length : 0), 0);
  return shared * 2 < Math.min(was.length, now.length) ? null : found;
}

/** The brief with only the taken changes in it. */
export const takeChanges = (changes: readonly Change[], taken: (at: number) => boolean): string =>
  changes
    .map((item, at) => ("same" in item ? item.same : taken(at) ? item.now : item.was))
    .join("");

type Idea = {
  subject: string;
  traits: string[];
  mood: string[];
  palette: string[];
  sound: string[];
  style: string[];
  avoid: string[];
};

/** The brief with what a conversation settled added under its own labels. Nothing saved is dropped. */
export function withIdea(saved: string, idea: Idea, picture: boolean): string {
  const have = saved.toLowerCase();
  const fresh = (words: readonly string[]) => [
    ...new Set(
      words
        .map((word) => word.trim().replace(/[.;,\s]+$/, ""))
        .filter((word) => word !== "" && !have.includes(word.toLowerCase())),
    ),
  ];
  const blocks: [string, string[]][] = [
    [picture ? HEADINGS[0] : SOUND_HEADINGS[0], [idea.subject, ...idea.traits]],
    picture
      ? ["Light and paint", [...idea.mood, ...idea.palette, ...idea.style]]
      : ["Must be there", [...idea.mood, ...idea.sound]],
    ["Keep out", idea.avoid],
  ];
  const added = blocks.flatMap(([heading, words]) => {
    const list = fresh(words);
    if (list.length === 0) return [];
    const text = `${list.join("; ")}.`;
    return [saved === "" && heading === blocks[0]?.[0] ? text : `${heading}: ${text}`];
  });
  return [saved, ...added].filter((part) => part !== "").join("\n\n");
}
