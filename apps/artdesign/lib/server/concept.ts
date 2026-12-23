// Talking a piece through in GameFoundry's Concept Lab (#1249). The piece knows its own conversation,
// so nobody pastes a session id. The author's words are kept here before they are sent: an answer that
// never arrives loses nothing, and a turn that did arrive is not sent twice.
import { errorText, GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import * as gamefoundry from "./gamefoundry/contract.ts";
import { NotThere, type Source } from "./gamefoundry/request.ts";
import { type Piece, pieceKey, readPiece, writePiece } from "./piece-file.ts";

export type Talk = {
  /** The last answer, readable with GameFoundry stopped. */
  concept: gamefoundry.Concept | null;
  /** Words sent without an answer yet. */
  pending: { text: string; at: string } | null;
  /** An answer is being made now. */
  thinking: boolean;
};

const running = new Set<string>();
const EMPTY = { concept: null, pending: null };

async function kept(root: string, piece: Piece): Promise<Omit<Talk, "thinking">> {
  const value = await readPiece(root, "concepts", piece);
  if (value === null) return EMPTY;
  if (!isObject(value) || !("concept" in value) || !("pending" in value))
    throw new GfError("GF_INTERNAL", "This piece's conversation cannot be read.");
  return value as Omit<Talk, "thinking">;
}
const busyKey = (root: string, piece: Piece) => `${root} ${pieceKey(piece)}`;

export async function talk(root: string, piece: Piece): Promise<Talk> {
  return { ...(await kept(root, piece)), thinking: running.has(busyKey(root, piece)) };
}

/** Did a turn whose answer was lost arrive after all? */
async function arrived(
  text: string,
  before: gamefoundry.Concept | null,
  source: Source,
): Promise<gamefoundry.Concept | null> {
  if (before) {
    const latest = await gamefoundry.concept(before.id, source);
    return latest.turns.length > before.turns.length && latest.turns.at(-1)?.input === text
      ? latest
      : null;
  }
  // The conversation never began here, so look for one that starts with these words.
  for (const { id, turns } of (await gamefoundry.concepts(source)).slice(0, 10)) {
    if (turns !== 1) continue;
    const found = await gamefoundry.concept(id, source);
    if (found.subject === text) return found;
  }
  return null;
}

export async function say(
  root: string,
  piece: Piece,
  text: string,
  kind: "image" | "audio",
  source: Source = {},
): Promise<Talk> {
  const words = text.trim();
  if (words === "" || words.length > 8000)
    throw new GfError("GF_BAD_REQUEST", "Write something first, up to 8,000 characters.");
  const key = busyKey(root, piece);
  if (running.has(key))
    throw new GfError("GF_NOT_EDITABLE", "The last thing you said is still being answered.");
  running.add(key);
  try {
    const before = await kept(root, piece);
    const again = before.pending?.text === words;
    await writePiece(root, "concepts", piece, {
      concept: before.concept,
      pending: { text: words, at: new Date().toISOString() },
    });
    let concept: gamefoundry.Concept | null = again
      ? await arrived(words, before.concept, source)
      : null;
    try {
      concept ??= before.concept
        ? await gamefoundry.refineConcept(before.concept.id, words, kind, source)
        : await gamefoundry.startConcept(words, kind, source);
    } catch (error) {
      if (error instanceof NotThere && before.concept)
        throw new GfError(
          "GF_AI_RESPONSE",
          "GameFoundry no longer has this conversation. Start a new one: what was said stays readable until you do.",
          { cause: error },
        );
      throw error;
    }
    await writePiece(root, "concepts", piece, { concept, pending: null });
    return { concept, pending: null, thinking: false };
  } catch (error) {
    console.debug(`[concept] ${errorText(error)}`);
    throw error;
  } finally {
    running.delete(key);
  }
}

/** Begin again. GameFoundry keeps the old conversation; this piece lets go of it. */
export async function startOver(root: string, piece: Piece): Promise<Talk> {
  if (running.has(busyKey(root, piece)))
    throw new GfError("GF_NOT_EDITABLE", "Wait for the answer first.");
  await writePiece(root, "concepts", piece, EMPTY);
  return { ...EMPTY, thinking: false };
}
