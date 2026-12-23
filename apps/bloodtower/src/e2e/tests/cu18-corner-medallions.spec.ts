import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";
import {
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  setSoundAndKeep,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actByAction, deviceMain } from "./support/device.ts";

/**
 * CU/18 (DEC-706, ART-080, UI-032): the ? and gear sit in round medallions set into the lower
 * theme B corners; the upper corners are plain filigree. Contract: plans/briefs/CU/18-corner-
 * medallions/eval.md. Units are CSS px (1 px = 1 pt on iPad). L is the Face ID lift,
 * max(0, inset - 14), where the inset is `--bt-safe-bottom` (Playwright cannot set env()).
 */

const STORY_ID = "test";
const FOUR = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const CITADEL = "N-radiant-mountains";
const BOARD_SIZE = { width: 1920, height: 1080 };
const VIEWPORTS = [
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
] as const;
const MORE_VIEWPORTS = [
  { width: 744, height: 1133 },
  { width: 1366, height: 1024 },
] as const;
const CORNER = 160;
const TOL = 1;

type Box = { x: number; y: number; width: number; height: number };
type Disc = {
  box: Box;
  borderRadius: string;
  clipPath: string;
  backgroundColor: string;
  boxShadow: string;
  transitionDuration: string;
  outlineStyle: string;
  outlineWidth: number;
  outlineOffset: number;
  glyphOpacity: number;
};
type Medallion = {
  box: Box;
  clipPath: string;
  borderStyle: string;
  visibility: string;
  display: string;
  expanded: string | null;
  disc: Disc;
};
type Layout = {
  W: number;
  H: number;
  cornerVar: string;
  corners: Record<"tl" | "tr" | "bl" | "br", Box>;
  upperEmpty: boolean;
  help: Medallion;
  menu: Medallion;
  back: Box;
  replay: Box;
  rule: { left: number; right: number; y: number };
  scrollBottom: number | null;
  controls: { label: string; box: Box }[];
  hits: Record<string, string>;
};

/** Reads every box and style the evals name, in page coordinates. */
const readLayout = (page: Page): Promise<Layout> =>
  page.evaluate(() => {
    const rect = (el: Element | null) => {
      if (!el) throw new Error("Missing element.");
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const footer = document.querySelector("footer.bt-bar--bottom");
    if (!footer) throw new Error("No bottom bar.");
    const medallion = (action: string) => {
      const button = footer.querySelector(`[data-action="${action}"]`) as HTMLElement;
      const disc = button.querySelector("[data-medallion]") as HTMLElement;
      const b = getComputedStyle(button);
      const d = getComputedStyle(disc);
      let glyphOpacity = 1;
      for (let el: Element | null = disc; el; el = el.parentElement) {
        glyphOpacity *= Number(getComputedStyle(el).opacity);
      }
      return {
        box: rect(button),
        clipPath: b.clipPath,
        borderStyle: b.borderTopStyle,
        visibility: b.visibility,
        display: b.display,
        expanded: button.getAttribute("aria-expanded"),
        disc: {
          box: rect(disc),
          borderRadius: d.borderRadius,
          clipPath: d.clipPath,
          backgroundColor: d.backgroundColor,
          boxShadow: d.boxShadow,
          transitionDuration: d.transitionDuration,
          outlineStyle: d.outlineStyle,
          outlineWidth: Number.parseFloat(d.outlineWidth),
          outlineOffset: Number.parseFloat(d.outlineOffset),
          glyphOpacity,
        },
      };
    };
    const corner = (c: string) => rect(document.querySelector(`[data-ipad-corner="${c}"]`));
    const barRect = footer.getBoundingClientRect();
    const before = getComputedStyle(footer, "::before");
    const scroll = document.querySelector(".bt-scroll");
    const controls = [
      ...document.querySelectorAll("button, input, select, a, [role=button]"),
    ].flatMap((el) => {
      if (el.closest("footer.bt-bar--bottom, [role=dialog], [data-menu-scrim]")) return [];
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width <= 1 || r.height <= 1 || s.visibility === "hidden" || s.display === "none") {
        return [];
      }
      // Clipped out of view by a scrolling parent: not on screen.
      const scroller = el.closest(".bt-scroll");
      if (scroller) {
        const sr = scroller.getBoundingClientRect();
        if (r.bottom <= sr.top || r.top >= sr.bottom) return [];
      }
      return [
        {
          label: (el.textContent ?? el.getAttribute("aria-label") ?? el.tagName)
            .trim()
            .slice(0, 40),
          box: { x: r.x, y: r.y, width: r.width, height: r.height },
        },
      ];
    });
    const W = window.innerWidth;
    const H = window.innerHeight;
    const hitAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      const hit = el?.closest("button, a, input, [data-action]");
      return hit ? (hit.getAttribute("data-action") ?? hit.tagName) : "";
    };
    const hits: Record<string, string> = {};
    for (const [x, y] of [
      [20, 20],
      [80, 80],
      [140, 140],
      [W - 20, 20],
      [W - 80, 80],
      [W - 140, 140],
      [44, H - 44],
      [W - 44, H - 44],
    ] as const) {
      hits[`${x},${y}`] = hitAt(x, y);
    }
    const tl = document.querySelector('[data-ipad-corner="tl"]');
    const tr = document.querySelector('[data-ipad-corner="tr"]');
    return {
      W,
      H,
      cornerVar: getComputedStyle(document.documentElement)
        .getPropertyValue("--bt-ipad-corner")
        .trim(),
      corners: { tl: corner("tl"), tr: corner("tr"), bl: corner("bl"), br: corner("br") },
      upperEmpty:
        tl?.childElementCount === 0 &&
        tr?.childElementCount === 0 &&
        (tl?.textContent ?? "") === "" &&
        (tr?.textContent ?? "") === "",
      help: medallion("help"),
      menu: medallion("menu"),
      back: rect(footer.querySelector('[data-action="back"]')),
      replay: rect(footer.querySelector('[data-action="replay"]')),
      rule: {
        left: barRect.left + Number.parseFloat(before.left),
        right: barRect.right - Number.parseFloat(before.right),
        y: barRect.top + Number.parseFloat(before.top),
      },
      scrollBottom: scroll ? scroll.getBoundingClientRect().bottom : null,
      controls,
      hits,
    };
  });

const setInset = (page: Page, px: number) =>
  page.evaluate((value) => {
    document.documentElement.style.setProperty("--bt-safe-bottom", `${value}px`);
  }, px);

const liftFor = (inset: number) => Math.max(0, inset - 14);

const near = (actual: number, expected: number, label: string, tol = TOL) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`).toBeLessThanOrEqual(
    tol,
  );

const expectBox = (box: Box, expected: Box, label: string) => {
  near(box.x, expected.x, `${label} x`);
  near(box.y, expected.y, `${label} y`);
  near(box.width, expected.width, `${label} width`);
  near(box.height, expected.height, `${label} height`);
};

const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

/** EV-02: four fixed 160 px corners; the lower two rise by the lift. */
const expectCorners = (layout: Layout, lift = 0) => {
  const { W, H } = layout;
  expect(layout.cornerVar).toBe("160px");
  expectBox(layout.corners.tl, { x: 0, y: 0, width: CORNER, height: CORNER }, "tl");
  expectBox(layout.corners.tr, { x: W - CORNER, y: 0, width: CORNER, height: CORNER }, "tr");
  expectBox(layout.corners.bl, { x: 0, y: H - CORNER - lift, width: CORNER, height: CORNER }, "bl");
  expectBox(
    layout.corners.br,
    { x: W - CORNER, y: H - CORNER - lift, width: CORNER, height: CORNER },
    "br",
  );
};

/** EV-03 and EV-04: 64 px hit boxes centred 44 px in, holding a centred 60 px round disc. */
const expectMedallions = (layout: Layout, lift = 0) => {
  const { W, H } = layout;
  expectBox(layout.help.box, { x: 12, y: H - 76 - lift, width: 64, height: 64 }, "help");
  expectBox(layout.menu.box, { x: W - 76, y: H - 76 - lift, width: 64, height: 64 }, "menu");
  for (const [name, m] of [
    ["help", layout.help],
    ["menu", layout.menu],
  ] as const) {
    near(m.disc.box.width, 60, `${name} disc width`);
    near(m.disc.box.height, 60, `${name} disc height`);
    near(m.disc.box.x + 30, m.box.x + 32, `${name} disc centre x`);
    near(m.disc.box.y + 30, m.box.y + 32, `${name} disc centre y`);
    expect(m.disc.borderRadius).toBe("50%");
    expect(m.disc.clipPath).toBe("none");
    expect(m.clipPath).toBe("none");
    expect(m.borderStyle).not.toBe("double");
  }
  if (lift === 0) {
    expect(layout.hits[`44,${H - 44}`]).toBe("help");
    expect(layout.hits[`${W - 44},${H - 44}`]).toBe("menu");
  }
};

/** EV-06: 16 px clear of Back and Replay; the pair stays centred (CU/06 EV-02). */
const expectClearOfPair = (layout: Layout) => {
  expect(layout.back.x - (layout.help.box.x + layout.help.box.width)).toBeGreaterThanOrEqual(16);
  expect(layout.menu.box.x - (layout.replay.x + layout.replay.width)).toBeGreaterThanOrEqual(16);
  const pairCentre = (layout.back.x + layout.replay.x + layout.replay.width) / 2;
  expect(Math.abs(pairCentre - layout.W / 2)).toBeLessThanOrEqual(8);
};

/** EV-12 and EV-13: the rule sits on the medallion line and runs into both flourishes. */
const expectRule = (layout: Layout, lift = 0) => {
  const { W, H } = layout;
  near(layout.rule.y, H - 44 - lift, "rule y", 2);
  expect(layout.rule.left).toBeGreaterThanOrEqual(74);
  expect(layout.rule.left).toBeLessThanOrEqual(146);
  expect(layout.rule.right).toBeGreaterThanOrEqual(W - 146);
  expect(layout.rule.right).toBeLessThanOrEqual(W - 74);
};

/** EV-14 and EV-15: body clear of the bar and every corner; the upper corners hold nothing. */
const expectBodyClear = (layout: Layout, lift = 0) => {
  const { W, H } = layout;
  if (layout.scrollBottom !== null) {
    expect(layout.scrollBottom).toBeLessThanOrEqual(H - 72 - lift + TOL);
  }
  const keepOut = [
    ["bl", layout.corners.bl],
    ["br", layout.corners.br],
    ["help", layout.help.box],
    ["menu", layout.menu.box],
    ["tl", { x: 0, y: 0, width: CORNER, height: CORNER }],
    ["tr", { x: W - CORNER, y: 0, width: CORNER, height: CORNER }],
  ] as const;
  for (const control of layout.controls) {
    for (const [name, area] of keepOut) {
      expect(intersects(control.box, area), `"${control.label}" under ${name}`).toBe(false);
    }
  }
  expect(layout.upperEmpty).toBe(true);
  for (const point of [
    "20,20",
    "80,80",
    "140,140",
    `${W - 20},20`,
    `${W - 80},80`,
    `${W - 140},140`,
  ]) {
    expect(layout.hits[point], `hit at ${point}`).toBe("");
  }
};

/** EV-05: order, labels and glyphs; both medallions are direct children of the footer. */
const expectOrder = async (page: Page) => {
  const facts = await page.evaluate(() => {
    const footer = document.querySelector("footer.bt-bar--bottom");
    if (!footer) throw new Error("No bottom bar.");
    const help = footer.querySelector('[data-action="help"]');
    const menu = footer.querySelector('[data-action="menu"]');
    return {
      order: [...footer.querySelectorAll("button")].map((b) => b.getAttribute("data-action")),
      helpParent: help?.parentElement === footer,
      menuParent: menu?.parentElement === footer,
      helpLabel: help?.getAttribute("aria-label"),
      helpText: (help?.textContent ?? "").trim(),
      menuLabel: menu?.getAttribute("aria-label"),
      menuText: (menu?.textContent ?? "").trim(),
      menuSvg: Boolean(menu?.querySelector("svg")),
      imgs: footer.querySelectorAll('[data-action="help"] img, [data-action="menu"] img').length,
      inCorners: Boolean(
        help?.closest("[data-ipad-corners]") || menu?.closest("[data-ipad-corners]"),
      ),
    };
  });
  expect(facts.order).toEqual(["help", "back", "replay", "menu"]);
  expect(facts.helpParent).toBe(true);
  expect(facts.menuParent).toBe(true);
  expect(facts.helpLabel).toBe("Help");
  expect(facts.helpText).toBe("?");
  expect(facts.menuLabel).toBe("Menu");
  expect(facts.menuText).toBe("");
  expect(facts.menuSvg).toBe(true);
  expect(facts.imgs).toBe(0);
  expect(facts.inCorners).toBe(false);
};

/** Every static check on one screen at the current viewport and inset. */
const expectScreen = async (page: Page, inset = 0) => {
  await expect(page.locator("footer.bt-bar--bottom")).toBeVisible();
  await setInset(page, inset);
  const lift = liftFor(inset);
  const layout = await readLayout(page);
  expectCorners(layout, lift);
  expectMedallions(layout, lift);
  expectClearOfPair(layout);
  expectRule(layout, lift);
  expectBodyClear(layout, lift);
  await expectOrder(page);
  return layout;
};

const lum = (color: string) => {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

const discStyle = (page: Page, action: string) =>
  page.evaluate((name) => {
    const disc = document.querySelector(
      `footer.bt-bar--bottom [data-action="${name}"] [data-medallion]`,
    );
    if (!disc) throw new Error("No disc.");
    const s = getComputedStyle(disc);
    return { backgroundColor: s.backgroundColor, boxShadow: s.boxShadow };
  }, action);

/** Lets a 100 ms disc transition finish before a read (the eval reads 250 ms after release). */
const settle = (page: Page, ms = 250) =>
  page.evaluate((wait) => new Promise<void>((resolve) => setTimeout(resolve, wait)), ms);

/** Counts every frame the iPad sends (EV-16: the Menu sends nothing; Help tells the TV, #1180). */
const installSendCounter = async (page: Page) => {
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data) {
      const win = window as unknown as { __btSent?: number };
      win.__btSent = (win.__btSent ?? 0) + 1;
      return send.call(this, data);
    };
  });
};
const sentCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __btSent?: number }).__btSent ?? 0);

const grantWakeLock = async (page: Page) => {
  await page.addInitScript(() => {
    const lock = {
      request: async () => ({
        released: false,
        release: async () => {},
        addEventListener: () => {},
      }),
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, get: () => lock });
  });
};

/** Join, skip the tower, run setup and the opening, then enter the Citadel (as c3-building). */
const toCitadel = async (
  browser: Browser,
  testInfo: TestInfo,
  seedName: string,
  databasePath?: string,
) => {
  const session = await startAcceptanceHost(testInfo, {
    seed: `${seedName}~test-event:none~test-at:${CITADEL}~test-gold:hero-a=20,hero-b=0,hero-c=0,hero-d=0`,
    databasePath,
    lanHost: () => "192.0.2.10",
    seatTogether: true,
  });
  const context = await browser.newContext({
    baseURL: session.baseURL,
    viewport: VIEWPORTS[0],
    hasTouch: true,
  });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await installSendCounter(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  await enterWithoutTower(pad);
  await act(pad, `continue-pick-story-${STORY_ID}`, "continue");
  const size = pad.locator(
    `button[data-setting="party-size"][data-option="n-4"][data-action="set"]`,
  );
  await size.click();
  await expect(size).toHaveAttribute("aria-pressed", "true");
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, [...FOUR]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await passChapterCard(pad, session.waitClock);
  await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
  // The day's moves have had their time on the TV: a group is acting (#1220).
  await expect(board.locator("[data-waiting]")).toHaveText(/is choosing/, { timeout: 20_000 });
  await actByAction(pad, "enter");
  await expect(deviceMain(pad).locator("section[data-building]")).toBeVisible({
    timeout: 20_000,
  });
  return { session, context, pad, board };
};

const closeAll = async (context: BrowserContext, host: { close: () => Promise<void> }) => {
  await context.close();
  await host.close();
};

test.describe("CU/18 corner medallions", { tag: "@ipad-only" }, () => {
  test("EV-02 to EV-06, EV-12, EV-14, EV-15 on /join and Pick story, both orientations", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const session = await startAcceptanceHost(testInfo, { seed: "cu18-join" });
    const context = await browser.newContext({
      baseURL: session.baseURL,
      viewport: VIEWPORTS[0],
      hasTouch: true,
    });
    const page = await context.newPage();
    try {
      await page.goto("/join");
      for (const size of [...VIEWPORTS, ...MORE_VIEWPORTS]) {
        await page.setViewportSize(size);
        await expect(page.locator("footer.bt-bar--bottom")).toBeVisible();
        // EV-02 at every viewport: the corners never scale.
        expectCorners(await readLayout(page));
      }
      for (const size of VIEWPORTS) {
        await page.setViewportSize(size);
        for (const inset of [0, 20]) await expectScreen(page, inset);
      }
      await installSessionSocketHook(page);
      await page.goto(`/join?code=${session.host.joinCode}`);
      await expect(page).toHaveURL(/\/device/);
      await enterWithoutTower(page);
      await expect(deviceMain(page)).toHaveAttribute("data-screen", "pick-story");
      for (const size of VIEWPORTS) {
        await page.setViewportSize(size);
        for (const inset of [0, 20]) await expectScreen(page, inset);
      }
    } finally {
      await closeAll(context, session.host);
    }
  });

  test("EV-02 to EV-17 on the Citadel building menu", async ({ browser }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad } = await toCitadel(browser, testInfo, "cu18-citadel");
    try {
      // EV-02 to EV-06, EV-12 to EV-15 in both orientations, insets 0 and 20.
      for (const size of VIEWPORTS) {
        await pad.setViewportSize(size);
        for (const inset of [0, 20]) await expectScreen(pad, inset);
      }

      // EV-13: the lift is max(0, inset - 14); the upper corners never move.
      await pad.setViewportSize(VIEWPORTS[0]);
      for (const inset of [0, 14, 20, 34]) {
        await setInset(pad, inset);
        const lift = liftFor(inset);
        expect(lift).toBe({ 0: 0, 14: 0, 20: 6, 34: 20 }[inset]);
        const layout = await readLayout(pad);
        expectCorners(layout, lift);
        near(layout.corners.bl.y + CORNER, layout.H - lift, "bl bottom");
        near(layout.corners.br.y + CORNER, layout.H - lift, "br bottom");
        expectMedallions(layout, lift);
        expectRule(layout, lift);
      }
      await setInset(pad, 0);

      // EV-17: the Citadel menu in both orientations, side by side with mockup.html.
      for (const size of VIEWPORTS) {
        await pad.setViewportSize(size);
        await expect(pad.locator("footer.bt-bar--bottom")).toBeVisible();
        const name = `ev17-${size.width < size.height ? "portrait" : "landscape"}-${size.width}x${size.height}.png`;
        await pad.screenshot({ path: testInfo.outputPath(name) });
        await testInfo.attach(name, { path: testInfo.outputPath(name), contentType: "image/png" });
      }
      await pad.setViewportSize(VIEWPORTS[0]);
      const H = VIEWPORTS[0].height;
      const W = VIEWPORTS[0].width;
      const stateClip = { x: 0, y: H - CORNER, width: CORNER, height: CORNER };
      const shootState = async (state: string) => {
        const name = `ev17-state-${state}.png`;
        await pad.screenshot({ path: testInfo.outputPath(name), clip: stateClip });
        await testInfo.attach(name, { path: testInfo.outputPath(name), contentType: "image/png" });
      };
      await shootState("1-idle");

      // EV-08: pressed is one tone darker with an inner shadow, and a cancelled press resets.
      const pressed: Record<string, string> = {};
      for (const [action, x] of [
        ["help", 44],
        ["menu", W - 44],
      ] as const) {
        const idle = await discStyle(pad, action);
        expect(idle.boxShadow).not.toContain("inset");
        await pad.mouse.move(x, H - 44);
        await pad.mouse.down();
        await settle(pad, 200);
        const down = await discStyle(pad, action);
        if (action === "help") await shootState("2-pressed");
        expect(lum(down.backgroundColor)).toBeLessThanOrEqual(lum(idle.backgroundColor) * 0.92);
        expect(down.boxShadow).toContain("inset");
        pressed[action] = down.backgroundColor;
        await pad.mouse.move(W / 2, H / 2);
        await pad.mouse.up();
        await settle(pad);
        expect(await discStyle(pad, action)).toEqual(idle);
        await expect(pad.locator("[data-help], [data-menu]")).toHaveCount(0);
      }
      const duration = await pad.evaluate(() => {
        const disc = document.querySelector('[data-action="help"] [data-medallion]');
        if (!disc) throw new Error("No disc.");
        return getComputedStyle(disc).transitionDuration;
      });
      for (const part of duration.split(",")) {
        expect(Number.parseFloat(part)).toBeLessThanOrEqual(0.15);
      }

      // EV-09 and EV-16: tap each medallion centre; open is the pressed tone. The Menu
      // sends nothing; Help sends its opening and its closing, for the TV (#1180).
      const idleHelp = await discStyle(pad, "help");
      const idleMenu = await discStyle(pad, "menu");
      const sentBefore = await sentCount(pad);
      await pad.mouse.click(44, H - 44);
      await expect(pad.locator("[data-help]")).toBeVisible();
      await expect(pad.locator("[data-help] p")).not.toHaveText("");
      await expect(pad.locator('[data-action="help"]')).toHaveAttribute("aria-expanded", "true");
      await expect
        .poll(async () => (await discStyle(pad, "help")).backgroundColor)
        .toBe(pressed.help);
      await shootState("3-open");
      expect(await discStyle(pad, "menu")).toEqual(idleMenu);
      // EV-10: a mouse tap leaves no ring.
      const tapped = await readLayout(pad);
      expect(tapped.help.disc.outlineStyle).toBe("none");
      await pad.locator("[data-help] .bt-menu-close").click();
      await expect(pad.locator("[data-help]")).toHaveCount(0);
      await expect(pad.locator('[data-action="help"]')).toHaveAttribute("aria-expanded", "false");
      await expect.poll(() => discStyle(pad, "help")).toEqual(idleHelp);

      await pad.mouse.click(W - 44, H - 44);
      await expect(pad.locator("[data-menu]")).toBeVisible();
      await expect(pad.locator('[data-action="menu"]')).toHaveAttribute("aria-expanded", "true");
      await expect
        .poll(async () => (await discStyle(pad, "menu")).backgroundColor)
        .toBe(pressed.menu);
      expect(await discStyle(pad, "help")).toEqual(idleHelp);

      // EV-07: turning keeps every box and keeps the Menu open.
      for (const size of [VIEWPORTS[1], VIEWPORTS[0]]) {
        await pad.setViewportSize(size);
        await expect(pad.locator("[data-menu]")).toBeVisible();
        await expect(pad.locator('[data-action="menu"]')).toHaveAttribute("aria-expanded", "true");
        const layout = await readLayout(pad);
        expectCorners(layout);
        expectMedallions(layout);
      }
      await pad.locator("[data-menu] .bt-menu-close").last().click();
      await expect(pad.locator("[data-menu]")).toHaveCount(0);
      await expect(pad.locator('[data-action="menu"]')).toHaveAttribute("aria-expanded", "false");
      await expect.poll(() => discStyle(pad, "menu")).toEqual(idleMenu);
      expect(await sentCount(pad)).toBe(sentBefore + 2);

      // EV-10: keyboard focus draws a thin ring just outside the disc.
      await pad.locator("body").focus();
      await expect
        .poll(
          async () => {
            await pad.keyboard.press("Tab");
            return pad.evaluate(() => {
              return document.activeElement?.getAttribute("data-action");
            });
          },
          { timeout: 20_000, intervals: [0] },
        )
        .toBe("help");
      const focused = await readLayout(pad);
      expect(focused.help.disc.outlineStyle).not.toBe("none");
      expect(focused.help.disc.outlineWidth).toBeGreaterThanOrEqual(1);
      expect(focused.help.disc.outlineWidth).toBeLessThanOrEqual(3);
      expect(focused.help.disc.outlineOffset).toBeGreaterThanOrEqual(1);
      await shootState("4-focus");
      await pad.mouse.click(44, H - 44);
      await expect(pad.locator("[data-help]")).toBeVisible();
      await pad.locator("[data-help] .bt-menu-close").click();
      await expect(pad.locator("[data-help]")).toHaveCount(0);
      expect((await readLayout(pad)).help.disc.outlineStyle).toBe("none");

      // EV-11: disabled is greyed at about 40%, never hidden, same box, and does nothing.
      const before = await readLayout(pad);
      await pad.evaluate(() => {
        for (const action of ["help", "menu"]) {
          document
            .querySelector(`footer.bt-bar--bottom [data-action="${action}"]`)
            ?.setAttribute("disabled", "");
        }
      });
      const disabled = await readLayout(pad);
      for (const name of ["help", "menu"] as const) {
        expect(disabled[name].visibility).toBe("visible");
        expect(disabled[name].display).not.toBe("none");
        expectBox(disabled[name].box, before[name].box, `disabled ${name}`);
        expect(disabled[name].disc.glyphOpacity).toBeGreaterThanOrEqual(0.35);
        expect(disabled[name].disc.glyphOpacity).toBeLessThanOrEqual(0.45);
      }
      const sentDisabled = await sentCount(pad);
      await pad.mouse.click(44, H - 44);
      await pad.mouse.click(W - 44, H - 44);
      await expect(pad.locator("[data-help], [data-menu]")).toHaveCount(0);
      expect(await sentCount(pad)).toBe(sentDisabled);
    } finally {
      await closeAll(context, session.host);
    }
  });

  test("EV-18 Continue after a restart keeps corners and medallions, closed and idle", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const first = await toCitadel(browser, testInfo, "cu18-survive");
    const { databasePath } = first.session;
    let idle: { backgroundColor: string; boxShadow: string };
    try {
      idle = await discStyle(first.pad, "menu");
      await first.pad.locator('[data-action="menu"]').click();
      await expect(first.pad.locator("[data-menu]")).toBeVisible();
    } finally {
      await closeAll(first.context, first.session.host);
    }

    const restarted = await startAcceptanceHost(testInfo, {
      databasePath,
      seed: `cu18-survive~test-event:none~test-at:${CITADEL}~test-gold:hero-a=20,hero-b=0,hero-c=0,hero-d=0`,
      lanHost: () => "192.0.2.10",
      seatTogether: true,
    });
    const context = await browser.newContext({
      baseURL: restarted.baseURL,
      viewport: VIEWPORTS[0],
      hasTouch: true,
    });
    const again = await context.newPage();
    const board = await context.newPage();
    try {
      await board.setViewportSize(BOARD_SIZE);
      await board.goto("/board");
      await installSessionSocketHook(again);
      await again.goto(`/join?code=${restarted.host.joinCode}`);
      await setSoundAndKeep(again);
      await act(again, "continue-saved-game", "continue");
      await holdHeroesFromTest(again, [...FOUR]);
      await finishPieceCheck(again);
      await expect(deviceMain(again)).toHaveAttribute("data-screen", "play", { timeout: 20_000 });
      await expect(again.locator("[data-menu], [data-help]")).toHaveCount(0);
      for (const action of ["help", "menu"]) {
        await expect(again.locator(`[data-action="${action}"]`)).toHaveAttribute(
          "aria-expanded",
          "false",
        );
      }
      const layout = await readLayout(again);
      expectCorners(layout);
      expectMedallions(layout);
      await expectOrder(again);
      expect(await discStyle(again, "help")).toEqual(idle);
      expect(await discStyle(again, "menu")).toEqual(idle);
      await expect(board.locator("main.bt-board")).toHaveAttribute("data-paused", "false");
    } finally {
      await closeAll(context, restarted.host);
    }
  });

  test("EV-19 an iPad reload keeps the layout and the lift and opens nothing", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad } = await toCitadel(browser, testInfo, "cu18-reload");
    try {
      const idle = await discStyle(pad, "help");
      await setInset(pad, 20);
      await pad.locator('[data-action="help"]').click();
      await expect(pad.locator("[data-help]")).toBeVisible();
      await pad.reload();
      await expect(deviceMain(pad)).toBeVisible({ timeout: 20_000 });
      await expect(pad.locator("footer.bt-bar--bottom")).toBeVisible();
      await setInset(pad, 20);
      await expect(pad.locator("[data-help]")).toHaveCount(0);
      await expect(pad.locator('[data-action="help"]')).toHaveAttribute("aria-expanded", "false");
      const layout = await readLayout(pad);
      expectCorners(layout, 6);
      expectMedallions(layout, 6);
      expectRule(layout, 6);
      expect(await discStyle(pad, "help")).toEqual(idle);
    } finally {
      await closeAll(context, session.host);
    }
  });
});
