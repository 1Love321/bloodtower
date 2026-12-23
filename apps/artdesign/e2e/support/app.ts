// Driving the Artdesign page: open a pack (and a row's focus editor), and wait for a write to end.
import { expect, type Locator, type Page } from "@playwright/test";

/** Open `pack` with `row`'s Details, and wait for its focus editor. */
export async function openRow(
  page: Page,
  pack: string,
  rowKey: string,
  id: string,
): Promise<Locator> {
  await page.goto(`/?pack=${encodeURIComponent(pack)}&row=${encodeURIComponent(rowKey)}&details=1`);
  const editor = page.getByRole("complementary", { name: `Editor: ${id}` });
  await expect(editor).toBeVisible();
  return editor;
}

/** From the easel to the piece's Details. */
export const openDetails = (page: Page): Promise<void> =>
  page.getByRole("button", { name: "Details", exact: true }).click();

/** Open `pack` as the plain list of every piece. */
export async function openList(page: Page, pack: string, view?: string): Promise<void> {
  await page.goto(`/?pack=${encodeURIComponent(pack)}&view=list`);
  if (view) await page.getByRole("tab", { name: view }).click();
}

/** The Center Stage: where an editor draws its canvas and preview. */
export const stage = (page: Page): Locator => page.getByRole("main", { name: "Center Stage" });

/** The one Save, at the bottom of the inspector. */
export const saveButton = (page: Page): Locator =>
  page.getByRole("region", { name: "Save changes" }).getByRole("button", { name: "Save" });

/** Open one of the inspector's tabs. */
export async function openTab(editor: Locator, name: string): Promise<void> {
  await editor.getByRole("tab", { name, exact: true }).click();
}

/** Wait until no write is running: the Compile button reads "Compile" again and is enabled. */
export async function idle(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Compile", exact: true })).toBeEnabled();
}
