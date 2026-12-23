// Issue #1239: two tabs on one piece. Neither may erase the other's saved work without being asked.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { idle, openRow, saveButton } from "./support/app.ts";
import { readPack } from "./support/packs.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

const id = "vo.narrator.battle-round-won";
const { baseDir } = workspace();
const file = join(baseDir, "pack.json");
const words = () => (readPack(baseDir).assets[id] as { text?: string }).text;

let before: Buffer;
test.beforeEach(() => {
  before = readFileSync(file);
});
test.afterEach(() => {
  writeFileSync(file, before);
});

test("the second tab is told, keeps its words, and chooses", async ({ page, context }) => {
  const other = await context.newPage();
  await openRow(page, BASE_ID, `assets:${id}`, id);
  await openRow(other, BASE_ID, `assets:${id}`, id);

  await page.getByLabel("Spoken text").fill("From the first tab.");
  await saveButton(page).click();
  await idle(page);
  await expect.poll(words).toBe("From the first tab.");

  await other.getByLabel("Spoken text").fill("From the second tab.");
  await saveButton(other).click();
  const alert = other.getByRole("alert").filter({ hasText: "GF_EDIT_CONFLICT" });
  await expect(alert).toBeVisible();
  await expect(other.getByLabel("Spoken text")).toHaveValue("From the second tab.");
  expect(words()).toBe("From the first tab.");
  await alert.getByText("See the newer version").click();
  await expect(alert).toContainText("From the first tab.");

  await alert.getByRole("button", { name: "Keep mine" }).click();
  expect(words()).toBe("From the first tab.");
  await saveButton(other).click();
  await expect.poll(words).toBe("From the second tab.");
});

test("discarding loads the newer version", async ({ page }) => {
  await openRow(page, BASE_ID, `assets:${id}`, id);
  const pack = readPack(baseDir);
  (pack.assets[id] as { text?: string }).text = "Changed on disk.";
  writeFileSync(file, JSON.stringify(pack));

  await page.getByLabel("Spoken text").fill("Mine.");
  await saveButton(page).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Discard mine and load the newer version" }).click();
  await expect(page.getByLabel("Spoken text")).toHaveValue("Changed on disk.");
  expect(words()).toBe("Changed on disk.");
});
