import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  enterWithoutTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, untilScreen } from "./support/device.ts";

/**
 * #1180: everyone follows a settings choice on the TV. Two iPads work one Game settings page, by touch
 * and by keyboard; the TV shows the row in hand with all its values, and the Help one of them opened.
 */

/** A capture once the entrances are over. A waiting die turns for ever, so only ones that end count. */
const shoot = async (page: Page, testInfo: TestInfo, name: string) => {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (one) =>
          one.playState !== "running" || one.effect?.getComputedTiming().endTime === Infinity,
      ),
  );
  // Everything the TV means to say fits: its dialog drops no line.
  await expect(page.locator("[data-fit-hidden]")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath(name) });
};

const TV = { width: 1920, height: 1080 };

const open = async (browser: Browser, testInfo: TestInfo) => {
  const session = await startAcceptanceHost(testInfo, {
    seed: "shared-settings",
    // Long enough for a reload to come back as the same seat.
    graceMs: 10_000,
  });
  const contexts = await Promise.all([
    browser.newContext({
      baseURL: session.baseURL,
      viewport: { width: 1180, height: 820 },
      hasTouch: true,
    }),
    browser.newContext({
      baseURL: session.baseURL,
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
    }),
    browser.newContext({ baseURL: session.baseURL, viewport: TV }),
  ]);
  const [one, two, tv] = await Promise.all(contexts.map((context) => context.newPage()));
  if (!one || !two || !tv) throw new Error("No page.");
  await tv.goto("/board");
  for (const pad of [one, two]) await installSessionSocketHook(pad);
  await one.goto(`/join?code=${session.host.joinCode}`);
  await enterWithoutTower(one);
  await act(one, "continue-pick-story-test", "continue");
  await untilScreen(one, "game-settings");
  await two.goto(`/join?code=${session.host.joinCode}`);
  await untilScreen(two, "game-settings");
  const close = async () => {
    for (const context of contexts) await context.close();
    await session.host.close();
  };
  return { session, one, two, tv, close };
};

const stage = (tv: Page) => tv.locator("[data-setting-focus]");
const party = (pad: Page) => pad.getByRole("slider", { name: "Party size" });
const hints = (pad: Page) => pad.getByRole("switch", { name: "Hints" });

test.describe("#1180 shared settings", { tag: "@ipad-only" }, () => {
  test("two iPads, touch and keys, and the TV tell one story", async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const { one, two, tv, close } = await open(browser, testInfo);
    try {
      // The TV opens on the party, with every size the story allows.
      await expect(stage(tv)).toHaveAttribute("data-setting", "party-size");
      await expect(stage(tv).locator(".bt-dial-numeral")).toHaveText(["1", "2", "3", "4"]);
      await expect(tv.locator("[data-settings-story]")).not.toBeEmpty();
      await expect(party(one)).toHaveAttribute("aria-valuetext", "4 heroes");
      await expect(party(one)).toHaveAttribute("aria-valuemin", "1");
      await expect(party(one)).toHaveAttribute("aria-valuemax", "4");
      await shoot(tv, testInfo, "tv-party.png");
      await shoot(one, testInfo, "ipad-landscape.png");
      await shoot(two, testInfo, "ipad-portrait.png");

      // Touch: two quick steps down are two steps, on this iPad at once and then everywhere.
      const down = one.locator('[data-dial-step="down"]');
      await down.tap();
      await down.tap();
      await expect(party(one)).toHaveAttribute("aria-valuenow", "2");
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("2");
      await expect(party(two)).toHaveAttribute("aria-valuenow", "2");

      // Keys on the other iPad: a step, both ends, and no step past the story's limits.
      await party(two).focus();
      await two.keyboard.press("ArrowRight");
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("3");
      await two.keyboard.press("End");
      await two.keyboard.press("ArrowRight");
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("4");
      await two.keyboard.press("Home");
      await two.keyboard.press("ArrowLeft");
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("1");
      await expect(party(one)).toHaveAttribute("aria-valuetext", "1 hero");
      await expect(one.locator('[data-dial-step="down"]')).toBeDisabled();

      // A finger drawn along the dial, from the first stop to the third.
      const box = await one.locator(".bt-dial-stage").boundingBox();
      const to = await one.locator('button[data-option="n-3"]').boundingBox();
      if (!box || !to) throw new Error("No dial.");
      await one.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.7);
      await one.mouse.down();
      await one.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
      await one.mouse.up();
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("3");
      await expect(party(two)).toHaveAttribute("aria-valuenow", "3");

      // Reaching for Hints brings it forward on the TV before anything in it changes.
      await hints(two).focus();
      await expect(stage(tv)).toHaveAttribute("data-setting", "hints");
      await expect(stage(tv).locator('[data-stage-option="on"]')).toHaveAttribute(
        "data-chosen",
        "true",
      );
      await expect(one.locator('.bt-pick[data-setting="hints"]')).toHaveAttribute(
        "data-on-tv",
        "true",
      );
      await two.keyboard.press("Space");
      await expect(hints(two)).toHaveAttribute("aria-checked", "false");
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("Off");
      await expect(hints(one)).toHaveAttribute("aria-checked", "false");
      await expect(tv.locator('[data-setting="party-size"] [data-setting-value]')).toHaveText("3");
      await shoot(tv, testInfo, "tv-hints.png");
      await hints(one).tap();
      await expect(stage(tv).locator("[data-setting-value]")).toHaveText("On");

      // On to the party and Back: what the table chose is still chosen, on all three.
      await act(one, "continue-game-settings", "continue");
      await untilScreen(two, "claim-heroes");
      await two.locator('button[data-action="back"]').click();
      await untilScreen(one, "game-settings");
      await expect(party(one)).toHaveAttribute("aria-valuenow", "3");
      await expect(party(two)).toHaveAttribute("aria-valuenow", "3");
      await expect(tv.locator('[data-setting="party-size"] [data-setting-value]')).toHaveText("3");
    } finally {
      await close();
    }
  });

  test("Help on an iPad is Help on the TV, and goes with its step", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, two, tv, close } = await open(browser, testInfo);
    try {
      const shared = tv.locator("[data-shared-help]");
      await expect(shared).toHaveCount(0);
      await one.locator('[data-action="help"]').tap();
      const sheet = one.locator("[data-help]");
      await expect(shared).toHaveAttribute("data-shared-help", "story-settings");
      const words = (await sheet.locator("p").first().textContent()) ?? "";
      await expect(shared).toContainText(words);
      await expect(sheet).toContainText("The TV shows this to everyone.");
      await expect(two.locator("[data-help]")).toHaveCount(0);
      await shoot(tv, testInfo, "tv-help.png");
      await shoot(one, testInfo, "ipad-help.png");

      // A reload finds the sheet open again, as the TV still has it. Escape closes both.
      await one.reload();
      await expect(sheet).toBeVisible();
      await one.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(shared).toHaveCount(0);

      // The table moves on while Help is up: both let it go.
      await one.locator('[data-action="help"]').tap();
      await expect(shared).toHaveCount(1);
      await act(two, "continue-game-settings", "continue");
      await untilScreen(one, "claim-heroes");
      await expect(shared).toHaveCount(0);
      await expect(sheet).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("a Close pressed while the iPad is cut off takes the TV's Help down once it is back", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, tv, close } = await open(browser, testInfo);
    try {
      const sheet = one.locator("[data-help]");
      await one.locator('[data-action="help"]').tap();
      await expect(tv.locator("[data-shared-help]")).toBeVisible();
      await expect(sheet).toContainText("The TV shows this to everyone.");
      // Cut the line, and press Close as soon as the page knows.
      await one.evaluate(
        () =>
          new Promise<void>((done) => {
            const { __btSessionSocket: socket } = window as unknown as {
              __btSessionSocket: WebSocket;
            };
            socket.addEventListener("close", () => {
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>("[data-help] .bt-menu-close")?.click();
                done();
              });
            });
            socket.close();
          }),
      );
      await expect(sheet).toHaveCount(0);
      await expect(tv.locator("[data-shared-help]")).toHaveCount(0, { timeout: 15_000 });
      await expect(sheet).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("in play too: the TV shows the asking iPad's Help over the story and pauses nothing", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, two, tv, close } = await open(browser, testInfo);
    try {
      await act(one, "continue-game-settings", "continue");
      await holdHeroesFromTest(one, ["hero-a", "hero-b"]);
      await holdHeroesFromTest(two, ["hero-c", "hero-d"]);
      await act(one, "continue-claim-heroes", "continue");
      for (const id of ["seals-and-skulls", "place-heroes"]) {
        await act(one, `continue-setup-${id}`, "continue");
      }
      await act(one, "spin-setup-starting-purse", "spin");
      await act(one, "continue-setup-starting-purse", "continue");
      await act(one, "skip-opening", "skip");
      await expect(tv.locator("main.bt-board")).toHaveAttribute("data-board-mode", "play");
      await two.locator('[data-action="help"]').tap();
      const shared = tv.locator("[data-shared-help]");
      await expect(shared).toBeVisible();
      await expect(two.locator("[data-help] p")).toHaveText(
        (await shared.innerText()).replace(/^\?\s*/, ""),
      );
      await expect(tv.locator("main.bt-board")).toHaveAttribute("data-paused", "false");
      await expect(one.locator("[data-help]")).toHaveCount(0);
      await shoot(tv, testInfo, "tv-play-help.png");
      await two.locator("[data-help] .bt-menu-close").tap();
      await expect(shared).toHaveCount(0);
    } finally {
      await close();
    }
  });
});
