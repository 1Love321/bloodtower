// Deterministic targeted Playwright runner for Bloodtower (issue #1075).
// Resolves specs and projects against apps/bloodtower/src/e2e/playwright.config.ts,
// surfaces worktree port and SQLite/packs isolation from .wt.json, enforces mock-only
// execution (MOCK=1, no real tower), and leaves `pnpm e2e` and CI workflows unchanged.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { e2eDataDir, loadConfig } from "../apps/bloodtower/src/server/config.ts";

export const PROJECTS = ["phone", "ipad", "desktop", "webkit"];
export const CHROMIUM_PROJECTS = ["phone", "ipad", "desktop"];
export const DEFAULT_PROJECT_PREFERENCE = ["desktop", "ipad", "phone"];

const E2E_REL_DIR = "apps/bloodtower/src/e2e";
const TESTS_REL_DIR = "apps/bloodtower/src/e2e/tests";
const CONFIG_REL_PATH = "apps/bloodtower/src/e2e/playwright.config.ts";
const SERVER_REL_DIR = "apps/bloodtower/src/server";

const STRIPPED_EXACT_ENV = new Set([
  "PORT",
  "HOST",
  "DATA_DIR",
  "PACKS_DIR",
  "BT_E2E_PACKS_DIR",
  "E2E_PREBUILT",
  "E2E_SLOWMO",
]);

const compareCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const toPosix = (value) => value.split("\\").join("/").split(sep).join("/");

const stripGlobPrefix = (pattern) => pattern.replace(/^(?:\*\*\/|\.\.?\/)+/, "");

const parseStringArray = (source, constName) => {
  const match = source.match(new RegExp(`const\\s+${constName}\\s*=\\s*\\[([\\s\\S]*?)\\];`));
  if (!match) {
    throw new Error(`Could not find \`const ${constName} = [...]\` in ${CONFIG_REL_PATH}.`);
  }
  const items = [];
  for (const [, value] of match[1].matchAll(/["']([^"']+)["']/g)) {
    items.push(stripGlobPrefix(value));
  }
  return new Set(items);
};

const parseWebkitMatch = (source) => {
  const block = source.match(/name:\s*["']webkit["'][\s\S]*?(?=\n\s*\},\s*\n|\n\s*\]\s*,)/);
  if (!block) {
    throw new Error(`Could not find the "webkit" project block in ${CONFIG_REL_PATH}.`);
  }
  const arrayMatch = block[0].match(/testMatch:\s*\[([\s\S]*?)\]/);
  if (arrayMatch) {
    const items = [];
    for (const [, value] of arrayMatch[1].matchAll(/["']([^"']+)["']/g)) {
      items.push(stripGlobPrefix(value));
    }
    return new Set(items);
  }
  const singleMatch = block[0].match(/testMatch:\s*["']([^"']+)["']/);
  if (!singleMatch) {
    throw new Error(`Could not find \`testMatch\` in the "webkit" project in ${CONFIG_REL_PATH}.`);
  }
  return new Set([stripGlobPrefix(singleMatch[1])]);
};

/**
 * Reads spec-gating lists from apps/bloodtower/src/e2e/playwright.config.ts so this CLI stays
 * in lockstep with Playwright's real project configuration.
 */
export const readPlaywrightRules = (repoRoot) => {
  const configPath = join(repoRoot, CONFIG_REL_PATH);
  if (!existsSync(configPath)) {
    throw new Error(`Missing Playwright config at ${configPath}.`);
  }
  const source = readFileSync(configPath, "utf8");
  return {
    ignored: parseStringArray(source, "ignored"),
    desktopOnly: parseStringArray(source, "desktopOnlySpecs"),
    ipadOnly: parseStringArray(source, "ipadOnlySpecs"),
    devicesOnly: parseStringArray(source, "devicesOnlySpecs"),
    webkitOnly: parseWebkitMatch(source),
  };
};

/** Lists all `.spec.ts` filenames directly under apps/bloodtower/src/e2e/tests/, sorted. */
export const listSpecFiles = (repoRoot) => {
  const testsDir = join(repoRoot, TESTS_REL_DIR);
  if (!existsSync(testsDir)) {
    throw new Error(`Missing e2e tests directory at ${testsDir}.`);
  }
  return readdirSync(testsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".spec.ts"))
    .map((entry) => entry.name)
    .sort(compareCodePoint);
};

/** Projects that playwright.config.ts allows for `specName` (basename like `smoke.spec.ts`). */
export const allowedProjectsForSpec = (specName, rules) => {
  if (rules.ignored.has(specName)) return [];
  const allowed = new Set();
  if (rules.desktopOnly.has(specName)) {
    allowed.add("desktop");
  } else if (rules.ipadOnly.has(specName)) {
    allowed.add("ipad");
  } else if (rules.devicesOnly.has(specName)) {
    allowed.add("phone");
    allowed.add("ipad");
  } else {
    for (const project of CHROMIUM_PROJECTS) allowed.add(project);
  }
  if (rules.webkitOnly.has(specName)) allowed.add("webkit");
  return PROJECTS.filter((project) => allowed.has(project));
};

const normalizeSpecInput = (raw, repoRoot) => {
  const trimmed = raw.trim();
  if (trimmed === "") throw new Error("Empty --spec value.");
  const posix = toPosix(trimmed);
  const testsDir = resolve(repoRoot, TESTS_REL_DIR);
  let candidate;

  if (isAbsolute(trimmed)) {
    const rel = toPosix(relative(testsDir, resolve(trimmed)));
    if (rel.startsWith("..") || rel === "" || rel.includes("/")) {
      throw new Error(`Spec "${raw}" must be a .spec.ts file inside ${TESTS_REL_DIR}/.`);
    }
    candidate = rel;
  } else {
    let cleaned = posix.replace(/^\.\//, "");
    for (const prefix of [`${TESTS_REL_DIR}/`, `${E2E_REL_DIR}/tests/`, "tests/"]) {
      if (cleaned.startsWith(prefix)) {
        cleaned = cleaned.slice(prefix.length);
        break;
      }
    }
    if (cleaned.includes("..") || cleaned.includes("/")) {
      throw new Error(
        `Spec "${raw}" must resolve to a .spec.ts file directly inside ${TESTS_REL_DIR}/.`,
      );
    }
    candidate = cleaned.endsWith(".spec.ts") ? cleaned : `${cleaned}.spec.ts`;
  }

  return candidate;
};

/**
 * Resolves user-supplied spec names/paths into deduplicated, sorted `tests/<name>.spec.ts`
 * entries. Fails on missing, unknown, or ignored specs.
 */
export const resolveSpecs = (rawSpecs, { repoRoot, rules, availableSpecs }) => {
  const specsSet = new Set(availableSpecs ?? listSpecFiles(repoRoot));
  const resolved = new Set();

  for (const raw of rawSpecs) {
    const fileName = normalizeSpecInput(raw, repoRoot);
    if (!specsSet.has(fileName)) {
      throw new Error(
        `Unknown spec "${raw}" (looked for ${TESTS_REL_DIR}/${fileName}). Run with --list to see available specs.`,
      );
    }
    if (rules.ignored.has(fileName)) {
      throw new Error(
        `Spec "${fileName}" is ignored in ${CONFIG_REL_PATH} (testIgnore) and cannot be run.`,
      );
    }
    resolved.add(fileName);
  }

  return [...resolved].sort(compareCodePoint).map((fileName) => `tests/${fileName}`);
};

const incompatibilityReason = (specName, project, rules) => {
  if (rules.ignored.has(specName)) {
    return `${specName} is in \`ignored\` in ${CONFIG_REL_PATH}.`;
  }
  if (project === "webkit" && !rules.webkitOnly.has(specName)) {
    const allowed = [...rules.webkitOnly].sort(compareCodePoint).join(", ");
    return `project "webkit" only matches ${allowed} in ${CONFIG_REL_PATH}; ${specName} would be skipped.`;
  }
  if (rules.desktopOnly.has(specName) && project !== "desktop") {
    return `${specName} is in \`desktopOnlySpecs\` in ${CONFIG_REL_PATH} and cannot run on "${project}". Use --project desktop.`;
  }
  if (rules.ipadOnly.has(specName) && project !== "ipad") {
    return `${specName} is in \`ipadOnlySpecs\` in ${CONFIG_REL_PATH} and cannot run on "${project}". Use --project ipad.`;
  }
  if (rules.devicesOnly.has(specName) && project === "desktop") {
    return `${specName} is in \`devicesOnlySpecs\` in ${CONFIG_REL_PATH} and cannot run on "desktop". Use --project phone or --project ipad.`;
  }
  return null;
};

/**
 * Resolves and validates `--project` values in deterministic canonical order, and rejects
 * spec/project combinations that playwright.config.ts gates out.
 */
export const resolveProjects = (rawProjects, resolvedSpecs, rules) => {
  const requested = new Set();
  for (const raw of rawProjects) {
    const name = raw.trim().toLowerCase();
    if (!PROJECTS.includes(name)) {
      throw new Error(`Unknown project "${raw}". Valid projects: ${PROJECTS.join(", ")}.`);
    }
    requested.add(name);
  }

  const specNames = resolvedSpecs.map((entry) => basename(entry));

  if (requested.size === 0) {
    if (specNames.length === 0) return ["desktop"];
    const common = DEFAULT_PROJECT_PREFERENCE.filter((project) =>
      specNames.every((specName) => allowedProjectsForSpec(specName, rules).includes(project)),
    );
    if (common.length === 0) {
      const detail = specNames
        .map((specName) => `${specName} (${allowedProjectsForSpec(specName, rules).join("/")})`)
        .join(", ");
      throw new Error(
        `Selected specs have no common default project: ${detail}. Run them in separate targeted commands with explicit --project.`,
      );
    }
    return [common[0]];
  }

  const ordered = PROJECTS.filter((project) => requested.has(project));
  for (const specName of specNames) {
    for (const project of ordered) {
      const reason = incompatibilityReason(specName, project, rules);
      if (reason) throw new Error(`Incompatible spec and project: ${reason}`);
    }
  }
  return ordered;
};

/**
 * Inspects worktree port and data isolation for `repoRoot` using the same `loadConfig({ env: {} })`
 * + `e2eDataDir` path that `playwright.config.ts` uses.
 */
export const inspectIsolation = ({ repoRoot, tmpDir = tmpdir() }) => {
  const serverDir = join(repoRoot, SERVER_REL_DIR);
  const startDir = existsSync(serverDir) ? serverDir : repoRoot;
  const config = loadConfig({ startDir, cwd: repoRoot, env: {} });
  const e2ePort = config.ports.e2e;
  const devPort = config.ports.dev;
  const dataDir = e2eDataDir(config.dataDir);
  const packsDir = join(tmpDir, `bloodtower-e2e-packs-${e2ePort}`);

  let wtKind = null;
  let wtOffset = null;
  if (config.wtFile) {
    const parsed = JSON.parse(readFileSync(config.wtFile, "utf8"));
    if (typeof parsed.kind === "string") wtKind = parsed.kind;
    if (Number.isInteger(parsed.offset)) wtOffset = parsed.offset;
  }

  return {
    isolated: Boolean(config.wtFile),
    source: config.wtFile ? ".wt.json" : "main-checkout-defaults",
    wtFile: config.wtFile ?? null,
    wtKind,
    wtOffset,
    devPort,
    e2ePort,
    baseURL: `http://127.0.0.1:${e2ePort}`,
    dataDir,
    packsDir,
    mockOnly: true,
    realTowerAllowed: false,
  };
};

/**
 * Builds a sanitized child env for Playwright: strips stray port, dataDir, packsDir, and
 * TOWER_* overrides so local runs stay isolated and mock-only (`MOCK=1`).
 */
export const buildTargetEnv = (baseEnv = process.env, { prebuilt = false, slowmo = 0 } = {}) => {
  const env = { ...baseEnv };
  const stripped = [];

  for (const key of Object.keys(env)) {
    if (
      STRIPPED_EXACT_ENV.has(key) ||
      /^TOWER_/i.test(key) ||
      (key === "MOCK" && env[key] !== "1")
    ) {
      stripped.push(key);
      delete env[key];
    }
  }

  env.MOCK = "1";
  if (prebuilt) env.E2E_PREBUILT = "1";
  if (slowmo > 0) env.E2E_SLOWMO = String(slowmo);

  return {
    env,
    strippedEnvKeys: stripped.sort(compareCodePoint),
  };
};

const splitCsv = (value) =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

const requireValue = (args, index, flag, { allowNegativeNumber = false } = {}) => {
  const next = args[index + 1];
  if (next === undefined || (next.startsWith("-") && !(allowNegativeNumber && /^-\d/.test(next)))) {
    throw new Error(`Flag ${flag} requires a value.`);
  }
  return next;
};

/** Parses CLI arguments into structured options. */
export const parseArgs = (argv) => {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const parsed = {
    specs: [],
    projects: [],
    grep: null,
    list: false,
    dryRun: false,
    json: false,
    prebuilt: false,
    headed: false,
    slowmo: 0,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg === "--list") {
      parsed.list = true;
    } else if (arg === "--dry-run") {
      parsed.dryRun = true;
    } else if (arg === "--json") {
      parsed.json = true;
    } else if (arg === "--prebuilt") {
      parsed.prebuilt = true;
    } else if (arg === "--headed") {
      parsed.headed = true;
    } else if (arg === "--spec" || arg === "-s") {
      const items = splitCsv(requireValue(args, i, arg));
      if (items.length === 0) throw new Error(`Flag ${arg} requires a non-empty value.`);
      parsed.specs.push(...items);
      i++;
    } else if (arg.startsWith("--spec=")) {
      const items = splitCsv(arg.slice("--spec=".length));
      if (items.length === 0) throw new Error("Flag --spec requires a non-empty value.");
      parsed.specs.push(...items);
    } else if (arg === "--project" || arg === "-p") {
      const items = splitCsv(requireValue(args, i, arg));
      if (items.length === 0) throw new Error(`Flag ${arg} requires a non-empty value.`);
      parsed.projects.push(...items);
      i++;
    } else if (arg.startsWith("--project=")) {
      const items = splitCsv(arg.slice("--project=".length));
      if (items.length === 0) throw new Error("Flag --project requires a non-empty value.");
      parsed.projects.push(...items);
    } else if (arg === "--grep" || arg === "-g") {
      parsed.grep = requireValue(args, i, arg);
      i++;
    } else if (arg.startsWith("--grep=")) {
      const value = arg.slice("--grep=".length);
      if (value === "") throw new Error("Flag --grep requires a non-empty pattern.");
      parsed.grep = value;
    } else if (arg === "--slowmo") {
      const raw = requireValue(args, i, arg, { allowNegativeNumber: true });
      const ms = Number(raw);
      if (!Number.isInteger(ms) || ms < 0) {
        throw new Error(
          `--slowmo must be a non-negative integer (ms), got ${JSON.stringify(raw)}.`,
        );
      }
      parsed.slowmo = ms;
      i++;
    } else if (arg.startsWith("--slowmo=")) {
      const raw = arg.slice("--slowmo=".length);
      const ms = Number(raw);
      if (!Number.isInteger(ms) || ms < 0) {
        throw new Error(
          `--slowmo must be a non-negative integer (ms), got ${JSON.stringify(raw)}.`,
        );
      }
      parsed.slowmo = ms;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown flag "${arg}". Run with --help for usage.`);
    } else {
      parsed.specs.push(...splitCsv(arg));
    }
  }

  return parsed;
};

/** Builds the deterministic Playwright argument list (`playwright test ...`). */
export const buildPlaywrightArgs = ({ projects, specs, grep, headed }) => {
  const args = ["exec", "playwright", "test"];
  for (const project of projects) args.push(`--project=${project}`);
  if (grep) args.push("--grep", grep);
  if (headed) args.push("--headed");
  for (const spec of specs) args.push(spec);
  return args;
};

/** Builds the full validated execution plan for a targeted run. */
export const createTargetPlan = (argv, { repoRoot, env = process.env, tmpDir = tmpdir() }) => {
  const options = parseArgs(argv);
  const rules = readPlaywrightRules(repoRoot);
  const availableSpecs = listSpecFiles(repoRoot);
  const isolation = inspectIsolation({ repoRoot, tmpDir });

  if (options.help) return { mode: "help", options, isolation };

  if (options.list) {
    const runnable = availableSpecs
      .filter((name) => !rules.ignored.has(name))
      .map((name) => ({
        spec: `tests/${name}`,
        shortName: name.replace(/\.spec\.ts$/, ""),
        projects: allowedProjectsForSpec(name, rules),
      }));
    const ignored = availableSpecs
      .filter((name) => rules.ignored.has(name))
      .map((name) => `tests/${name}`);
    return {
      mode: "list",
      options,
      isolation,
      projects: [...PROJECTS],
      runnable,
      ignored,
    };
  }

  if (options.specs.length === 0 && !options.grep) {
    throw new Error(
      "Specify at least one --spec <name> (or --grep <pattern>) for a targeted run. Use --list to inspect specs, or `pnpm --dir apps/bloodtower e2e` for the full suite.",
    );
  }

  const specs = resolveSpecs(options.specs, { repoRoot, rules, availableSpecs });
  const projects = resolveProjects(options.projects, specs, rules);
  const playwrightArgs = buildPlaywrightArgs({
    projects,
    specs,
    grep: options.grep,
    headed: options.headed,
  });
  const { env: targetEnv, strippedEnvKeys } = buildTargetEnv(env, {
    prebuilt: options.prebuilt,
    slowmo: options.slowmo,
  });

  return {
    mode: options.dryRun ? "dry-run" : "run",
    options,
    isolation,
    specs,
    projects,
    cwd: join(repoRoot, E2E_REL_DIR),
    command: "pnpm",
    args: playwrightArgs,
    strippedEnvKeys,
    env: targetEnv,
  };
};

export const USAGE = `Usage: pnpm --dir apps/bloodtower e2e:target [options] [spec ...]

Deterministic targeted Playwright runs with isolated worktree ports and mock tower state (MOCK=1).

Options:
  -s, --spec <name>      Spec short name, filename, or path (repeatable or comma-separated)
  -p, --project <name>   Project: phone, ipad, desktop, webkit (repeatable or comma-separated)
  -g, --grep <pattern>   Filter tests by title or tag pattern
      --list             List runnable specs, allowed projects, ignored specs, and isolation info
      --dry-run          Print isolation info and exact Playwright command without running it
      --json             Emit structured JSON (with --list or --dry-run)
      --prebuilt         Set E2E_PREBUILT=1 to reuse apps/bloodtower/src/web/out
      --headed           Run browsers in headed mode
      --slowmo <ms>      Set E2E_SLOWMO=<ms> between browser actions
  -h, --help             Show this help

Examples:
  pnpm --dir apps/bloodtower e2e:target --spec board-tower-flare --project desktop
  pnpm --dir apps/bloodtower e2e:target --spec smoke --project ipad
  pnpm --dir apps/bloodtower e2e:target --spec smoke --project phone,ipad --dry-run`;

const formatIsolationLines = (isolation, strippedEnvKeys = []) => {
  const wtDetail = isolation.wtFile
    ? `${isolation.wtFile}${isolation.wtKind || isolation.wtOffset !== null ? ` (kind=${isolation.wtKind ?? "wt"}, offset=${isolation.wtOffset ?? "?"})` : ""}`
    : "none (main checkout defaults)";
  const lines = [
    "e2e:target isolation:",
    `  worktree:  ${wtDetail}`,
    `  e2e port:  ${isolation.e2ePort} (${isolation.baseURL})`,
    `  dataDir:   ${isolation.dataDir}`,
    `  packsDir:  ${isolation.packsDir}`,
    "  tower:     mock only (MOCK=1, real tower disabled)",
  ];
  if (strippedEnvKeys.length > 0) {
    lines.push(`  stripped:  ${strippedEnvKeys.join(", ")}`);
  }
  return lines;
};

const toPublicPlan = (plan) => ({
  mode: plan.mode,
  isolation: plan.isolation,
  projects: plan.projects,
  specs: plan.specs,
  grep: plan.options.grep,
  prebuilt: plan.options.prebuilt,
  headed: plan.options.headed,
  slowmo: plan.options.slowmo,
  strippedEnvKeys: plan.strippedEnvKeys,
  cwd: plan.cwd,
  command: plan.command,
  args: plan.args,
});

export const run = (
  argv,
  {
    repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    env = process.env,
    tmpDir = tmpdir(),
    log = console.log,
    error = console.error,
    exec = spawnSync,
  } = {},
) => {
  let plan;
  try {
    plan = createTargetPlan(argv, { repoRoot, env, tmpDir });
  } catch (caught) {
    error(`e2e:target: ${caught instanceof Error ? caught.message : String(caught)}`);
    return 1;
  }

  if (plan.mode === "help") {
    log(USAGE);
    return 0;
  }

  if (plan.mode === "list") {
    if (plan.options.json) {
      log(
        JSON.stringify(
          {
            isolation: plan.isolation,
            projects: plan.projects,
            runnable: plan.runnable,
            ignored: plan.ignored,
          },
          null,
          2,
        ),
      );
      return 0;
    }
    for (const line of formatIsolationLines(plan.isolation)) log(line);
    log("");
    log(`Runnable specs (${plan.runnable.length}):`);
    for (const item of plan.runnable) {
      log(`  ${item.shortName}  [${item.projects.join(", ")}]`);
    }
    log("");
    log(`Ignored specs (${plan.ignored.length}):`);
    for (const item of plan.ignored) log(`  ${item}`);
    return 0;
  }

  if (plan.mode === "dry-run") {
    if (plan.options.json) {
      log(JSON.stringify(toPublicPlan(plan), null, 2));
      return 0;
    }
    for (const line of formatIsolationLines(plan.isolation, plan.strippedEnvKeys)) log(line);
    log(`  projects:  ${plan.projects.join(", ")}`);
    log(`  specs:     ${plan.specs.length > 0 ? plan.specs.join(", ") : "(filtered by --grep)"}`);
    if (plan.options.grep) log(`  grep:      ${plan.options.grep}`);
    if (plan.options.prebuilt) log("  prebuilt:  true (E2E_PREBUILT=1)");
    if (plan.options.slowmo > 0) log(`  slowmo:    ${plan.options.slowmo}ms`);
    log(`  command:   ${plan.command} ${plan.args.join(" ")}`);
    log(`  cwd:       ${plan.cwd}`);
    return 0;
  }

  for (const line of formatIsolationLines(plan.isolation, plan.strippedEnvKeys)) log(line);
  log(`  projects:  ${plan.projects.join(", ")}`);
  log(`  specs:     ${plan.specs.length > 0 ? plan.specs.join(", ") : "(filtered by --grep)"}`);
  if (plan.options.grep) log(`  grep:      ${plan.options.grep}`);
  log(`  command:   ${plan.command} ${plan.args.join(" ")}`);
  log("");

  const result = exec(plan.command, plan.args, {
    cwd: plan.cwd,
    env: plan.env,
    stdio: "inherit",
  });
  if (result.error) {
    error(`e2e:target: failed to launch ${plan.command}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(run(process.argv.slice(2)));
}
