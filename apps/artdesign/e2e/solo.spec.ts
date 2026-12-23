import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openList, openRow } from "./support/app.ts";
import { readPack } from "./support/packs.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

test("review two inherited lanterns by keyboard and return without changing either pack", async ({
  page,
}) => {
  const { baseDir, storyDir } = workspace();
  const file = join(baseDir, "pack.json");
  const before = readFileSync(file);
  const story = readFileSync(join(storyDir, "pack.json"));
  const pack = readPack(baseDir);
  for (const id of ["board.lantern", "board.lantern~extinguished"]) {
    pack.assets[id] = { type: "atomic", kind: "image", file: `${id}.png`, status: "draft" };
    writeFileSync(
      join(baseDir, `${id}.png`),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
  }
  const source = JSON.stringify(pack);
  try {
    writeFileSync(file, source);
    await page.setViewportSize({ width: 740, height: 820 });
    await openList(page, STORY_ID);
    const trigger = page.getByRole("button", { name: "assets.board.lantern", exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const modal = page.getByRole("dialog", { name: "Review drafts" });
    await expect(modal.getByRole("button", { name: "Approve to final" })).toBeEnabled();
    const size = await modal.locator("img").boundingBox();
    await page.keyboard.press("ArrowRight");
    await expect(modal.locator("img")).toHaveAttribute("alt", "board.lantern~extinguished");
    expect(await modal.locator("img").boundingBox()).toEqual(size);
    // Replace the reviewed bytes on disk after the image loaded.
    await expect(modal.getByRole("button", { name: "Approve to final" })).toBeEnabled();
    writeFileSync(join(baseDir, "board.lantern~extinguished.png"), "a different take");
    page.once("dialog", (dialog) => dialog.accept());
    await modal.getByRole("button", { name: "Approve to final" }).click();
    await expect(modal.getByRole("alert")).toContainText("GF_APPROVE_CONFIRM");
    await expect(modal.getByRole("alert")).toContainText("take changed");
    await expect(modal.locator("img")).toBeVisible();
    await expect(modal.getByRole("button", { name: "Approve to final" })).toBeDisabled();
    await page.keyboard.press("ArrowLeft");
    await expect(modal.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("combobox", { name: "Pack", exact: true })).toHaveValue(STORY_ID);
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(readFileSync(join(storyDir, "pack.json"))).toEqual(story);
  } finally {
    writeFileSync(file, before);
  }
});

test("resume a deep link by keyboard without probing Gamefoundry", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(gameart|ai)/.test(r.url())) requests.push(r.url());
  });
  await page.goto(`/?pack=${BASE_ID}&row=assets:bd.dawn`);
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
  await page.goto(`/?pack=${BASE_ID}`);
  await page.getByRole("button", { name: /^Resume · / }).press("Enter");
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
  const width = async (role: "main" | "region", name: string) =>
    page.getByRole(role, { name, exact: true }).evaluate((el) => el.clientWidth);
  expect(await width("main", "Center Stage")).toBeGreaterThan(await width("region", "Inspector"));
  expect(requests).toEqual([]);
});

test("cancel leaving a voice to keep the unsaved line", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}&row=assets:vo.narrator.battle-round-won`);
  const text = page.getByLabel("Spoken text");
  await text.fill("A local edit");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Close editor" }).click();
  await expect(text).toHaveValue("A local edit");
});

test("first visit and removed resume targets still allow keyboard browsing", async ({ page }) => {
  for (const removed of [false, true]) {
    await page.goto(`/?pack=${BASE_ID}`);
    if (removed) {
      await page.evaluate(
        (pack) => localStorage.setItem(`artdesign.resume.${pack}`, "assets:removed"),
        BASE_ID,
      );
      await page.reload();
    }
    await expect(page.getByRole("button", { name: /^Resume · / })).toHaveCount(0);
    await page.getByText("More", { exact: true }).press("Enter");
    await page.getByRole("button", { name: "All pieces as a list" }).press("Enter");
    await expect(page.getByRole("table", { name: "All Assets" })).toBeVisible();
  }
});

test("flat stand-ins say they need art, from the wall to the piece", async ({ page }) => {
  const { baseDir } = workspace();
  const before = readFileSync(join(baseDir, "pack.json"));
  await page.goto(`/?pack=${BASE_ID}`);
  const filter = page.getByRole("button", { name: /^Needs art · \d+$/ });
  const count = Number((await filter.textContent())?.match(/\d+/)?.[0]);
  await filter.press("Enter");
  await expect(page.locator(".tile")).toHaveCount(count);
  await expect(page.locator('.tile[data-need="art"]')).toHaveCount(count);

  await openList(page, BASE_ID);
  await expect(page.getByRole("region", { name: "Release" })).toContainText(
    `${count} pictures are still flat stand-ins. The release checks do not look for this.`,
  );
  // The mark fits its narrow column in the list.
  const mark = page.locator("td.marks:has(.needs-art)").first();
  expect(await mark.evaluate((cell) => cell.scrollWidth - cell.clientWidth)).toBe(0);
  const editor = await openRow(page, BASE_ID, "assets:bd.dawn", "bd.dawn");
  await expect(editor.getByText("Needs art", { exact: true })).toBeVisible();
  await expect(editor.locator(".status-final")).toHaveCount(0);
  expect(readFileSync(join(baseDir, "pack.json"))).toEqual(before);
});
