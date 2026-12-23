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
 let shown="";
 window.addEventListener("message",e=>{
  if(e.data.type==="bt-arrival")shown=e.data.caption+" "+e.data.image.size;
  document.body.textContent=shown;
 });
 parent.postMessage({type:"bt-arrival-ready",shows:"story-painting"},new URL(document.referrer).origin);
 </script><body></body>`,
      });
    if (exported && (path === "/art-preview" || path.startsWith("/_next/")))
      return route.fulfill({
        path: join(exported, path === "/art-preview" ? "art-preview.html" : path),
      });
    if (path === "/packs/test/assets/place-village.jpg")
      return route.fulfill({
        path: join(import.meta.dirname, "../../../packs/fixture/story/assets/place-village.jpg"),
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
  await expect(page.getByText(/Players see this the first time they arrive/)).toBeVisible();
  /** The painting is what is on top at the middle of the art frame, not the village (#1260). */
  const onTop = async () => {
    if (!exported) return;
    await expect(frame.locator('[data-scene-painting="place-village.jpg"]')).toHaveCount(0);
    await expect
      .poll(() =>
        frame.locator("[data-board-art]").evaluate((art) => {
          const box = art.getBoundingClientRect();
          for (const el of art.querySelectorAll("*"))
            (el as HTMLElement).style.pointerEvents = "auto";
          const top = document
            .elementsFromPoint(box.x + box.width / 2, box.y + box.height / 3)
            .find((el) => el.tagName === "IMG");
          return top?.getAttribute("src")?.slice(0, 5);
        }),
      )
      .toBe("blob:");
  };
  await onTop();
  const first = await page.locator("iframe.gallery-tv").elementHandle();
  await page.getByRole("button", { name: /View b.png/ }).click();
  expect(await first?.evaluate((el) => el.isConnected)).toBe(false);
  await check(16, second.length);
  await onTop();
  await page.getByRole("button", { name: "Close TV preview" }).click();
  await expect(page.locator("iframe.gallery-tv")).toHaveCount(0);
  await page.getByRole("button", { name: "Preview on TV" }).click();
  await check(16, second.length);
  await onTop();
  if (exported) {
    // A candidate that does not open is said, not covered by the village.
    await page.getByRole("button", { name: "Close TV preview" }).click();
    await page.route("**/api/workbench?*size=full", (route) =>
      route.fulfill({ contentType: "image/png", body: "not a picture" }),
    );
    await page.getByRole("button", { name: "Preview on TV" }).click();
    await expect(frame.getByText(/Cannot display this candidate/)).toBeVisible();
    await page.unroute("**/api/workbench?*size=full");
    await page.getByRole("button", { name: "Close TV preview" }).click();
    await page.getByRole("button", { name: "Preview on TV" }).click();
    await check(16, second.length);
  }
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

test("a stopped or older Bloodtower is said, with one way forward", async ({ page }) => {
  let bloodtower: "stopped" | "silent" | "older" | "covers" | "ready" = "stopped";
  await page.route("http://127.0.0.1:4787/**", async (route) => {
    if (bloodtower === "stopped") return route.abort("connectionrefused");
    if (bloodtower === "silent") return; // Accepts the request and never answers.
    if (new URL(route.request().url()).pathname !== "/art-preview")
      return route.fulfill({ status: 200, body: "{}" });
    const ready =
      bloodtower === "older"
        ? '"bt-arrival-ready"'
        : bloodtower === "covers"
          ? '{type:"bt-arrival-ready",views:["players","painting"]}'
          : '{type:"bt-arrival-ready",shows:"story-painting"}';
    return route.fulfill({
      contentType: "text/html",
      body: `<script>parent.postMessage(${ready},new URL(document.referrer).origin)</script>TV`,
    });
  });
  await openRow(page, STORY_ID, "assets:bd.egans-end", "bd.egans-end");
  await page.getByText("Image candidates", { exact: true }).click();
  await page.getByLabel("Import image", { exact: true }).setInputFiles({
    name: "stopped.png",
    mimeType: "image/png",
    buffer: await getSharp(
      undefined,
      undefined,
    )({ create: { width: 32, height: 18, channels: 3, background: "#456" } })
      .png()
      .toBuffer(),
  });
  const stopped = page.getByText(/GF_STAGE · Bloodtower is not running/);
  const again = page.getByRole("button", { name: "Try again" });
  await page.getByRole("button", { name: "Preview on TV" }).click();
  await expect(stopped).toBeVisible({ timeout: 2000 });
  await expect(page.locator("iframe.gallery-tv")).toHaveCount(0);

  bloodtower = "silent";
  await again.click();
  await expect(stopped).toHaveCount(0);
  await expect(stopped).toBeVisible({ timeout: 2000 });

  // "covers" is the build before #1260, which drew the village over the painting.
  const old = page.getByText(/GF_STAGE · This Bloodtower is older/);
  for (const build of ["older", "covers"] as const) {
    bloodtower = "stopped";
    if (await old.count()) await again.click();
    await expect(stopped).toBeVisible({ timeout: 2000 });
    bloodtower = build;
    await again.click();
    await expect(old).toBeVisible();
  }

  bloodtower = "ready";
  await again.click();
  await expect(page.frameLocator("iframe.gallery-tv").getByText("TV")).toBeVisible();
  await expect(again).toHaveCount(0);
});
