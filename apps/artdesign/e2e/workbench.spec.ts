import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { BASE_ID, REPO_ROOT, workspace } from "./support/workspace.ts";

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
  await expect(page.getByText(/study.png · 1 × 1/)).toBeVisible();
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
