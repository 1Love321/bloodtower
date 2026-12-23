// Issue #1252: takes of a sound are compared at the same moment and the same loudness, and no file
// changes. A recording joins the takes by the same door as a picture.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { readPack } from "./support/packs.ts";
import { addTake, easel, onStory, openPiece, takes, tone, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const { storyDir } = workspace();
const pack = join(storyDir, "pack.json");

/** Hear what the page plays: each start's offset, and the gain it starts with. */
const listen = (page: Page) =>
  page.addInitScript(() => {
    const heard: { from: number; gain: () => number }[] = [];
    Object.assign(window, { heard });
    let last: GainNode | null = null;
    const gain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function () {
      last = gain.call(this);
      return last;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, from) {
      const node = last;
      heard.push({ from: from ?? 0, gain: () => node?.gain.value ?? 1 });
      return start.call(this, when, from);
    };
  });
const heard = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { heard: { from: number; gain: () => number }[] }).heard.map((one) => ({
      from: one.from,
      gain: one.gain(),
    })),
  );

test("takes switch at the same moment and loudness, and one that cannot be measured still plays", async ({
  page,
}, info) => {
  // Takes stay on this computer, so each try has a piece of its own.
  const id = `vo.sound-spec-${info.repeatEachIndex}-${info.retry}`;
  await listen(page);
  await onStory(async () => {
    const data = readPack(storyDir);
    data.assets[id] = { type: "atomic", kind: "voice", text: "The gate is shut." };
    writeFileSync(pack, JSON.stringify(data));
    const before = readFileSync(pack);
    await openPiece(page, `assets:${id}`);
    await expect(page.locator(".easel-words")).toHaveText("The gate is shut.");
    await expect(page.getByText("No recording yet.")).toBeVisible();
    const choose = page.getByLabel("Choose a recording");
    const side = page.getByRole("complementary", { name: "Beside the piece" });
    await choose.setInputFiles([
      { name: "loud.wav", mimeType: "audio/wav", buffer: tone(8, 0.5) },
      { name: "quiet.wav", mimeType: "audio/wav", buffer: tone(8, 0.125) },
      { name: "short.wav", mimeType: "audio/wav", buffer: tone(0.2, 0.5) },
      { name: "broken.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFF") },
    ]);
    await expect(takes(page)).toHaveCount(3);
    await expect(side.getByRole("alert")).toContainText("broken.wav: This does not open");
    expect(readFileSync(pack)).toEqual(before);

    await view(page, "Compare");
    const play = page.getByRole("button", { name: "Play", exact: true });
    const position = page.getByRole("slider", { name: "Position" });
    await takes(page).nth(1).click();
    await expect(page.getByText(/^Loudness -\d/)).toBeVisible();
    await position.fill("3");
    await play.click();
    await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(3.1);
    await takes(page).nth(0).click();
    await expect(page.getByText(/^Played 12\.\d dB quieter, to match/)).toBeVisible();
    await expect.poll(async () => (await heard(page)).length).toBe(2);
    const [quiet, loud] = await heard(page);
    expect(quiet?.from).toBeCloseTo(3, 1);
    expect(quiet?.gain).toBeCloseTo(1, 2);
    // It went on from where the other had reached, not from the start.
    expect(loud?.from).toBeGreaterThan(3);
    expect(loud?.from).toBeLessThan(8);
    expect(loud?.gain).toBeCloseTo(0.25, 1);
    await page.getByRole("checkbox", { name: "Match loudness" }).uncheck();
    await expect.poll(async () => (await heard(page)).at(-1)?.gain).toBeCloseTo(1, 2);
    await page.getByRole("button", { name: "Pause" }).click();

    await takes(page).nth(2).click();
    await expect(page.getByText(/^Too short or too quiet to measure/)).toBeVisible();
    await expect(page.getByText("Loudness not measured")).toBeVisible();
    const count = (await heard(page)).length;
    await play.click();
    await expect.poll(async () => (await heard(page)).length).toBe(count + 1);
    // It ends by itself and is ready again.
    await expect(play).toBeEnabled();
    expect(readFileSync(pack)).toEqual(before);

    // The space bar plays, and an approval is for the file at its own level.
    await takes(page).nth(0).click();
    await view(page, "Review");
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Use as draft" }).click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("draft");
    expect(readFileSync(join(storyDir, readPack(storyDir).assets[id].file))).toEqual(tone(8, 0.5));
    await expect(page.getByText("Played at its own level.")).toBeVisible();
    const approve = page.getByRole("button", { name: "Approve as final" });
    await expect(approve).toBeEnabled();
    await page.getByRole("main", { name: "Easel" }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    expect((await heard(page)).at(-1)?.gain).toBe(1);
    page.once("dialog", (dialog) => dialog.accept());
    await approve.click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("final");
  });
});

test("a take that does not open stops the player and says why", async ({ page }, info) => {
  const id = `vo.sound-stop-${info.repeatEachIndex}-${info.retry}`;
  await onStory(async () => {
    const data = readPack(storyDir);
    data.assets[id] = { type: "atomic", kind: "voice", text: "The gate is shut." };
    writeFileSync(pack, JSON.stringify(data));
    const row = `assets:${id}`;
    await openPiece(page, row);
    await addTake(page, row, "one.wav", tone(8, 0.5));
    await addTake(page, row, "two.wav", tone(8, 0.25));
    // Only the take opened first can be read.
    let readable: string | null = null;
    await page.route(/\/api\/workbench\?/, (route) => {
      const url = new URL(route.request().url());
      const take = url.searchParams.get("id") ?? "";
      readable ??= take;
      return take === readable ? route.continue() : route.fulfill({ status: 500, body: "" });
    });
    await page.reload();
    await view(page, "Compare");
    const chosen = takes(page).and(page.locator('[aria-pressed="true"]'));
    const first = (await chosen.getAttribute("aria-label")) ?? "";
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await takes(page).and(page.locator('[aria-pressed="false"]')).click();
    await expect(easel(page).getByRole("alert")).toBeVisible();
    await page.getByRole("button", { name: first, exact: true }).click();
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  });
});
