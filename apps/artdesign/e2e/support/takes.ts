// Takes for the easel's specs: pictures made here and added the way the app adds them.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { STORY_ID, workspace } from "./workspace.ts";

/** A plain picture with a white square in its middle. */
export const picture = (background: string, width = 1600, height = 900): Promise<Buffer> =>
  getSharp(
    undefined,
    undefined,
  )({ create: { width, height, channels: 3, background } })
    .composite([
      { input: { create: { width: 200, height: 200, channels: 3, background: "#fff" } } },
    ])
    .png()
    .toBuffer();

/** A 440 Hz tone as a WAV: `level` is its height, 0 to 1. */
export function tone(seconds: number, level: number): Buffer {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + samples * 2, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    bytes.writeInt16LE(
      Math.round(Math.sin((i * 440 * 2 * Math.PI) / rate) * level * 32767),
      44 + i * 2,
    );
  return bytes;
}

/** One black dot: the smallest picture that opens. */
export const DOT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

/** Put a take of a piece on this computer. The page must be open. */
export async function addTake(
  page: Page,
  row: string,
  name: string,
  buffer: Buffer,
  pack = STORY_ID,
) {
  const response = await page.request.post("/api/workbench", {
    headers: { origin: new URL(page.url()).origin },
    multipart: {
      action: "import",
      pack,
      row,
      file: { name, mimeType: "image/png", buffer },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

export const easel = (page: Page): Locator => page.getByRole("main", { name: "Easel" });
export const takes = (page: Page): Locator =>
  page.getByRole("list", { name: "Takes" }).getByRole("button");
export const openPiece = (page: Page, row: string, pack = STORY_ID) =>
  page.goto(`/?pack=${pack}&row=${encodeURIComponent(row)}`);
export const view = (page: Page, name: string): Promise<void> =>
  page.getByRole("navigation", { name: "Views" }).getByRole("button", { name }).click();

/** Run a spec on the story and put its pack back after, with any take it used. */
export async function onStory(job: () => Promise<void>): Promise<void> {
  const { storyDir } = workspace();
  const files = ["pack.json", "gamefoundry.json"].map((name) => join(storyDir, name));
  const read = (file: string) => {
    try {
      return readFileSync(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  };
  const media = join(storyDir, "media");
  const before = files.map(read);
  const list = () => (existsSync(media) ? readdirSync(media) : []);
  const kept = new Set(list());
  try {
    await job();
  } finally {
    files.forEach((file, at) => {
      const bytes = before[at];
      if (bytes) writeFileSync(file, bytes);
      else rmSync(file, { force: true });
    });
    for (const name of list()) {
      if (name.startsWith("take-") && !kept.has(name))
        rmSync(join(media, name), { recursive: true });
    }
  }
}
