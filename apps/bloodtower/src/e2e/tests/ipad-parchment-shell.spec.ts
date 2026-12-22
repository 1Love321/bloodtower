import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  enterWithoutTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actByAction, deviceMain } from "./support/device.ts";
import { expectUpperCornersClear, hideErrorBanner, showErrorBanner } from "./support/ipadLayout.ts";

/**
 * #592 / #594: every iPad screen sits on one full Theme B parchment page with dark ink,
 * local Cormorant/IM Fell fonts, chamfered double-rule buttons, bordered join inputs,
 * a toolbar rule that runs into the lower corner flourishes (CU/18), clear disabled states, unclipped move-map nodes, and
 * opacity-aware contrast verification at 768x1024 (phone out of 1.0 per DEC-958).
 * #658: nothing in the body sits under an upper corner, `aria-disabled` paints as disabled, and the
 * move-map compass grows at 1024x1366 while staying clear of the bar and both medallions.
 */

const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const LARGE_PORTRAIT = { width: 1024, height: 1366 };
const BOARD_SIZE = { width: 1920, height: 1080 };
const FOUR = ["hero-a", "hero-b", "hero-c", "hero-d"] as const;
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
const CITADEL = "N-radiant-mountains";
const MIN_CONTRAST = 4.5;
const MIN_DISABLED_CONTRAST = 2.5;
const MIN_INPUT_BORDER_CONTRAST = 3;

type PaintText = {
  text: string;
  color: string;
  ground: string;
  ratio: number;
  unblendedRatio: number;
  effectiveOpacity: number;
  disabled: boolean;
};

type PaintButton = {
  label: string;
  disabled: boolean;
  borderRadius: string;
  borderTopStyle: string;
  clipPath: string;
};

type PaintBar = {
  borderTopWidth: string;
  ruleLeft: number;
  ruleRight: number;
  ruleY: number;
  viewWidth: number;
  viewHeight: number;
  medallions: { action: string; chamfered: boolean; ghost: boolean }[];
  helpFontSize: number;
  back: {
    disabled: boolean;
    borderTopStyle: string;
    backgroundColor: string;
    opacity: number;
  } | null;
  replay: {
    disabled: boolean;
    borderTopStyle: string;
    backgroundColor: string;
    opacity: number;
  } | null;
};

type Paint = {
  pageColor: string;
  pageBgImage: string;
  grainToken: string;
  bodyFont: string;
  titleFonts: string[];
  labelFonts: string[];
  loadedFonts: string[];
  texts: PaintText[];
  buttons: PaintButton[];
  bar: PaintBar | null;
  corners: { image: string; text: string }[];
};

/**
 * Reads what the iPad page paints, with opacity-aware compositing through the full ancestor chain
 * so disabled controls and translucent layers are measured as actually rendered.
 */
const readPaint = (page: Page): Promise<Paint> =>
  page.evaluate(async () => {
    await document.fonts.ready;
    type Rgba = { r: number; g: number; b: number; a: number };
    const parse = (value: string): Rgba | null => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m?.[1]) return null;
      const [r = 0, g = 0, b = 0, a = 1] = m[1].split(/[ ,/]+/).map(Number);
      return { r, g, b, a };
    };
    const sourceOver = (top: Rgba, bot: Rgba): Rgba => {
      const a = top.a + bot.a * (1 - top.a);
      if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (top.r * top.a + bot.r * bot.a * (1 - top.a)) / a,
        g: (top.g * top.a + bot.g * bot.a * (1 - top.a)) / a,
        b: (top.b * top.a + bot.b * bot.a * (1 - top.a)) / a,
        a,
      };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const contrast = (
      a: { r: number; g: number; b: number },
      b: { r: number; g: number; b: number },
    ) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const BASE: Rgba = { r: 20, g: 18, b: 15, a: 1 };
    const ancestorsOf = (node: Element): Element[] => {
      const chain: Element[] = [];
      for (let el: Element | null = node; el; el = el.parentElement) chain.unshift(el);
      return chain;
    };
    const compositeText = (node: Element, fgColor: Rgba) => {
      const chain = ancestorsOf(node);
      const paintAt = (idx: number): { bg: Rgba; fg: Rgba } => {
        const el = chain[idx] as Element;
        const style = getComputedStyle(el);
        const ownBg = parse(style.backgroundColor) ?? { r: 0, g: 0, b: 0, a: 0 };
        const op = Number(style.opacity);
        const opacity = Number.isFinite(op) ? op : 1;
        if (idx === chain.length - 1) {
          const fg = sourceOver(fgColor, ownBg);
          return {
            bg: { ...ownBg, a: ownBg.a * opacity },
            fg: { ...fg, a: fg.a * opacity },
          };
        }
        const child = paintAt(idx + 1);
        const bg = sourceOver(child.bg, ownBg);
        const fg = sourceOver(child.fg, ownBg);
        return {
          bg: { ...bg, a: bg.a * opacity },
          fg: { ...fg, a: fg.a * opacity },
        };
      };
      const layered = paintAt(0);
      const ground = sourceOver(layered.bg, BASE);
      const ink = sourceOver(layered.fg, BASE);
      let effectiveOpacity = 1;
      for (const el of chain) {
        const op = Number(getComputedStyle(el).opacity);
        if (Number.isFinite(op)) effectiveOpacity *= op;
      }
      // Unblended ground (ignoring opacity) so tests can assert opacity compositing took effect.
      let unblendedGround = BASE;
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        const c = parse(getComputedStyle(chain[i] as Element).backgroundColor);
        if (c && c.a > 0.5) {
          unblendedGround = c;
          break;
        }
      }
      return {
        ink,
        ground,
        effectiveOpacity,
        ratio: contrast(ink, ground),
        unblendedRatio: contrast(fgColor, unblendedGround),
      };
    };

    const main = document.querySelector("main.bt-device") as HTMLElement;
    const texts: PaintText[] = [];
    const targets = main.querySelectorAll(
      "h1, h2, p, label, button, span, article, [data-building-option]",
    );
    for (const el of targets) {
      const rect = el.getBoundingClientRect();
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      if (!own || rect.width <= 1 || rect.height <= 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden") continue;
      const fg = parse(style.color);
      if (!fg) continue;
      const comp = compositeText(el, fg);
      if (comp.effectiveOpacity <= 0) continue;
      const disabled = Boolean(el.closest(':disabled, [aria-disabled="true"]'));
      texts.push({
        text: (el.textContent ?? "").trim().slice(0, 40),
        color: `rgb(${Math.round(comp.ink.r)}, ${Math.round(comp.ink.g)}, ${Math.round(comp.ink.b)})`,
        ground: `rgb(${Math.round(comp.ground.r)}, ${Math.round(comp.ground.g)}, ${Math.round(comp.ground.b)})`,
        ratio: comp.ratio,
        unblendedRatio: comp.unblendedRatio,
        effectiveOpacity: comp.effectiveOpacity,
        disabled,
      });
    }

    const buttons: PaintButton[] = [];
    for (const el of main.querySelectorAll(".bt-primary, .bt-secondary, .bt-ghost")) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      buttons.push({
        label: (el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 32),
        disabled: el.matches(':disabled, [aria-disabled="true"]'),
        borderRadius: style.borderRadius,
        borderTopStyle: style.borderTopStyle,
        clipPath: style.clipPath,
      });
    }

    const titleFonts = [
      ...main.querySelectorAll("h1, h2:not(.bt-menu-dialog h2), .bt-primary, .bt-secondary"),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden";
      })
      .map((el) => getComputedStyle(el).fontFamily);

    const labelFonts = [
      ...main.querySelectorAll(
        ".bt-kicker, .bt-label, .bt-tower-up, .bt-bottom-bar .bt-ghost:not(.bt-help)",
      ),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden";
      })
      .map((el) => getComputedStyle(el).fontFamily);

    const barEl = main.querySelector("[data-bottom-bar]");
    let bar: PaintBar | null = null;
    if (barEl) {
      const barRect = barEl.getBoundingClientRect();
      const barStyle = getComputedStyle(barEl);
      const beforeStyle = getComputedStyle(barEl, "::before");
      const helpEl = barEl.querySelector('[data-action="help"]');
      const readBarBtn = (selector: string) => {
        const btn = barEl.querySelector(selector);
        if (!btn) return null;
        const s = getComputedStyle(btn);
        return {
          disabled: btn.matches(':disabled, [aria-disabled="true"]'),
          borderTopStyle: s.borderTopStyle,
          backgroundColor: s.backgroundColor,
          opacity: Number(s.opacity),
        };
      };
      bar = {
        borderTopWidth: barStyle.borderTopWidth,
        ruleLeft: barRect.left + Number.parseFloat(beforeStyle.left || "0"),
        ruleRight: barRect.right - Number.parseFloat(beforeStyle.right || "0"),
        ruleY: barRect.top + Number.parseFloat(beforeStyle.top || "0"),
        viewWidth: window.innerWidth,
        viewHeight: window.innerHeight,
        medallions: ["help", "menu"].map((action) => {
          const btn = barEl.querySelector(`[data-action="${action}"]`);
          return {
            action,
            chamfered: btn ? getComputedStyle(btn).clipPath.startsWith("polygon(") : false,
            ghost: btn ? btn.classList.contains("bt-ghost") : false,
          };
        }),
        helpFontSize: helpEl ? Number.parseFloat(getComputedStyle(helpEl).fontSize) : 0,
        back: readBarBtn('[data-action="back"]'),
        replay: readBarBtn('[data-action="replay"]'),
      };
    }

    const style = getComputedStyle(main);
    return {
      pageColor: style.backgroundColor,
      pageBgImage: style.backgroundImage,
      grainToken: style.getPropertyValue("--bt-grain").trim(),
      bodyFont: style.fontFamily,
      titleFonts,
      labelFonts,
      loadedFonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
      texts,
      buttons,
      bar,
      corners: [...document.querySelectorAll("[data-ipad-corner]")].map((el) => ({
        image: getComputedStyle(el).backgroundImage,
        text: (el.textContent ?? "").trim(),
      })),
    };
  });

const expectParchmentShell = async (page: Page, shot: string) => {
  await expect(deviceMain(page)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: test.info().outputPath(`${shot}.png`) });
  await expectUpperCornersClear(page, shot);
  const paint = await readPaint(page);
  // The iPad page paints Theme B parchment (#e9d9b4) with the SVG parchment grain (--bt-grain).
  expect(paint.pageColor).toBe("rgb(233, 217, 180)");
  expect(paint.grainToken).toContain("data:image/svg+xml");
  expect(paint.pageBgImage).toContain("data:image/svg+xml");
  // Local Theme B fonts render on iPad (Cormorant Garamond, Cormorant SC, IM Fell English SC).
  expect(paint.bodyFont).toMatch(/cormorant/i);
  expect(paint.titleFonts.length).toBeGreaterThan(0);
  for (const family of paint.titleFonts) expect(family).toMatch(/cormorant/i);
  expect(paint.labelFonts.length).toBeGreaterThan(0);
  for (const family of paint.labelFonts) expect(family).toMatch(/im.?fell/i);
  expect(paint.loadedFonts.some((f) => /cormorant/i.test(f))).toBe(true);
  expect(paint.loadedFonts.some((f) => /im.?fell/i.test(f))).toBe(true);
  for (const corner of paint.corners) {
    expect(corner.image).not.toMatch(/move-map|\.jpg/);
    expect(corner.text).toBe("");
  }
  // Chamfered double-rule buttons with square corners (border-radius: 0). The ? and gear are
  // round medallions (CU/18), not `bt-ghost`, so this list skips them.
  expect(paint.buttons.length).toBeGreaterThan(0);
  for (const button of paint.buttons) {
    expect(button.borderRadius, `${button.label} border-radius`).toBe("0px");
    expect(button.clipPath, `${button.label} chamfer`).toMatch(/^polygon\(/);
    expect(button.borderTopStyle, `${button.label} rule`).toBe(
      button.disabled ? "dashed" : "double",
    );
  }
  // Bottom bar: larger ? glyph; CU/18: the top rule sits on the medallion line (44 px up) and
  // runs into each lower flourish (ends 74 to 146 px in), and ? and gear are round, not chamfered.
  expect(paint.bar).not.toBeNull();
  if (paint.bar) {
    expect(paint.bar.helpFontSize).toBeGreaterThanOrEqual(28);
    expect(paint.bar.borderTopWidth).toBe("0px");
    expect(Math.abs(paint.bar.ruleY - (paint.bar.viewHeight - 44))).toBeLessThanOrEqual(2);
    expect(paint.bar.ruleLeft).toBeGreaterThanOrEqual(74);
    expect(paint.bar.ruleLeft).toBeLessThanOrEqual(146);
    expect(paint.bar.ruleRight).toBeGreaterThanOrEqual(paint.bar.viewWidth - 146);
    expect(paint.bar.ruleRight).toBeLessThanOrEqual(paint.bar.viewWidth - 74);
    for (const medallion of paint.bar.medallions) {
      expect(medallion.chamfered, `${medallion.action} chamfer`).toBe(false);
      expect(medallion.ghost, `${medallion.action} bt-ghost`).toBe(false);
    }
    expect(paint.bar.replay?.disabled).toBe(true);
    expect(paint.bar.replay?.borderTopStyle).toBe("dashed");
    expect(paint.bar.replay?.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(paint.bar.replay?.opacity ?? 1).toBeLessThan(1);
  }
  // Opacity-aware contrast: enabled text >= 4.5:1; disabled controls blended via real opacity.
  expect(paint.texts.length).toBeGreaterThan(0);
  for (const line of paint.texts) {
    if (line.disabled) {
      expect(line.effectiveOpacity, `disabled "${line.text}" opacity`).toBeLessThan(1);
      expect(line.ratio, `disabled "${line.text}" blended < unblended`).toBeLessThan(
        line.unblendedRatio,
      );
      expect(
        line.ratio,
        `disabled "${line.text}" ${line.color} on ${line.ground} (opacity ${line.effectiveOpacity})`,
      ).toBeGreaterThanOrEqual(MIN_DISABLED_CONTRAST);
    } else {
      expect(line.ratio, `"${line.text}" ${line.color} on ${line.ground}`).toBeGreaterThanOrEqual(
        MIN_CONTRAST,
      );
    }
  }
  // Dark ink: the lead text is darker than the page.
  const lead = paint.texts[0];
  expect(lead?.color).not.toBe("rgb(244, 239, 230)");
  return paint;
};

/**
 * #658: a control marked only `aria-disabled="true"` paints like a `:disabled` one. No screen has
 * such a control today, so each button style is read on a probe added to the iPad body.
 */
const expectAriaDisabledLooksDisabled = async (page: Page) => {
  const probes = await page.evaluate(() => {
    const body = document.querySelector("main.bt-device .bt-scroll");
    if (!body) throw new Error("No iPad body.");
    return ["bt-primary", "bt-secondary", "bt-ghost"].map((variant) => {
      const read = (attribute: "disabled" | "aria-disabled") => {
        const probe = document.createElement("button");
        probe.className = variant;
        probe.textContent = "Probe";
        probe.setAttribute(attribute, "true");
        body.append(probe);
        const s = getComputedStyle(probe);
        const paint = {
          rule: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
          background: s.backgroundColor,
          ink: s.color,
          shadow: s.boxShadow,
          opacity: s.opacity,
          cursor: s.cursor,
        };
        probe.remove();
        return paint;
      };
      return { variant, native: read("disabled"), aria: read("aria-disabled") };
    });
  });
  for (const probe of probes) {
    expect(probe.aria.rule, `${probe.variant} aria-disabled rule`).toContain("dashed");
    expect(probe.aria, `${probe.variant} aria-disabled paint`).toEqual(probe.native);
  }
};

/** Verifies #594 join input borders reach >= 3:1 non-text contrast against both card and parchment. */
const expectJoinInputBorders = async (page: Page) => {
  const inputs = await page.evaluate(() => {
    const parse = (value: string) => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m?.[1]) return null;
      const [r = 0, g = 0, b = 0] = m[1].split(/[ ,/]+/).map(Number);
      return { r, g, b };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (
      a: { r: number; g: number; b: number },
      b: { r: number; g: number; b: number },
    ) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const main = document.querySelector("main.bt-device") as HTMLElement;
    const pageBg = parse(getComputedStyle(main).backgroundColor) ?? { r: 233, g: 217, b: 180 };
    return [...main.querySelectorAll("input")].map((input) => {
      const s = getComputedStyle(input);
      const border = parse(s.borderTopColor) ?? { r: 0, g: 0, b: 0 };
      const fill = parse(s.backgroundColor) ?? { r: 243, g: 234, b: 210 };
      return {
        name: input.getAttribute("name") ?? "",
        width: Number.parseFloat(s.borderTopWidth),
        style: s.borderTopStyle,
        radius: s.borderRadius,
        vsPage: ratio(border, pageBg),
        vsFill: ratio(border, fill),
      };
    });
  });
  expect(inputs.map((i) => i.name).sort()).toEqual(["code", "token"]);
  for (const input of inputs) {
    expect(input.style, `${input.name} border style`).toBe("solid");
    expect(input.width, `${input.name} border width`).toBeGreaterThanOrEqual(1);
    expect(input.width, `${input.name} border width`).toBeLessThanOrEqual(2);
    expect(input.radius, `${input.name} border radius`).toBe("0px");
    expect(input.vsPage, `${input.name} border vs parchment`).toBeGreaterThanOrEqual(
      MIN_INPUT_BORDER_CONTRAST,
    );
    expect(input.vsFill, `${input.name} border vs input fill`).toBeGreaterThanOrEqual(
      MIN_INPUT_BORDER_CONTRAST,
    );
  }
};

/** Verifies Fivepint, Lodestone Mountains, and all visible compass nodes clear the bottom bar. */
const expectMoveMapClearsBar = async (page: Page) => {
  const layout = await page.evaluate(() => {
    const bar = document.querySelector("[data-bottom-bar]")?.getBoundingClientRect();
    const scroll = document.querySelector(".bt-scroll")?.getBoundingClientRect();
    const nodes = [...document.querySelectorAll("[data-move-map] [data-slot] button")].map(
      (btn) => {
        const r = btn.getBoundingClientRect();
        return {
          name: (btn.textContent ?? "").trim(),
          slot: btn.closest("[data-slot]")?.getAttribute("data-slot") ?? "",
          top: r.top,
          bottom: r.bottom,
        };
      },
    );
    return {
      barTop: bar?.top ?? 0,
      scrollBottom: scroll?.bottom ?? 0,
      nodes,
    };
  });
  const names = layout.nodes.map((n) => n.name);
  expect(names).toContain("Fivepint");
  expect(names).toContain("Lodestone Mountains");
  for (const node of layout.nodes) {
    expect(
      node.bottom,
      `${node.name} (${node.slot}) bottom ${node.bottom} vs bar top ${layout.barTop}`,
    ).toBeLessThanOrEqual(layout.barTop);
    expect(
      node.bottom,
      `${node.name} (${node.slot}) bottom ${node.bottom} vs scroll bottom ${layout.scrollBottom}`,
    ).toBeLessThanOrEqual(layout.scrollBottom);
  }
};

/**
 * #658: the compass box sits whole above the bottom bar and inside the scroll area, overlapping
 * neither lower medallion. Returns its width.
 */
const expectCompassClear = async (page: Page, at: string) => {
  const layout = await page.evaluate(() => {
    const box = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`Missing ${selector}.`);
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    for (const scroller of document.querySelectorAll(".bt-scroll")) scroller.scrollTop = 0;
    return {
      compass: box("[data-move-map] .bt-compass"),
      scroll: box("main.bt-device .bt-scroll"),
      bar: box("[data-bottom-bar]"),
      help: box('[data-bottom-bar] [data-action="help"]'),
      menu: box('[data-bottom-bar] [data-action="menu"]'),
    };
  });
  const { compass, scroll, bar } = layout;
  for (const name of ["bar", "help", "menu"] as const) {
    const other = layout[name];
    const overlaps =
      compass.left < other.right - 0.5 &&
      other.left < compass.right - 0.5 &&
      compass.top < other.bottom - 0.5 &&
      other.top < compass.bottom - 0.5;
    expect(overlaps, `${at}: compass overlaps ${name}`).toBe(false);
  }
  expect(compass.bottom, `${at}: compass bottom vs bar top`).toBeLessThanOrEqual(bar.top);
  expect(compass.bottom, `${at}: compass bottom vs scroll`).toBeLessThanOrEqual(scroll.bottom);
  expect(compass.left, `${at}: compass left`).toBeGreaterThanOrEqual(scroll.left);
  expect(compass.right, `${at}: compass right`).toBeLessThanOrEqual(scroll.right);
  return compass.width;
};

/**
 * #658: "Moves left" and every button under the compass show whole inside the scroll area and above
 * the bottom bar without scrolling.
 */
const expectUnderCompassClear = async (page: Page, at: string) => {
  const layout = await page.evaluate(() => {
    for (const scroller of document.querySelectorAll(".bt-scroll")) scroller.scrollTop = 0;
    const bar = document.querySelector("[data-bottom-bar]")?.getBoundingClientRect();
    const scroll = document.querySelector("main.bt-device .bt-scroll")?.getBoundingClientRect();
    const rows = [
      ...document.querySelectorAll("[data-move-map] [data-moves-left], [data-move-map] > button"),
    ].map((el) => ({
      name: (el.textContent ?? "").trim(),
      bottom: el.getBoundingClientRect().bottom,
    }));
    return { barTop: bar?.top ?? 0, scrollBottom: scroll?.bottom ?? 0, rows };
  });
  expect(
    layout.rows.some((row) => row.name.startsWith("Moves left")),
    `${at}: Moves left is on the map`,
  ).toBe(true);
  for (const row of layout.rows) {
    expect(row.bottom, `${at}: "${row.name}" bottom vs bar top`).toBeLessThanOrEqual(layout.barTop);
    expect(row.bottom, `${at}: "${row.name}" bottom vs scroll`).toBeLessThanOrEqual(
      layout.scrollBottom,
    );
  }
};

/** #658: the move map fits 768x1024, and a larger iPad portrait gets a larger compass. */
const expectCompassScales = async (page: Page) => {
  const small = await expectCompassClear(page, "768x1024");
  await page.setViewportSize(LARGE_PORTRAIT);
  const large = await expectCompassClear(page, "1024x1366");
  await expectParchmentShell(page, "move-map-1024x1366");
  await expectMoveMapClearsBar(page);
  // With the room to grow, no place name needs a second line. The quest on a space stands under
  // its name by design (#1192), so only the name's own text is measured.
  const wrapped = await page.evaluate(() =>
    [...document.querySelectorAll("[data-move-map] [data-slot] button")]
      .filter((button) => {
        const range = document.createRange();
        const rects = [...button.childNodes]
          .filter((node) => !(node instanceof Element && node.matches(".bt-lead-name")))
          .flatMap((node) => {
            range.selectNodeContents(node);
            return [...range.getClientRects()];
          });
        const lines = new Set(rects.map((r) => Math.round(r.top / 8)));
        return lines.size > 1;
      })
      .map((button) => (button.textContent ?? "").trim()),
  );
  expect(wrapped, "1024x1366: place names on two lines").toEqual([]);
  await expectUnderCompassClear(page, "1024x1366");
  await showErrorBanner(page);
  await expectUnderCompassClear(page, "1024x1366 with an error banner");
  await expectUpperCornersClear(page, "1024x1366 with an error banner");
  await hideErrorBanner(page);
  await page.setViewportSize(PORTRAIT.viewport);
  expect(large, `compass width 1024x1366 (${large}) vs 768x1024 (${small})`).toBeGreaterThan(small);
};

/** Verifies Menu dialog and Help sheet render on the Theme B parchment/ink tokens at 768x1024. */
const expectDialogsOnThemeB = async (page: Page, prefix: string) => {
  const bar = page.locator("[data-bottom-bar]");
  await bar.locator('[data-action="menu"]').click();
  const menu = page.locator("[data-menu]");
  await expect(menu).toBeVisible();
  const menuStyle = await menu.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      bg: s.backgroundColor,
      borderStyle: s.borderTopStyle,
      radius: s.borderRadius,
      bgImage: s.backgroundImage,
    };
  });
  expect(menuStyle.bg).toBe("rgb(243, 234, 210)");
  expect(menuStyle.borderStyle).toBe("double");
  expect(menuStyle.radius).toBe("0px");
  expect(menuStyle.bgImage).toContain("data:image/svg+xml");
  const menuPaint = await expectParchmentShell(page, `${prefix}-menu`);
  expect(menuPaint.texts.some((t) => t.disabled)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await bar.locator('[data-action="help"]').click();
  const help = page.locator("[data-help]");
  await expect(help).toBeVisible();
  const helpStyle = await help.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      bg: s.backgroundColor,
      borderStyle: s.borderTopStyle,
      radius: s.borderRadius,
      bgImage: s.backgroundImage,
    };
  });
  expect(helpStyle.bg).toBe("rgb(243, 234, 210)");
  expect(helpStyle.borderStyle).toBe("double");
  expect(helpStyle.radius).toBe("0px");
  expect(helpStyle.bgImage).toContain("data:image/svg+xml");
  await expectParchmentShell(page, `${prefix}-help`);
  await help.getByRole("button", { name: "Close" }).click();
  await expect(help).toHaveCount(0);
};

const startAtBuilding = async (browser: Browser, testInfo: TestInfo) => {
  const session = await startAcceptanceHost(testInfo, {
    seed: `ipad-shell~test-event:none~test-at:${CITADEL}`,
    lanHost: () => "192.0.2.10",
    seatTogether: true,
  });
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await board.goto("/board");
  await pad.addInitScript(() => {
    const lock = {
      request: async () => ({
        released: false,
        release: async () => {},
        addEventListener: () => {},
      }),
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, get: () => lock });
  });
  await installSessionSocketHook(pad);
  return { session, context, pad };
};

test.describe("#592 / #594 the iPad shell is one Theme B parchment page", {
  tag: "@ipad-only",
}, () => {
  test("join screen, setup, move map, dialogs, and building menu meet Theme B & contrast rules", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { session, context, pad } = await startAtBuilding(browser, testInfo);
    try {
      await pad.goto("/join");
      const joinPaint = await expectParchmentShell(pad, "join");
      expect(joinPaint.bar?.back?.disabled).toBe(true);
      expect(joinPaint.bar?.back?.borderTopStyle).toBe("dashed");
      expect(joinPaint.bar?.back?.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(joinPaint.bar?.back?.opacity ?? 1).toBeLessThan(1);
      await expectJoinInputBorders(pad);
      await expectAriaDisabledLooksDisabled(pad);
      await expectDialogsOnThemeB(pad, "join");

      await pad.goto(`/join?code=${session.host.joinCode}`);
      await enterWithoutTower(pad);
      await act(pad, "continue-pick-story-test", "continue");
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "game-settings", {
        timeout: 20_000,
      });
      // Back is enabled here while Replay stays disabled: check distinct enabled vs disabled styling.
      const settingsPaint = await expectParchmentShell(pad, "game-settings");
      expect(settingsPaint.bar?.back?.disabled).toBe(false);
      expect(settingsPaint.bar?.back?.borderTopStyle).toBe("double");
      expect(settingsPaint.bar?.back?.backgroundColor).toBe("rgb(243, 234, 210)");
      expect(settingsPaint.bar?.back?.opacity).toBe(1);

      await pad.locator(`button[data-setting="party-size"][data-option="n-4"]`).click();
      await act(pad, "continue-game-settings", "continue");
      await holdHeroesFromTest(pad, [...FOUR]);
      await act(pad, "continue-claim-heroes", "continue");
      for (const id of SETUP_IDS) {
        await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
        if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
        await expectParchmentShell(pad, `setup-${id}`);
        await act(pad, `continue-setup-${id}`, "continue");
      }
      await act(pad, "skip-opening", "skip");
      await actByAction(pad, "continue");
      await expect(pad.locator("[data-move-map]")).toBeVisible({ timeout: 20_000 });
      await expectParchmentShell(pad, "move-map");
      await expectMoveMapClearsBar(pad);
      await expectCompassScales(pad);
      await expectDialogsOnThemeB(pad, "move-map");

      await actByAction(pad, "enter");
      await expect(deviceMain(pad).locator("section[data-building]")).toBeVisible({
        timeout: 20_000,
      });
      await expectParchmentShell(pad, "building-menu");
    } finally {
      await context.close();
      await session.host.close();
    }
  });
});
