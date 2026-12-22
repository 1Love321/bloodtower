import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  enterWithoutTower,
  enterWithTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, untilScreen } from "./support/device.ts";

/**
 * #1185: the starting purse is the TV's moment. The die rolls there, lands on the purse the host drew,
 * and the total stays up before any iPad can move on. These run on the real clock.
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
const REVEAL_MS = 7_000;

const open = async (
  browser: Browser,
  testInfo: TestInfo,
  options: { tower?: boolean; reducedMotion?: "reduce"; sound?: "on" | "off"; seed: string },
) => {
  const session = await startAcceptanceHost(testInfo, {
    seed: options.seed,
    purseRevealMs: REVEAL_MS,
  });
  const padContext = await browser.newContext({
    baseURL: session.baseURL,
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
  });
  const tvContext = await browser.newContext({
    baseURL: session.baseURL,
    viewport: TV,
    // The Mac that drives the TV has no touch, and only such a page plays sound.
    hasTouch: false,
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  const pad = await padContext.newPage();
  const tv = await tvContext.newPage();
  if (options.sound) await listen(tv, options.sound);
  await tv.goto("/board");
  await installSessionSocketHook(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  if (options.tower) await enterWithTower(pad);
  else await enterWithoutTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, ["hero-a", "hero-b", "hero-c", "hero-d"]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of ["seals-and-skulls", "place-heroes"]) {
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await expect(pad.locator("main.bt-device")).toHaveAttribute("data-setup-step", "starting-purse");
  await expect(tv.locator("#chance")).toHaveAttribute("data-chance", "waiting");
  const close = async () => {
    await padContext.close();
    await tvContext.close();
    await session.host.close();
  };
  return { session, pad, tv, close };
};

/**
 * Sets the TV's sound switch and records the loudest sample that reaches its speakers. The three
 * channels are at nothing, so what is heard is the die and the coin.
 */
const listen = (tv: Page, sound: "on" | "off") =>
  tv.addInitScript((on) => {
    window.localStorage.setItem("bloodtower.soundOn", on);
    window.localStorage.setItem(
      "bloodtower.audioLevels",
      JSON.stringify({ music: 0, ambient: 0, voice: 0 }),
    );
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      const [target] = args;
      if (target instanceof AudioDestinationNode) {
        const ear = new AnalyserNode(this.context, { fftSize: 32_768 });
        const samples = new Float32Array(ear.fftSize);
        Reflect.apply(connect, this, [ear]);
        window.__peak = 0;
        setInterval(() => {
          ear.getFloatTimeDomainData(samples);
          for (const sample of samples) {
            window.__peak = Math.max(window.__peak ?? 0, Math.abs(sample));
          }
        }, 200);
      }
      return Reflect.apply(connect, this, args);
    } as typeof connect;
  }, sound);

const cues = (tv: Page) =>
  tv.evaluate(() => ({ die: window.__btDieCues ?? 0, coin: window.__btCoinCues ?? 0 }));
const onward = (pad: Page) => pad.locator('button[data-prompt-id="continue-setup-starting-purse"]');
const roll = (pad: Page) => pad.locator('button[data-prompt-id="spin-setup-starting-purse"]');
const instruction = (pad: Page) => pad.locator("[data-step-instruction]");

declare global {
  interface Window {
    __btCoinCues?: number;
    __btDieCues?: number;
    __peak?: number;
  }
}

test.describe("#1185 the starting purse on the TV", { tag: "@ipad-only" }, () => {
  test("the die rolls, lands on the real purse and holds; a reload replays nothing", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { session, pad, tv, close } = await open(browser, testInfo, { seed: "purse-tv" });
    try {
      const chance = tv.locator("#chance");
      await expect(roll(pad)).toHaveText("Roll for gold");
      await shoot(tv, testInfo, "tv-1-waiting.png");
      await shoot(pad, testInfo, "ipad-1-waiting.png");

      const pressed = Date.now();
      await roll(pad).dblclick();
      await expect(chance).toHaveAttribute("data-chance", "rolling");
      // Neither the TV nor the iPad gives the total away while the die is moving.
      await expect(tv.locator("[data-chance-result]")).toHaveCount(0);
      await expect(instruction(pad)).toHaveText("Look up. The die is on the TV.");
      await expect(onward(pad)).toHaveCount(0);
      await tv.screenshot({ path: testInfo.outputPath("tv-2-rolling-a.png") });
      await tv.screenshot({ path: testInfo.outputPath("tv-2-rolling-b.png") });
      await pad.screenshot({ path: testInfo.outputPath("ipad-2-rolling.png") });

      const result = tv.locator("[data-chance-result]");
      await expect(result).toBeVisible();
      const landed = Date.now();
      const amount = Number(await result.getAttribute("data-chance-amount"));
      expect([10, 20, 30, 40]).toContain(amount);
      // The side turned to the table is the amount in words, and both are the host's.
      const front = await tv.locator(".bt-die-side").evaluateAll((sides) => {
        const wide = sides.map((side) => side.getBoundingClientRect().height);
        return sides[wide.indexOf(Math.max(...wide))]?.textContent;
      });
      expect(Number(front)).toBe(amount);
      await expect.poll(() => cues(tv)).toEqual({ die: 1, coin: 1 });
      await expect(result.locator("b")).toHaveCSS("opacity", "1");
      await shoot(tv, testInfo, "tv-3-result.png");

      await expect(onward(pad)).toBeEnabled({ timeout: 10_000 });
      expect(Date.now() - landed).toBeGreaterThan(3_000);
      expect(Date.now() - pressed).toBeGreaterThan(REVEAL_MS - 200);
      await expect(instruction(pad)).toHaveText(`The die lands on ${amount} gold.`);
      await shoot(pad, testInfo, "ipad-3-result.png");
      await expect(roll(pad)).toHaveCount(0);

      await tv.reload();
      await expect(result).toHaveAttribute("data-chance-amount", String(amount));
      await expect(chance).toHaveAttribute("data-chance", "result");
      expect(await cues(tv)).toEqual({ die: 0, coin: 0 });
      expect(session.tower.sent()).toHaveLength(0);
      await onward(pad).tap();
      await untilScreen(pad, "play");
    } finally {
      await close();
    }
  });

  test("reduced motion: no tumble, the total and its coin at once, the same time to read it", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { pad, tv, close } = await open(browser, testInfo, {
      seed: "purse-still",
      reducedMotion: "reduce",
    });
    try {
      await tv.evaluate(() => {
        const seen: string[] = [];
        Object.assign(window, { __states: seen });
        const chance = document.querySelector("#chance");
        if (!chance) throw new Error("No purse.");
        new MutationObserver(() => seen.push(chance.getAttribute("data-chance") ?? "")).observe(
          chance,
          { attributes: true, attributeFilter: ["data-chance"] },
        );
      });
      await roll(pad).tap();
      await expect(tv.locator("[data-chance-result]")).toBeVisible();
      expect(
        await tv.evaluate(() => (window as unknown as { __states: string[] }).__states),
      ).toEqual(["result"]);
      expect(await cues(tv)).toEqual({ die: 0, coin: 1 });
      await expect(onward(pad)).toHaveCount(0);
      await expect(onward(pad)).toBeEnabled({ timeout: 10_000 });
    } finally {
      await close();
    }
  });

  for (const sound of ["on", "off"] as const) {
    test(`with the TV's sound ${sound} the roll and the total are ${sound === "on" ? "heard" : "silent"}`, async ({
      browser,
    }, testInfo) => {
      test.setTimeout(90_000);
      const { pad, tv, close } = await open(browser, testInfo, { seed: "purse-sound", sound });
      try {
        // The browser gives a page its sound on a gesture, as the landing's click does for a real TV.
        await tv.mouse.click(5, 500);
        if (sound === "on") {
          await expect
            .poll(() => tv.evaluate(() => window.__btAudio?.contextState))
            .toBe("running");
        }
        await roll(pad).tap();
        await expect(tv.locator("[data-chance-result]")).toBeVisible();
        await expect.poll(() => cues(tv)).toEqual({ die: 1, coin: 1 });
        await expect(onward(pad)).toBeEnabled({ timeout: 10_000 });
        // Either way the sound was really made: the switch is what keeps it from the speakers.
        expect(await tv.evaluate(() => window.__btAudio?.contextState)).toBe("running");
        const peak = await tv.evaluate(() => window.__peak ?? Number.NaN);
        if (sound === "on") expect(peak).toBeGreaterThan(0.02);
        else expect(peak).toBeLessThan(0.0001);
      } finally {
        await close();
      }
    });
  }

  test("with the Tower: two plain choices, and only the one that names it asks it for lights", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { session, pad, tv, close } = await open(browser, testInfo, {
      seed: "purse-tower",
      tower: true,
    });
    try {
      const lit = pad.locator('button[data-prompt-id="tower-spin-starting-purse"]');
      await expect(lit).toHaveText("Roll with the Tower’s lights");
      await expect(roll(pad)).toHaveText("Roll on the TV only");
      await shoot(pad, testInfo, "ipad-tower-choice.png");
      const sequences = () => session.tower.sent().filter((row) => row.type === "sequence");
      expect(sequences()).toHaveLength(0);
      await lit.dblclick();
      await expect(tv.locator("#chance")).toHaveAttribute("data-chance", "rolling");
      await expect(tv.locator("[data-chance-result]")).toBeVisible();
      await expect(onward(pad)).toBeEnabled({ timeout: 10_000 });
      expect(sequences()).toHaveLength(1);
      expect(sequences()[0]?.soundIndex ?? 0).toBe(0);
      await expect.poll(() => cues(tv)).toEqual({ die: 1, coin: 1 });
    } finally {
      await close();
    }
  });
});
