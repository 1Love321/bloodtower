import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDetails } from "./support/app.ts";
import { readPack, readSidecar } from "./support/packs.ts";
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
