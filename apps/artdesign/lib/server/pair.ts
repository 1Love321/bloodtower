import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { GfError } from "../errors.ts";

export function workRoot(value = process.env.BLOODTOWER_HOME, home = homedir()) {
  const dir = value?.trim() || "~";
  const root =
    dir === "~"
      ? home
      : dir.startsWith("~/")
        ? join(/*turbopackIgnore: true*/ home, dir.slice(2))
        : dir;
  return join(/*turbopackIgnore: true*/ root, ".artdesign");
}
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export function checkOrigin(origin: string | null, host: string | null) {
  if (
    !origin ||
    !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    origin !== `http://${host}`
  )
    throw new GfError(
      "GF_BAD_REQUEST",
      "Open ArtDesign on this computer using localhost or 127.0.0.1.",
    );
}
type Ticket = { thread: string; pack: string; row: string; origin: string; expires: number };
const invalid = () =>
  new GfError(
    "GF_BAD_REQUEST",
    "This link or session is no longer valid for this asset. Ask T3 for a fresh link.",
  );
const file = (root: string, kind: string, key: string) =>
  join(root, "connections", `${kind}-${digest(key)}`);
async function save(root: string, kind: string, ticket: Ticket) {
  const key = randomBytes(32).toString("hex");
  await mkdir(join(root, "connections"), { recursive: true, mode: 0o700 });
  await writeFile(file(root, kind, key), JSON.stringify(ticket), { flag: "wx", mode: 0o600 });
  return key;
}
export async function createLink(
  root: string,
  thread: string,
  pack: string,
  row: string,
  origin: string,
) {
  checkOrigin(origin, new URL(origin).host);
  if (!thread || !pack || !row) throw invalid();
  const key = await save(root, "link", { thread, pack, row, origin, expires: Date.now() + 300000 });
  return `${origin}/?${new URLSearchParams({ pack, row, visit: randomBytes(8).toString("hex") })}#pair=${key}`;
}
export async function connection(
  root: string,
  action: "pair" | "resume" | "disconnect",
  key: string,
  origin: string,
  pack: string,
  row: string,
) {
  const path = file(root, action === "pair" ? "link" : "tab", key);
  try {
    const ticket: Ticket = JSON.parse(await readFile(path, "utf8"));
    if (
      ticket.origin !== origin ||
      (action === "pair" && (pack !== ticket.pack || row !== ticket.row))
    )
      throw invalid();
    // Atomically move the ticket out of circulation before issuing a tab session.
    if (action === "pair") {
      const consumed = file(root, "spent", randomBytes(32).toString("hex"));
      await rename(path, consumed);
      await unlink(consumed);
    } else if (action === "disconnect" || ticket.expires <= Date.now()) await unlink(path);
    if (action === "disconnect") return null;
    if (ticket.expires <= Date.now()) throw invalid();
    const expires = action === "pair" ? Date.now() + 8 * 3600000 : ticket.expires;
    const session = action === "pair" ? await save(root, "tab", { ...ticket, expires }) : key;
    return { session, thread: ticket.thread, expires };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      if (action === "disconnect") return null;
      throw invalid();
    }
    throw error;
  }
}
