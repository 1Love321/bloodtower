// Issue #1254, the measure of the plan: from the wall to an approved piece, for a picture and a voice
// line, with GameFoundry and without it, and never an ID, a file path or JSON on screen. GameFoundry
// is simulated.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { readPack } from "./support/packs.ts";
import { onStory, picture, takes, tone, view } from "./support/takes.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const { storyDir } = workspace();
const pack = join(storyDir, "pack.json");
test.use({ actionTimeout: 8000 });

const MACHINE = [
  /\b(?:bd|vo|assets|place|por|snd|mus|amb)[.:][a-z]/,
  /\S+\/\S+\.(?:png|jpe?g|webp|wav|ogg|mp3|m4a|json)\b/i,
  /[{[]\s*"/,
  /\b(?:GF|AS|A1|DEC)[_-][A-Z0-9]/,
  /[0-9a-f]{8}-[0-9a-f]{4}-/,
];

/** Nothing the author can read or hear named is an ID, a path, a code or JSON. */
async function plain(page: Page) {
  const lines = await page.evaluate(() => {
    const shown = [...document.querySelectorAll<HTMLElement>("body *")].filter((item) =>
      item.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
    );
    return shown.flatMap((item) => [
      ...["aria-label", "title", "placeholder"].map((name) => item.getAttribute(name) ?? ""),
      ...[...item.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent ?? ""),
      item instanceof HTMLTextAreaElement || item instanceof HTMLInputElement ? item.value : "",
    ]);
  });
  expect(lines.filter((line) => MACHINE.some((kind) => kind.test(line)))).toEqual([]);
}

const agree = (page: Page) => page.once("dialog", (dialog) => dialog.accept());

async function toFinal(page: Page, id: string) {
  agree(page);
  await page.getByRole("button", { name: "Use as draft" }).click();
  await expect.poll(() => readPack(storyDir).assets[id].status).toBe("draft");
  await plain(page);
  const approve = page.getByRole("button", { name: "Approve as final" });
  await expect(approve).toBeEnabled();
  agree(page);
  await approve.click();
  await expect.poll(() => readPack(storyDir).assets[id].status).toBe("final");
  await expect(page.getByText("Final", { exact: true })).toBeVisible();
  await plain(page);
}

for (const running of [true, false]) {
  test(`from the wall to final, GameFoundry ${running ? "running" : "stopped"}`, async ({
    page,
  }, info) => {
    // Takes stay on this computer, so each try has pieces of its own.
    const turn = `${running ? "on" : "off"}-${info.repeatEachIndex}-${info.retry}`;
    const PICTURE = `bd.old-mill-${turn}`;
    const LINE = `vo.old-mill-${turn}`;
    test.setTimeout(60_000);
    const sim = newGamefoundry();
    sim.model = true;
    const stop = running ? await startGamefoundry(sim) : async () => {};
    await page.route("https://opengameart.org/**", (route) => route.abort());
    try {
      await onStory(async () => {
        const data = readPack(storyDir);
        data.assets[PICTURE] = { type: "atomic", kind: "image", lore: "The mill burned at dusk." };
        data.assets[LINE] = { type: "atomic", kind: "voice", text: "It was the wind, I swear." };
        writeFileSync(pack, JSON.stringify(data));
        const views = page.getByRole("navigation", { name: "Views" });

        // The picture.
        await page.goto(`/?pack=${STORY_ID}`);
        const wall = page.getByRole("main", { name: "Wall" });
        await plain(page);
        await wall
          .getByRole("button", { name: /^The mill burned/ })
          .first()
          .click();
        await expect(views).toBeVisible();
        await plain(page);

        await view(page, "Explore");
        await page.getByRole("searchbox").fill("tower");
        if (running) await page.getByRole("button", { name: "Library", exact: true }).click();
        await page.keyboard.press("Enter");
        const found = page.getByRole("list", { name: "Found" }).getByRole("button");
        if (running) {
          await found.first().click();
          await expect(page.getByRole("region", { name: "Board" }).locator("figure")).toHaveCount(
            1,
          );
        }
        await plain(page);

        await view(page, "Develop");
        await plain(page);
        if (running) {
          await page.getByRole("button", { name: "Talk it through" }).click();
          const talk = page.getByRole("region", { name: "Talk it through" });
          await talk.getByRole("button", { name: "Start" }).click();
          await talk.getByRole("button", { name: "Suggest this for the brief" }).click();
          await plain(page);
          await page.getByRole("button", { name: /^Put this in the brief/ }).click();
        } else {
          await page.getByRole("button", { name: "+ The picture" }).click();
          await page.keyboard.type("A burnt mill at dusk.");
        }
        await page.getByRole("button", { name: "Save brief" }).click();
        await expect.poll(() => readPack(storyDir).assets[PICTURE].prompt).toMatch(/mill/i);

        await view(page, "Create");
        const files = [
          { name: "a.png", mimeType: "image/png", buffer: await picture("#543") },
          { name: "b.png", mimeType: "image/png", buffer: await picture("#345") },
        ];
        await page.getByLabel("Choose a picture").setInputFiles(files);
        await expect(takes(page)).toHaveCount(2);
        await plain(page);
        await view(page, "Compare");
        await expect(page.getByRole("slider", { name: /^Slide between/ })).toBeVisible();
        await plain(page);
        await view(page, "Review");
        if (running) {
          await page.getByRole("button", { name: "Second opinion", exact: true }).click();
          await page.getByRole("button", { name: "Get a second opinion" }).click();
          await expect(page.getByText("This note has not seen the picture.")).toBeVisible();
          await plain(page);
        }
        await toFinal(page, PICTURE);

        // The voice line.
        await page.keyboard.press("Escape");
        await expect(wall).toBeVisible();
        await wall
          .getByRole("button", { name: /It was the wind/ })
          .first()
          .click();
        await expect(page.getByText("No recording yet.")).toBeVisible();
        await view(page, "Create");
        await page.getByLabel("Choose a recording").setInputFiles([
          { name: "a.wav", mimeType: "audio/wav", buffer: tone(2, 0.4) },
          { name: "b.wav", mimeType: "audio/wav", buffer: tone(2, 0.2) },
        ]);
        await expect(takes(page)).toHaveCount(2);
        await plain(page);
        await view(page, "Compare");
        await expect(page.getByText(/^Loudness -/)).toBeVisible();
        await plain(page);
        await view(page, "Review");
        await toFinal(page, LINE);
        expect(readFileSync(join(storyDir, readPack(storyDir).assets[LINE].file))).toEqual(
          tone(2, 0.2),
        );
        await page.keyboard.press("Escape");
        await expect(wall).toBeVisible();
        await plain(page);
      });
    } finally {
      await stop();
    }
  });
}
