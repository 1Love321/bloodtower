// Issue #1248: references are found in one place and kept on the piece's board, with or without
// GameFoundry (simulated here).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { readPack } from "./support/packs.ts";
import { easel, onStory, openPiece, takes, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const row = "assets:place.village";
const PREVIEW = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

test("a board is filled from three places and opens whole with GameFoundry stopped", async ({
  page,
}) => {
  const pack = join(workspace().storyDir, "pack.json");
  const before = readFileSync(pack);
  const sim = newGamefoundry();
  const stop = await startGamefoundry(sim);
  let stopped = false;
  try {
    // Previews live on the catalog's own site. Nothing leaves this computer in a test.
    await page.route("https://opengameart.org/**", (route) =>
      route.fulfill({ contentType: "image/png", body: PREVIEW }),
    );
    await openPiece(page, row);
    await view(page, "Explore");
    const found = page.getByRole("list", { name: "Found" }).getByRole("button");
    const board = page.getByRole("region", { name: "Board" });
    await expect(page.getByText("Nothing pinned yet.")).toBeVisible();
    await expect(found.first()).toBeVisible();
    await found.first().click();
    await expect(board.locator("figure")).toHaveCount(1);
    await expect(found.first()).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(found).toHaveCount(3);
    await expect(found.nth(1)).toContainText("This kind of file cannot be shown here.");
    await page.getByRole("button", { name: "Pin Library page 1" }).click();
    await expect(board.getByText("For looking only")).toBeVisible();

    await page.getByRole("button", { name: "Open art", exact: true }).click();
    await expect(found.nth(2)).toContainText("Not downloaded yet");
    expect(sim.asked.filter((line) => line.startsWith("POST"))).toEqual([]);
    await page.getByRole("button", { name: "Pin Open piece 1" }).click();
    await expect(board.getByText(/by A\. Maker \(CC-BY 3\.0\)/)).toBeVisible();
    await expect(board.locator("figure")).toHaveCount(3);

    await stop();
    stopped = true;
    await page.reload();
    await view(page, "Explore");
    await expect(board.locator("figure")).toHaveCount(3);
    for (const image of await board.locator("img").all())
      await expect(image).not.toHaveJSProperty("naturalWidth", 0);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(
      page.getByText(/GameFoundry isn’t answering\. Everything you pinned/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Your packs", exact: true }).click();
    await page.getByRole("searchbox", { name: "Find references" }).fill("no such thing");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Nothing found for “no such thing”.")).toBeVisible();

    // The references stand beside the brief too, and open art can become a take. A library page cannot.
    await view(page, "Develop");
    await expect(page.getByRole("region", { name: "Painting toward" }).locator("img")).toHaveCount(
      3,
    );
    await view(page, "Explore");
    await expect(board.getByRole("button", { name: "Add as a take" })).toHaveCount(1);
    await board.getByRole("button", { name: "Add as a take" }).click();
    await expect(board.getByText("Added to your takes")).toBeVisible();
    await expect(takes(page).last()).toHaveAttribute("aria-pressed", "true");
    await expect(
      easel(page)
        .getByRole("status")
        .getByText(/by A\. Maker/),
    ).toBeVisible();

    await board.getByRole("button", { name: "Remove Library page 1" }).click();
    await expect(board.locator("figure")).toHaveCount(2);
    expect(readFileSync(pack)).toEqual(before);
  } finally {
    if (!stopped) await stop();
  }
});

test("open audio on a line's board becomes a take", async ({ page }, info) => {
  const id = `vo.board-spec-${info.repeatEachIndex}-${info.retry}`;
  const { storyDir } = workspace();
  const stop = await startGamefoundry(newGamefoundry());
  try {
    await onStory(async () => {
      const data = readPack(storyDir);
      data.assets[id] = { type: "atomic", kind: "voice", text: "The gate is shut." };
      writeFileSync(join(storyDir, "pack.json"), JSON.stringify(data));
      await openPiece(page, `assets:${id}`);
      await view(page, "Explore");
      await page.getByRole("button", { name: "Open art", exact: true }).click();
      await page.getByRole("button", { name: "Pin Open piece 4" }).click();
      const board = page.getByRole("region", { name: "Board" });
      await board.getByRole("button", { name: "Add as a take" }).click();
      await expect(board.getByText("Added to your takes")).toBeVisible();
      await expect(takes(page)).toHaveCount(1);
      await view(page, "Compare");
      await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
    });
  } finally {
    await stop();
  }
});
