import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  enterWithoutTower,
  finishTonight,
  installSessionSocketHook,
  playToDayRoll,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, deviceMain } from "./support/device.ts";
import { copyToE2eArtifacts } from "./support/e2e-artifacts.ts";

// #1195 and #1189: a night has a start and an end, and an iPad always says where it stands.

const boardMain = (page: Page) => page.locator("main.bt-board");
const standby = (page: Page, kind: string) => page.locator(`[data-standby="${kind}"]`);

const shot = async (
  page: Page,
  name: string,
  testInfo: TestInfo,
  animations: "allow" | "disabled" = "disabled",
) => {
  const path = testInfo.outputPath(`${name}.png`);
  // The painting and the words fade in: the picture is of the end of the fade.
  await page.screenshot({ path, animations });
  copyToE2eArtifacts(testInfo, path, `night-${name}.png`);
};

test("@desktop-only one evening: the iPad waits for the TV, the night ends, and another begins", async ({
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const host = await startAcceptanceHost(testInfo, { tv: false });
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 768, height: 1024 }, baseURL: host.baseURL }),
    browser.newContext({ viewport: { width: 1024, height: 768 }, baseURL: host.baseURL }),
    browser.newContext({ viewport: { width: 1280, height: 720 }, baseURL: host.baseURL }),
  ]);
  try {
    const [pad, late, tv] = await Promise.all(contexts.map((context) => context.newPage()));
    if (!pad || !late || !tv) throw new Error("no page");
    await installSessionSocketHook(pad);

    await test.step("the iPad is first: it waits for the TV, with nothing to press", async () => {
      await pad.goto(`/join?code=${host.host.joinCode}`);
      await expect(standby(pad, "waiting-tv")).toBeVisible({ timeout: 20_000 });
      await expect(pad.locator("main button")).toHaveCount(0);
      await shot(pad, "waiting-tv", testInfo);
    });

    await test.step("the TV opens and the night begins", async () => {
      await tv.goto("/board");
      await expect(boardMain(tv)).toHaveAttribute("data-screen", "base-board");
      await enterWithoutTower(pad);
      await playToDayRoll(pad);
    });

    await test.step("Done for tonight: every iPad says goodbye and what was kept", async () => {
      await late.goto(`/join?code=${host.host.joinCode}`);
      await expect(deviceMain(late)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
      await pad.locator('[data-action="menu"]').click();
      await pad.locator('[data-gear-item="save-and-quit"]').click();
      await pad.locator("[data-menu] .bt-primary").click();
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "session");
      await finishTonight(pad);
      for (const page of [pad, late]) {
        await expect(standby(page, "farewell")).toBeVisible();
        await expect(page.locator("[data-night-save]")).toHaveAttribute("data-night-save", "saved");
        await expect(page.locator("[data-night-save]")).toContainText("saved on day 1");
      }
      await expect(tv.locator("[data-farewell]")).toBeVisible();
      // The good night fades out again at its end, so its picture is of the words at full strength.
      await expect(tv.locator("[data-farewell]")).toHaveCSS("opacity", "1");
      await shot(tv, "farewell-tv", testInfo, "allow");
      await shot(pad, "farewell-ipad", testInfo);
      await shot(late, "farewell-ipad-wide", testInfo);
    });

    await test.step("the TV goes back to the landing by itself, and the goodbye stays", async () => {
      await expect(tv.locator('[data-screen="title"]')).toBeVisible({ timeout: 15_000 });
      expect(new URL(tv.url()).pathname).toBe("/");
      await expect(tv.locator("[data-farewell]")).toHaveCount(0);
      await expect(standby(pad, "farewell")).toBeVisible();
    });

    await test.step("another night: the join again, last night's iPad joins with the code", async () => {
      await tv.locator('a[href="/board"]').click();
      await expect(boardMain(tv)).toHaveAttribute("data-screen", "table-join", { timeout: 20_000 });
      await pad.reload();
      await expect(pad.locator("main")).toHaveAttribute("data-screen", "join", { timeout: 20_000 });
      await expect(pad.locator("main")).toContainText("That night is over");
      await pad.goto(`/join?code=${host.host.joinCode}`);
      await enterWithoutTower(pad);
      await expect(pad.locator('[data-prompt-id="continue-saved-game"]')).toBeVisible();
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await host.host.close();
  }
});

test("@desktop-only an iPad says it lost the server, and comes back by itself", async ({
  browser,
}, testInfo) => {
  const host = await startAcceptanceHost(testInfo, { tv: false });
  const context = await browser.newContext({
    viewport: { width: 768, height: 1024 },
    baseURL: host.baseURL,
  });
  const tvContext = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    baseURL: host.baseURL,
  });
  try {
    const tv = await tvContext.newPage();
    const pad = await context.newPage();
    let up = true;
    const sockets: Array<() => void> = [];
    for (const page of [tv, pad]) {
      await page.routeWebSocket(/\/ws$/, (socket) => {
        if (!up) {
          socket.close();
          return;
        }
        socket.connectToServer();
        sockets.push(() => socket.close());
      });
    }
    await tv.goto("/board");
    await pad.goto(`/join?code=${host.host.joinCode}`);
    await expect(deviceMain(pad)).toHaveAttribute("data-screen", "base-board", { timeout: 20_000 });

    up = false;
    for (const close of sockets.splice(0)) close();
    await expect(standby(pad, "lost")).toBeVisible({ timeout: 10_000 });
    await expect(tv.locator("[data-server-lost]")).toBeVisible({ timeout: 10_000 });
    await shot(pad, "server-lost", testInfo);
    await shot(tv, "server-lost-tv", testInfo);

    up = true;
    await expect(standby(pad, "lost")).toHaveCount(0, { timeout: 15_000 });
    await expect(tv.locator("[data-server-lost]")).toHaveCount(0, { timeout: 15_000 });
    await act(pad, "base-board-done", "board-set-up");
    await expect(boardMain(tv)).toHaveAttribute("data-screen", "tower-choice");
  } finally {
    await context.close();
    await tvContext.close();
    await host.host.close();
  }
});
