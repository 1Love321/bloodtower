// Issue #997: redo, render (with a stub PACK_STUDIO_RENDERER) and drop-in only ever make drafts;
// approving to final takes the author's confirm dialog, and the route refuses it without one.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { idle, openRow, openTab } from "./support/app.ts";
import { png, readManifest, readPack } from "./support/packs.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const id = "portrait.hero-c";
const rowKey = `assets:${id}`;
const asset = (assetId: string) => readPack(ws.baseDir).assets[assetId];

/** Open the Studio drawer from the top bar. */
async function openStudio(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Missing \(\d+\)$/ }).click();
  await expect(page.getByRole("dialog", { name: "Studio" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

// Issue #1013: the Row studio sits under the focus editor. Every control in it is driven with the
// mouse here, at the 1440x900 viewport, with the editor open; the editor stays on screen and usable.

test("the focus editor stays on screen and usable over the Row studio", async ({ page }) => {
  const before = asset(id);
  const editor = await openRow(page, BASE_ID, rowKey, id);
  await expect(editor).toBeInViewport();
  await openTab(editor, "Media & Takes");
  const take = editor.getByLabel("New take file");
  await take.click();
  await expect(take).toBeFocused();
  await page.keyboard.type("x.webp");
  await expect(take).toHaveValue("x.webp");
  await expect(editor.getByRole("button", { name: "Add take" })).toBeEnabled();
  // Nothing is saved: the typed take is left unsubmitted.
  expect(asset(id)).toEqual(before);
});

test("redo of a final asset makes it a draft with no file", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, rowKey, id);
  const studio = page.getByRole("region", { name: "Row studio" });
  await openTab(editor, "Media & Takes");
  const note = studio.getByLabel("Redo note");
  await note.click();
  await expect(note).toBeFocused();
  await page.keyboard.type("Too dark; light the face.");
  await expect(note).toHaveValue("Too dark; light the face.");
  await expect(studio.getByRole("button", { name: "Redo" })).toBeDisabled();
  const final = studio.getByLabel("Redo a final asset");
  await final.check();
  await expect(final).toBeChecked();
  await studio.getByRole("button", { name: "Redo" }).click();
  // The editor can still be scrolled back into view and used after the studio was.
  await editor.getByLabel("New take file").click();
  await expect(editor.getByLabel("New take file")).toBeFocused();
  await expect
    .poll(() => asset(id))
    .toEqual({
      type: "atomic",
      kind: "portrait",
      rejects: [`assets/${id}.webp`],
      redo: "Too dark; light the face.",
      status: "draft",
    });
  await idle(page);
});

test("render makes the missing picture as a draft", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await openStudio(page);
  const panel = page.getByRole("region", { name: "Asset studio" });
  await panel.getByLabel("Only").selectOption("picture");
  await panel.getByRole("button", { name: "Render" }).click();
  await expect(page.getByRole("region", { name: "Render result" })).toContainText(
    "1 made (draft), 0 failed",
  );
  await expect
    .poll(() => asset(id))
    .toEqual({
      type: "atomic",
      kind: "portrait",
      // The second take of the asset: the first is in `rejects`.
      file: `portraits/${id}.2.png`,
      rejects: [`assets/${id}.webp`],
      redo: "Too dark; light the face.",
      status: "draft",
    });
  expect(existsSync(join(ws.baseDir, "portraits", `${id}.2.png`))).toBe(true);
  // Compile on save put the new take in the runtime pack.
  await expect.poll(() => readManifest(ws.packsDir, BASE_ID)?.assets?.[id]?.file).toMatch(/\.png$/);
  await idle(page);
});

test("a dropped file is added as a draft", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await openStudio(page);
  const drop = page.getByRole("region", { name: "Drop files" });
  await drop.locator('input[type="file"]').setInputFiles({
    name: "e2e-drop.png",
    mimeType: "image/png",
    buffer: png(),
  });
  const item = drop.getByRole("group", { name: "e2e-drop.png" });
  await expect(item.getByLabel("Id")).toHaveValue("e2e-drop");
  await item.getByRole("button", { name: "Add as draft" }).click();
  await expect
    .poll(() => asset("e2e-drop"))
    .toEqual({ type: "atomic", kind: "image", status: "draft", file: "images/e2e-drop.png" });
  expect(existsSync(join(ws.baseDir, "images", "e2e-drop.png"))).toBe(true);
  await idle(page);
});

test("approve to final needs the confirm dialog", async ({ page }) => {
  // The route refuses an approval without the confirmation the button sends.
  const refused = await page.request.post("/api/studio/approve", {
    data: { pack: BASE_ID, row: rowKey },
  });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.code).toBe("GF_APPROVE_CONFIRM");
  expect(asset(id).status).toBe("draft");

  await openTab(await openRow(page, BASE_ID, rowKey, id), "Media & Takes");
  const studio = page.getByRole("region", { name: "Row studio" });
  const approve = studio.getByRole("button", { name: "Approve to final" });

  // Cancelling the dialog approves nothing.
  const messages: string[] = [];
  page.once("dialog", async (dialog) => {
    messages.push(dialog.message());
    await dialog.dismiss();
  });
  await approve.click();
  await expect
    .poll(() => messages)
    .toEqual([`Approve ${id} to final? It ships in the next release.`]);
  expect(asset(id).status).toBe("draft");

  page.once("dialog", async (dialog) => {
    messages.push(dialog.message());
    await dialog.accept();
  });
  await approve.click();
  await expect.poll(() => asset(id)?.status).toBe("final");
  expect(messages).toHaveLength(2);
  expect(asset(id).redo).toBeUndefined();
  await expect(studio.getByRole("button", { name: "Approve to final" })).toHaveCount(0);
  await idle(page);
});
