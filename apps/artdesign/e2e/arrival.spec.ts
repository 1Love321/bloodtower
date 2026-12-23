import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { openRow } from "./support/app.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

// Pass a built TV static export to exercise the full cross-origin renderer offline.
// ArtDesign CI also tests the frame contract independently of a Bloodtower build.
test("TV preview swaps only the selected painting and closes without writes", async ({ page }) => {
  const pack = join(workspace().storyDir, "pack.json");
  const before = readFileSync(pack);
  const exported = process.env.ARTDESIGN_E2E_TV_EXPORT;
  const writes: string[] = [];
  page.on("websocket", (socket) => writes.push(socket.url()));
  await page.route("http://127.0.0.1:4787/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") writes.push(path);
    if (path === "/art-preview" && !exported)
      return route.fulfill({
        contentType: "text/html",
        body: `<script>
 window.addEventListener("message",e=>{document.body.textContent=e.data.caption+" "+e.data.image.size});
 parent.postMessage("bt-arrival-ready",new URL(document.referrer).origin);
 </script><body></body>`,
      });
    if (exported && (path === "/art-preview" || path.startsWith("/_next/")))
      return route.fulfill({
        path: join(exported, path === "/art-preview" ? "art-preview.html" : path),
      });
    return route.fulfill({ status: 404 });
  });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const second = await getSharp(
    undefined,
    undefined,
  )(png)
    .resize(16, 9, { fit: "fill" })
    .png()
    .toBuffer();
  await page.clock.install();
  await openRow(page, STORY_ID, "assets:bd.egans-end", "bd.egans-end");
  await page.getByText("Image candidates", { exact: true }).click();
  for (const name of ["a.png", "b.png"]) {
    await page
      .getByLabel("Import image", { exact: true })
      .setInputFiles({ name, mimeType: "image/png", buffer: name === "a.png" ? png : second });
    await page.getByRole("button", { name: "Done", exact: true }).click();
  }
  await page.getByRole("button", { name: /a.png ·/ }).click();
  await page.getByRole("button", { name: "Preview on TV" }).click();
  const frame = page.frameLocator("iframe.gallery-tv");
  async function check(width: number, size: number) {
    await expect(frame.getByText(/Hear the herald in Greyford/)).toBeVisible();
    if (!exported) await expect(frame.locator("body")).toContainText(String(size));
    if (exported) {
      await expect(
        frame.locator('[data-bt-screen="shell.story-board"] [data-travel-plate]'),
      ).toBeVisible();
      const art = frame.locator('[data-board-art-stage] img[src^="blob:"]').first();
      await expect(art).toBeVisible();
      await expect(art).toHaveJSProperty("naturalWidth", width);
    }
  }
  await check(1, png.length);
  const first = await page.locator("iframe.gallery-tv").elementHandle();
  await page.getByRole("button", { name: /View b.png/ }).click();
  expect(await first?.evaluate((el) => el.isConnected)).toBe(false);
  await check(16, second.length);
  await page.getByRole("button", { name: "Close TV preview" }).click();
  await expect(page.locator("iframe.gallery-tv")).toHaveCount(0);
  await page.getByRole("button", { name: "Preview on TV" }).click();
  await check(16, second.length);
  await page.clock.fastForward(301000);
  await expect(page.getByText(/GF_STAGE · TV preview expired/)).toBeVisible();
  await expect(page.locator("iframe.gallery-tv")).toHaveCount(0);
  await page.getByRole("button", { name: "Close TV preview" }).click();
  await page.route("**/api/workbench?*size=full", (route) => route.fulfill({ status: 404 }));
  await page.getByRole("button", { name: "Preview on TV" }).click();
  await expect(page.getByText(/GF_MEDIA_READ · Candidate unavailable/)).toBeVisible();
  await expect(page.locator("iframe.gallery-tv")).toHaveCount(0);
  expect(readFileSync(pack)).toEqual(before);
  expect(writes).toEqual([]);
});
