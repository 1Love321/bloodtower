// Issue #1239: two tabs on one piece. Neither may erase the other's saved work without being asked.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { idle, openList, openRow, saveButton } from "./support/app.ts";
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
  await page.getByRole("button", { name: "Discard my changes and load the newer version" }).click();
  await expect(page.getByLabel("Spoken text")).toHaveValue("Changed on disk.");
  expect(words()).toBe("Changed on disk.");
});

test("the art direction keeps both versions too, and discarding loads the newer one", async ({
  page,
}) => {
  const sidecar = join(baseDir, "gamefoundry.json");
  const was = existsSync(sidecar) ? readFileSync(sidecar) : undefined;
  const saveArt = (text: string, opened: string) =>
    page.request.post("/api/authoring", { data: { pack: BASE_ID, op: "art", text, opened } });
  try {
    expect((await saveArt("Ink and brass.", "")).ok()).toBe(true);
    await openList(page, BASE_ID);
    await page.getByRole("button", { name: /^Missing/ }).click();
    const art = page.getByLabel(/^Art direction/);
    await expect(art).toHaveValue("Ink and brass.");
    expect((await saveArt("Theirs.", "Ink and brass.")).ok()).toBe(true);

    await art.fill("Mine.");
    await page.getByRole("button", { name: "Save art direction" }).click();
    await page
      .getByRole("button", { name: "Discard my changes and load the newer version" })
      .click();
    await expect(art).toHaveValue("Theirs.");
    await art.fill("Mine, after reading theirs.");
    await page.getByRole("button", { name: "Save art direction" }).click();
    await expect
      .poll(() => JSON.parse(readFileSync(sidecar, "utf8")).artDirection)
      .toBe("Mine, after reading theirs.");
    await idle(page);
  } finally {
    if (was) writeFileSync(sidecar, was);
    else rmSync(sidecar, { force: true });
  }
});
