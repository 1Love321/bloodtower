// Issue #997: base mode opens the base pack read/write; story mode opens the story over a read-only
// base, shows inherited rows read-only, and the server refuses a write to one (GF_BASE_READONLY).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openRow, saveButton } from "./support/app.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const baseBytes = () => readFileSync(join(ws.baseDir, "pack.json"), "utf8");

test("base mode opens the base pack read/write", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await expect(page.getByText("base: read/write")).toBeVisible();
  const editor = await openRow(page, BASE_ID, "assets:pool.silence", "pool.silence");
  await expect(editor.getByRole("note")).toHaveCount(0);
  await expect(editor.getByLabel("Add variant")).toBeEnabled();
});

test("story mode shows inherited rows read-only and refuses a write", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}`);
  await expect(page.getByText("story: The Ruined Keep, over base (read-only)")).toBeVisible();

  const id = "vo.narrator.battle-round-won";
  const editor = await openRow(page, STORY_ID, `assets:${id}`, id);
  await expect(editor.getByRole("note")).toContainText("Inherited from base");
  await expect(editor.getByText("base", { exact: true }).first()).toBeVisible();
  await expect(editor.getByLabel("Spoken text")).toBeDisabled();
  await expect(saveButton(page)).toBeDisabled();
  await expect(editor.getByRole("button", { name: "Override in this story" })).toBeEnabled();
  // The raw JSON is shown, not editable.
  await expect(editor.getByRole("button", { name: "Save JSON" })).toHaveCount(0);

  // A write that skips the UI is refused by the server, and the base pack is untouched.
  const before = baseBytes();
  const response = await page.request.put("/api/entry", {
    data: {
      pack: STORY_ID,
      row: `assets:${id}`,
      value: { type: "atomic", kind: "voice", text: "not allowed" },
      opened: null,
    },
  });
  expect(response.status()).toBe(403);
  expect((await response.json()).error.code).toBe("GF_BASE_READONLY");
  expect(baseBytes()).toBe(before);
});
