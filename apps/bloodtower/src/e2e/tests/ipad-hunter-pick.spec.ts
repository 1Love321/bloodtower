import { connect, createServer, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { type BrowserContext, devices, expect, type Page, test } from "@playwright/test";
import {
  enterWithoutTower,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, deviceMain } from "./support/device.ts";

/**
 * #1096: Bob could pick a hunter from a Mac browser but not from the iPad. This runs the pick the
 * way a real iPad meets it: the `webkit` project, an iPad (Safari) device with touch, presses made
 * with `tap()` (never `click()`), and the page opened on this machine's LAN address. On a LAN
 * address over plain HTTP the page is not a secure context, so there is no screen wake lock and the
 * keep-awake notice shows, as on Bob's iPad; a Mac on `localhost` never sees that.
 */

const IPAD = devices["iPad (gen 7)"];
const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;

const hunter = (pad: Page, heroId: string) =>
  deviceMain(pad).locator(`button[data-hunter="${heroId}"]`);
const claimState = (pad: Page, heroId: string) =>
  deviceMain(pad).locator(`section[data-hero-panel="${heroId}"] [data-claim-state]`);

/** This machine's first non-loopback IPv4 address. CI runners and Bob's Mac both have one. */
const lanAddress = (): string => {
  for (const rows of Object.values(networkInterfaces())) {
    for (const row of rows ?? []) {
      if (row.family === "IPv4" && !row.internal) return row.address;
    }
  }
  throw new Error("No non-loopback IPv4 address to open the iPad page on.");
};

/** A TCP relay on the LAN address to the loopback-only test host, so the iPad page is not on loopback. */
const lanRelay = async (target: URL): Promise<{ baseURL: string; close: () => Promise<void> }> => {
  const address = lanAddress();
  const open = new Set<Socket>();
  const server = createServer((socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    const upstream = connect(Number(target.port), target.hostname);
    socket.pipe(upstream).pipe(socket);
    socket.on("error", (error) => {
      console.error("lan relay: iPad side", error);
      upstream.destroy();
    });
    upstream.on("error", (error) => {
      console.error("lan relay: host side", error);
      socket.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, address, () => resolve());
  });
  const { port } = server.address() as { port: number };
  const close = () =>
    new Promise<void>((resolve) => {
      for (const socket of open) socket.destroy();
      server.close(() => resolve());
    });
  return { baseURL: `http://${address}:${port}`, close };
};

for (const size of [1, 2, 3, 4] as const) {
  test(`an iPad tap picks a hunter, party of ${size}`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const session = await startAcceptanceHost(testInfo, { seed: `ipad-pick-${size}` });
    const relay = await lanRelay(new URL(session.baseURL));
    const contexts: BrowserContext[] = [];
    const openPad = async () => {
      const { defaultBrowserType: _engine, ...ipad } = IPAD;
      const context = await browser.newContext({ ...ipad, baseURL: relay.baseURL });
      contexts.push(context);
      const pad = await context.newPage();
      await installSessionSocketHook(pad);
      await pad.goto(`/join?code=${session.host.joinCode}`);
      await expect(pad).toHaveURL(/\/device/);
      expect(await pad.evaluate(() => window.isSecureContext)).toBe(false);
      return pad;
    };
    try {
      const boardContext = await browser.newContext({ baseURL: session.baseURL });
      contexts.push(boardContext);
      await (await boardContext.newPage()).goto("/board");

      const first = await openPad();
      await enterWithoutTower(first);
      await act(first, "continue-pick-story-test", "continue");
      const option = first.locator(
        `button[data-setting="party-size"][data-option="n-${size}"][data-action="set"]`,
      );
      await option.tap();
      await expect(option).toHaveAttribute("aria-pressed", "true");
      await act(first, "continue-game-settings", "continue");
      await expect(deviceMain(first)).toHaveAttribute("data-screen", "claim-heroes");

      const pads = [first];
      while (pads.length < size) pads.push(await openPad());

      for (const [index, pad] of pads.entries()) {
        const heroId = HEROES[index] as string;
        await expect(deviceMain(pad)).toHaveAttribute("data-screen", "claim-heroes");
        // As on Bob's iPad: no wake lock off a secure context, so the keep-awake notice shows.
        await expect(pad.locator("[data-wake-notice]")).toBeVisible();
        await expect(hunter(pad, heroId)).toBeEnabled();
        await hunter(pad, heroId).tap();
        await expect(claimState(pad, heroId)).toHaveText("this iPad");
        await expect(hunter(pad, heroId)).toHaveAttribute("aria-pressed", "true");
      }
      for (const [index, pad] of pads.entries()) {
        for (const [other, heroId] of HEROES.slice(0, size).entries()) {
          if (other === index) continue;
          await expect(claimState(pad, heroId)).toHaveText("another iPad");
        }
      }
      await expect(
        first.locator('button[data-prompt-id="continue-claim-heroes"][data-action-id="continue"]'),
      ).toBeEnabled();
    } finally {
      for (const context of contexts) await context.close();
      await relay.close();
    }
  });
}
