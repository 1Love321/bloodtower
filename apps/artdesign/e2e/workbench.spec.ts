import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDetails, openRow, openTab } from "./support/app.ts";
import { BASE_ID, REPO_ROOT, STORY_ID, workspace } from "./support/workspace.ts";

test("a conversation opens an unpinned image, imports beside the final and disconnects", async ({
  page,
  baseURL,
}) => {
  const { home, baseDir } = workspace();
  const pack = join(baseDir, "pack.json");
  const before = readFileSync(pack);
  const link = execFileSync(
    process.execPath,
    [
      join(REPO_ROOT, "scripts/artdesign/link.mts"),
      "thread-1",
      BASE_ID,
      "assets:bd.dawn",
      String(baseURL),
    ],
    { env: { ...process.env, BLOODTOWER_HOME: home }, encoding: "utf8" },
  ).trim();
  expect(link).not.toContain("thread-1");
  await page.goto(link);
  const disconnect = page.getByRole("button", { name: /thread-1.*Disconnect/ });
  await expect(disconnect).toBeVisible();
  expect(page.url()).not.toContain("#pair");
  await openDetails(page);
  await page.getByText("Image candidates", { exact: true }).click();
  await expect(page.getByText(/Missing API key/).first()).toBeVisible();
  await page.getByLabel("Import image", { exact: true }).setInputFiles({
    name: "study.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect(page.getByRole("dialog").getByText(/study.png · 1 × 1/)).toBeVisible();
  await page.reload();
  await expect(disconnect).toBeVisible();
  await page.getByText("Image candidates", { exact: true }).click();
  await expect(page.getByText(/study.png · 1 × 1/)).toBeVisible();
  await disconnect.click();
  await expect(disconnect).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Image candidates", { exact: true })).toBeVisible();
  await expect(disconnect).toHaveCount(0);
  expect(readFileSync(pack)).toEqual(before);
});

test("pin stays on the original image across navigation and reload until explicitly switched", async ({
  page,
  baseURL,
}) => {
  const { home, packsRoot } = workspace();
  const env = {
    ...process.env,
    BLOODTOWER_HOME: home,
    ARTDESIGN_PACKS_ROOT: packsRoot,
    ARTDESIGN_BASE_DIR: "",
  };
  const thread = "thread-pin";
  const command = (name: string, ...args: string[]) =>
    execFileSync(
      process.execPath,
      [join(REPO_ROOT, `scripts/artdesign/${name}.mts`), thread, ...args],
      { env, encoding: "utf8" },
    ).trim();
  await page.goto(command("link", BASE_ID, "assets:bd.dawn", String(baseURL)));
  await page.getByRole("button", { name: "Work with T3" }).click();
  await expect(page.getByText("Pinned · base / bd.dawn")).toBeVisible();
  await page.goto("/?pack=base&row=assets:portrait.hero-a");
  await page.reload();
  await expect(page.getByText("Pinned · base / bd.dawn")).toBeVisible();
  expect(JSON.parse(command("context")).row).toBe("assets:bd.dawn");
  await page.getByRole("button", { name: "Switch T3 to portrait.hero-a" }).click();
  await expect(page.getByText("Pinned · base / portrait.hero-a")).toBeVisible();
  expect(JSON.parse(command("context")).row).toBe("assets:portrait.hero-a");
});

test("compare two older images at equal scale and return to latest with an unsaved prompt", async ({
  page,
}) => {
  const { baseDir } = workspace();
  const pack = join(baseDir, "pack.json");
  const before = readFileSync(pack);
  const editor = await openRow(page, BASE_ID, "assets:portrait.hero-b", "portrait.hero-b");
  await openTab(editor, "Media & Takes");
  const prompt = page.getByRole("textbox", { name: "Prompt", exact: true });
  await prompt.fill("Keep the ink wash");
  await page.getByText("Image candidates", { exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "Candidate gallery" });
  for (const name of ["one", "two", "three"]) {
    await page.getByLabel("Import image", { exact: true }).setInputFiles({
      name: `${name}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect(gallery.getByRole("img", { name: `${name}.png` })).toHaveJSProperty(
      "naturalWidth",
      1,
    );
    if (name !== "three") await page.keyboard.press("Escape");
  }
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url());
  });
  // The newest image is leftmost. Arrow keys follow the visible strip.
  await page.keyboard.press("ArrowRight");
  await expect(gallery.getByRole("img", { name: "two.png" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(gallery.getByRole("img", { name: "three.png" })).toBeVisible();
  await gallery.getByRole("button", { name: /View one.png/ }).press("Enter");
  await gallery.getByRole("button", { name: "Compare" }).click();
  await gallery.getByRole("button", { name: /View two.png/ }).click();
  const one = gallery.getByRole("img", { name: "one.png" });
  const two = gallery.getByRole("img", { name: "two.png" });
  await expect(two).toHaveJSProperty("naturalWidth", 1);
  const bounds = await one.boundingBox();
  expect(bounds?.width).toBeGreaterThan(200);
  expect((await two.boundingBox())?.width).toBeCloseTo(bounds?.width ?? 0, 0);
  await gallery.getByRole("button", { name: "Latest", exact: true }).click();
  await expect(gallery.getByRole("img", { name: "three.png" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gallery).toHaveCount(0);
  await expect(prompt).toHaveValue("Keep the ink wash");
  expect(writes).toEqual([]);
  expect(readFileSync(pack)).toEqual(before);
});

test("reopening an older candidate distinguishes saved changes and retries failed loads", async ({
  page,
}) => {
  const file = join(workspace().baseDir, "pack.json");
  const before = readFileSync(file);
  const data = JSON.parse(before.toString());
  const id = "portrait.hero-c";
  const gallery = page.getByRole("dialog", { name: "Candidate gallery" });
  const open = async () => {
    await openRow(page, BASE_ID, `assets:${id}`, id);
    await page.getByText("Image candidates", { exact: true }).click();
  };
  try {
    data.assets[id].prompt = "Dawn under cloud";
    writeFileSync(file, JSON.stringify(data));
    // Hold the initial read until the file selection has arrived.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/workbench", async (route) => {
      if (
        route.request().headers()["content-type"]?.includes("application/json") &&
        route.request().postDataJSON().action === "list"
      )
        await gate;
      await route.continue();
    });
    await open();
    await expect(page.getByText("Working…", { exact: true })).toBeVisible();
    await page.getByLabel("Import image", { exact: true }).setInputFiles({
      name: "cloud.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    release();
    await expect(gallery.getByText("Dawn under cloud")).toBeVisible();
    await page.keyboard.press("Escape");
    data.assets[id].prompt = "Dawn with clear sky";
    writeFileSync(file, JSON.stringify(data));
    await open();
    await page.route("**/api/workbench?*size=full", (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: /cloud.png ·/ }).click();
    await expect(gallery.getByText("Dawn under cloud")).toBeVisible();
    await expect(gallery.getByText("Dawn with clear sky")).toBeVisible();
    await gallery.getByRole("button", { name: "Retry" }).click();
    await expect(gallery.getByRole("img", { name: "cloud.png" })).toHaveJSProperty(
      "naturalWidth",
      1,
    );
  } finally {
    writeFileSync(file, before);
  }
});

test("Use as draft can be cancelled before replacing a final story image", async ({
  page,
}, testInfo) => {
  const pack = join(workspace().storyDir, "pack.json");
  const before = readFileSync(pack);
  const name = `well-${testInfo.repeatEachIndex}-${testInfo.retry}.png`;
  try {
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await openRow(page, STORY_ID, "assets:bd.egans-end", "bd.egans-end");
    await page.getByText("Image candidates", { exact: true }).click();
    await page
      .getByLabel("Import image", { exact: true })
      .setInputFiles({ name, mimeType: "image/png", buffer: bytes });
    const save = page.getByRole("button", { name: "Use as draft" });
    let question = "";
    page.once("dialog", async (d) => {
      question = d.message();
      await d.dismiss();
    });
    await save.click();
    expect(question).toContain(`Replace the final image for bd.egans-end with ${name}`);
    expect(readFileSync(pack)).toEqual(before);
    page.once("dialog", (d) => d.accept());
    await save.click();
    await expect(page.getByText(`Saved ${name} as a draft.`)).toBeVisible();
    const asset = JSON.parse(readFileSync(pack, "utf8")).assets["bd.egans-end"];
    expect(asset.status).toBe("draft");
    expect(readFileSync(join(workspace().storyDir, asset.file))).toEqual(bytes);
    await page.reload();
    await page.getByText("Image candidates", { exact: true }).click();
    await expect(page.getByRole("button", { name: `${name} ·` })).toBeVisible();
  } finally {
    const file = JSON.parse(readFileSync(pack, "utf8")).assets["bd.egans-end"].file;
    writeFileSync(pack, before);
    if (
      /^media\/take-[a-zA-Z0-9]+\/[a-f0-9-]+\.png$/.test(file) &&
      file !== JSON.parse(before.toString()).assets["bd.egans-end"].file
    )
      rmSync(join(workspace().storyDir, dirname(file)), { recursive: true, force: true });
  }
});
