// What stands on the easel for a row (issue #1245). Pure.
import type { Row } from "./rows.ts";

const SHOWN = new Set(["image", "portrait", "voice", "sfx", "ambient", "music"]);

/** The asset to look at or hear. A character's is its first portrait. Null: there is nothing to show. */
export function subjectOf(row: Row, rows: readonly Row[]): Row | null {
  if (row.suppressed) return null;
  if (row.section === "assets")
    return row.kind === "atomic" && SHOWN.has(row.detail ?? "") ? row : null;
  if (row.section !== "characters") return null;
  const portraits = rows.filter((item) => item.section === "assets" && item.detail === "portrait");
  return (
    portraits.find(
      ({ media }) => media && media.pack === row.media?.pack && media.file === row.media.file,
    ) ??
    portraits.find((item) => item.id === `por.${row.id}` || item.id === `portrait.${row.id}`) ??
    null
  );
}
