import { randomUUID } from "node:crypto";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { own } from "../authoring.ts";
import { GfError } from "../errors.ts";
import { assetOf, editableRow, saveAsset, writeAuthoring } from "./authoring.ts";
import type { Config } from "./config.ts";
import { briefRevision, savedBrief, scope } from "./context.ts";
import { openWorkspace } from "./packs.ts";
import { digest, type Pin, pinned, pinRevision } from "./pair.ts";

type Proposal = {
  id: string;
  text: string;
  revision: string;
  pending?: { pinId: string; previous: string | null; text: string; at: string };
};
const file = (root: string, id: string) => join(root, "connections", `brief-${id}.json`);
const changed = () =>
  new GfError("GF_NOT_EDITABLE", "The pin or proposal changed. Open the latest proposal again.");
const validate = (text: string) => {
  if (typeof text !== "string" || !text.trim() || text.length > 32000)
    throw new GfError("GF_BAD_REQUEST", "Enter a brief of up to 32,000 characters.");
};
async function read(path: string): Promise<Proposal | null> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
async function publish(path: string, proposal: Proposal, replace = false) {
  const temp = `${path}.${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(proposal), { flag: "wx", mode: 0o600 });
    if (replace) await rename(temp, path);
    else await link(temp, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new GfError("GF_NOT_EDITABLE", "Review or discard the existing proposal first.");
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}
async function snapshot(config: Config, target: Pin) {
  const ws = await openWorkspace(config, target.pack);
  const row = editableRow(ws, target.row);
  const asset = assetOf(row, "atomic");
  if (row.suppressed || !["image", "portrait"].includes(row.detail ?? "")) throw changed();
  const history = own(ws.active.authoring.history, row.id) ?? [];
  return { ws, row, asset, history, saved: savedBrief(row), revision: briefRevision(row, history) };
}
export async function propose(
  root: string,
  config: Config,
  thread: string,
  pinId: string,
  revision: string,
  text: string,
) {
  validate(text);
  const target = await pinned(root, thread, scope(config));
  if (!target || pinId !== (await pinRevision(root, thread, scope(config), target)))
    throw changed();
  const current = await snapshot(config, target);
  if (current.revision !== revision)
    throw new GfError("GF_NOT_EDITABLE", "The saved brief changed. Read its context again.");
  if (pinId !== (await pinRevision(root, thread, scope(config), target))) throw changed();
  const path = file(root, pinId);
  await publish(path, { id: randomUUID(), text, revision });
  // A switch during delivery can never expose this file to the new pin.
  if (pinId !== (await pinRevision(root, thread, scope(config), target))) throw changed();
}

export type ReviewRequest =
  | { action: "review" }
  | { action: "discard"; id: string }
  | { action: "accept"; id: string; revision: string; text: string };
export async function reviewBrief(
  root: string,
  config: Config,
  thread: string,
  target: Pin,
  request: ReviewRequest,
) {
  const pinId = await pinRevision(root, thread, scope(config), target);
  const path = file(root, pinId);
  const recovery = await recoverBrief(root, config, target, false);
  const { saved, revision } = await snapshot(config, target);
  const proposal = recovery ?? (await read(path));
  if (!proposal) {
    if (request.action !== "review") throw changed();
    return null;
  }
  if (request.action !== "review" && request.id !== proposal.id) throw changed();
  if (pinId !== (await pinRevision(root, thread, scope(config), target))) throw changed();
  const pending = recovery?.pending;
  const completing = pending && saved === pending.text;
  if (request.action === "discard") {
    if (completing)
      throw new GfError("GF_NOT_EDITABLE", "Finish saving the accepted brief before discarding.");
    await rm(path);
    return null;
  }
  if (request.action === "review" || revision !== request.revision) {
    return {
      id: proposal.id,
      text: pending?.text ?? proposal.text,
      saved,
      revision,
      interrupted: !!completing,
      conflict: request.action === "accept" || (!completing && revision !== proposal.revision),
    };
  }
  validate(request.text);
  if (completing && request.text !== pending.text) throw changed();
  const commit = completing
    ? pending
    : { pinId, previous: saved, text: request.text, at: new Date().toISOString() };
  if (!completing) {
    // Keep the original and edited text until both atomic writes have landed.
    const receipt = journal(root, config, target);
    const current = await snapshot(config, target);
    if (
      current.revision !== revision ||
      pinId !== (await pinRevision(root, thread, scope(config), target))
    )
      throw changed();
    await publish(receipt, { id: proposal.id, revision, text: commit.text, pending: commit }, true);
    try {
      await saveAsset(current.ws, current.row, { ...current.asset, prompt: request.text });
    } catch (error) {
      await rm(receipt, { force: true });
      throw error;
    }
  }
  await recoverBrief(root, config, target);
  return null;
}

// Key accepted text by asset so the ordinary editor can finish history even
// after a disconnect. Never expose the unaccepted draft through this record.
function journal(root: string, config: Config, target: Pin) {
  return file(root, digest(JSON.stringify(["accepted", scope(config), target.pack, target.row])));
}

export async function recoverBrief(root: string, config: Config, target: Pin, finish = true) {
  const receipt = journal(root, config, target);
  const recovery = await read(receipt);
  if (!recovery?.pending) return null;
  const commit = recovery.pending;
  const { row, history, saved } = await snapshot(config, target);
  if (saved !== commit.text) {
    if (saved !== commit.previous) {
      // Another writer replaced the prompt during recovery. Keep both versions
      // for comparison without making the obsolete receipt block future edits.
      const path = file(root, commit.pinId);
      if ((await read(path))?.id === recovery.id) {
        await publish(
          path,
          { id: recovery.id, revision: recovery.revision, text: commit.text },
          true,
        );
      }
      await rename(receipt, `${receipt}.conflict-${randomUUID()}`);
      if (finish)
        throw new GfError(
          "GF_NOT_EDITABLE",
          "The brief changed outside ArtDesign during recovery. Reopen the image and compare the saved text before saving again.",
        );
      return null;
    }
    // A crash before the pack rename never committed the proposal.
    await rm(receipt, { force: true });
    return null;
  }
  const entries = [...history];
  const alreadyRecorded =
    history.at(-1)?.at === commit.at && history.at(-1)?.prompt === commit.text;
  for (const prompt of [commit.previous, commit.text]) {
    if (!alreadyRecorded && prompt !== null && entries.at(-1)?.prompt !== prompt)
      entries.push({ at: commit.at, prompt });
  }
  if (entries.length !== history.length) {
    if (!finish) return recovery;
    const latest = await snapshot(config, target);
    if (latest.saved !== commit.text || JSON.stringify(history) !== JSON.stringify(latest.history))
      throw changed();
    const next = structuredClone(latest.ws.active.authoring);
    next.history[row.id] = entries;
    await writeAuthoring(latest.ws, next);
  }
  const path = file(root, commit.pinId);
  if ((await read(path))?.id === recovery.id) await rm(path);
  await rm(receipt, { force: true });
  return null;
}
