// Issue #1046: the Quiet Studio shell at the desktop viewport. Read-only: nothing is saved.
import { expect, type Locator, test } from "@playwright/test";
import { BASE_ID, STORY_ID } from "./support/workspace.ts";

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`not on screen: ${locator}`);
  return found;
};

test("a 48px top bar over a 260px sidebar, the stage and a 360px inspector", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  expect(await box(page.getByRole("banner"))).toMatchObject({ y: 0, height: 48 });
  const views = await box(page.getByRole("tablist", { name: "Views" }));
  const stage = await box(page.getByRole("main", { name: "Center Stage" }));
  const inspector = await box(page.getByRole("region", { name: "Inspector" }));
  expect(stage.x).toBe(260);
  expect(views.width).toBeLessThanOrEqual(260);
  expect(inspector.width).toBe(360);
  expect(inspector.x + inspector.width).toBe(1440);
  // The page itself never scrolls: each column scrolls on its own.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(900);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(17, 18, 20)");
});

test("a bucket lists its items, and a picked item is on the stage and in the inspector", async ({
  page,
}) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await page.getByRole("tab", { name: "Locations" }).click();
  await page.getByRole("table", { name: "Locations" }).getByText("bd.dawn").click();
  const stage = page.getByRole("main", { name: "Center Stage" });
  await expect(stage.getByRole("heading", { name: "bd.dawn" })).toBeVisible();
  await expect(stage.getByRole("region", { name: "Painting stage" }).locator("img")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
});

test("grouping the list keeps the thumbnail and status columns narrow", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await page.getByRole("tab", { name: "All Assets" }).click();
  const list = page.getByRole("table", { name: "All Assets" });
  await page.locator(".filter-options summary").click();
  await page.getByLabel("Group").selectOption("status");
  await expect(list.locator("tr.group").first()).toBeVisible();
  const cells = list.locator("tbody tr:not(.group)").first().locator("td");
  expect((await box(cells.nth(0))).width).toBeLessThanOrEqual(49);
  expect((await box(cells.nth(2))).width).toBeLessThanOrEqual(69);
});

test("opening the drawer leaves the columns in place and takes the focus", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  // A short list, so nothing but the grid holds the columns at full height.
  await page.getByRole("tab", { name: "Items & Relics" }).click();
  const stage = page.locator("main");
  const before = await box(stage);
  await page.getByRole("button", { name: /^Missing \(\d+\)$/ }).click();
  await expect(page.getByRole("dialog", { name: "Studio" })).toBeFocused();
  expect(await box(stage)).toEqual(before);
});

test("the drawer keeps its content when Back changes the pack under it", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await page.getByLabel("Pack").selectOption(STORY_ID);
  await expect(page.getByText(/^story: /)).toBeVisible();
  await page.getByRole("button", { name: /^Missing \(\d+\)$/ }).click();
  const drawer = page.getByRole("dialog", { name: "Studio" });
  await expect(drawer.getByRole("button", { name: "Needs" })).toBeVisible();
  await page.goBack();
  await expect(page.getByText("base: read/write")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Needs" })).toBeVisible();
});

test("the Studio drawer slides over and closes on Escape", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  const drawer = page.getByRole("dialog", { name: "Studio" });
  await expect(drawer).toHaveCount(0);
  const missing = page.getByRole("button", { name: /^Missing \(\d+\)$/ });
  await missing.click();
  await expect(drawer.getByRole("button", { name: "Needs" })).toBeInViewport();
  await expect(drawer.getByText("Drop in")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(missing).toBeFocused();
});
