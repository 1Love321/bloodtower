// The start of every route that keeps something about a piece on this computer.
import { GfError } from "../errors.ts";
import type { Row } from "../rows.ts";
import { type Config, loadConfig } from "./config.ts";
import { jsonBody, stringField } from "./http.ts";
import { openWorkspace } from "./packs.ts";
import { checkOrigin, workRoot } from "./pair.ts";
import type { Piece } from "./piece-file.ts";

export type Local = {
  root: string;
  config: Config;
  piece: Piece;
  row: Row;
  body: Record<string, unknown>;
};

/** Only this app's own page, and only for a piece the pack has. */
export async function localPiece(request: Request): Promise<Local> {
  checkOrigin(request.headers.get("origin"), request.headers.get("host"));
  const body = await jsonBody(request);
  const piece = { pack: stringField(body, "pack"), row: stringField(body, "row") };
  const config = loadConfig();
  const ws = await openWorkspace(config, piece.pack);
  const row = ws.rows.find((item) => item.key === piece.row);
  if (!row || row.suppressed)
    throw new GfError("GF_ROW_UNKNOWN", "This piece is no longer in the pack.");
  return { root: workRoot(), config, piece, row, body };
}
