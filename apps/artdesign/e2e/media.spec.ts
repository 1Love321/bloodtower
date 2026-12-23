// Issue #1241: a picture or a recording that will not open says why, in one sentence with one
// action, and opens again after a repair with no reload. Runs in Chromium and in WebKit.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openRow, stage } from "./support/app.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const { baseDir, storyDir } = workspace();
const POINTER = `version https://git-lfs.github.com/spec/v1\noid sha256:${"0".repeat(64)}\nsize 9\n`;

const pieces = [
  { what: "picture", id: "bd.village", file: "assets/bd.village.webp" },
  {
    what: "recording",
    id: "vo.narrator.battle-round-won",
    file: "assets/vo.narrator.battle-round-won.m4a",
  },
] as const;

const causes = [
  {
    name: "missing",
    spoil: (path: string) => rmSync(path),
    says: "is missing",
    action: "Look again",
  },
  {
    name: "never downloaded",
    spoil: (path: string) => writeFileSync(path, POINTER),
    says: "has not been downloaded",
    action: "Download it",
  },
  {
    name: "damaged",
    spoil: (path: string) => writeFileSync(path, readFileSync(path).subarray(0, 20)),
    says: "is damaged",
    action: "Check again",
  },
  { name: "stopped", spoil: undefined, says: "ArtDesign has stopped", action: "Reconnect" },
];

const opens = async (page: Page, what: string) => {
  if (what === "recording") {
    await expect(stage(page).getByRole("img", { name: "Waveform" })).toBeVisible();
    return;
  }
  const picture = stage(page).locator('img[src*="bd.village"]').filter({ visible: true }).first();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
};

for (const { what, id, file } of pieces) {
  const path = join(baseDir, file);
  const whole = readFileSync(path);
  test.describe(what, () => {
    test.afterEach(() => writeFileSync(path, whole));

    for (const cause of causes) {
      test(`${cause.name}: says so, and opens once repaired`, async ({ page }) => {
        if (cause.spoil) cause.spoil(path);
        else await page.route("**/api/media?**", (route) => route.abort());
        await openRow(page, BASE_ID, `assets:${id}`, id);
        await page.evaluate(() => Object.assign(window, { sameLoad: true }));

        const problem = stage(page).locator(".media-problem").filter({ visible: true });
        await expect(problem).toHaveCount(1);
        await expect(problem).toContainText(cause.says);
        // Said once, where the piece is: the banner is for what has no place of its own.
        await expect(page.getByText("GF_MEDIA_").filter({ visible: true })).toHaveCount(0);
        await problem.getByText("Details").click();
        await expect(problem.getByText("GF_MEDIA_")).toBeVisible();

        // Still broken: it says so again.
        await problem.getByRole("button", { name: cause.action }).click();
        await expect(problem).toContainText(
          cause.name === "never downloaded" ? "did not download" : cause.says,
        );

        writeFileSync(path, whole);
        await page.unroute("**/api/media?**");
        await problem.getByRole("button", { name: cause.action }).click();
        await opens(page, what);
        await expect(problem).toHaveCount(0);
        expect(await page.evaluate(() => "sameLoad" in window)).toBe(true);
      });
    }
  });
}

test("a picture that fails before the page is ready is still reported", async ({ page }) => {
  const { id, file } = pieces[0];
  const path = join(baseDir, file);
  const whole = readFileSync(path);
  try {
    rmSync(path);
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await new Promise((done) => setTimeout(done, 700));
      await route.continue();
    });
    const failed = page.waitForResponse((response) => response.status() === 404);
    await page.goto(`/?pack=${BASE_ID}&row=${encodeURIComponent(`assets:${id}`)}&details=1`);
    await failed;
    await expect(stage(page).locator(".media-problem").filter({ visible: true })).toContainText(
      "is missing",
    );
    // On the wall too, where a tile names the problem only.
    const again = page.waitForResponse((response) => response.status() === 404);
    await page.goto(`/?pack=${BASE_ID}`);
    await page.getByRole("searchbox", { name: "Find a piece" }).fill(id);
    await again;
    await expect(page.locator(".tile").getByRole("alert").first()).toHaveText("! Missing");
  } finally {
    writeFileSync(path, whole);
  }
});

for (const cause of causes.filter(({ spoil }) => spoil)) {
  test(`${cause.name}: a player plays from its own action after the repair`, async ({ page }) => {
    const { id, file } = pieces[1];
    const path = join(baseDir, file);
    const whole = readFileSync(path);
    try {
      cause.spoil?.(path);
      await openRow(page, BASE_ID, `assets:${id}`, id);
      const takes = page.getByRole("region", { name: "Inspector" });
      await takes.getByRole("button", { name: "Audition" }).click();
      const problem = takes.locator(".media-problem");
      await expect(problem).toContainText(cause.says);
      writeFileSync(path, whole);
      await problem.getByRole("button", { name: cause.action }).click();
      // The waveform on the stage had failed too, and comes back from the same click.
      await opens(page, "recording");
      await expect(stage(page).locator(".media-problem")).toHaveCount(0);
      const player = takes.locator(".audition audio");
      await expect
        .poll(() => player.evaluate((audio: HTMLAudioElement) => audio.played.length))
        .toBeGreaterThan(0);
    } finally {
      writeFileSync(path, whole);
    }
  });
}

test("every recording in the fixture packs decodes", async ({ page }) => {
  const recordings = [
    [BASE_ID, baseDir],
    [STORY_ID, storyDir],
  ].flatMap(([pack, dir]) =>
    readdirSync(dir as string, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(m4a|mp3|wav|ogg)$/i.test(entry.name))
      .map((entry) => ({
        pack: pack as string,
        file: relative(dir as string, join(entry.parentPath, entry.name)),
      })),
  );
  expect(recordings.length).toBeGreaterThan(40);
  await page.goto(`/?pack=${BASE_ID}`);
  const broken = await page.evaluate(async (all) => {
    const context = new AudioContext();
    const failed: string[] = [];
    for (const { pack, file } of all) {
      try {
        const response = await fetch(`/api/media?${new URLSearchParams({ pack, file })}`);
        const sound = await context.decodeAudioData(await response.arrayBuffer());
        if (!(sound.duration > 0)) failed.push(`${pack}/${file}: empty`);
      } catch (error) {
        failed.push(`${pack}/${file}: ${error}`);
      }
    }
    await context.close();
    return failed;
  }, recordings);
  expect(broken).toEqual([]);
});
