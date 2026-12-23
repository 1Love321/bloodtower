import { expect, it } from "vitest";
import {
  briefChanges,
  briefText,
  passages,
  sectionsOf,
  takeChanges,
  tidy,
  withBody,
  withIdea,
  withSection,
  wordChanges,
} from "./brief.ts";

const PLACE =
  "Grim low-fantasy oil painting on canvas, soot-brown palette, no text or border. 16:9, 1920x1080. A thatched village at dusk: a stone well where the paths meet. Green hills behind. No people.";

it("reads a one-paragraph prompt as sections", () => {
  expect(sectionsOf(PLACE).map(({ heading, body }) => [heading, body])).toEqual([
    [
      "Light and paint",
      "Grim low-fantasy oil painting on canvas, soot-brown palette, no text or border.",
    ],
    ["Size and shape", "16:9, 1920x1080."],
    [
      "The picture",
      "A thatched village at dusk: a stone well where the paths meet. Green hills behind.",
    ],
    ["Keep out", "No people."],
  ]);
});

it("gives back any prompt character for character", () => {
  const odd = [
    PLACE,
    "",
    " ",
    "\n\n  Two  spaces.  Then more \t\n",
    "Subject: A keep.\r\n\r\nKeep out: Letters. Borders.\n\n\nMood: dread",
    "# Light: low\nno capital. e.g. this. “Quoted.” Next! (Aside.) End",
    "…\u00a0🙂. A\u2028B.",
    "Label:   ",
  ];
  // Every way of joining these pieces, so odd neighbours are covered too.
  const bits = ["Word", ". ", "\n", ":", " ", "No", "16:9", "“", "\t", "Keep out: ", "é"];
  for (let n = 0; n < 4000; n++) {
    let text = "";
    for (let left = n * 7919 + 13; left > 0; left = Math.floor(left / bits.length))
      text += bits[left % bits.length];
    odd.push(text);
  }
  for (const text of odd) {
    expect(briefText(sectionsOf(text))).toBe(text);
    expect(passages(text).join("")).toBe(text);
  }
});

it("changes only the section that was edited", () => {
  const next = withBody(sectionsOf(PLACE), 2, "A burnt mill.");
  expect(briefText(next)).toBe(
    PLACE.replace(
      "A thatched village at dusk: a stone well where the paths meet. Green hills behind.",
      "A burnt mill.",
    ),
  );
  expect(briefText(tidy(withBody(sectionsOf(PLACE), 3, "")))).toBe(
    PLACE.replace(" No people.", ""),
  );
});

it("adds a section under a label that reads back as itself", () => {
  const one = withBody(withSection([], "The picture"), 0, "A road.");
  const two = withBody(withSection(one, "Keep out"), 1, "Lettering. Borders.");
  const text = briefText(tidy(two));
  expect(text).toBe("A road.\n\nKeep out: Lettering. Borders.");
  expect(sectionsOf(text).map(({ heading, body }) => [heading, body])).toEqual([
    ["The picture", "A road."],
    ["Keep out", "Lettering. Borders."],
  ]);
});

it("takes a suggestion whole, in part or not at all", () => {
  const next = PLACE.replace("at dusk", "at dawn").replace("No people.", "One rider.");
  const found = briefChanges(PLACE, next);
  const at = found.flatMap((item, i) => ("was" in item ? [i] : []));
  expect(at).toHaveLength(2);
  expect(takeChanges(found, () => true)).toBe(next);
  expect(takeChanges(found, () => false)).toBe(PLACE);
  expect(takeChanges(found, (i) => i === at[0])).toBe(PLACE.replace("at dusk", "at dawn"));
  const change = found[at[0] ?? 0];
  if (!change || !("was" in change)) throw new Error("no change");
  expect(wordChanges(change)?.filter((item) => "was" in item)).toEqual([
    { was: "dusk:", now: "dawn:" },
  ]);
  expect(briefChanges("", "New.")).toEqual([{ was: "", now: "New." }]);
});

it("adds what a conversation settled, each part to take or leave", () => {
  const idea = {
    subject: "a burnt mill",
    traits: ["a burnt mill", "one lit window"],
    mood: ["quiet dread"],
    palette: ["soot"],
    sound: [],
    style: [],
    avoid: ["lettering", "people"],
  };
  const next = withIdea(PLACE, idea, true);
  expect(next).toBe(
    `${PLACE}\n\nThe picture: a burnt mill; one lit window.\n\nLight and paint: quiet dread.\n\nKeep out: lettering.`,
  );
  const found = briefChanges(PLACE, next);
  expect(found.filter((item) => "was" in item)).toHaveLength(3);
  expect(takeChanges(found, (i) => i === found.length - 1)).toBe(
    `${PLACE}\n\nKeep out: lettering.`,
  );
  expect(withIdea("", idea, true)).toMatch(/^a burnt mill; one lit window\.\n\nLight and paint: /);
  expect(withIdea(next, idea, true)).toBe(next);
});
