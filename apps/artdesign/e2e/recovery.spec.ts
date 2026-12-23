// Issue #1240: unsaved work comes back after a reload or a crash, and only then.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { idle, openRow, openTab, saveButton } from "./support/app.ts";
import { readPack } from "./support/packs.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

const id = "vo.narrator.battle-round-won";
const key = `assets:${id}`;
const { baseDir } = workspace();
const file = join(baseDir, "pack.json");
type Line = { text?: string; prompt?: string; lore?: string };
const line = () => readPack(baseDir).assets[id] as Line;
const onDisk = (change: Line) => {
  const pack = readPack(baseDir);
  Object.assign(pack.assets[id] as Line, change);
  writeFileSync(file, JSON.stringify(pack));
};

const words = (page: Page) => page.getByLabel("Spoken text");
const offer = (page: Page) => page.getByRole("region", { name: "Unsaved work" });
const kept = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("artdesign.unsaved ")));

let before: Buffer;
test.beforeEach(({ page }) => {
  before = readFileSync(file);
  page.on("dialog", (dialog) => dialog.accept());
});
test.afterEach(() => {
  writeFileSync(file, before);
});

test("a reload offers the unsaved words back, and saving them leaves nothing behind", async ({
  page,
}) => {
  const was = line().text;
  await openRow(page, BASE_ID, key, id);
  await expect(offer(page)).toHaveCount(0);
  await words(page).fill("Not saved yet.");
  await page.getByRole("textbox", { name: "Prompt" }).fill("Low and slow.");
  await page.reload();

  // Nothing goes back by itself.
  await expect(offer(page)).toContainText("Not saved yet.");
  await expect(offer(page)).toContainText("Low and slow.");
  await expect(words(page)).toHaveValue(was ?? "");
  expect(line().text).toBe(was);

  await offer(page).getByRole("button", { name: "Restore" }).click();
  await expect(words(page)).toHaveValue("Not saved yet.");
  await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveValue("Low and slow.");
  await expect(offer(page)).toHaveCount(0);
  await saveButton(page).click();
  await expect.poll(() => line().prompt).toBe("Low and slow.");
  expect(line().text).toBe("Not saved yet.");
  await idle(page);
  await expect.poll(() => kept(page)).toEqual([]);
  await page.reload();
  await expect(words(page)).toHaveValue("Not saved yet.");
  await expect(offer(page)).toHaveCount(0);
});

test("discarding leaves nothing behind, in the editor, on the way out or in the offer", async ({
  page,
}) => {
  await openRow(page, BASE_ID, key, id);
  await words(page).fill("Dropped in the editor.");
  await expect.poll(() => kept(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect.poll(() => kept(page)).toEqual([]);

  await words(page).fill("Dropped on the way out.");
  await page.getByRole("button", { name: "Close editor" }).click();
  await expect(words(page)).toHaveCount(0);
  expect(await kept(page)).toEqual([]);

  await openRow(page, BASE_ID, key, id);
  await words(page).fill("Dropped in the offer.");
  await page.reload();
  await offer(page).getByRole("button", { name: "Discard this copy" }).click();
  await expect(offer(page)).toHaveCount(0);
  expect(await kept(page)).toEqual([]);
});

test("a piece saved again since shows both versions first, and keeps the rest of the newer one", async ({
  page,
}) => {
  await openRow(page, BASE_ID, key, id);
  await words(page).fill("Mine.");
  onDisk({ text: "Theirs.", prompt: "Their delivery." });
  await page.reload();
  await expect(offer(page)).toContainText("saved again since");
  await expect(offer(page).getByText("Yours Mine.")).toBeVisible();
  await expect(offer(page).getByText("Saved since Theirs.")).toBeVisible();
  await expect(words(page)).toHaveValue("Theirs.");

  await offer(page).getByRole("button", { name: "Restore" }).click();
  await expect(words(page)).toHaveValue("Mine.");
  await saveButton(page).click();
  await expect.poll(() => line().text).toBe("Mine.");
  expect(line().prompt).toBe("Their delivery.");
});

test("another tab's work is offered only once that tab is gone", async ({ page, context }) => {
  const other = await context.newPage();
  await openRow(other, BASE_ID, key, id);
  await words(other).fill("Still being written.");
  await expect.poll(() => kept(other)).toHaveLength(1);
  await openRow(page, BASE_ID, key, id);
  await page.waitForTimeout(500);
  await expect(offer(page)).toHaveCount(0);
  await other.close();
  await expect(offer(page)).toContainText("Still being written.");
});

test("a line edited inside its character comes back there", async ({ page }) => {
  await openRow(page, BASE_ID, "characters:narrator", "narrator");
  const dialog = async () => {
    await openTab(page.getByRole("complementary", { name: "Editor: narrator" }), "Dialog");
    return page.getByLabel(`Text of ${id}`);
  };
  const field = await dialog();
  await field.fill("Said by the narrator.");
  await page.reload();
  await expect(offer(page)).toContainText("Said by the narrator.");
  await offer(page).getByRole("button", { name: "Restore" }).click();
  await expect(await dialog()).toHaveValue("Said by the narrator.");
  await saveButton(page).click();
  await expect.poll(() => line().text).toBe("Said by the narrator.");
  await idle(page);
  await expect.poll(() => kept(page)).toEqual([]);
});

test("the editor works, and says so, when the browser keeps nothing", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await openRow(page, BASE_ID, key, id);
  await words(page).fill("Saved without a copy.");
  await expect(page.getByText("This browser cannot keep a copy")).toBeVisible();
  await saveButton(page).click();
  await expect.poll(() => line().text).toBe("Saved without a copy.");
});
