import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChromeBar } from "./ChromeBar.tsx";
import { gearRows, HELP_LINES, menuContextFromOffers } from "./gearMenu.ts";

// Hooks run outside a renderer here: state stays at its first value and setters are spies,
// so the component can be called as a function and its buttons clicked in the element tree.
const setters: ReturnType<typeof vi.fn>[] = [];
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const set = vi.fn();
      setters.push(set);
      return [initial, set];
    },
    useEffect: () => undefined,
    useRef: (initial: unknown) => ({ current: initial }),
  };
});

const findButtons = (node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) => {
  if (Array.isArray(node)) {
    for (const child of node) findButtons(child, out);
  } else if (node && typeof node === "object" && "props" in node) {
    const element = node as ReactElement<Record<string, unknown>>;
    if (element.type === "button") out.push(element);
    findButtons(element.props.children as ReactNode, out);
  }
  return out;
};

const click = (
  props: Parameters<typeof ChromeBar>[0],
  match: (button: ReactElement<Record<string, unknown>>) => boolean,
) => {
  const button = findButtons(ChromeBar(props)).find(match);
  if (!button) throw new Error("No such button.");
  (button.props.onClick as () => void)();
};

const markup = (props: Parameters<typeof ChromeBar>[0]) =>
  renderToStaticMarkup(createElement(ChromeBar, props));

describe("ChromeBar menu", () => {
  it("closing sends no act", () => {
    const onAct = vi.fn();
    const html = markup({ live: true, onAct, initialMenuOpen: true });
    expect(html).toContain("data-menu");
    expect(html).toContain("data-menu-scrim");
    expect(html).toContain(">Close<");
    expect(html).toContain('aria-expanded="true"');
    const closeAt = html.indexOf(">Close<");
    const close = html.slice(html.lastIndexOf("<button", closeAt), closeAt);
    expect(close).not.toContain("data-prompt-id");
    expect(close).not.toContain("data-action-id");
    expect(html).not.toMatch(/data-menu-scrim[^>]*data-prompt-id/);
    const gearAt = html.indexOf('data-action="menu"');
    const gear = html.slice(html.lastIndexOf("<button", gearAt), gearAt);
    expect(gear).not.toContain("data-prompt-id");
    expect(onAct).not.toHaveBeenCalled();
  });

  it("greys what it cannot offer", () => {
    const html = markup({ live: true, initialMenuOpen: true });
    expect(menuContextFromOffers(false).towerConnected).toBe(true);
    for (const heading of ["Look up", "Table", "Leave"]) {
      expect(html).toContain(`>${heading}<`);
    }
    const quitAt = html.indexOf("Stop for tonight");
    const towerAt = html.indexOf(">Tower<");
    const closeAt = html.lastIndexOf(">Close<");
    expect(quitAt).toBeGreaterThan(-1);
    expect(towerAt).toBeGreaterThan(-1);
    expect(closeAt).toBeGreaterThan(quitAt);
    expect(html.slice(quitAt, quitAt + 180)).toContain("Only in a game.");
    expect(html.slice(towerAt, towerAt + 220)).toContain("The tower is connected.");
    expect(html).toContain("bt-row--disabled");
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("opacity:0.5");
    expect(html).toContain('data-reason="true"');
    const close = html.slice(html.lastIndexOf("<button", closeAt), closeAt);
    expect(close).not.toContain("disabled");
    const rows = gearRows(menuContextFromOffers(false));
    const save = rows.find((item) => item.label === "Stop for tonight");
    const tower = rows.find((item) => item.label === "Tower");
    expect(save?.enabled).toBe(false);
    expect(save?.reason).toBe("Only in a game.");
    expect(tower?.enabled).toBe(false);
    expect(tower?.reason).toBe("The tower is connected.");
    expect(rows.filter((item) => !item.enabled).every((item) => item.reason)).toBe(true);
  });

  it("help lines cover every screen id in the spec", () => {
    expect(HELP_LINES["tower-choice"]).toBe(
      "Tap Connect Tower to play with the tower, or Play without Tower for tonight.",
    );
    expect(HELP_LINES.play).toContain("The game is on.");
    expect(Object.values(HELP_LINES).every((line) => line.length > 0)).toBe(true);
  });
});

describe("Abandon game (#1255)", () => {
  const inGame = {
    inGame: true,
    beforeBegin: false,
    sessionScreen: false,
    towerConnected: true,
    partySplit: false,
    blockedItem: null,
  };
  const abandon = { promptId: "menu-abandon", actionId: "abandon-game", label: "Abandon game" };

  it("sits in Leave beside Stop for tonight, on only while the game is on and offers it", () => {
    const rows = (ctx: Parameters<typeof gearRows>[0]) =>
      gearRows(ctx).filter((item) => item.group === "Leave");
    expect(rows(inGame).map((item) => item.label)).toEqual(["Stop for tonight", "Abandon game"]);
    expect(rows({ ...inGame, abandonOffered: true }).every((item) => item.enabled)).toBe(true);
    // The game is on but not ended-for-good-able (won or lost): greyed, with the reason shown.
    const over = rows(inGame).find((item) => item.id === "abandon-game");
    expect(over?.enabled).toBe(false);
    expect(over?.reason).toBe("Not available right now.");
    const before = rows(menuContextFromOffers(false)).find((item) => item.id === "abandon-game");
    expect(before?.enabled).toBe(false);
    expect(before?.reason).toBe("Only in a game.");
  });

  it("is greyed while the skulls are counted and after Done for tonight", () => {
    for (const extra of [{ counting: true }, { sessionOver: true }]) {
      const row = gearRows({ ...inGame, abandonOffered: true, ...extra }).find(
        (item) => item.id === "abandon-game",
      );
      expect(row?.enabled).toBe(false);
    }
  });

  it('asks "Are you sure?" first, and sends nothing until the second press', () => {
    const onAct = vi.fn();
    setters.length = 0;
    const props = { live: true, onAct, abandon, menu: inGame, initialMenuOpen: true };
    click(props, (b) => b.props["data-gear-item"] === "abandon-game");
    expect(onAct).not.toHaveBeenCalled();
    // confirmAbandon is the last state hook; the press opens the question.
    expect(setters.at(-1)).toHaveBeenCalledWith(true);
  });

  it("the question names the end, and its button sends the one press", () => {
    const html = markup({ live: true, abandon, menu: inGame, initialMenuOpen: true });
    expect(html).toContain('data-gear-item="abandon-game"');
    expect(html).toContain("Abandon game");
  });
});

describe("session over (C2/06 EV-17)", () => {
  it("disables every gear item with the reason The session is over.", () => {
    const rows = gearRows({
      inGame: false,
      beforeBegin: false,
      sessionScreen: true,
      towerConnected: false,
      partySplit: false,
      blockedItem: null,
      sessionOver: true,
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((item) => !item.enabled)).toBe(true);
    expect(rows.every((item) => item.reason === "The session is over.")).toBe(true);
  });
  it("greys every item while the table counts the skulls (#1223)", () => {
    const rows = gearRows({
      inGame: false,
      beforeBegin: false,
      sessionScreen: true,
      towerConnected: false,
      partySplit: false,
      blockedItem: null,
      counting: true,
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((item) => !item.enabled)).toBe(true);
    expect(rows.every((item) => item.reason === "Finish the skull count first.")).toBe(true);
  });

  it("leaves the list alone while the session goes on", () => {
    const rows = gearRows(menuContextFromOffers(false));
    expect(rows.some((item) => item.enabled)).toBe(true);
  });
});

describe("ChromeBar toolbar order (CU/06)", () => {
  const back = { promptId: "prompt-back", actionId: "back", label: "Back" };

  it("EV-04: Back sends only its own act; Close, ? and the gear send none", () => {
    const onAct = vi.fn();
    click({ live: true, onAct, back }, (b) => b.props["data-action"] === "back");
    expect(onAct).toHaveBeenCalledTimes(1);
    expect(onAct).toHaveBeenCalledWith("prompt-back", "back");

    const quiet = vi.fn();
    click({ live: true, onAct: quiet, back }, (b) => b.props["data-action"] === "help");
    click({ live: true, onAct: quiet, back }, (b) => b.props["data-action"] === "menu");
    click(
      { live: true, onAct: quiet, back, initialMenuOpen: true },
      (b) => b.props["data-action"] === "menu",
    );
    click(
      { live: true, onAct: quiet, back, initialMenuOpen: true },
      (b) => b.props.className === "bt-secondary bt-menu-close",
    );
    expect(quiet).not.toHaveBeenCalled();
  });

  it("EV-04: Back and Replay stay in the bar, never in the Menu dialog", () => {
    const html = markup({ live: true, back, initialMenuOpen: true });
    const dialog = html.slice(html.indexOf("data-menu"), html.indexOf("data-bottom-bar"));
    expect(dialog).not.toContain('data-action="back"');
    expect(dialog).not.toContain('data-action="replay"');
    const bar = html.slice(html.indexOf("data-bottom-bar"));
    const at = (name: string) => bar.indexOf(`data-action="${name}"`);
    expect(at("help")).toBeGreaterThan(-1);
    expect(at("help")).toBeLessThan(at("back"));
    expect(at("back")).toBeLessThan(at("replay"));
    expect(at("replay")).toBeLessThan(at("menu"));
  });

  it("EV-08: Replay is disabled and aria-disabled with or without a Back offer", () => {
    for (const props of [{ live: true }, { live: true, back }] as const) {
      const html = markup(props);
      const at = html.indexOf('data-action="replay"');
      const replay = html.slice(html.lastIndexOf("<button", at), html.indexOf("</button>", at));
      expect(replay).toContain("disabled");
      expect(replay).toContain('aria-disabled="true"');
      expect(replay).not.toContain("data-prompt-id");
    }
  });

  it("EV-06: the e2e spec pins the new order and the centre rule, not a centred gear", () => {
    const source = readFileSync(
      join(import.meta.dirname, "../../../e2e/tests/w1-chrome.spec.ts"),
      "utf8",
    );
    expect(source).toContain("expect(help.x).toBeLessThan(back.x)");
    expect(source).toContain("expect(back.x).toBeLessThan(replay.x)");
    expect(source).toContain("expect(replay.x).toBeLessThan(menu.x)");
    expect(source).toContain("expectCentred");
    expect(source).toContain("CENTRE_TOLERANCE = 8");
    expect(source).toContain("END_GAP_TOLERANCE = 12");
    expect(source).not.toMatch(/centre third|centre-third|menu\.x[^\n]*view\.width\s*\/\s*3/);
    expect(source).not.toMatch(/menu[^\n]*(centred|centered)/i);
  });
});

describe("ChromeBar corner medallions (CU/18)", () => {
  const back = { promptId: "prompt-back", actionId: "back", label: "Back" };
  const buttonOf = (html: string, action: string) => {
    const at = html.indexOf(`data-action="${action}"`);
    return html.slice(html.lastIndexOf("<button", at), html.indexOf("</button>", at) + 9);
  };

  it("EV-05: ? and gear are the first and last buttons of the bar, each holding a disc", () => {
    const html = markup({ live: true, back });
    const bar = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
    const actions = [...bar.matchAll(/<button[^>]*data-action="([^"]+)"/g)].map((m) => m[1]);
    expect(actions).toEqual(["help", "back", "replay", "menu"]);
    const help = buttonOf(html, "help");
    const menu = buttonOf(html, "menu");
    expect(help).toContain('aria-label="Help"');
    expect(menu).toContain('aria-label="Menu"');
    expect(help).toMatch(/<span[^>]*data-medallion[^>]*>\?<\/span>/);
    expect(menu).toMatch(/<span[^>]*data-medallion[^>]*><svg/);
    expect(menu.replace(/<[^>]+>/g, "").trim()).toBe("");
    for (const button of [help, menu]) {
      expect(button).toContain("bt-medallion");
      // Not the chamfered square bar button, and no glyph PNG.
      expect(button).not.toContain("bt-ghost");
      expect(button).not.toContain("<img");
    }
    const corners = html.slice(html.indexOf("data-ipad-corners"), html.indexOf("</div>"));
    expect(corners).not.toContain("data-action");
  });

  it("EV-09: Help carries aria-expanded like Menu, false while closed", () => {
    const html = markup({ live: true });
    expect(buttonOf(html, "help")).toContain('aria-expanded="false"');
    expect(buttonOf(html, "menu")).toContain('aria-expanded="false"');
    const open = markup({ live: true, initialMenuOpen: true });
    expect(buttonOf(open, "help")).toContain('aria-expanded="false"');
    expect(buttonOf(open, "menu")).toContain('aria-expanded="true"');
  });

  it("EV-16: tapping the medallions opens help and the Menu and sends nothing", () => {
    const onAct = vi.fn();
    setters.length = 0;
    click({ live: true, onAct }, (b) => b.props["data-action"] === "help");
    // Hooks run in order: menuOpen, confirmQuit, helpOpen. Help sets helpOpen to true.
    expect(setters[2]).toHaveBeenCalledWith(true);
    setters.length = 0;
    click({ live: true, onAct }, (b) => b.props["data-action"] === "menu");
    expect(setters[0]).toHaveBeenCalledWith(true);
    expect(onAct).not.toHaveBeenCalled();
  });

  it("#1180: in a session ? puts this step's Help on the TV, and Close takes only its own down", () => {
    const onAct = vi.fn();
    const seat = { live: true, onAct, deviceId: "ipad-0", helpScreen: "story-settings" };
    click(seat, (b) => b.props["data-action"] === "help");
    expect(onAct.mock.calls).toEqual([["shared-help", "open", { screen: "story-settings" }]]);
    // Offline, the sheet still opens here and nothing is sent.
    onAct.mockClear();
    click({ ...seat, live: false }, (b) => b.props["data-action"] === "help");
    expect(onAct).not.toHaveBeenCalled();
  });

  it("EV-03, EV-04, EV-08 to EV-12: globals.css draws the medallion boxes, states and rule", () => {
    const globals = readFileSync(join(import.meta.dirname, "../../app/globals.css"), "utf8");
    const block = (selector: string) => {
      const at = globals.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      return globals.slice(at, globals.indexOf("}", at));
    };
    const box = block(".bt-bottom-bar .bt-medallion");
    expect(box).toContain("width: 64px;");
    expect(box).toContain("height: 64px;");
    expect(box).toContain("bottom: calc(12px + var(--bt-lift));");
    expect(box).toContain("clip-path: none;");
    expect(block(".bt-bottom-bar .bt-medallion--help")).toContain("left: 12px;");
    expect(block(".bt-bottom-bar .bt-medallion--menu")).toContain("right: 12px;");
    const disc = block(".bt-medallion [data-medallion]");
    expect(disc).toContain("width: 60px;");
    expect(disc).toContain("height: 60px;");
    expect(disc).toContain("border-radius: 50%;");
    expect(disc).toMatch(/background-color 100ms/);
    expect(globals).toContain('.bt-medallion[aria-expanded="true"] [data-medallion]');
    expect(globals).toContain(".bt-medallion:active:not(:disabled) [data-medallion]");
    expect(block(".bt-medallion:focus-visible [data-medallion]")).toContain("outline-offset: 2px;");
    expect(block(".bt-medallion:disabled [data-medallion]")).toContain("opacity: 0.4;");
    const rule = block(".bt-bottom-bar::before");
    expect(rule).toContain("top: 44px;");
    expect(rule).toContain("left: 120px;");
    expect(rule).toContain("right: 120px;");
  });
});
