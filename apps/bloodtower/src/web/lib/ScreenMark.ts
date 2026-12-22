/**
 * Visual-testing identity (#867, apps/bloodtower/plans/visual-testing-design.md). A screen
 * component declares its reachable visual states as an `as const` tuple beside its JSX, names
 * itself with `defineScreen`, and spreads `screenMark(def, variant, meta)` onto its own root
 * element, so there is no wrapper element to break a flex or grid layout.
 *
 * `scripts/extract-screens.mjs` reads the same declarations from the source, so the tuple, the
 * screen key and the `source` path must be literals in the component's own file.
 */

export type ScreenRole = "storyboard" | "device";

export type ScreenDef<V extends string> = {
  /** Stable key aligned with the brief path, e.g. `c4.12-tomb`; `shell.<name>` with no brief. */
  screen: string;
  role: ScreenRole;
  /** Every visual state the screen can show. Never a product of booleans (Pattern 2 + 3). */
  variants: readonly V[];
  /** The component file, from the repo root. The extractor checks it. */
  source: string;
  /** The approved mockup, for the whole screen or per variant: `path/mockup.html#hash`. */
  mockupRef?: string | Partial<Record<V, string>>;
};

export function defineScreen<const V extends string>(def: ScreenDef<V>): ScreenDef<V> {
  return def;
}

export type ScreenMeta = Record<string, string | number | boolean | null | undefined>;

export type ScreenMarkAttrs = {
  "data-bt-screen": string;
  "data-bt-variant": string;
  "data-bt-role": ScreenRole;
  "data-bt-source": string;
  "data-bt-meta"?: string;
  "data-bt-mockup"?: string;
};

const mockupFor = <V extends string>(def: ScreenDef<V>, variant: V): string | undefined => {
  if (typeof def.mockupRef === "string") return def.mockupRef;
  return def.mockupRef?.[variant];
};

/**
 * The attributes for a screen's root. `meta` is diagnostic only (room, seats, gold): it never
 * counts for coverage. An unknown value is written as "unavailable", never as zero.
 */
export function screenMark<V extends string>(
  def: ScreenDef<V>,
  variant: V,
  meta?: ScreenMeta,
): ScreenMarkAttrs {
  const attrs: ScreenMarkAttrs = {
    "data-bt-screen": def.screen,
    "data-bt-variant": variant,
    "data-bt-role": def.role,
    "data-bt-source": def.source,
  };
  const entries = Object.entries(meta ?? {});
  if (entries.length > 0) {
    attrs["data-bt-meta"] = JSON.stringify(
      Object.fromEntries(entries.map(([key, value]) => [key, value ?? "unavailable"])),
    );
  }
  const mockup = mockupFor(def, variant);
  if (mockup) attrs["data-bt-mockup"] = mockup;
  return attrs;
}

/** One stamped element as read off a live page. `leaf` is true when no mark sits inside it. */
export type StampedMark = {
  screen: string;
  variant: string;
  role: string;
  meta: string | null;
  source: string | null;
  mockupRef: string | null;
  leaf: boolean;
};

/**
 * The mark that names what is on screen: the innermost one. When several innermost marks are
 * siblings, the last in document order wins, as it is the one painted on top.
 */
export function pickScreenMark(marks: readonly StampedMark[]): StampedMark | null {
  return marks.filter((mark) => mark.leaf).at(-1) ?? null;
}

/**
 * Every mark on a page, in document order. Self-contained (no imports, no closures), so
 * Playwright can run the same function in the page with `page.evaluate(readScreenMarks)`.
 */
export function readScreenMarks(): StampedMark[] {
  return [...document.querySelectorAll("[data-bt-screen]")].map((el) => ({
    screen: el.getAttribute("data-bt-screen") ?? "",
    variant: el.getAttribute("data-bt-variant") ?? "",
    role: el.getAttribute("data-bt-role") ?? "",
    meta: el.getAttribute("data-bt-meta"),
    source: el.getAttribute("data-bt-source"),
    mockupRef: el.getAttribute("data-bt-mockup"),
    leaf: el.querySelector("[data-bt-screen]") === null,
  }));
}

/**
 * The badge is opted in with `?screenId=1` on the page, or a web build made with
 * `BT_SCREEN_STAMP=1` (mapped to `NEXT_PUBLIC_BT_SCREEN_STAMP` in next.config.ts). Never `?debug=1`.
 */
export function screenStampOn(
  search: string,
  flag: string | undefined = process.env.NEXT_PUBLIC_BT_SCREEN_STAMP,
): boolean {
  if (flag === "1") return true;
  return new URLSearchParams(search).get("screenId") === "1";
}

/** `path`, keeping `?screenId=1` when the page it leaves has it, so the badge stays on. */
export function keepScreenStamp(path: string, search: string): string {
  if (new URLSearchParams(search).get("screenId") !== "1") return path;
  return `${path}${path.includes("?") ? "&" : "?"}screenId=1`;
}
