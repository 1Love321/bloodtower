import { errors, expect, type Locator, type Page } from "@playwright/test";

const DEFAULT_TIMEOUT_MS = 20_000;

const DEFAULT_PREFER = ["continue", "end-turn", "record", "done", "leave", "enter"] as const;

const DEFAULT_SKIP = [
  "quit-story",
  "reconnect",
  "go-on-without",
  "new-game",
  "done-for-tonight",
  "back",
  "split",
  "join",
  "walk",
  "tower-connect",
  "tower-calibrate",
  "tower-light-side",
  "tower-facing",
  "tower-facing-same",
] as const;

/**
 * The presses that put a skull's count right (#1188). They stand beside a turn's own and move
 * nothing on, so no helper presses one unasked. "Already dropped" (`skull-in--`) is the drop itself.
 */
const SKULL_FIX = ["skull-undo--", "skull-back--", "skull-stuck--"] as const;
const NOT_SKULL_FIX = SKULL_FIX.map((start) => `:not([data-prompt-id^="${start}"])`).join("");

/**
 * Waits until `count` elements match `selector` and each one is on show: inside the viewport, with
 * nothing drawn over its start, middle or end. A text assertion alone passes on covered words.
 */
export const expectUncovered = async (page: Page, selector: string, count: number) => {
  await expect
    .poll(
      () =>
        page.locator(selector).evaluateAll((elements) =>
          elements.map((element) => {
            // The words' own boxes: a block element is wider than its text.
            const range = document.createRange();
            range.selectNodeContents(element);
            const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
            if (boxes.length === 0) return `not drawn: ${element.textContent}`;
            const covered = boxes.some((box) =>
              [0.05, 0.5, 0.95].some((at) => {
                const hit = document.elementFromPoint(
                  box.left + box.width * at,
                  box.top + box.height / 2,
                );
                return !hit || !element.contains(hit);
              }),
            );
            return covered ? `covered: ${element.textContent}` : "seen";
          }),
        ),
      { timeout: DEFAULT_TIMEOUT_MS },
    )
    .toEqual(Array.from({ length: count }, () => "seen"));
};

type DeviceDiag = {
  screen: string | null;
  setupStep: string | null;
  seq: number | null;
  acked: number | null;
};

export type DeviceStatus = {
  day: string | null;
  moves: string | null;
  space: string | null;
  spaceName: string | null;
  inside: string | null;
  building: string | null;
  hero: string | null;
  roll: string | null;
  modifier: string | null;
  roster: string | null;
  seq: number | null;
  acked: number | null;
};

export type UntilScreenOptions = {
  timeout?: number;
  /** When set, also wait until `data-view-seq` is strictly greater than `afterSeq`. */
  afterSeq?: number;
};

export type PressOpenOptions = {
  prefer?: readonly string[];
  skip?: readonly string[];
  preferPrompts?: readonly string[];
  timeout?: number;
};

export type PressOpenResult = {
  promptId: string;
  actionId: string;
  seq: number;
};

/** The iPad's root element (`main.bt-device`). */
export const deviceMain = (pad: Page): Locator => pad.locator("main.bt-device");

const readDiag = async (pad: Page): Promise<DeviceDiag> =>
  pad.evaluate(() => {
    const main = document.querySelector("main.bt-device");
    if (!main) return { screen: null, setupStep: null, seq: null, acked: null };
    const parseIntAttr = (name: string): number | null => {
      const value = main.getAttribute(name);
      return value !== null && /^\d+$/.test(value) ? Number(value) : null;
    };
    return {
      screen: main.getAttribute("data-screen"),
      setupStep: main.getAttribute("data-setup-step"),
      seq: parseIntAttr("data-view-seq"),
      acked: parseIntAttr("data-acked"),
    };
  });

const formatDiag = async (pad: Page): Promise<string> => {
  try {
    const diag = await readDiag(pad);
    const stepPart = diag.setupStep ? ` setupStep=${diag.setupStep}` : "";
    return `screen=${diag.screen ?? "none"}${stepPart} seq=${diag.seq ?? "none"} acked=${diag.acked ?? "none"}`;
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return `diag-failed=${detail}`;
  }
};

/**
 * Clicks a device prompt button and waits until the host has finished handling that press and
 * React has rendered the resulting `data-acked` increment. Returns the new `data-view-seq`.
 * On timeout or failure, throws with the prompt, action, screen, and last seq (decision 0003).
 */
export const act = async (
  pad: Page,
  promptId: string,
  actionId: string,
  options?: { timeout?: number },
): Promise<number> => {
  const timeout = options?.timeout ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  const button = deviceMain(pad).locator(
    `button[data-prompt-id=${JSON.stringify(promptId)}][data-action-id=${JSON.stringify(actionId)}]`,
  );

  // A restart begins the night again (#1255): before Continue is offered the Board and the Tower
  // are set up by presses. A test that restarted the host and then asks for Continue gets the
  // Enter without the Tower first. Tests about the Enter itself press its steps on their own.
  if (promptId === "continue-saved-game") {
    const main = deviceMain(pad);
    await expect
      .poll(async () => main.getAttribute("data-screen"), { timeout })
      .toMatch(/^(?!splash$|join$|table-join$).+/);
    const seen = await main.getAttribute("data-screen");
    if (seen === "base-board") {
      await act(pad, "base-board-done", "board-set-up", { timeout });
      await act(pad, "play-without-tower", "play-without-tower", { timeout });
    }
  }

  try {
    await expect(button).toBeEnabled({ timeout: remaining() });
    const before = await readDiag(pad);
    if (before.acked === null) {
      throw new Error("main.bt-device has no data-acked attribute");
    }
    const startAcked = before.acked;
    await button.click({ timeout: remaining() });
    const handle = await pad.waitForFunction(
      (targetAcked: number) => {
        const main = document.querySelector("main.bt-device");
        if (!main) return null;
        const ackedRaw = main.getAttribute("data-acked");
        const seqRaw = main.getAttribute("data-view-seq");
        if (ackedRaw === null || seqRaw === null) return null;
        if (!/^\d+$/.test(ackedRaw) || !/^\d+$/.test(seqRaw)) return null;
        return Number(ackedRaw) > targetAcked ? Number(seqRaw) : null;
      },
      startAcked,
      { timeout: remaining() },
    );
    const seq = await handle.jsonValue();
    if (typeof seq !== "number") {
      throw new Error("main.bt-device returned no numeric data-view-seq");
    }
    return seq;
  } catch (error: unknown) {
    const diag = await formatDiag(pad);
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `act(prompt="${promptId}", action="${actionId}") failed (${diag}, timeout=${timeout}ms): ${detail}`,
      { cause: error },
    );
  }
};

/**
 * `act` for a prompt button a spec picks with a locator (by label, by action, by a prompt-id
 * suffix) because its prompt id carries a hero, a space or a day number the spec does not know.
 * Waits for the first match, reads its prompt and action ids, then goes through `act`, so the same
 * `data-acked` wait covers the press. The locator must resolve to a `button[data-prompt-id][data-action-id]`
 * inside `main.bt-device`.
 */
export const actOn = async (
  pad: Page,
  button: Locator,
  options?: { timeout?: number },
): Promise<number> => {
  const timeout = options?.timeout ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeout;
  let ids: { promptId: string | null; actionId: string | null };
  try {
    ids = await button.first().evaluate(
      (node) => ({
        promptId: node.getAttribute("data-prompt-id"),
        actionId: node.getAttribute("data-action-id"),
      }),
      undefined,
      { timeout },
    );
  } catch (error: unknown) {
    const diag = await formatDiag(pad);
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `actOn(${String(button)}) found no button (${diag}, timeout=${timeout}ms): ${detail}`,
      { cause: error },
    );
  }
  if (!ids.promptId || !ids.actionId) {
    const diag = await formatDiag(pad);
    throw new Error(
      `actOn(${String(button)}): the button has no data-prompt-id and data-action-id (${diag})`,
    );
  }
  return act(pad, ids.promptId, ids.actionId, { timeout: Math.max(1, deadline - Date.now()) });
};

/**
 * `act` for a press a spec names by its action alone: waits for the first enabled button with
 * `actionId` in `main.bt-device`, then goes through `actOn`.
 */
export const actByAction = async (
  pad: Page,
  actionId: string,
  options?: { timeout?: number },
): Promise<number> =>
  actOn(
    pad,
    deviceMain(pad).locator(`button[data-action-id=${JSON.stringify(actionId)}]:not([disabled])`),
    options,
  );

/**
 * Enters the building the group stands at, and says how many skulls are there (#1221). A wild quest
 * or a fallen building asks no count: press those with `actByAction(pad, "enter")`.
 */
export const enterBuildingWith = async (
  pad: Page,
  skulls: 0 | 1 | 2 | 3,
  options?: { timeout?: number },
): Promise<number> =>
  actOn(
    pad,
    deviceMain(pad).locator(
      `button[data-action-id="enter"][data-prompt-id$="--${skulls}"]:not([disabled])`,
    ),
    options,
  );

/**
 * Waits for `main.bt-device` to render a host view on `screen` (and `data-setup-step` or
 * `data-piece-check-step` when `step` is given). Use for views this pad did not cause: another
 * iPad's press, a timer, a reconnect, or a host restart. Returns the rendered `data-view-seq`.
 */
export async function untilScreen(
  pad: Page,
  screen: string,
  options?: UntilScreenOptions,
): Promise<number>;
export async function untilScreen(
  pad: Page,
  screen: string,
  step: string,
  options?: UntilScreenOptions,
): Promise<number>;
export async function untilScreen(
  pad: Page,
  screen: string,
  stepOrOptions?: string | UntilScreenOptions,
  maybeOptions?: UntilScreenOptions,
): Promise<number> {
  const step = typeof stepOrOptions === "string" ? stepOrOptions : undefined;
  const options = typeof stepOrOptions === "string" ? maybeOptions : stepOrOptions;
  const timeout = options?.timeout ?? DEFAULT_TIMEOUT_MS;
  const afterSeq = options?.afterSeq;

  try {
    const handle = await pad.waitForFunction(
      ({
        expectedScreen,
        expectedStep,
        minSeq,
      }: {
        expectedScreen: string;
        expectedStep: string | null;
        minSeq: number | null;
      }) => {
        const main = document.querySelector("main.bt-device");
        if (!main) return null;
        if (main.getAttribute("data-screen") !== expectedScreen) return null;
        const seqRaw = main.getAttribute("data-view-seq");
        if (seqRaw === null || !/^\d+$/.test(seqRaw)) return null;
        const seq = Number(seqRaw);
        if (minSeq !== null && seq <= minSeq) return null;
        if (expectedStep !== null) {
          const stepAttr =
            expectedScreen === "piece-check" ? "data-piece-check-step" : "data-setup-step";
          if (main.getAttribute(stepAttr) !== expectedStep) return null;
        }
        return seq;
      },
      { expectedScreen: screen, expectedStep: step ?? null, minSeq: afterSeq ?? null },
      { timeout },
    );
    const seq = await handle.jsonValue();
    if (typeof seq !== "number") {
      throw new Error("main.bt-device returned no numeric data-view-seq");
    }
    return seq;
  } catch (error: unknown) {
    const diag = await formatDiag(pad);
    const detail = error instanceof Error ? error.message : String(error);
    const target = step ? `${screen}/${step}` : screen;
    const afterNote = afterSeq !== undefined ? ` afterSeq=${afterSeq}` : "";
    throw new Error(
      `untilScreen("${target}"${afterNote}) failed (${diag}, timeout=${timeout}ms): ${detail}`,
      { cause: error },
    );
  }
}

/**
 * Reads every status attribute (`day`, `moves`, `space`, `inside`, `building`, `hero`, `roll`,
 * plus `spaceName`, `modifier`, `roster`) and `seq`/`acked` in one `evaluate`, so every field
 * comes from the same render. Missing or empty attributes come back `null`, never `0` or `""`.
 */
export const readStatus = async (pad: Page): Promise<DeviceStatus> =>
  pad.evaluate(() => {
    const main = document.querySelector("main.bt-device");
    const line = main?.querySelector("[data-step-instruction]") ?? null;
    const rosterEl = main?.querySelector("[data-roster]") ?? null;
    const attr = (el: Element | null, name: string): string | null => {
      const value = el?.getAttribute(name);
      return value !== null && value !== undefined && value !== "" ? value : null;
    };
    const intAttr = (el: Element | null, name: string): number | null => {
      const value = el?.getAttribute(name) ?? null;
      return value !== null && /^\d+$/.test(value) ? Number(value) : null;
    };
    const rosterText =
      rosterEl instanceof HTMLElement
        ? rosterEl.innerText.trim()
        : (rosterEl?.textContent?.trim() ?? "");
    return {
      day: attr(line, "data-day"),
      moves: attr(line, "data-moves"),
      space: attr(line, "data-space"),
      spaceName: attr(line, "data-space-name"),
      inside: attr(line, "data-inside"),
      building: attr(line, "data-building"),
      hero: attr(line, "data-acting-hero"),
      roll: attr(line, "data-roll"),
      modifier: attr(line, "data-modifier"),
      roster: rosterText !== "" ? rosterText : null,
      seq: intAttr(main, "data-view-seq"),
      acked: intAttr(main, "data-acked"),
    };
  });

/**
 * Picks one enabled action button rendered on screen according to `prefer` / `skip` (excluding
 * menu prompts) and clicks it through `act`. Returns `null` when no matching button is rendered.
 */
export const pressOpen = async (
  pad: Page,
  options?: PressOpenOptions,
): Promise<PressOpenResult | null> => {
  const prefer = options?.prefer ?? DEFAULT_PREFER;
  const skip = options?.skip ?? DEFAULT_SKIP;
  const preferPrompts = options?.preferPrompts ?? [];

  const buttons = await pad.evaluate(() => {
    const main = document.querySelector("main.bt-device");
    if (!main) return [];
    const nodes = main.querySelectorAll<HTMLButtonElement>(
      "button[data-prompt-id][data-action-id]:not([disabled])",
    );
    const out: Array<{ promptId: string; actionId: string }> = [];
    for (const node of nodes) {
      const promptId = node.getAttribute("data-prompt-id") ?? "";
      const actionId = node.getAttribute("data-action-id") ?? "";
      if (promptId && actionId) out.push({ promptId, actionId });
    }
    return out;
  });

  const eligible = buttons.filter(
    (btn) =>
      !btn.promptId.startsWith("menu-") &&
      !SKULL_FIX.some((start) => btn.promptId.startsWith(start)) &&
      !skip.includes(btn.actionId),
  );
  if (eligible.length === 0) return null;

  let pick: { promptId: string; actionId: string } | undefined;
  for (const promptId of preferPrompts) {
    pick = eligible.find((btn) => btn.promptId === promptId);
    if (pick) break;
  }
  if (!pick) {
    for (const actionId of prefer) {
      pick = eligible.find((btn) => btn.actionId === actionId);
      if (pick) break;
    }
  }
  pick ??= eligible[0];
  if (!pick) return null;

  const seq = await act(pad, pick.promptId, pick.actionId, { timeout: options?.timeout });
  return { promptId: pick.promptId, actionId: pick.actionId, seq };
};

/** The buttons a table presses between turns: the skull, done, a turn end. */
export const BETWEEN_TURNS = ["continue", "record", "done", "end-turn"] as const;

/** The `BETWEEN_TURNS` buttons the iPad offers now, in page order. */
export const betweenTurnButtons = (pad: Page, actions: readonly string[] = BETWEEN_TURNS) =>
  deviceMain(pad).locator(
    actions.map((id) => `button[data-action-id="${id}"]:enabled${NOT_SKULL_FIX}`).join(", "),
  );

/**
 * Presses the first of the `BETWEEN_TURNS` buttons the iPad offers, through `act`. Returns false
 * when none is offered. A panel can swap out under the press: if that very button is gone
 * afterwards, the screen moved on and the caller looks again. Any other failure is thrown.
 */
export const pressBetween = async (
  pad: Page,
  options?: { actions?: readonly string[]; timeout?: number },
): Promise<boolean> => {
  const next = betweenTurnButtons(pad, options?.actions).first();
  if ((await next.count()) === 0) return false;
  const ids = await next.evaluate((node) => ({
    promptId: node.getAttribute("data-prompt-id") ?? "",
    actionId: node.getAttribute("data-action-id") ?? "",
  }));
  try {
    await act(pad, ids.promptId, ids.actionId, { timeout: options?.timeout ?? 10_000 });
  } catch (error: unknown) {
    const stillOffered = await deviceMain(pad)
      .locator(
        `button[data-prompt-id=${JSON.stringify(ids.promptId)}][data-action-id=${JSON.stringify(ids.actionId)}]`,
      )
      .count();
    if (stillOffered > 0) throw error;
  }
  return true;
};

/**
 * True once the board's table differs from `before` (its JSON), within `timeout` ms; false if it
 * never does. Reads `window.__btLastBoardView`, which a spec's own board hook keeps. A press that
 * changes nothing on the board (a turn ending in place) is expected, so only that timeout is
 * turned into `false`; any other failure is thrown.
 */
export const tableChanged = async (
  board: Page,
  before: string,
  timeout = 2_000,
): Promise<boolean> => {
  try {
    await board.waitForFunction(
      (seen) =>
        JSON.stringify(
          (window as unknown as { __btLastBoardView?: { table?: unknown } }).__btLastBoardView
            ?.table ?? null,
        ) !== seen,
      before,
      { timeout },
    );
    return true;
  } catch (error: unknown) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    return false;
  }
};

/**
 * How long a loop waits for "a button, or the goal" when nothing is open to press. The host holds
 * some screens with no button for about 4 s of real time (measured: 3.98 s at the first play
 * screen after Go on without, #667); Playwright's 5 s default left 1 s of margin and failed on a
 * loaded CI runner. 30 s is the one budget every play loop uses.
 */
export const BUTTON_OR_GOAL_TIMEOUT_MS = 30_000;

/** The iPad's open prompt buttons that `pressOpen` may press: enabled, and none of `SKULL_FIX`. */
const openButtons = (pad: Page) =>
  deviceMain(pad).locator(`button[data-prompt-id][data-action-id]:not([disabled])${NOT_SKULL_FIX}`);

/**
 * Waits until `reached()` holds or the iPad offers a button to press. For a play loop that found
 * nothing to press: the host has not sent the next view yet. Throws on timeout (a failed poll).
 */
export const untilButtonOrGoal = async (
  pad: Page,
  reached: () => Promise<boolean>,
  timeout = BUTTON_OR_GOAL_TIMEOUT_MS,
): Promise<void> => {
  const open = openButtons(pad);
  await expect
    .poll(async () => (await reached()) || (await open.count()) > 0, { timeout })
    .toBe(true);
};

/**
 * Presses on, one press at a time (each waits for the host's ack through `pressOpen`), until
 * `done` holds. With nothing open to press, it waits for the next view that offers a press or
 * finishes `done`. `done` is checked before every press. Throws after `maxPresses` presses.
 */
export const pressUntil = async (
  pad: Page,
  done: () => Promise<boolean>,
  maxPresses: number,
  press?: PressOpenOptions,
): Promise<void> => {
  for (let guard = 0; guard < maxPresses; guard += 1) {
    if (await done()) return;
    if (!(await pressOpen(pad, press))) await untilButtonOrGoal(pad, done);
  }
  throw new Error(`Still not there after ${maxPresses} presses.`);
};

type BoardTableWindow = { __btLastBoardView?: { table?: unknown } };

/** The board's table as JSON, as `tableChanged` compares it (`null` before the first view). */
export const boardTableJson = async (board: Page): Promise<string> =>
  JSON.stringify(
    await board.evaluate(
      () => (window as unknown as BoardTableWindow).__btLastBoardView?.table ?? null,
    ),
  );

/**
 * Presses open body buttons on the iPad (each waits for the host's ack) until `reached` holds,
 * checking before every press. After a press it waits for the board's next table, so a step is
 * never pressed past before `reached` sees it. With nothing to press, it waits for a button or
 * for `reached`. Throws `Timed out before ${what}` after `budgetMs`. The board page must keep
 * `window.__btLastBoardView` (see `tableChanged`).
 */
export const playUntil = async (
  pad: Page,
  board: Page,
  reached: () => Promise<boolean>,
  what: string,
  options?: { press?: PressOpenOptions; budgetMs?: number },
): Promise<void> => {
  const deadline = Date.now() + (options?.budgetMs ?? 120_000);
  while (Date.now() < deadline) {
    if (await reached()) return;
    const before = await boardTableJson(board);
    if (await pressOpen(pad, options?.press)) {
      await tableChanged(board, before);
    } else {
      await untilButtonOrGoal(pad, reached);
    }
  }
  throw new Error(`Timed out before ${what}`);
};

/**
 * For "nothing happens" claims, such as the tower is sent nothing without a press. There is no
 * event to wait for when nothing should happen, so the claim needs a stretch of real time. This
 * runs `check` at once, again every `every` ms, and once more at the end of `ms`, and throws the
 * moment it fails, so a violation is caught where it happens and not only after a fixed sleep.
 */
export const holdsFor = async (
  ms: number,
  check: () => void | Promise<void>,
  every = 100,
): Promise<void> => {
  const deadline = Date.now() + ms;
  await check();
  while (Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(every, Math.max(1, deadline - Date.now())));
    });
    await check();
  }
};
