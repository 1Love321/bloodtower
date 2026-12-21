import { expect, type Page, test } from "@playwright/test";

/**
 * #883: the opt-in screen ID badge (`?screenId=1`) sits over the landing. On a Mac (a fine pointer,
 * no touch: the desktop project) no click or key on it may open the Story board.
 */
const openBadgeLanding = async (page: Page, clipboard: "works" | "missing") => {
  // Never the real clipboard: both badge states must stay on `/` without any permission.
  await page.addInitScript((mode) => {
    const stub = mode === "works" ? { writeText: async () => {} } : undefined;
    Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => stub });
  }, clipboard);
  await page.goto("/?screenId=1");
  await expect(page.locator("[data-screen-badge-id]")).toHaveText("shell.title#landing");
  expect(
    await page.evaluate(
      () => window.matchMedia("(pointer: fine)").matches && navigator.maxTouchPoints === 0,
    ),
  ).toBe(true);
};

/** The board opens in this document with `pushState`, so the path is read from the page itself. */
const expectStillOnLanding = async (page: Page, after: string) => {
  expect(await page.evaluate(() => window.location.pathname), after).toBe("/");
  await expect(page.locator('[data-screen="title"]'), after).toBeVisible();
};

/** A real mouse click at a spot in an element's box, whatever element takes the pointer there. */
const clickSpot = async (page: Page, selector: string, at: "centre" | "left-padding") => {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`No box for ${selector}.`);
  const x = at === "centre" ? box.x + box.width / 2 : box.x + 2;
  await page.mouse.click(x, box.y + box.height / 2);
};

test("#883 a click or key on the screen ID badge stays on / on a Mac, copied", {
  tag: "@desktop-only",
}, async ({ page }) => {
  await openBadgeLanding(page, "works");
  const copy = page.locator("[data-screen-badge-copy]");

  await copy.click();
  await expectStillOnLanding(page, "Copy click");
  await expect(copy).toHaveAttribute("data-screen-badge-copy", "copied");

  // The ID text and the padding take no pointer events, so the click lands behind the badge.
  await clickSpot(page, "[data-screen-badge-id]", "centre");
  await expectStillOnLanding(page, "ID text click");
  await clickSpot(page, "[data-screen-badge]", "left-padding");
  await expectStillOnLanding(page, "badge padding click");

  for (const key of ["Enter", "Space"]) {
    await copy.focus();
    await page.keyboard.press(key);
    await expectStillOnLanding(page, `${key} on Copy`);
  }

  // The badge draws above the Sound dialog's backdrop.
  await page.locator('[data-action="sound"]').click();
  const dialog = page.locator("[data-sound-dialog]");
  await expect(dialog).toBeVisible();
  await copy.click();
  await expectStillOnLanding(page, "Copy click with Sound open");
  await clickSpot(page, "[data-screen-badge-id]", "centre");
  await expectStillOnLanding(page, "ID text click with Sound open");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog).toHaveCount(0);

  // Anywhere else on the landing still opens the Story board.
  await page.locator(".bt-title-kicker").click();
  await expect(page).toHaveURL(/\/board$/);
});

test("#883 the screen ID badge stays on / after a failed copy, manual text included", {
  tag: "@desktop-only",
}, async ({ page }) => {
  await openBadgeLanding(page, "missing");
  const copy = page.locator("[data-screen-badge-copy]");

  await copy.click();
  await expectStillOnLanding(page, "failing Copy click");
  await expect(copy).toHaveAttribute("data-screen-badge-copy", "failed");

  await page.locator("[data-screen-badge-manual]").click();
  await expectStillOnLanding(page, "manual text click");
  await clickSpot(page, "[data-screen-badge-id]", "centre");
  await expectStillOnLanding(page, "ID text click after a failed copy");
});

test("landing page has fire flicker, window silhouette, and the intro on request only", async ({
  page,
}, testInfo) => {
  const baseURL = testInfo.project.use.baseURL ?? "http://127.0.0.1:4788";
  // Headless Chromium builds omit proprietary H.264 decoding; stub media play() so the
  // playback state machine (manual start, return on its own) can be verified cleanly
  // while still verifying the real HTTP 206 video/mp4 response below.
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value() {
        this.dispatchEvent(new Event("play"));
        return Promise.resolve();
      },
    });
  });

  await page.goto("/");
  await expect(page.locator('[data-screen="title"]')).toBeVisible();

  // Backdrop fire flicker layers (a-d) and cloaked window silhouette are mounted and served.
  await expect(page.locator(".bt-title-backdrop > .bt-title-window-glow")).toHaveCount(4);
  const silhouette = page.locator(".bt-title-backdrop > [data-window-silhouette]");
  await expect(silhouette).toHaveCount(1);
  const silhouetteSrc = await silhouette.getAttribute("src");
  expect(silhouetteSrc).toBe("/landing/window-mask/window-silhouette.svg");
  const svgRes = await page.request.get(new URL(silhouetteSrc ?? "", baseURL).href);
  expect(svgRes.status()).toBe(200);
  expect(svgRes.headers()["content-type"]).toContain("image/svg+xml");

  // Intro movie does NOT autoplay on load.
  await expect(page.locator("[data-intro-popover]")).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);

  const playBtn = page.locator('[data-action="intro-play"]');
  await expect(playBtn).toBeVisible();
  await expect(page.getByRole("button", { name: /replay/i })).toHaveCount(0);

  // Play intro covers the whole page, with one Skip and nothing else, and does not open the board.
  await playBtn.click();
  await expect(page).toHaveURL(/\/$/);
  const popover = page.locator("[data-intro-popover]");
  await expect(popover).toBeVisible();
  await expect(popover).toHaveAttribute("data-intro-state", "playing");
  await expect(popover.getByRole("button")).toHaveText(["Skip"]);
  const viewport = page.viewportSize();
  const video = popover.locator("video");
  const box = await video.boundingBox();
  expect(box?.width).toBe(viewport?.width);
  expect(box?.height).toBe(viewport?.height);
  expect(await video.getAttribute("src")).toBe("/landing/intro.mp4");
  expect(await video.getAttribute("autoplay")).toBeNull();

  // Static server serves the MP4 with video/mp4 and byte-range support.
  const mp4Res = await page.request.get(new URL("/landing/intro.mp4", baseURL).href, {
    headers: { Range: "bytes=0-15" },
  });
  expect(mp4Res.status()).toBe(206);
  expect(mp4Res.headers()["content-type"]).toBe("video/mp4");

  // The end of the movie is the landing again, with no press.
  await video.evaluate((el: HTMLVideoElement) => {
    el.dispatchEvent(new Event("ended"));
  });
  await expect(popover).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expect(playBtn).toBeFocused();

  // Skip, Escape and a click on the movie each go back too.
  await playBtn.click();
  await popover.locator('[data-action="intro-close"]').click();
  await expect(popover).toHaveCount(0);
  await playBtn.click();
  await expect(popover).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await playBtn.click();
  await expect(popover).toBeVisible();
  await page.mouse.click(40, 40);
  await expect(popover).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});
