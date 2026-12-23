// The parts of GameFoundry's answers ArtDesign uses, and nothing else. Its server paths, container
// addresses and outside URLs stay behind.
import { extname } from "node:path";
import { GfError } from "../../errors.ts";
import { Fields } from "./fields.ts";
import { getFile, getJson, postJson, type Source } from "./request.ts";

export type Page<T> = { total: number; more: boolean; items: T[] };

export type Credit = {
  /** The licence asks for a credit wherever the piece is used. */
  required: boolean;
  line: string;
  author: string;
  licenses: string[];
  /** The piece's own page. Absent when it is not a web link. */
  page?: string | undefined;
};

export type ArtFile = {
  name: string;
  type: string /** Downloaded, so it can be used. */;
  here: boolean;
};
export type Art = {
  id: number;
  title: string;
  kind: string;
  description: string;
  tags: string[];
  credit: Credit;
  /** Pictures on OpenGameArt's own site, to show while no file is `here`. Never fetched by the server. */
  previews: string[];
  files: ArtFile[];
};

export type Reference = {
  id: number;
  title: string;
  collection: string;
  /** `image`, `document`, `audio`, `sfx` or `table`. */
  kind: string;
  /** Inside the library, for `referenceFile`. */
  path: string;
  tags: string[];
  summary: string;
};
/** One stretch of a reference's text. */
export type ReferenceText = Reference & {
  text: string;
  from: number;
  length: number;
  more: boolean;
};
export type Collection = { name: string; count: number };

export type Brief = {
  subject: string;
  traits: string[];
  mood: string[];
  palette: string[];
  sound: string[];
  style: string[];
  avoid: string[];
};
export type ConceptSummary = { id: string; subject: string; turns: number; updated: string };
export type Concept = {
  id: string;
  subject: string;
  brief: Brief;
  turns: { input: string; at: string }[];
  pinned: number[];
  rejected: number[];
  /** False: no language model took part, and GameFoundry split the words up by rule. */
  byModel: boolean;
  /** There is a language model, but it did not answer in the time GameFoundry gives it. */
  tooSlow?: boolean | undefined;
  candidates: Art[];
};
export type ConceptHandoff = {
  id: string;
  brief: Brief;
  picture: string;
  avoid: string;
  sound: string;
  pinned: Art[];
};

/** Safe to put in a link: never a script. */
const isWebLink = (link: string): boolean =>
  URL.canParse(link) && /^https?:$/.test(new URL(link).protocol);

/** The catalog mirrors one site. A preview from anywhere else is not one to put on the page. */
const onCatalogSite = (link: string): boolean =>
  URL.canParse(link) && new URL(link).origin === "https://opengameart.org";

const art = (item: Fields): Art => {
  const credit = item.in("attribution");
  const sourceUrl = credit.text("sourceUrl");
  return {
    id: item.number("id"),
    title: item.text("title"),
    kind: item.text("modality"),
    description: item.text("description"),
    tags: item.texts("tags"),
    credit: {
      required: credit.flag("required"),
      line: credit.text("creditLine"),
      author: credit.text("author"),
      licenses: credit.texts("licenses"),
      ...(isWebLink(sourceUrl) ? { page: sourceUrl } : {}),
    },
    previews: item.texts("previewUrls").filter(onCatalogSite),
    files: item.each("files", (file) => ({
      name: file.text("name"),
      type: file.text("mediaType"),
      here: file.flag("cached"),
    })),
  };
};

const reference = (item: Fields): Reference => ({
  id: item.number("id"),
  title: item.text("title"),
  collection: item.text("collection"),
  kind: item.text("modality"),
  path: item.text("path"),
  tags: item.texts("tags"),
  summary: item.text("summary"),
});

const brief = (item: Fields): Brief => ({
  subject: item.text("subject"),
  traits: item.texts("traits"),
  mood: item.texts("mood"),
  palette: item.texts("palette"),
  sound: item.texts("audioFeel"),
  style: item.texts("styleNotes"),
  avoid: item.texts("negativeNotes"),
});

function page<T>(body: unknown, at: string, read: (item: Fields) => T): Page<T> {
  const fields = new Fields(body, at);
  return {
    total: fields.number("total"),
    more: fields.flag("hasMore"),
    items: fields.each("items", read),
  };
}

type Search = { q?: string | undefined; offset?: number | undefined; limit?: number | undefined };
const PAGE = 20;

export const searchArt = async (
  query: Search & { kind: "image" | "audio" },
  source: Source = {},
): Promise<Page<Art>> =>
  page(
    await getJson(source, ["api", "art", "search"], {
      q: query.q,
      type: query.kind,
      limit: query.limit ?? PAGE,
      offset: query.offset ?? 0,
    }),
    "art search",
    art,
  );

/** Ids go into a path, so only a whole number gets there. */
function whole(id: number): string {
  if (!Number.isSafeInteger(id) || id < 0)
    throw new GfError("GF_BAD_REQUEST", "that id is no number.");
  return String(id);
}

export const artItem = async (id: number, source: Source = {}): Promise<Art> =>
  art(new Fields(await getJson(source, ["api", "art", "assets", whole(id)]), "art item"));

/** GameFoundry downloads a piece's files from the catalog's site here. */
const DOWNLOAD_MS = 120_000;

/** Have GameFoundry download one piece's files. Only on the author's request. */
export async function downloadArt(id: number, source: Source = {}): Promise<Art> {
  await postJson(source, ["api", "art", "assets", whole(id), "cache"], {}, DOWNLOAD_MS);
  return artItem(id, source);
}

export async function referenceCollections(source: Source = {}): Promise<Collection[]> {
  const body = await getJson(source, ["api", "references", "collections"]);
  return new Fields(body, "collections").each("collections", (item) => ({
    name: item.text("name"),
    count: item.number("itemsCount"),
  }));
}

export const searchReferences = async (
  query: Search & {
    collection?: string | undefined;
    kind?: "image" | "document" | "audio" | "sfx" | "table" | undefined;
  },
  source: Source = {},
): Promise<Page<Reference>> =>
  page(
    await getJson(source, ["api", "references", "search"], {
      q: query.q,
      collection: query.collection,
      modality: query.kind,
      limit: query.limit ?? PAGE,
      offset: query.offset ?? 0,
    }),
    "reference search",
    reference,
  );

export async function referenceItem(
  id: number,
  from = 0,
  source: Source = {},
): Promise<ReferenceText> {
  const body = await getJson(source, ["api", "references", "items", whole(id)], {
    offsetChars: from,
  });
  const item = new Fields(body, "reference");
  return {
    ...reference(item),
    text: item.text("content"),
    from: item.number("offsetChars"),
    length: item.number("totalChars"),
    more: item.flag("hasMoreText"),
  };
}

/** What a browser shows or plays here. Never an SVG, a page or an archive. */
const MEDIA: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};
export type Media = { bytes: Uint8Array; type: string };

async function media(source: Source, root: readonly string[], name: string): Promise<Media> {
  const type = MEDIA[extname(name).toLowerCase()];
  if (type === undefined) {
    throw new GfError("GF_BAD_REQUEST", "that is not a picture or sound ArtDesign can show.");
  }
  return { bytes: await getFile(source, [...root, ...name.split("/")]), type };
}

export const artFile = async (id: number, name: string, source: Source = {}): Promise<Media> =>
  media(source, ["api", "art", "assets", whole(id), "files"], name);

export const referenceFile = async (path: string, source: Source = {}): Promise<Media> =>
  media(source, ["api", "references", "files"], path);

export async function concepts(source: Source = {}): Promise<ConceptSummary[]> {
  const body = await getJson(source, ["api", "concepts"]);
  return new Fields(body, "concepts").each("items", (item) => ({
    id: item.text("id"),
    subject: item.text("subject"),
    turns: item.number("turnCount"),
    updated: item.text("updatedAt"),
  }));
}

export const concept = async (id: string, source: Source = {}): Promise<Concept> =>
  conceptOf(await getJson(source, ["api", "concepts", id]));

/** A language model on a laptop takes its time. */
const THINK_MS = 180_000;
type Kind = "image" | "audio";

export const startConcept = async (
  prompt: string,
  kind: Kind,
  source: Source = {},
): Promise<Concept> =>
  conceptOf(await postJson(source, ["api", "concepts"], { prompt, type: kind }, THINK_MS));

export const refineConcept = async (
  id: string,
  feedback: string,
  kind: Kind,
  source: Source = {},
): Promise<Concept> =>
  conceptOf(
    await postJson(source, ["api", "concepts", id, "refine"], { feedback, type: kind }, THINK_MS),
  );

/** GameFoundry gives its model 30 seconds. The reason holds an address, so it is never shown. */
const tooSlow = (item: Fields | undefined): boolean =>
  /timed out/i.test(item?.maybeText("fallbackReason") ?? "");

function conceptOf(body: unknown): Concept {
  const item = new Fields(body, "concept");
  return {
    id: item.text("id"),
    subject: item.text("initialPrompt"),
    brief: brief(item.in("brief")),
    turns: item.each("turns", (turn) => ({
      input: turn.text("input"),
      at: turn.text("timestamp"),
    })),
    pinned: item.ids("pinnedIds"),
    rejected: item.ids("rejectedIds"),
    byModel: item.flag("modelUsed"),
    tooSlow: tooSlow(item.each("turns", (turn) => turn).at(-1)),
    candidates: item.each("candidates", art),
  };
}

/** GameFoundry writes the prompts with its language model as it exports, which is slow on a laptop. */
const HANDOFF_MS = 120_000;
export const HANDOFF_SCHEMA = "gamefoundry.sample.v1";

/**
 * The finished concept, to work from. Only on the author's request: exporting makes GameFoundry
 * download the pinned pieces' files into its own cache.
 */
export async function conceptHandoff(id: string, source: Source = {}): Promise<ConceptHandoff> {
  const item = new Fields(
    await getJson(source, ["api", "concepts", id, "sample"], {}, HANDOFF_MS),
    "handoff",
  );
  const schema = item.text("schemaVersion");
  if (schema !== HANDOFF_SCHEMA) {
    throw new GfError(
      "GF_AI_RESPONSE",
      `GameFoundry: the handoff is ${schema}, not ${HANDOFF_SCHEMA}.`,
    );
  }
  const prompts = item.in("prompts");
  return {
    id: item.text("sessionId"),
    brief: brief(item.in("brief")),
    picture: prompts.text("imagePrompt"),
    avoid: prompts.text("negativePrompt"),
    sound: prompts.text("audioPrompt"),
    pinned: item.each("references", art),
  };
}

/** A project holds the art direction a second opinion is given against. */
export async function createProject(
  name: string,
  direction: string,
  source: Source = {},
): Promise<string> {
  const body = await postJson(
    source,
    ["api", "projects"],
    { name, artDirection: { summary: direction } },
    15_000,
  );
  return new Fields(body, "project").text("id");
}

export async function setDirection(
  project: string,
  direction: string,
  source: Source = {},
): Promise<void> {
  await postJson(
    source,
    ["api", "projects", project, "art-direction"],
    { summary: direction },
    15_000,
    "PUT",
  );
}

export type Critique = {
  /** False: rules put it together, and no language model read anything. */
  byModel: boolean;
  tooSlow: boolean;
  summary: string;
  findings: string[];
  recommendations: string[];
};

/** A critique of words. The contract takes no picture (docs/gamefoundry-contract.md). */
export async function critique(
  project: string,
  subject: string,
  notes: string,
  source: Source = {},
): Promise<Critique> {
  const body = await postJson(
    source,
    ["api", "projects", project, "critique"],
    { subject, notes },
    THINK_MS,
  );
  const item = new Fields(body, "critique");
  const said = item.in("critique");
  return {
    byModel: item.flag("modelUsed"),
    tooSlow: tooSlow(item),
    summary: said.text("summary"),
    findings: said.texts("findings"),
    recommendations: said.texts("recommendations"),
  };
}
