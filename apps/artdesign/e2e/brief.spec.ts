import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDetails } from "./support/app.ts";
import { readPack, readSidecar } from "./support/packs.ts";
import { easel, onStory, openPiece, view } from "./support/takes.ts";
import { REPO_ROOT, workspace } from "./support/workspace.ts";

test("only the reviewed edits are saved after a concurrent change", async ({ page, baseURL }) => {
  const { home, baseDir, packsRoot } = workspace();
  const thread = "brief-test";
  const env = {
    ...process.env,
    BLOODTOWER_HOME: home,
    ARTDESIGN_PACKS_ROOT: packsRoot,
    ARTDESIGN_BASE_DIR: "",
  };
  const cli = (name: string, ...args: string[]) =>
    execFileSync(
      process.execPath,
      [join(REPO_ROOT, `scripts/artdesign/${name}.mts`), thread, ...args],
      { env, input: "Suggested sky", encoding: "utf8" },
    ).trim();
  const file = join(baseDir, "pack.json");
  const pack = readPack(baseDir);
  const id = "portrait.hero-d";
  pack.assets[id].prompt = "Original sky";
  writeFileSync(file, JSON.stringify(pack));
  const before = readFileSync(file);
  const history = readSidecar(baseDir);
  const providers: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(ai|studio|gameart)/.test(r.url())) providers.push(r.url());
  });
  await page.goto(cli("link", "base", `assets:${id}`, String(baseURL)));
  await openDetails(page);
  await page.getByRole("button", { name: "Work with T3" }).click();
  const launch = page.getByRole("button", { name: "Review T3 brief" });
  await expect(launch).toBeVisible();
  const context = JSON.parse(cli("context"));
  const send = () => cli("propose", context.pinId, context.briefRevision);
  send();
  await launch.click();
  const modal = page.getByRole("dialog", { name: "Review T3 brief" });
  await expect(modal.getByText("Original sky")).toBeVisible();
  const proposal = modal.getByRole("textbox", { name: "Proposal from T3" });
  await expect(proposal).toHaveValue("Suggested sky");
  await proposal.fill("Discard me");
  await modal.getByRole("button", { name: "Discard proposal" }).click();
  await expect(modal).toHaveCount(0);
  expect(readFileSync(file)).toEqual(before);
  expect(readSidecar(baseDir)).toEqual(history);
  send();
  await launch.click();
  await proposal.fill("Final edited sky");
  pack.assets[id].prompt = "Changed elsewhere";
  writeFileSync(file, JSON.stringify(pack));
  const accept = modal.getByRole("button", { name: "Use this brief" });
  await accept.click();
  await expect(modal.getByText("Changed elsewhere")).toBeVisible();
  await expect(proposal).toHaveValue("Final edited sky");
  expect(readPack(baseDir)).toEqual(pack);
  await accept.click();
  await expect(modal).toHaveCount(0);
  pack.assets[id].prompt = "Final edited sky";
  expect(readPack(baseDir)).toEqual(pack);
  expect(readSidecar(baseDir).history[id].map((e: { prompt: string }) => e.prompt)).toEqual([
    "Changed elsewhere",
    "Final edited sky",
  ]);
  expect(providers).toEqual([]);
});

const PROMPT =
  "Oil painting on canvas, soot-brown palette.  16:9, 1920x1080. A road into the village at dusk. A stone well. No people.";

/** Give the story's piece a brief on disk, before the page opens. */
function writePrompt(id: string, prompt: string): void {
  const { storyDir } = workspace();
  const pack = readPack(storyDir);
  pack.assets[id].prompt = prompt;
  writeFileSync(join(storyDir, "pack.json"), JSON.stringify(pack));
}

test("the easel edits one section and saves the rest exactly as it was", async ({ page }) => {
  const id = "bd.egans-end";
  const { storyDir } = workspace();
  await onStory(async () => {
    writePrompt(id, PROMPT);
    await openPiece(page, `assets:${id}`);
    await view(page, "Develop");
    const section = (name: string) => easel(page).getByRole("textbox", { name, exact: true });
    await expect(section("The picture")).toHaveValue(
      "A road into the village at dusk. A stone well.",
    );
    await expect(section("Keep out")).toHaveValue("No people.");
    const save = page.getByRole("button", { name: "Save brief" });
    await expect(save).toBeDisabled();

    await section("The picture").fill("A road into the village at first light.");
    // Looking elsewhere keeps the words, and so does a reload.
    await view(page, "Review");
    await view(page, "Develop");
    await expect(section("The picture")).toHaveValue("A road into the village at first light.");
    page.once("dialog", (dialog) => dialog.accept());
    await page.reload();
    await view(page, "Develop");
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(section("The picture")).toHaveValue("A road into the village at first light.");
    await page.getByRole("button", { name: "+ Must be there" }).click();
    await page.keyboard.type("The grain sack.");
    await save.click();
    const next = `${PROMPT.replace("at dusk. A stone well.", "at first light.")}\n\nMust be there: The grain sack.`;
    await expect.poll(() => readPack(storyDir).assets[id].prompt).toBe(next);
    await expect(page.getByText("Not saved yet.")).toHaveCount(0);
    expect(readSidecar(storyDir).history[id].at(-1).prompt).toBe(next);

    // A newer brief on disk is never erased.
    writePrompt(id, "Changed elsewhere.");
    await section("Keep out").fill("Lettering.");
    await save.click();
    await expect(page.getByRole("alert").getByText("GF_EDIT_CONFLICT")).toBeVisible();
    expect(readPack(storyDir).assets[id].prompt).toBe("Changed elsewhere.");
    await expect(section("Keep out")).toHaveValue("Lettering.");
    await page.getByRole("button", { name: /^Discard my changes/ }).click();
    await view(page, "Develop");
    await expect(section("The picture")).toHaveValue("Changed elsewhere.");
  });
});

test("part of a T3 suggestion is taken, and the rest stays as it was", async ({
  page,
  baseURL,
}) => {
  const id = "bd.egans-end";
  const { home, storyDir, packsRoot } = workspace();
  const suggestion = PROMPT.replace("at dusk", "at dawn").replace("No people.", "One rider.");
  const cli = (name: string, ...args: string[]) =>
    execFileSync(
      process.execPath,
      [join(REPO_ROOT, `scripts/artdesign/${name}.mts`), "easel-brief", ...args],
      {
        env: {
          ...process.env,
          BLOODTOWER_HOME: home,
          ARTDESIGN_PACKS_ROOT: packsRoot,
          ARTDESIGN_BASE_DIR: "",
        },
        input: suggestion,
        encoding: "utf8",
      },
    ).trim();
  await onStory(async () => {
    writePrompt(id, PROMPT);
    await page.goto(cli("link", "test", `assets:${id}`, String(baseURL)));
    await page.getByRole("button", { name: "Work with T3" }).click();
    await view(page, "Develop");
    const look = page.getByRole("button", { name: "See T3’s suggestion" });
    await look.click();
    await expect(page.getByText("Nothing yet. Look again after T3 sends one.")).toBeVisible();
    const context = JSON.parse(cli("context"));
    cli("propose", context.pinId, context.briefRevision);
    await look.click();
    const suggested = page.getByRole("region", { name: "Suggestion from T3" });
    await expect(suggested.locator("ins")).toHaveText(["dawn.", "One rider."]);
    await suggested.getByRole("button", { name: /^Change 2: taken/ }).click();
    expect(readPack(storyDir).assets[id].prompt).toBe(PROMPT);
    await suggested.getByRole("button", { name: "Use this brief (1 of 2)" }).click();
    await expect
      .poll(() => readPack(storyDir).assets[id].prompt)
      .toBe(PROMPT.replace("at dusk", "at dawn"));
    await expect(page.getByText("Brief saved.")).toBeVisible();
    await page.getByText(/^Earlier versions/).click();
    await expect(page.locator(".brief-history p").first()).toHaveText(PROMPT);
  });
});
