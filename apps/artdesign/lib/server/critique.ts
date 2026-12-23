// A second opinion on one take (#1250). GameFoundry takes words only, so the note is about the brief,
// the board and the art direction, and the page says it has not seen the picture. Nothing here edits,
// ranks or approves.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import { board } from "./board.ts";
import type { Config } from "./config.ts";
import * as gamefoundry from "./gamefoundry/contract.ts";
import { gamefoundryStatus } from "./gamefoundry/health.ts";
import { NotThere, type Source } from "./gamefoundry/request.ts";
import { openWorkspace } from "./packs.ts";
import { digest } from "./pair.ts";
import { type Piece, readPiece, writePiece } from "./piece-file.ts";

/** What the note was about. It is stale once any of these is different. */
export type Read = {
  take: { id: string; name: string } | null;
  brief: string;
  /** The pinned references, in order. */
  board: string[];
  direction: string;
};
export type Opinion = {
  at: string;
  read: Read;
  summary: string;
  findings: string[];
  recommendations: string[];
};

const text = (value: unknown): value is string => typeof value === "string";
const isOpinion = (value: unknown): value is Opinion =>
  isObject(value) &&
  text(value.at) &&
  text(value.summary) &&
  Array.isArray(value.findings) &&
  Array.isArray(value.recommendations) &&
  isObject(value.read) &&
  text(value.read.brief) &&
  Array.isArray(value.read.board);

export async function opinion(root: string, piece: Piece): Promise<Opinion | null> {
  const kept = await readPiece(root, "opinions", piece);
  if (kept === null) return null;
  if (!isOpinion(kept)) throw new GfError("GF_INTERNAL", "The kept note cannot be read.");
  return kept;
}

/** The pack's project in GameFoundry, made on the first question and kept after. */
async function projectFor(
  root: string,
  config: Config,
  pack: string,
  source: Source,
): Promise<{ id: string; direction: string }> {
  const ws = await openWorkspace(config, pack);
  const direction = ws.active.authoring.artDirection ?? ws.base.authoring.artDirection ?? "";
  const folder = join(root, "projects");
  const path = join(folder, digest(pack));
  let id: string | null = null;
  try {
    id = (await readFile(path, "utf8")).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (id) {
    try {
      await gamefoundry.setDirection(id, direction, source);
      return { id, direction };
    } catch (error) {
      // GameFoundry was reset since. A new project takes its place.
      if (!(error instanceof NotThere)) throw error;
    }
  }
  const made = await gamefoundry.createProject(ws.active.pack.name, direction, source);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(`${path}.new`, made, { mode: 0o600 });
  await rename(`${path}.new`, path);
  return { id: made, direction };
}

export async function ask(
  root: string,
  config: Config,
  piece: Piece,
  about: { title: string; take: Read["take"]; brief: string },
  source: Source = {},
): Promise<Opinion> {
  const { capabilities } = await gamefoundryStatus(source);
  const { writing } = capabilities;
  if (writing.state !== "ready")
    throw new GfError("GF_AI_OFFLINE", `${writing.why} Nothing was asked and nothing changed.`);
  const pins = await board(root, piece);
  const { id, direction } = await projectFor(root, config, piece.pack, source);
  const notes = [
    `Brief:\n${about.brief.trim() || "(none written yet)"}`,
    `Pinned references:\n${
      pins
        .map(({ title, words }) => `- ${title}${words ? `: ${words.slice(0, 300)}` : ""}`)
        .join("\n") || "(none)"
    }`,
    "You have not seen the picture. Speak only about the brief, the references and the art direction.",
  ].join("\n\n");
  const said = await gamefoundry.critique(id, about.title, notes, source);
  if (!said.byModel)
    throw new GfError(
      "GF_AI_OFFLINE",
      said.tooSlow
        ? "The language model took too long, so there is no opinion. Nothing changed. Try again, or give it less to read: a shorter brief or fewer pins."
        : "The language model did not answer in a form that can be used. Nothing changed. Try again in a moment.",
    );
  const next: Opinion = {
    at: new Date().toISOString(),
    read: { take: about.take, brief: about.brief, board: pins.map((pin) => pin.id), direction },
    summary: said.summary,
    findings: said.findings,
    recommendations: said.recommendations,
  };
  await writePiece(root, "opinions", piece, next);
  return next;
}
