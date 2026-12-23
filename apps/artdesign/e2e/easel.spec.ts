// Issue #1245: one piece on the easel. The artwork gets the window, there is one main action, and the
// editors are one step behind it.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { readPack } from "./support/packs.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const { storyDir } = workspace();
const file = join(storyDir, "pack.json");
const id = "bd.egans-end";
const row = `assets:${id}`;

const picture = (background: string, width = 1600, height = 900) =>
  getSharp(
    undefined,
    undefined,
  )({ create: { width, height, channels: 3, background } })
    .composite([
      { input: { create: { width: 200, height: 200, channels: 3, background: "#fff" } } },
    ])
    .png()
    .toBuffer();

/** Put a take on this computer the way the app does. */
async function addTake(page: Page, name: string, buffer: Buffer): Promise<void> {
  const response = await page.request.post("/api/workbench", {
    headers: { origin: new URL(page.url()).origin },
    multipart: {
      action: "import",
      pack: STORY_ID,
      row,
      file: { name, mimeType: "image/png", buffer },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

const easel = (page: Page) => page.getByRole("main", { name: "Easel" });
const open = (page: Page) => page.goto(`/?pack=${STORY_ID}&row=${encodeURIComponent(row)}`);

test("a take goes from the tray to draft to final, and the pack changes only then", async ({
  page,
}) => {
  const before = readFileSync(file);
  await open(page);
  await expect(easel(page)).toBeVisible();
  await addTake(page, "dusk.png", await picture("#432"));
  await addTake(page, "night.png", await picture("#124"));
  try {
    await page.reload();
    const takes = page.getByRole("list", { name: "Takes" }).getByRole("button");
    await expect(takes.last()).toBeVisible();
    const added = takes.last();
    await added.click();
    const art = easel(page).locator("img.fit").first();
    await expect(art).toHaveJSProperty("naturalWidth", 1600);

    // The artwork's own share of the window, and what is there to press.
    await page.getByRole("button", { name: "Review", exact: true }).click();
    const box = await art.boundingBox();
    const scale = Math.min((box?.width ?? 0) / 1600, (box?.height ?? 0) / 900);
    expect((1600 * 900 * scale ** 2) / (1440 * 900)).toBeGreaterThanOrEqual(0.55);
    const controls = easel(page).locator("button,input,select,textarea,summary,a,audio");
    expect(await controls.filter({ visible: true }).count()).toBeLessThanOrEqual(15);
    expect(readFileSync(file)).toEqual(before);

    const use = page.getByRole("button", { name: "Use as draft" });
    page.once("dialog", (dialog) => dialog.dismiss());
    await use.click();
    expect(readFileSync(file)).toEqual(before);
    page.once("dialog", (dialog) => dialog.accept());
    await use.click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("draft");

    const approve = page.getByRole("button", { name: "Approve as final" });
    await expect(approve).toBeEnabled();
    let question = "";
    page.once("dialog", (dialog) => {
      question = dialog.message();
      return dialog.accept();
    });
    await approve.click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("final");
    expect(question).toMatch(/as final\? It ships in the next release\.$/);
    expect(question).not.toContain(id);
    await expect(easel(page).getByText("Final", { exact: true })).toBeVisible();
    await expect(approve).toHaveCount(0);
  } finally {
    const used = readPack(storyDir).assets[id].file as string;
    writeFileSync(file, before);
    if (used.startsWith("media/take-"))
      rmSync(join(storyDir, used.split("/").slice(0, 2).join("/")), { recursive: true });
  }
});

test("views and takes by keyboard, and Escape goes back to the wall", async ({ page }) => {
  await open(page);
  const views = page.getByRole("navigation", { name: "Views" });
  const current = views.locator('[aria-current="step"]');
  for (const [key, name] of [
    ["1", "Explore"],
    ["2", "Develop"],
    ["3", "Create"],
    ["5", "Review"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(current).toHaveText(name);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("main", { name: "Wall" })).toBeVisible();
});

test("a voice line is its words, and a beat goes straight to its details", async ({ page }) => {
  const { baseDir } = workspace();
  const pack = join(baseDir, "pack.json");
  const before = readFileSync(pack);
  const line = "vo.narrator.battle-round-won";
  try {
    const next = readPack(baseDir);
    next.assets[line].text = "The round is ours.";
    writeFileSync(pack, JSON.stringify(next));
    await page.goto(`/?pack=base&row=${encodeURIComponent(`assets:${line}`)}`);
    await expect(easel(page).locator(".easel-words")).toHaveText("The round is ours.");
    await expect(easel(page).locator("audio")).toBeVisible();
  } finally {
    writeFileSync(pack, before);
  }
  await page.goto(`/?pack=base&row=${encodeURIComponent("beats:battle.defeat")}`);
  await expect(page.getByRole("complementary", { name: "Editor: battle.defeat" })).toBeVisible();
});
