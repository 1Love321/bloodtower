import { describe, expect, it } from "vitest";
import {
  CHECKS,
  fillUrls,
  fixPrompt,
  nextUnanswered,
  parseArgs,
  playtestUrls,
  type Results,
  renderMarkdown,
  SECTIONS,
  screenIdNote,
  selectChecks,
} from "./playtest.ts";

const results = (answers: Results["answers"] = {}): Results => ({
  version: 1,
  startedAt: "2026-10-20T19:05:00.000Z",
  git: { sha: "abc1234", branch: "main", dirty: false },
  tower: false,
  setup: { server: "started by playtest on port 4787 (mock tower)" },
  preflight: [{ name: "pack:lint packs/test", ok: true, detail: ["OK test 1"] }],
  answers,
});

const at = "2026-10-20T19:10:00.000Z";

describe("CHECKS", () => {
  it("has unique ids that start with a known section", () => {
    const ids = CHECKS.map((check) => check.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const check of CHECKS) {
      expect(SECTIONS[check.section]).toBeDefined();
      expect(check.id.startsWith(check.section)).toBe(true);
      expect(check.do.length).toBeGreaterThan(0);
      expect(check.expect.length).toBeGreaterThan(0);
    }
  });
});

describe("parseArgs", () => {
  it("defaults to the mock tower, building and starting the host", () => {
    expect(parseArgs([])).toEqual({
      tower: false,
      server: true,
      build: true,
      check: false,
      e2e: false,
      screenId: true,
      help: false,
    });
  });

  it("reads every flag and ignores the -- pnpm passes through", () => {
    expect(
      parseArgs(["--", "--tower", "--only", "a,f", "--resume", "x.json", "--no-build", "--check"]),
    ).toMatchObject({ tower: true, only: ["A", "F"], resume: "x.json", build: false, check: true });
    expect(parseArgs(["--no-screen-id"])).toMatchObject({ screenId: false });
    expect(parseArgs(["--no-server", "--e2e", "-h"])).toMatchObject({
      server: false,
      e2e: true,
      help: true,
    });
  });

  it("rejects unknown flags, unknown sections and missing values", () => {
    expect(parseArgs(["--bogus"])).toBeNull();
    expect(parseArgs(["--only", "Z"])).toBeNull();
    expect(parseArgs(["--only"])).toBeNull();
    expect(parseArgs(["--resume", "--tower"])).toBeNull();
  });
});

describe("selectChecks", () => {
  it("drops tower-only checks without a tower and no-tower checks with one", () => {
    const mock = selectChecks(false).map((check) => check.id);
    const real = selectChecks(true).map((check) => check.id);
    expect(mock).toContain("E1");
    expect(mock).not.toContain("E2");
    expect(real).toContain("E2");
    expect(real).not.toContain("E1");
    expect(mock).toContain("F5");
    expect(real).toContain("F5");
  });

  it("keeps only the chosen sections, in order", () => {
    const ids = selectChecks(false, ["F", "A"]).map((check) => check.id);
    expect(ids).toEqual(["A1", "A2", "A3", "A4", "A5", "F1", "F5"]);
  });
});

describe("fillUrls", () => {
  it("fills every placeholder", () => {
    expect(
      fillUrls("{base}/ {home} {board}?debug=1 {join}", {
        base: "B",
        home: "B/",
        board: "B/board",
        join: "J",
      }),
    ).toBe("B/ B/ B/board?debug=1 J");
  });

  it("joins a stamped board URL and ?debug=1 into one query string", () => {
    const urls = playtestUrls(4787, "10.0.0.5", true);
    expect(fillUrls("{board}?debug=1", urls)).toBe(
      "http://127.0.0.1:4787/board?screenId=1&debug=1",
    );
  });
});

describe("fillUrls with a query", () => {
  it("leaves an unstamped URL plain and keeps other query text", () => {
    const urls = playtestUrls(4787, "10.0.0.5", false);
    expect(fillUrls("{board}?debug=1 and {join}?x=1&y=2", urls)).toBe(
      "http://127.0.0.1:4787/board?debug=1 and http://10.0.0.5:4787/join?x=1&y=2",
    );
  });

  it("merges into a stamped landing URL and stops before a closing paren", () => {
    const urls = playtestUrls(4787, "10.0.0.5", true);
    expect(fillUrls("({home}?a=b)", urls)).toBe("(http://127.0.0.1:4787/?screenId=1&a=b)");
  });
});

describe("screenIdNote", () => {
  it("says on or off after a build playtest made", () => {
    expect(screenIdNote(true, "built")).toBe("on (build with BT_SCREEN_STAMP=1)");
    expect(screenIdNote(false, "built")).toBe("off (--no-screen-id)");
  });

  it("does not claim a build that did not run (--no-build)", () => {
    expect(screenIdNote(true, "skipped")).not.toContain("build with BT_SCREEN_STAMP");
    expect(screenIdNote(true, "skipped")).toContain("the build was skipped");
    expect(screenIdNote(false, "skipped")).toContain("a stamped build would still show it");
  });

  it("names the already-running host", () => {
    expect(screenIdNote(true, "running")).toContain("the host was already running");
  });
});

describe("playtestUrls", () => {
  it("carries ?screenId=1 on every page opened by URL, so the badge shows on the TV and the iPad", () => {
    expect(playtestUrls(4787, "10.0.0.5", true)).toEqual({
      base: "http://127.0.0.1:4787",
      home: "http://127.0.0.1:4787/?screenId=1",
      board: "http://127.0.0.1:4787/board?screenId=1",
      join: "http://10.0.0.5:4787/join?screenId=1",
    });
  });

  it("leaves the URLs plain with --no-screen-id, and falls back to loopback without a LAN address", () => {
    expect(playtestUrls(4787, undefined, false)).toEqual({
      base: "http://127.0.0.1:4787",
      home: "http://127.0.0.1:4787/",
      board: "http://127.0.0.1:4787/board",
      join: "http://127.0.0.1:4787/join",
    });
  });
});

describe("nextUnanswered", () => {
  it("finds the first open check, or the end when all are answered", () => {
    const checks = selectChecks(false, ["B"]);
    expect(nextUnanswered(checks, {})).toBe(0);
    expect(nextUnanswered(checks, { B1: { status: "pass", at } })).toBe(1);
    expect(nextUnanswered(checks, { B1: { status: "pass", at }, B2: { status: "skip", at } })).toBe(
      2,
    );
  });
});

describe("fixPrompt", () => {
  it("is null when nothing failed", () => {
    expect(fixPrompt(CHECKS, results({ A1: { status: "pass", at } }), "f.md")).toBeNull();
  });

  it("lists each failure with what was expected and what happened", () => {
    const prompt = fixPrompt(
      CHECKS,
      results({ C2: { status: "fail", note: "Next skipped a card", at } }),
      "apps/bloodtower/docs/playtests/x.md",
    );
    expect(prompt).toContain("apps/bloodtower/docs/playtests/x.md");
    expect(prompt).toContain("abc1234");
    expect(prompt).toContain("bugfix skill");
    expect(prompt).toContain("- C2 (Pick game, iPad).");
    expect(prompt).toContain("Happened: Next skipped a card");
  });
});

describe("renderMarkdown", () => {
  it("counts results, marks failures and adds the fix prompt", () => {
    const checks = selectChecks(false, ["B"]);
    const markdown = renderMarkdown(
      checks,
      results({ B1: { status: "fail", note: "QR | did not scan", at } }),
      "x.md",
    );
    expect(markdown).toContain("0 pass, 1 fail, 0 skip, 1 not run (in progress)");
    expect(markdown).toContain("| B1 | Join | iPad |");
    expect(markdown).toContain("**FAIL** | QR \\| did not scan |");
    expect(markdown).toContain("## Fix prompt");
    expect(markdown).toContain("| pack:lint packs/test | pass |");
  });

  it("has no fix prompt and no in-progress mark when everything passed", () => {
    const checks = selectChecks(false, ["J"]);
    const done = { ...results({ J1: { status: "pass", at } }), finishedAt: at };
    const markdown = renderMarkdown(checks, done, "x.md");
    expect(markdown).toContain("1 pass, 0 fail, 0 skip, 0 not run");
    expect(markdown).not.toContain("in progress");
    expect(markdown).not.toContain("## Fix prompt");
  });

  it("lists host errors for triage even when every check passed", () => {
    const checks = selectChecks(false, ["J"]);
    const done = {
      ...results({ J1: { status: "pass", at } }),
      finishedAt: at,
      errorReport: {
        generatedAt: at,
        session: "s1",
        since: null,
        errorCount: 1,
        warnCount: 0,
        count: 1,
        groups: [
          {
            code: "window-error",
            level: "error" as const,
            count: 1,
            sources: ["board"],
            devices: [],
            screens: ["board"],
            first: at,
            last: at,
            messages: ["boom"],
          },
        ],
        entries: [],
        triage: "Bloodtower error report\nerrors: 1  warnings: 0  total: 1\n",
      },
    };
    const markdown = renderMarkdown(checks, done, "x.md");
    expect(markdown).toContain("## Host errors");
    expect(markdown).toContain("window-error");
    expect(markdown).toContain("## Fix prompt");
    expect(fixPrompt(checks, done, "x.md")).toContain("window-error (error ×1) boom");
  });
});
