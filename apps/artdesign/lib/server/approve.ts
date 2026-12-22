// Approving a draft to `final`: the author's decision, never a tool's (DEC-384). Server-only.
//
// This is the only Artdesign module that sets `status: "final"`, and only the Approve route
// imports it. The route needs the author's explicit confirmation (`confirm: "final"`, sent by the
// Approve button after a confirm dialog). The studio actions (render, redo) and the AI helper
// never import this module; `guardrail.test.ts` checks that.
import { GfError } from "../errors.ts";
import { assetOf, editableRow, saveAsset } from "./authoring.ts";
import type { Config } from "./config.ts";
import { openWorkspace } from "./packs.ts";
import { takeRevision } from "./review.ts";

/** The confirmation the Approve button sends. Anything else is refused. */
export const APPROVE_CONFIRM = "final";

/**
 * Approve one draft media asset of the open pack to `final`. Refuses without the confirmation,
 * for an asset with no file, for an asset that is not a draft, and (story mode) for a base row.
 */
export async function approveAsset(
  config: Config,
  packId: string,
  rowKey: string,
  confirm: unknown,
  expected?: unknown,
): Promise<void> {
  if (confirm !== APPROVE_CONFIRM) {
    throw new GfError(
      "GF_APPROVE_CONFIRM",
      `approving ${rowKey} to final needs the author's confirmation from the Approve button (DEC-384).`,
    );
  }
  const ws = await openWorkspace(config, packId);
  const row = editableRow(ws, rowKey);
  const asset = assetOf(row, "atomic");
  if (typeof asset.file !== "string") {
    throw new GfError("GF_NOT_EDITABLE", `${row.id} has no file yet; there is nothing to approve.`);
  }
  if (asset.status !== "draft") {
    throw new GfError("GF_NOT_EDITABLE", `${row.id} is not a draft.`);
  }
  if (!expected || (await takeRevision(ws, asset.file)) !== expected)
    throw new GfError(
      "GF_APPROVE_CONFIRM",
      "This take changed. Reload and review it again before approval.",
    );
  asset.status = "final";
  // A redo note belongs to the take that was rejected; the approved take has none.
  delete asset.redo;
  await saveAsset(ws, row, asset);
}
