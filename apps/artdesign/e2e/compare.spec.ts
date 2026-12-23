// Issue #1246: two takes in the same frame, and a favourite and a note that never touch the pack.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { addTake, easel, openPiece, picture, takes, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const row = "assets:bd.egans-end";
const { storyDir } = workspace();

test("takes slide in one frame or sit side by side, and different shapes say so", async ({
  page,
}) => {
  await openPiece(page, row);
  await addTake(page, row, "red.png", await picture("#a22"));
  await addTake(page, row, "blue.png", await picture("#22a"));
  await addTake(page, row, "square.png", await picture("#2a2", 1000, 1000));
  await page.reload();
  await view(page, "Compare");
  const names = await takes(page).evaluateAll((all) =>
    all.map((item) => item.getAttribute("aria-label")),
  );
  const [red, blue, square] = names.slice(-3) as [string, string, string];
  await takes(page)
    .nth(names.length - 2)
    .click();
  await page.getByRole("combobox", { name: "Compare with" }).selectOption({ label: red });
  const slider = page.getByRole("slider", { name: `Slide between ${red} and ${blue}` });
  const colourAt = async (share: number) => {
    const box = await slider.boundingBox();
    if (!box) throw new Error("no slider");
    const clip = { x: box.x + box.width * share, y: box.y + box.height * 0.2, width: 1, height: 1 };
    const shot = (await page.screenshot({ clip })).toString("base64");
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      const at = canvas.getContext("2d");
      at?.drawImage(image, 0, 0);
      const [r = 0, , b = 0] = at?.getImageData(0, 0, 1, 1).data ?? [];
      return r > b ? "red" : "blue";
    }, shot);
  };
  await expect(easel(page).locator("img.fit")).toHaveCount(2);
  await expect.poll(() => colourAt(0.3)).toBe("red");
  await expect.poll(() => colourAt(0.7)).toBe("blue");
  // By hand, then by keyboard: the arrows move the slider and leave the take alone.
  await slider.click({ position: { x: 20, y: 40 } });
  await expect.poll(() => colourAt(0.3)).toBe("blue");
  await slider.focus();
  await page.keyboard.press("End");
  await expect.poll(() => colourAt(0.7)).toBe("red");
  await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveValue("99");
  await expect(page.getByText(/Different shapes/)).toHaveCount(0);

  await page.getByRole("button", { name: "Side by side" }).click();
  await expect(slider).toHaveCount(0);
  const [left, right] = await easel(page).locator("figure").all();
  const [a, b] = [await left?.boundingBox(), await right?.boundingBox()];
  expect((a?.x ?? 0) + (a?.width ?? 0)).toBeLessThanOrEqual(b?.x ?? 0);

  await takes(page).last().click();
  await expect(page.getByText(/^Different shapes: 16:9 and square\./)).toBeVisible();
  await expect(page.getByRole("heading", { name: square })).toBeVisible();
});

test("a favourite and a note survive a restart and leave the pack alone", async ({ page }) => {
  const files = ["pack.json"].map((name) => join(storyDir, name));
  const before = files.map((name) => readFileSync(name));
  await openPiece(page, row);
  await addTake(page, row, "kept.png", await picture("#765"));
  await page.reload();
  await view(page, "Compare");
  await takes(page).last().click();
  await page.getByRole("button", { name: "☆ Favourite" }).click();
  await expect(takes(page).last()).toHaveAccessibleName(/, favourite$/);
  const note = page.getByRole("textbox", { name: /^Note on/ });
  await note.fill("The keep reads at a distance.");
  await expect(page.getByText("Saved on this computer")).toBeVisible();
  // Typed and left at once: the words are still kept.
  await note.fill("The keep reads at a distance. The sky is flat.");
  await takes(page).first().click();
  await expect(note).toHaveValue("");
  await page.goto("about:blank");
  await openPiece(page, row);
  await view(page, "Compare");
  await takes(page).last().click();
  await expect(note).toHaveValue("The keep reads at a distance. The sky is flat.");
  await expect(page.getByRole("button", { name: "★ Favourite" })).toBeVisible();
  expect(files.map((name) => readFileSync(name))).toEqual(before);
});
