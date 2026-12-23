// Issue #1244: a pack opens as its artwork, and every piece can be reached by eye, search and keyboard.
import { expect, test } from "@playwright/test";
import { BASE_ID, STORY_ID } from "./support/workspace.ts";

test("every piece hangs on the wall once, under a name and not an id", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}&view=list`);
  const all = await page.getByRole("table", { name: "All Assets" }).locator("tbody tr").count();
  const ids = await page.locator("table .item > .mono").allTextContents();
  await page.goto(`/?pack=${BASE_ID}`);
  const tiles = page.locator(".tile");
  expect(await tiles.count()).toBeGreaterThanOrEqual(all);
  const names = new Set(
    await page.locator(".tile-name > span").evaluateAll((all) => all.map((el) => el.textContent)),
  );
  // An id with a dot in it is never a name.
  expect(ids.filter((id) => /[.~]/.test(id) && names.has(id))).toEqual([]);
});

test("find a piece by its words, open it, and come back with the browser's Back", async ({
  page,
}) => {
  await page.goto(`/?pack=${BASE_ID}`);
  const tiles = page.locator(".tile:visible");
  await expect(tiles.first()).toBeVisible();
  await page.keyboard.press("/");
  await page.keyboard.type("bd.dawn");
  await expect(tiles).toHaveCount(1);
  await tiles.press("Enter");
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
  // The place is in the address, so a reload keeps it.
  await page.reload();
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("main", { name: "Wall" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
});

test("the arrow keys walk the wall by where the tiles are", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}`);
  const tiles = page.locator(".tile:visible");
  await tiles.first().focus();
  await page.keyboard.press("ArrowDown");
  const focused = page.locator(".tile:focus");
  await expect(focused).toHaveCount(1);
  const [top, next] = [await tiles.first().boundingBox(), await focused.boundingBox()];
  expect(next?.y ?? 0).toBeGreaterThan(top?.y ?? 0);
  await page.keyboard.press("ArrowUp");
  await expect(tiles.first()).toBeFocused();
});

test("the first screen shows its artwork, at tile size", async ({ page }) => {
  const sizes: number[] = [];
  page.on("response", (response) => {
    if (response.url().includes("size=small"))
      sizes.push(Number(response.headers()["content-length"] ?? 0));
  });
  await page.goto(`/?pack=${STORY_ID}`);
  const shown = page.locator(".tile img").first();
  await expect
    .poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  expect(Math.max(...sizes)).toBeLessThan(200_000);
});

test("the wall fits a narrow window", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?pack=${STORY_ID}`);
  await expect(page.getByRole("main", { name: "Wall" })).toBeVisible();
  expect(
    await page
      .getByRole("main", { name: "Wall" })
      .evaluate((wall) => wall.scrollWidth - wall.clientWidth),
  ).toBe(0);
});
