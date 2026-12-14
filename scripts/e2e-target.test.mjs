import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_DATA_DIR, DEFAULT_E2E_PORT } from "../apps/bloodtower/src/server/config.ts";
import {
  allowedProjectsForSpec,
  buildTargetEnv,
  createTargetPlan,
  inspectIsolation,
  parseArgs,
  readPlaywrightRules,
  resolveProjects,
  resolveSpecs,
  run,
} from "./e2e-target.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SAMPLE_PLAYWRIGHT_CONFIG = `
const ignored = [
  "**/landing.spec.ts",
  "**/board-look.spec.ts",
];
const desktopOnlySpecs = [
  "**/c2-session-screen.spec.ts",
  "**/a1-demo-playback.spec.ts",
];
const ipadOnlySpecs = [
  "**/c3-hints.spec.ts",
];
const devicesOnlySpecs = ["**/w3-pick-story.spec.ts"];

export default {
  projects: [
    { name: "phone" },
    { name: "ipad" },
    { name: "desktop" },
    {
      name: "webkit",
      testMatch: "**/join-hydration.spec.ts",
    },
  ],
};
`;

const SAMPLE_SPECS = [
  "a1-demo-playback.spec.ts",
  "board-look.spec.ts",
  "board-tower-flare.spec.ts",
  "c2-session-screen.spec.ts",
  "c3-hints.spec.ts",
  "join-hydration.spec.ts",
  "landing.spec.ts",
  "smoke.spec.ts",
  "w3-pick-story.spec.ts",
];

let tempBase;
let fixtureRoot;

const makeFixtureRepo = (name, { wtConfig = null } = {}) => {
  const root = join(tempBase, name);
  mkdirSync(join(root, ".git"), { recursive: true });
  mkdirSync(join(root, "apps/bloodtower/src/server"), { recursive: true });
  mkdirSync(join(root, "apps/bloodtower/src/e2e/tests/support"), { recursive: true });
  writeFileSync(
    join(root, "apps/bloodtower/src/e2e/playwright.config.ts"),
    SAMPLE_PLAYWRIGHT_CONFIG,
  );
  for (const spec of SAMPLE_SPECS) {
    writeFileSync(join(root, "apps/bloodtower/src/e2e/tests", spec), "// test spec\n");
  }
  writeFileSync(join(root, "apps/bloodtower/src/e2e/tests/support/acceptance.ts"), "// helper\n");
  if (wtConfig) {
    writeFileSync(join(root, ".wt.json"), `${JSON.stringify(wtConfig, null, 2)}\n`);
  }
  return root;
};

beforeEach(() => {
  tempBase = realpathSync(mkdtempSync(join(tmpdir(), "bloodtower-e2e-target-")));
  fixtureRoot = makeFixtureRepo("repo");
});

afterEach(() => {
  rmSync(tempBase, { recursive: true, force: true });
});

describe("readPlaywrightRules", () => {
  it("reads real repo playwright.config.ts rules", () => {
    const rules = readPlaywrightRules(REPO_ROOT);
    assert.ok(rules.ignored.has("landing.spec.ts"));
    assert.ok(rules.desktopOnly.has("c2-session-screen.spec.ts"));
    assert.ok(rules.ipadOnly.has("c3-hints.spec.ts"));
    assert.ok(rules.devicesOnly.has("w3-pick-story.spec.ts"));
    assert.ok(rules.webkitOnly.has("join-hydration.spec.ts"));
  });

  it("computes allowed projects per spec in canonical order", () => {
    const rules = readPlaywrightRules(fixtureRoot);
    assert.deepEqual(allowedProjectsForSpec("smoke.spec.ts", rules), ["phone", "ipad", "desktop"]);
    assert.deepEqual(allowedProjectsForSpec("c2-session-screen.spec.ts", rules), ["desktop"]);
    assert.deepEqual(allowedProjectsForSpec("c3-hints.spec.ts", rules), ["ipad"]);
    assert.deepEqual(allowedProjectsForSpec("w3-pick-story.spec.ts", rules), ["phone", "ipad"]);
    assert.deepEqual(allowedProjectsForSpec("join-hydration.spec.ts", rules), [
      "phone",
      "ipad",
      "desktop",
      "webkit",
    ]);
    assert.deepEqual(allowedProjectsForSpec("landing.spec.ts", rules), []);
  });
});

describe("resolveSpecs", () => {
  it("normalizes short names, basenames, relative paths, and absolute paths, deduplicated and sorted", () => {
    const rules = readPlaywrightRules(fixtureRoot);
    const absPath = join(fixtureRoot, "apps/bloodtower/src/e2e/tests/smoke.spec.ts");
    const resolved = resolveSpecs(
      [
        "smoke",
        "apps/bloodtower/src/e2e/tests/c2-session-screen.spec.ts",
        "./tests/board-tower-flare.spec.ts",
        "c2-session-screen.spec.ts",
        absPath,
      ],
      { repoRoot: fixtureRoot, rules },
    );
    assert.deepEqual(resolved, [
      "tests/board-tower-flare.spec.ts",
      "tests/c2-session-screen.spec.ts",
      "tests/smoke.spec.ts",
    ]);
  });

  it("rejects unknown, ignored, traversal, and non-spec files", () => {
    const rules = readPlaywrightRules(fixtureRoot);
    assert.throws(
      () => resolveSpecs(["does-not-exist"], { repoRoot: fixtureRoot, rules }),
      /Unknown spec "does-not-exist"/,
    );
    assert.throws(
      () => resolveSpecs(["landing"], { repoRoot: fixtureRoot, rules }),
      /ignored in apps\/bloodtower\/src\/e2e\/playwright\.config\.ts/,
    );
    assert.throws(
      () => resolveSpecs(["../playwright.config.ts"], { repoRoot: fixtureRoot, rules }),
      /must resolve to a \.spec\.ts file directly inside/,
    );
    assert.throws(
      () => resolveSpecs(["support/acceptance.ts"], { repoRoot: fixtureRoot, rules }),
      /must resolve to a \.spec\.ts file directly inside/,
    );
  });
});

describe("resolveProjects", () => {
  it("orders explicit projects canonically and deduplicates", () => {
    const rules = readPlaywrightRules(fixtureRoot);
    const projects = resolveProjects(
      ["desktop", "phone", "ipad", "phone"],
      ["tests/smoke.spec.ts"],
      rules,
    );
    assert.deepEqual(projects, ["phone", "ipad", "desktop"]);
  });

  it("picks a deterministic default project when --project is omitted", () => {
    const rules = readPlaywrightRules(fixtureRoot);
    assert.deepEqual(resolveProjects([], ["tests/smoke.spec.ts"], rules), ["desktop"]);
    assert.deepEqual(resolveProjects([], ["tests/c2-session-screen.spec.ts"], rules), ["desktop"]);
    assert.deepEqual(resolveProjects([], ["tests/c3-hints.spec.ts"], rules), ["ipad"]);
    assert.deepEqual(resolveProjects([], ["tests/w3-pick-story.spec.ts"], rules), ["ipad"]);
    assert.throws(
      () =>
        resolveProjects([], ["tests/c2-session-screen.spec.ts", "tests/c3-hints.spec.ts"], rules),
      /no common default project/,
    );
  });

  it("rejects unknown projects and incompatible spec/project combinations", () => {
    const rules = readPlaywrightRules(fixtureRoot);
    assert.throws(
      () => resolveProjects(["tablet"], ["tests/smoke.spec.ts"], rules),
      /Unknown project "tablet"/,
    );
    assert.throws(
      () => resolveProjects(["phone"], ["tests/c2-session-screen.spec.ts"], rules),
      /desktopOnlySpecs/,
    );
    assert.throws(
      () => resolveProjects(["ipad"], ["tests/c2-session-screen.spec.ts"], rules),
      /desktopOnlySpecs/,
    );
    assert.throws(
      () => resolveProjects(["desktop"], ["tests/c3-hints.spec.ts"], rules),
      /ipadOnlySpecs/,
    );
    assert.throws(
      () => resolveProjects(["phone"], ["tests/c3-hints.spec.ts"], rules),
      /ipadOnlySpecs/,
    );
    assert.throws(
      () => resolveProjects(["desktop"], ["tests/w3-pick-story.spec.ts"], rules),
      /devicesOnlySpecs/,
    );
    assert.throws(
      () => resolveProjects(["webkit"], ["tests/smoke.spec.ts"], rules),
      /project "webkit" only matches join-hydration\.spec\.ts/,
    );
    assert.deepEqual(resolveProjects(["webkit"], ["tests/join-hydration.spec.ts"], rules), [
      "webkit",
    ]);
  });
});

describe("inspectIsolation and buildTargetEnv", () => {
  it("reads isolated ports and dataDir from .wt.json and isolates two worktrees", () => {
    const wtOne = makeFixtureRepo("wt-one", {
      wtConfig: {
        kind: "t3",
        offset: 3,
        ports: { dev: 4777, e2e: 4778, workbench: 4927 },
        dataDir: ".wt-data",
      },
    });
    const wtTwo = makeFixtureRepo("wt-two", {
      wtConfig: {
        kind: "t3",
        offset: 8,
        ports: { dev: 4827, e2e: 4828, workbench: 4977 },
        dataDir: ".wt-data",
      },
    });

    const tmpDir = join(tempBase, "tmp");
    const a = inspectIsolation({ repoRoot: wtOne, tmpDir });
    const b = inspectIsolation({ repoRoot: wtTwo, tmpDir });

    assert.equal(a.isolated, true);
    assert.equal(a.source, ".wt.json");
    assert.equal(a.wtKind, "t3");
    assert.equal(a.wtOffset, 3);
    assert.equal(a.e2ePort, 4778);
    assert.equal(a.baseURL, "http://127.0.0.1:4778");
    assert.equal(a.dataDir, join(wtOne, ".wt-data", "e2e"));
    assert.equal(a.packsDir, join(tmpDir, "bloodtower-e2e-packs-4778"));
    assert.equal(a.mockOnly, true);
    assert.equal(a.realTowerAllowed, false);

    assert.notEqual(a.e2ePort, b.e2ePort);
    assert.notEqual(a.dataDir, b.dataDir);
    assert.notEqual(a.packsDir, b.packsDir);
  });

  it("falls back to main-checkout defaults when .wt.json is absent", () => {
    const tmpDir = join(tempBase, "tmp");
    const info = inspectIsolation({ repoRoot: fixtureRoot, tmpDir });
    assert.equal(info.isolated, false);
    assert.equal(info.source, "main-checkout-defaults");
    assert.equal(info.wtFile, null);
    assert.equal(info.e2ePort, DEFAULT_E2E_PORT);
    assert.equal(info.dataDir, join(DEFAULT_DATA_DIR, "e2e"));
    assert.equal(info.packsDir, join(tmpDir, `bloodtower-e2e-packs-${DEFAULT_E2E_PORT}`));
    assert.equal(info.mockOnly, true);
  });

  it("strips stray port, data, packs, and real-tower env vars and forces MOCK=1", () => {
    const { env, strippedEnvKeys } = buildTargetEnv(
      {
        PATH: "/usr/bin",
        PORT: "9999",
        HOST: "0.0.0.0",
        DATA_DIR: "/tmp/leaked-data",
        PACKS_DIR: "/tmp/leaked-packs",
        BT_E2E_PACKS_DIR: "/tmp/other-worktree-packs",
        TOWER_ADDRESS: "AA:BB:CC:DD:EE:FF",
        TOWER_MODE: "real",
        MOCK: "0",
        E2E_PREBUILT: "1",
        E2E_SLOWMO: "500",
      },
      { prebuilt: false, slowmo: 0 },
    );
    assert.equal(env.PATH, "/usr/bin");
    assert.equal(env.MOCK, "1");
    assert.equal(env.PORT, undefined);
    assert.equal(env.HOST, undefined);
    assert.equal(env.DATA_DIR, undefined);
    assert.equal(env.PACKS_DIR, undefined);
    assert.equal(env.BT_E2E_PACKS_DIR, undefined);
    assert.equal(env.TOWER_ADDRESS, undefined);
    assert.equal(env.TOWER_MODE, undefined);
    assert.equal(env.E2E_PREBUILT, undefined);
    assert.equal(env.E2E_SLOWMO, undefined);
    assert.deepEqual(strippedEnvKeys, [
      "BT_E2E_PACKS_DIR",
      "DATA_DIR",
      "E2E_PREBUILT",
      "E2E_SLOWMO",
      "HOST",
      "MOCK",
      "PACKS_DIR",
      "PORT",
      "TOWER_ADDRESS",
      "TOWER_MODE",
    ]);

    const withFlags = buildTargetEnv({ PATH: "/usr/bin" }, { prebuilt: true, slowmo: 150 });
    assert.equal(withFlags.env.MOCK, "1");
    assert.equal(withFlags.env.E2E_PREBUILT, "1");
    assert.equal(withFlags.env.E2E_SLOWMO, "150");
  });
});

describe("CLI parseArgs, --dry-run, --list, and run", () => {
  it("handles leading -- from pnpm, CSV values, and validates flags", () => {
    const parsed = parseArgs([
      "--",
      "--spec",
      "smoke,board-tower-flare",
      "--project=ipad,phone",
      "--grep",
      "title",
      "--prebuilt",
      "--headed",
      "--slowmo=250",
    ]);
    assert.deepEqual(parsed.specs, ["smoke", "board-tower-flare"]);
    assert.deepEqual(parsed.projects, ["ipad", "phone"]);
    assert.equal(parsed.grep, "title");
    assert.equal(parsed.prebuilt, true);
    assert.equal(parsed.headed, true);
    assert.equal(parsed.slowmo, 250);

    assert.throws(() => parseArgs(["--unknown"]), /Unknown flag/);
    assert.throws(() => parseArgs(["--slowmo", "-5"]), /non-negative integer/);
    assert.throws(() => parseArgs(["--spec="]), /non-empty value/);
  });

  it("emits deterministic JSON for --dry-run --json and builds expected Playwright argv", () => {
    const wtRoot = makeFixtureRepo("wt-dry", {
      wtConfig: {
        kind: "t3",
        offset: 6,
        ports: { dev: 4807, e2e: 4808, workbench: 4957 },
        dataDir: ".wt-data",
      },
    });
    const out = [];
    const err = [];
    const code = run(
      [
        "--spec",
        "smoke",
        "--spec",
        "board-tower-flare",
        "--project",
        "desktop",
        "--project",
        "ipad",
        "--grep",
        "flare",
        "--headed",
        "--prebuilt",
        "--dry-run",
        "--json",
      ],
      {
        repoRoot: wtRoot,
        env: { PATH: "/usr/bin", PORT: "4788", TOWER_DEVICE: "ble" },
        tmpDir: join(tempBase, "tmp"),
        log: (line) => out.push(line),
        error: (line) => err.push(line),
      },
    );

    assert.equal(code, 0);
    assert.deepEqual(err, []);
    const payload = JSON.parse(out.join("\n"));
    assert.equal(payload.mode, "dry-run");
    assert.equal(payload.isolation.e2ePort, 4808);
    assert.equal(payload.isolation.mockOnly, true);
    assert.deepEqual(payload.projects, ["ipad", "desktop"]);
    assert.deepEqual(payload.specs, ["tests/board-tower-flare.spec.ts", "tests/smoke.spec.ts"]);
    assert.deepEqual(payload.strippedEnvKeys, ["PORT", "TOWER_DEVICE"]);
    assert.equal(payload.command, "pnpm");
    assert.deepEqual(payload.args, [
      "exec",
      "playwright",
      "test",
      "--project=ipad",
      "--project=desktop",
      "--grep",
      "flare",
      "--headed",
      "tests/board-tower-flare.spec.ts",
      "tests/smoke.spec.ts",
    ]);
  });

  it("supports --list --json and rejects empty selection", () => {
    const out = [];
    const code = run(["--list", "--json"], {
      repoRoot: fixtureRoot,
      tmpDir: join(tempBase, "tmp"),
      log: (line) => out.push(line),
      error: () => {},
    });
    assert.equal(code, 0);
    const payload = JSON.parse(out.join("\n"));
    assert.deepEqual(payload.projects, ["phone", "ipad", "desktop", "webkit"]);
    assert.deepEqual(payload.ignored, ["tests/board-look.spec.ts", "tests/landing.spec.ts"]);
    assert.ok(payload.runnable.some((item) => item.shortName === "smoke"));

    const errors = [];
    const failCode = run([], {
      repoRoot: fixtureRoot,
      log: () => {},
      error: (line) => errors.push(line),
    });
    assert.equal(failCode, 1);
    assert.match(errors.join("\n"), /Specify at least one --spec/);
  });

  it("spawns Playwright with sanitized env and propagates exit status", () => {
    const calls = [];
    const code = run(["--spec", "smoke", "--project", "ipad"], {
      repoRoot: fixtureRoot,
      env: { PATH: "/usr/bin", PORT: "1234", MOCK: "0" },
      tmpDir: join(tempBase, "tmp"),
      log: () => {},
      error: () => {},
      exec: (command, args, opts) => {
        calls.push({ command, args, opts });
        return { status: 0 };
      },
    });
    assert.equal(code, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "pnpm");
    assert.deepEqual(calls[0].args, [
      "exec",
      "playwright",
      "test",
      "--project=ipad",
      "tests/smoke.spec.ts",
    ]);
    assert.equal(calls[0].opts.cwd, join(fixtureRoot, "apps/bloodtower/src/e2e"));
    assert.equal(calls[0].opts.env.MOCK, "1");
    assert.equal(calls[0].opts.env.PORT, undefined);
  });

  it("allows --grep without --spec on default desktop project", () => {
    const plan = createTargetPlan(["--grep", "Sound dialog", "--dry-run"], {
      repoRoot: fixtureRoot,
      env: { PATH: "/usr/bin" },
      tmpDir: join(tempBase, "tmp"),
    });
    assert.deepEqual(plan.projects, ["desktop"]);
    assert.deepEqual(plan.specs, []);
    assert.deepEqual(plan.args, [
      "exec",
      "playwright",
      "test",
      "--project=desktop",
      "--grep",
      "Sound dialog",
    ]);
  });

  it("prints usage on --help and propagates non-zero exit or spawn errors", () => {
    const helpOut = [];
    assert.equal(
      run(["--help"], {
        repoRoot: fixtureRoot,
        log: (line) => helpOut.push(line),
        error: () => {},
      }),
      0,
    );
    assert.match(helpOut.join("\n"), /Usage: pnpm --dir apps\/bloodtower e2e:target/);

    assert.equal(
      run(["--spec", "smoke", "--project", "desktop"], {
        repoRoot: fixtureRoot,
        env: { PATH: "/usr/bin" },
        log: () => {},
        error: () => {},
        exec: () => ({ status: 2 }),
      }),
      2,
    );

    const errOut = [];
    assert.equal(
      run(["--spec", "smoke", "--project", "desktop"], {
        repoRoot: fixtureRoot,
        env: { PATH: "/usr/bin" },
        log: () => {},
        error: (line) => errOut.push(line),
        exec: () => ({ error: new Error("spawn ENOENT") }),
      }),
      1,
    );
    assert.match(errOut.join("\n"), /failed to launch pnpm: spawn ENOENT/);
  });
});
