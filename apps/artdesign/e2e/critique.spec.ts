// Issue #1250: a second opinion says what it read and has not seen. GameFoundry is simulated.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { addTake, onStory, openPiece, picture, takes, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

test("an opinion explains itself, goes stale and changes nothing", async ({ page }) => {
  const pack = join(workspace().storyDir, "pack.json");
  const before = readFileSync(pack);
  const sim = newGamefoundry();
  const stop = await startGamefoundry(sim);
  try {
    await onStory(async () => {
      const row = "assets:place.citadel";
      await openPiece(page, row);
      await addTake(page, row, "red.png", await picture("#a33", 1600, 900));
      await addTake(page, row, "blue.png", await picture("#33a", 1600, 900));
      await page.reload();
      await view(page, "Review");
      const note = page.getByRole("region", { name: "Second opinion" });
      await page.getByRole("button", { name: "Second opinion", exact: true }).click();
      await note.getByRole("button", { name: "Get a second opinion" }).click();
      await expect(note.getByRole("alert")).toContainText("No language model is installed.");
      await expect(note.getByRole("article")).toHaveCount(0);

      sim.model = true;
      await note.getByRole("button", { name: "Get a second opinion" }).click();
      const said = note.getByRole("article");
      await expect(said.locator("p").first()).toHaveText(
        /^This note has not seen the picture\. It read the brief .* with Take \d+ on the easel/,
      );
      await expect(said).toContainText("Let the sack fall into shadow.");
      await expect(note.getByText(/^Out of date/)).toHaveCount(0);
      expect(readFileSync(pack)).toEqual(before);

      // Another picture is not the one it was about. Back on that one, the note holds again.
      const chosen = takes(page).and(page.locator('[aria-pressed="true"]'));
      const first = await chosen.getAttribute("aria-label");
      await takes(page).and(page.locator('[aria-pressed="false"]')).first().click();
      await expect(note.getByText("Out of date: the take changed since.")).toBeVisible();
      await page.getByRole("button", { name: first ?? "", exact: true }).click();
      await expect(note.getByText(/^Out of date/)).toHaveCount(0);

      await view(page, "Develop");
      await page.getByRole("button", { name: "+ Keep out" }).click();
      await page.keyboard.type("Banners.");
      await expect(note.getByRole("button", { name: "Ask again" })).toBeDisabled();
      await page.getByRole("button", { name: "Save brief" }).click();
      await expect(note.getByText("Out of date: the brief changed since.")).toBeVisible();
    });
  } finally {
    await stop();
  }
});
