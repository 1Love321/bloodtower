// Issue #1027: opening a pack lands on the Beats view (every Engine Beat Registry beat), the beats
// filter, a beat lists the assets it plays, and a bound asset opens in its own focus editor with a
// way back to the beat that keeps the filters and the live preview.
import { listBeats } from "@dark-tower/pack-core";
import { expect, test } from "@playwright/test";
import { idle, openTab, saveButton, stage } from "./support/app.ts";
import { readPack } from "./support/packs.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();

test("a pack opens on Beats & Scenes listing every registry beat", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  const beatsView = page.getByRole("tab", { name: "Beats & Scenes" });
  await expect(beatsView).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("table", { name: "Beats" }).locator("tbody tr")).toHaveCount(
    listBeats().length,
  );
  // The other views are one click away.
  const all = page.getByRole("tab", { name: "All Assets" });
  await all.click();
  await expect(all).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("table", { name: "Beats" })).toHaveCount(0);
  await beatsView.click();
  await expect(page.getByRole("table", { name: "Beats" })).toBeVisible();
});

test("a row in the URL still opens that row", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}&row=${encodeURIComponent("characters:narrator")}`);
  await expect(page.getByRole("tab", { name: "Characters & NPCs" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("complementary", { name: "Editor: narrator" })).toBeVisible();
});

test("filter beats, open one, edit a bound asset and come back to the beat", async ({ page }) => {
  const id = "vo.narrator.battle-fall";
  await page.goto(`/?pack=${BASE_ID}`);
  const beats = page.getByRole("table", { name: "Beats" });
  const rowOf = (beatId: string) => beats.getByRole("row").filter({ hasText: beatId });

  // Filters: search, origin, channel (voice means a bound voice asset) and status narrow the list.
  await page.getByLabel("Search beats").fill("battle.defeat");
  await expect(rowOf("battle.defeat")).toBeVisible();
  await expect(rowOf("battle.start")).toHaveCount(0);
  await page.locator(".filter-options summary").click();
  await page.getByLabel("Beat origin").selectOption("unbound");
  await expect(rowOf("battle.defeat")).toHaveCount(0);
  await page.getByLabel("Beat origin").selectOption("base");
  await expect(rowOf("battle.defeat")).toBeVisible();
  await page.getByLabel("Channel").selectOption("ambient");
  await expect(rowOf("battle.defeat")).toHaveCount(0);
  await page.getByLabel("Channel").selectOption("voice");
  await expect(rowOf("battle.defeat")).toBeVisible();
  await page.getByLabel("Beat status").selectOption("missing");
  await expect(rowOf("battle.defeat")).toHaveCount(0);
  await page.getByLabel("Beat status").selectOption("final");
  await expect(rowOf("battle.defeat")).toBeVisible();

  // Open the beat: its details, bindings and every bound asset with type and status.
  await rowOf("battle.defeat").press("Enter");
  const beat = page.getByRole("complementary", { name: "Editor: battle.defeat" });
  await expect(beat).toBeVisible();
  await expect(beat.getByRole("region", { name: "Base bindings" })).toContainText("battle-defeat");
  const bound = beat.getByRole("region", { name: "Bound assets" });
  const item = bound.getByRole("listitem").filter({ hasText: id });
  await expect(item).toContainText("audio");
  await expect(item).toContainText("final");
  await expect(stage(page).getByRole("region", { name: "Live preview" })).toBeVisible();

  // Open a bound asset in its own editor, with the live preview still there, and edit it.
  await bound.getByRole("button", { name: `Open ${id}` }).press("Enter");
  const voice = page.getByRole("complementary", { name: `Editor: ${id}` });
  await expect(voice).toBeVisible();
  await expect(stage(page).getByRole("region", { name: "Live preview" })).toBeVisible();
  await voice.getByLabel("Spoken text").fill("The tower is lost.");
  await saveButton(page).click();
  await expect.poll(() => readPack(ws.baseDir).assets[id]?.text).toBe("The tower is lost.");
  await idle(page);

  // Back to the beat: the filters are as they were, and the live preview is still there.
  await page.getByRole("button", { name: "Back to beat" }).press("Enter");
  await expect(beat).toBeVisible();
  await expect(page.getByLabel("Search beats")).toHaveValue("battle.defeat");
  await expect(page.getByLabel("Beat origin")).toHaveValue("base");
  await expect(page.getByLabel("Channel")).toHaveValue("voice");
  await expect(page.getByLabel("Beat status")).toHaveValue("final");
  await expect(rowOf("battle.start")).toHaveCount(0);
  await expect(stage(page).getByRole("region", { name: "Live preview" })).toBeVisible();
});

test("in a story, an inherited base asset opens read-only", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}`);
  const beats = page.getByRole("table", { name: "Beats" });
  await beats.getByRole("row").filter({ hasText: "day.dawn" }).click();
  const beat = page.getByRole("complementary", { name: "Editor: day.dawn" });
  await beat.getByRole("button", { name: "Open bd.dawn", exact: true }).click();
  const image = page.getByRole("complementary", { name: "Editor: bd.dawn" });
  await expect(image.getByRole("note")).toContainText("Inherited from base");
  await openTab(image, "Media & Takes");
  await expect(image.getByRole("button", { name: "Add take" })).toBeDisabled();
  await page.getByRole("button", { name: "Back to beat" }).press("Enter");
  await expect(page.getByRole("complementary", { name: "Editor: day.dawn" })).toBeVisible();
});
