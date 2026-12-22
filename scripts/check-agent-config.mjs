// Repo check for the agent instruction files (issue #979).
//
// Fails on: a repo path or link in the instruction docs that does not exist, a #anchor
// no heading matches, a dangling symlink under .claude/ or .agents/, a SKILL.md over the
// Antigravity caps, a tracked packs/*/assets/index.json (R2), a Forgekit-managed file
// that differs from .forgekit/manifest.json (#1062), and a hook config (Claude, Codex,
// Antigravity) that no longer wires every guard (#1070, #1073).
//
// Link rules (so commands and placeholders are not flagged):
//   - Only markdown links `[text](target)` and inline-code spans that are a bare repo
//     path starting with a known top-level folder (TOP_FOLDERS) are checked.
//   - Fenced code blocks are skipped. Links inside inline code are not links.
//   - URLs (any `scheme:`), `mailto:` and `//host` links are skipped.
//   - A code span with a space, `<`, `>`, `*`, `{`, `$` or `...` is a command or a
//     placeholder, not a path. A trailing `:12` or `:12-20` line suffix is dropped.
//   - `#anchor` (alone or after a path to a .md file) must match a heading's GitHub slug.
// Archived plans, specs and cards are not in the scanned list.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_PROVIDERS, PROVIDER_ENV_VARS } from "./agent-session.mjs";

export const MAX_SKILL_BYTES = 24_000;
export const MAX_SKILL_LINES = 800;

export const VALID_TOOL_CLASSES = Object.freeze(["read", "write", "shell"]);

export const REQUIRED_GUARD_CLASSES = Object.freeze({
  "protect-env": Object.freeze(["read", "write", "shell"]),
  "worktree-guard": Object.freeze(["write", "shell"]),
  "no-main-commit": Object.freeze(["shell"]),
  "protect-intent": Object.freeze(["write", "shell"]),
  "pin-guard": Object.freeze(["write", "shell"]),
  "test-lock": Object.freeze(["write", "shell"]),
  "pr-body-guard": Object.freeze(["shell"]),
  "no-agent-merge": Object.freeze(["shell"]),
});

export const REQUIRED_GUARDS = Object.freeze(Object.keys(REQUIRED_GUARD_CLASSES));

const CLAUDE_TOOL_CLASSES = Object.freeze({
  read: ["Read"],
  write: ["Edit", "Write", "MultiEdit", "NotebookEdit"],
  shell: ["Bash"],
});

const ANTIGRAVITY_TOOL_CLASSES = Object.freeze({
  read: ["read_file", "view_file"],
  write: [
    "write_file",
    "edit_file",
    "write_to_file",
    "replace_file_content",
    "multi_replace_file_content",
  ],
  shell: ["run_command"],
});

const TOP_FOLDERS = ["apps", "packages", "packs", "design", "docs", "scripts", "assets"];
const DOT_FOLDERS = [".agents", ".claude", ".github"];
const DOC_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "README.md",
  "REVIEW.md",
  "docs/sdlc.md",
  "docs/review-a.md",
];
const PATH_START = new RegExp(
  `^(?:${[...TOP_FOLDERS, ...DOT_FOLDERS.map((d) => d.replace(".", "\\."))].join("|")})/`,
);

/** GitHub's heading slug: lowercase, drop punctuation, spaces to hyphens. */
export const githubSlug = (heading) =>
  heading
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

/** Text with fenced code blocks removed (lines kept out, not blanked). */
const withoutFences = (text) => {
  const kept = [];
  let fence = null;
  for (const line of text.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null;
      continue;
    }
    if (mark) {
      fence = mark[1];
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
};

const headingSlugs = (text) => {
  const seen = new Map();
  const slugs = new Set();
  for (const line of withoutFences(text).split("\n")) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const base = githubSlug(match[1]);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
};

const isPathSpan = (span) => PATH_START.test(span) && !/[\s<>*{}$]|\.\.\./.test(span);

const referencesIn = (text) => {
  const prose = withoutFences(text);
  const spans = [];
  const noCode = prose.replace(/(`+)([^\n]*?[^`\n])\1(?!`)/g, (_all, _ticks, body) => {
    spans.push(body.trim());
    return " ";
  });
  const links = [...noCode.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) =>
    m[1].replace(/^<|>$/g, ""),
  );
  const paths = spans.filter(isPathSpan).map((span) => span.replace(/:\d+(?:-\d+)?$/, ""));
  return { links, paths };
};

const isExternal = (target) => /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//");

const checkDoc = (root, rel, problems) => {
  const text = readFileSync(join(root, rel), "utf8");
  const { links, paths } = referencesIn(text);
  const fileDir = dirname(join(root, rel));
  const slugCache = new Map([[join(root, rel), headingSlugs(text)]]);
  const slugsOf = (file) => {
    if (!slugCache.has(file)) slugCache.set(file, headingSlugs(readFileSync(file, "utf8")));
    return slugCache.get(file);
  };

  for (const target of links) {
    if (isExternal(target)) continue;
    const [pathPart, anchor] = target.split("#");
    const file =
      pathPart === ""
        ? join(root, rel)
        : resolve(pathPart.startsWith("/") ? root : fileDir, pathPart.replace(/^\//, ""));
    if (pathPart !== "" && !existsSync(file)) {
      problems.push(`${rel}: link to ${target} (missing path ${pathPart})`);
      continue;
    }
    if (anchor && (pathPart === "" || file.endsWith(".md"))) {
      if (!lstatSync(file).isFile()) continue;
      if (!slugsOf(file).has(anchor.toLowerCase())) {
        problems.push(`${rel}: link to ${target} (no heading matches #${anchor})`);
      }
    }
  }

  for (const path of paths) {
    const [pathPart] = path.split("#");
    if (!existsSync(join(root, pathPart))) problems.push(`${rel}: path ${path} does not exist`);
  }
};

const walk = (dir, visit) => {
  if (!lstatSync(dir, { throwIfNoEntry: false })) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    visit(full, entry);
    if (entry.isDirectory()) walk(full, visit);
  }
};

const cleanGitEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_") || key === "BLOODTOWER_HOME") delete env[key];
  }
  return env;
};

/**
 * The Codex readiness gap for reading `.env` files through the shell. It stays open after hook trust
 * is verified, so `--unattended codex` never reports ready while it is (#1073).
 */
export const CODEX_ENV_READ_GAP = "codex-env-read-unguarded";

/**
 * Problems on main when this check landed (#979) that sit outside its Touches, so they
 * are listed here instead of loosening a rule. Each is an exact match; one that no longer
 * matches anything fails as "stale", so fixing the file means deleting its line here.
 * Cleanup is reported under Follow-ups on the #979 PR.
 */
export const KNOWN_EXCEPTIONS = [
  // Relative to a pack folder (packs/<id>/assets/index.json), not to the repo root.
  {
    pattern: /^docs\/sdlc\.md: path assets\/index\.json does not exist$/,
    why: "pack-relative path",
  },
  // README names the folders #943 archived, on purpose.
  { pattern: /^README\.md: path apps\/tower-poc does not exist$/, why: "named as archived (#943)" },
  {
    pattern: /^README\.md: path apps\/burgomaster-funeral-poc does not exist$/,
    why: "named as archived (#943)",
  },
  // docs/sdlc.md still names files that are gone; needs a docs fix outside #979's Touches.
  {
    pattern: /^docs\/sdlc\.md: path \.agents\/hooks\/format\.sh does not exist$/,
    why: "stale reference in docs/sdlc.md",
  },
  {
    pattern: /^docs\/sdlc\.md: path assets\/stories\/ does not exist$/,
    why: "stale reference in docs/sdlc.md",
  },
];

const LOCAL_START = Buffer.from("<!-- forgekit:local:start -->");
const LOCAL_END = Buffer.from("<!-- forgekit:local:end -->");
const FORGEKIT_SHARED = new Set(["AGENTS.md", "CLAUDE.md"]);

/**
 * A managed file's hash as Forgekit's manifest records it (forgekit scripts/manifest/install.py,
 * `digest`): AGENTS.md and CLAUDE.md drop the lines inside their local block, markers kept.
 * Returns null when a shared file has no well-formed local block.
 */
export const forgekitDigest = (rel, data) => {
  let bytes = data;
  if (FORGEKIT_SHARED.has(rel)) {
    const start = data.indexOf(LOCAL_START);
    const end = data.indexOf(LOCAL_END, Math.max(start, 0));
    const startEol = start < 0 ? -1 : data.indexOf(0x0a, start);
    const endBol = end < 0 ? -1 : data.lastIndexOf(0x0a, end);
    if (start < 0 || end <= start || startEol < 0 || startEol > endBol) return null;
    bytes = Buffer.concat([data.subarray(0, startEol + 1), data.subarray(endBol + 1)]);
  }
  return createHash("sha256").update(bytes).digest("hex");
};

/**
 * Forgekit-managed files must match .forgekit/manifest.json, so a local edit fails here instead
 * of landing and being refused (or lost) at the next upgrade. Managed content changes only
 * through a Forgekit release; Bloodtower's own rules go in the local blocks.
 */
const checkForgekitManifest = (root, problems) => {
  const meta = join(root, ".forgekit");
  if (!existsSync(meta) && !existsSync(join(root, "forgekit.yml"))) return;
  const say = (message) => problems.push(`forgekit: ${message}`);
  const manifestFile = join(meta, "manifest.json");
  if (!existsSync(manifestFile)) {
    say(".forgekit/manifest.json is missing; install Forgekit with its sync.sh");
    return;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  } catch (error) {
    say(`.forgekit/manifest.json is not JSON (${error instanceof Error ? error.message : error})`);
    return;
  }
  const hashes = manifest?.sha256;
  const links = manifest?.links;
  if (
    typeof hashes !== "object" ||
    hashes === null ||
    typeof links !== "object" ||
    links === null
  ) {
    say(".forgekit/manifest.json has no sha256 or links map");
    return;
  }
  const drift = (path) =>
    say(`managed drift at ${path}; managed files change only through a Forgekit release`);
  const safe = (path) => !path.startsWith("/") && !path.split("/").includes("..");
  for (const [path, expected] of Object.entries(hashes)) {
    if (!safe(path)) {
      say(`manifest path ${path} leaves the repo`);
      continue;
    }
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      say(`managed file ${path} is missing or not a regular file`);
      continue;
    }
    if (forgekitDigest(path, readFileSync(join(root, path))) !== expected) drift(path);
  }
  // A file added inside a managed skill is drift too, as Forgekit's own verify reports it.
  const managedSkills = new Set(
    Object.keys(hashes)
      .map((path) => /^\.agents\/skills\/([^/]+)\//.exec(path)?.[1])
      .filter((name) => name && name !== ".."),
  );
  for (const name of managedSkills) {
    walk(join(root, ".agents/skills", name), (full, entry) => {
      const rel = relative(root, full).split(sep).join("/");
      if (!entry.isDirectory() && !(rel in hashes)) drift(rel);
    });
  }
  for (const [path, target] of Object.entries(links)) {
    const stat = safe(path) && lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isSymbolicLink() || readlinkSync(join(root, path)) !== target) drift(path);
  }
  const pin = existsSync(join(meta, "VERSION"))
    ? readFileSync(join(meta, "VERSION"), "utf8").trim()
    : null;
  if (pin !== manifest.version) {
    say(`.forgekit/VERSION (${pin}) does not match the manifest (${manifest.version})`);
  }
  const policy = existsSync(join(root, "forgekit.yml"))
    ? readFileSync(join(root, "forgekit.yml"), "utf8")
    : "";
  const pinned =
    /^release:[ \t]*\n(?:(?:[ \t]+.*|[ \t]*)\n)*?[ \t]+version:[ \t]*["']?([^"'\s#]+)/m.exec(
      policy,
    )?.[1];
  if (pinned !== manifest.version) {
    say(
      `forgekit.yml release.version (${pinned}) does not match the manifest (${manifest.version})`,
    );
  }
};

/** Runs every check against the repo at `root`. Returns { ok, problems }. */
export const checkAgentConfig = (root, { exceptions = KNOWN_EXCEPTIONS } = {}) => {
  const problems = [];
  const found = problems;
  const posix = (path) => relative(root, path).split(sep).join("/");

  const skillsDir = join(root, ".agents/skills");
  const skillFiles = existsSync(skillsDir)
    ? readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => `.agents/skills/${e.name}/SKILL.md`)
    : [];
  const skills = [];
  for (const rel of skillFiles) {
    if (existsSync(join(root, rel))) skills.push(rel);
    else problems.push(`${rel}: missing (a skill folder needs a SKILL.md)`);
  }

  for (const rel of [...DOC_FILES, ...skills]) {
    if (!existsSync(join(root, rel))) {
      if (DOC_FILES.includes(rel)) problems.push(`${rel}: listed instruction file is missing`);
      continue;
    }
    checkDoc(root, rel, problems);
  }

  for (const top of [".claude", ".agents"]) {
    walk(join(root, top), (full, entry) => {
      if (entry.isSymbolicLink() && !existsSync(full)) {
        problems.push(`${posix(full)}: dangling symlink`);
      }
    });
  }

  for (const rel of skills) {
    const text = readFileSync(join(root, rel), "utf8");
    const bytes = Buffer.byteLength(text);
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    if (bytes > MAX_SKILL_BYTES) problems.push(`${rel}: ${bytes} bytes, over ${MAX_SKILL_BYTES}`);
    if (lines > MAX_SKILL_LINES) problems.push(`${rel}: ${lines} lines, over ${MAX_SKILL_LINES}`);
  }

  const listed = spawnSync("git", ["ls-files", "-z", "--", "packs"], {
    cwd: root,
    env: cleanGitEnv(),
    encoding: "utf8",
  });
  if (listed.status !== 0) {
    problems.push(`git ls-files failed: ${(listed.stderr || listed.error?.message || "").trim()}`);
  } else {
    for (const file of listed.stdout.split("\0")) {
      if (/^packs\/(?:.+\/)?assets\/index\.json$/.test(file)) {
        problems.push(`${file}: tracked, but packs/**/assets/index.json is never committed (R2)`);
      }
    }
  }

  // .gitignore must not name an apps/<x>/ folder that is gone (wildcard names are fine).
  const ignoreFile = join(root, ".gitignore");
  if (existsSync(ignoreFile)) {
    for (const line of readFileSync(ignoreFile, "utf8").split("\n")) {
      const named = /^\/?apps\/([^/*?[\]\s]+)\//.exec(line.trim());
      if (named && !existsSync(join(root, "apps", named[1]))) {
        problems.push(`.gitignore: names apps/${named[1]}/, which does not exist`);
      }
    }
  }

  checkForgekitManifest(root, problems);

  // When hook infrastructure is present in `root`, verify its configured wiring stays intact.
  if (existsSync(join(root, ".agents/hooks/guards.json"))) {
    const audit = auditSafeguards(root);
    for (const gap of audit.sharedGaps) {
      problems.push(`safeguards (${gap.code}): ${gap.message}`);
    }
    if (existsSync(join(root, ".claude/settings.json"))) {
      for (const gap of audit.providers.claude.gaps) {
        problems.push(`claude safeguards (${gap.code}): ${gap.message}`);
      }
    }
    if (existsSync(join(root, ".codex/hooks.json"))) {
      // Hook trust is recorded per machine by Codex, not in the repo: bin/check-codex in Foundry and
      // docs/codex-readiness.md cover it. The shell .env read gap is known and has no repo fix yet.
      // Everything else must hold in every checkout.
      for (const gap of audit.providers.codex.gaps) {
        if (gap.code === "codex-hook-trust-unverified" || gap.code === CODEX_ENV_READ_GAP) continue;
        problems.push(`codex safeguards (${gap.code}): ${gap.message}`);
      }
    }
    if (existsSync(join(root, ".agents/hooks.json"))) {
      for (const gap of audit.providers.antigravity.gaps) {
        if (gap.code === "interactive-only-policy") continue;
        problems.push(`antigravity safeguards (${gap.code}): ${gap.message}`);
      }
    }
    if (existsSync(join(root, ".cursor/hooks.json"))) {
      for (const gap of audit.providers.cursor.gaps) {
        problems.push(`cursor safeguards (${gap.code}): ${gap.message}`);
      }
    }
  }

  // AGENTS.md must stay under Antigravity's 24,000-byte preload cap so nothing is silently cut off.
  const agentsMd = join(root, "AGENTS.md");
  if (existsSync(agentsMd)) {
    const bytes = statSync(agentsMd).size;
    if (bytes > MAX_SKILL_BYTES) {
      problems.push(
        `AGENTS.md: ${bytes} bytes exceeds Antigravity's ${MAX_SKILL_BYTES}-byte preload limit`,
      );
    }
  }

  const reported = found.filter((p) => !exceptions.some((e) => e.pattern.test(p)));
  for (const e of exceptions) {
    if (!found.some((p) => e.pattern.test(p))) {
      reported.push(`stale exception (${e.why}): ${e.pattern} matches nothing; delete it`);
    }
  }
  return { ok: reported.length === 0, problems: reported };
};

const readJsonSafe = (file) => {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

const matcherCoversTool = (matcher, tool) => {
  if (typeof matcher !== "string" || !matcher) return false;
  if (matcher.split("|").includes(tool)) return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test(tool);
  } catch {
    return false;
  }
};

const hooksForTool = (entries, tool) => {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => matcherCoversTool(entry?.matcher, tool))
    .flatMap((entry) => (Array.isArray(entry?.hooks) ? entry.hooks : []))
    .filter((hook) => typeof hook?.command === "string");
};

/** How a Codex hook command finds the repo: the start every one of them must have, as a pattern. */
const CODEX_FIND_REPO = String.raw`d="\$\(git rev-parse --show-toplevel 2>/dev/null \|\| pwd\)";`;

/**
 * The `class:tool` pairs no hook wires to run-guards.mjs. `requireClaudeFlag` needs `--claude`.
 * `codex` needs Codex's whole shape (#1073): the session marked with a `CODEX_THREAD_ID` default (so
 * no-agent-merge applies), `--claude` (without it the runner prints JSON and always exits 0), `|| exit 2`
 * (so a runner that can't start still blocks) and a positive `timeout`. The command is matched whole,
 * from its first character, so nothing can run before the guards (`exit 0; CODEX_THREAD_ID=…`).
 */
const checkToolClassHooks = (
  entries,
  classMap,
  { requireClaudeFlag = false, codex = false } = {},
) => {
  const missing = [];
  for (const [toolClass, tools] of Object.entries(classMap)) {
    const expected = new RegExp(
      codex
        ? `^${CODEX_FIND_REPO}\\s*CODEX_THREAD_ID="\\$\\{CODEX_THREAD_ID:-[\\w.-]+\\}"\\s+node\\s+"\\$d/\\.agents/hooks/run-guards\\.mjs"\\s+${toolClass}\\s+--claude\\s*\\|\\|\\s*exit\\s+2\\s*$`
        : requireClaudeFlag
          ? `run-guards\\.mjs["']?\\s+${toolClass}\\s+--claude(?:\\s*\\|\\|\\s*exit\\s+[1-9]\\d*)?\\s*$`
          : `run-guards\\.mjs["']?\\s+${toolClass}(?:\\s+--claude)?(?:\\s*\\|\\|\\s*exit\\s+[1-9]\\d*)?\\s*$`,
    );
    const wired = (hook) =>
      !/[\r\n]/.test(hook.command) &&
      expected.test(hook.command) &&
      (!codex || (Number.isFinite(hook.timeout) && hook.timeout > 0));
    for (const tool of tools) {
      if (!hooksForTool(entries, tool).some(wired)) missing.push(`${toolClass}:${tool}`);
    }
  }
  return missing;
};

/** Strips YAML comments (`#...` at start-of-line or preceded by whitespace outside quotes). */
const stripYamlComment = (line) => {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") {
        if (line[i + 1] === "'") i += 1;
        else quote = null;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
};

const unquoteYamlScalar = (raw) => {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
};

/**
 * Extracts active, unconditional `commands` entries from `<hookName>.commands` in `lefthook.yml`.
 * Ignores commented lines, inline comments, and any hook or command restricted by `skip`, `only`,
 * `glob`, `exclude`, `file_types`, `files`, `root`, or excluded `tags`.
 */
const lefthookActiveCommands = (text, hookName) => {
  const lines = text.split(/\r?\n/);
  let inHook = false;
  let hookRestricted = false;
  let hookHasExcludeTags = false;
  let hookPropIndent = null;
  let commandsIndent = null;
  let cmdNameIndent = null;
  let propIndent = null;
  const commands = [];
  let current = null;

  for (const rawLine of lines) {
    const uncommented = stripYamlComment(rawLine).replace(/[ \t]+$/, "");
    if (!uncommented.trim()) continue;
    const indent = uncommented.length - uncommented.trimStart().length;
    const content = uncommented.trimStart();

    if (indent === 0) {
      if (inHook) break;
      if (content === `${hookName}:`) {
        inHook = true;
      }
      continue;
    }

    if (!inHook) continue;

    if (commandsIndent !== null && indent <= commandsIndent) {
      commandsIndent = null;
      cmdNameIndent = null;
      propIndent = null;
      current = null;
    }

    if (commandsIndent === null) {
      if (hookPropIndent === null) hookPropIndent = indent;
      if (indent !== hookPropIndent) continue;

      const skipMatch = /^skip:\s*(.*)$/.exec(content);
      if (skipMatch) {
        const val = unquoteYamlScalar(skipMatch[1]).toLowerCase();
        if (val !== "false" && val !== "[]") hookRestricted = true;
        continue;
      }
      const onlyMatch = /^only:\s*(.*)$/.exec(content);
      if (onlyMatch) {
        if (unquoteYamlScalar(onlyMatch[1]).toLowerCase() !== "true") hookRestricted = true;
        continue;
      }
      const excludeMatch = /^exclude:\s*(.*)$/.exec(content);
      if (excludeMatch) {
        if (unquoteYamlScalar(excludeMatch[1]) !== "[]") hookRestricted = true;
        continue;
      }
      const excludeTagsMatch = /^exclude_tags:\s*(.*)$/.exec(content);
      if (excludeTagsMatch) {
        if (unquoteYamlScalar(excludeTagsMatch[1]) !== "[]") hookHasExcludeTags = true;
        continue;
      }
      if (content === "commands:") {
        commandsIndent = indent;
      }
      continue;
    }

    if (cmdNameIndent === null || indent === cmdNameIndent) {
      if (content.endsWith(":")) {
        cmdNameIndent = indent;
        propIndent = null;
        current = {
          name: content.slice(0, -1).trim(),
          run: null,
          useStdin: false,
          restricted: false,
          hasTags: false,
        };
        commands.push(current);
      }
      continue;
    }

    if (indent < cmdNameIndent) {
      cmdNameIndent = null;
      propIndent = null;
      current = null;
      continue;
    }

    if (!current) continue;
    if (propIndent === null) propIndent = indent;
    if (indent !== propIndent) continue;

    const runMatch = /^run:\s*(.+)$/.exec(content);
    if (runMatch) {
      current.run = unquoteYamlScalar(runMatch[1]);
      continue;
    }
    const stdinMatch = /^use_stdin:\s*(.*)$/.exec(content);
    if (stdinMatch) {
      current.useStdin = unquoteYamlScalar(stdinMatch[1]).toLowerCase() === "true";
      continue;
    }
    const skipMatch = /^skip:\s*(.*)$/.exec(content);
    if (skipMatch) {
      const val = unquoteYamlScalar(skipMatch[1]).toLowerCase();
      if (val !== "false" && val !== "[]") current.restricted = true;
      continue;
    }
    const onlyMatch = /^only:\s*(.*)$/.exec(content);
    if (onlyMatch) {
      if (unquoteYamlScalar(onlyMatch[1]).toLowerCase() !== "true") current.restricted = true;
      continue;
    }
    const filterMatch = /^(?:glob|exclude|file_types):\s*(.*)$/.exec(content);
    if (filterMatch) {
      if (unquoteYamlScalar(filterMatch[1]) !== "[]") current.restricted = true;
      continue;
    }
    if (/^files:\s*/.test(content)) {
      current.restricted = true;
      continue;
    }
    const rootMatch = /^root:\s*(.*)$/.exec(content);
    if (rootMatch) {
      const val = unquoteYamlScalar(rootMatch[1]);
      if (val !== "." && val !== "./") current.restricted = true;
      continue;
    }
    const tagsMatch = /^tags:\s*(.*)$/.exec(content);
    if (tagsMatch && unquoteYamlScalar(tagsMatch[1]) !== "[]") {
      current.hasTags = true;
    }
  }

  if (hookRestricted) return [];
  return commands.filter(
    (cmd) => !cmd.restricted && !(hookHasExcludeTags && cmd.hasTags) && typeof cmd.run === "string",
  );
};

const runsNodeScript = (commands, scriptPath, { requireStdin = false } = {}) => {
  const escaped = scriptPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^node\\s+(?:"${escaped}"|'${escaped}'|${escaped})$`);
  return commands.some(
    (command) =>
      (!requireStdin || command.useStdin) &&
      !/[\r\n]/.test(command.run) &&
      pattern.test(command.run.trim()),
  );
};

const REGEX_PRECEDERS = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
]);

/**
 * Strips JS comments (`//` and block comments), skips regex literals, and blanks out string
 * literals other than the exact `"apply_patch"` token so comments and prose strings cannot
 * satisfy adapter checks.
 */
const normalizeJsForAdapterCheck = (source) => {
  let out = "";
  let i = 0;
  let lastSig = "";
  const templateBraceDepths = [];

  const prevWord = () => {
    const m = /([A-Za-z_$][A-Za-z0-9_$]*)\s*$/.exec(out);
    return m ? m[1] : "";
  };

  const scanTemplateChunk = (isStart) => {
    let inner = "";
    while (i < source.length) {
      const c = source[i];
      i += 1;
      if (c === "\\" && i < source.length) {
        inner += source[i];
        i += 1;
        continue;
      }
      if (c === "$" && source[i] === "{") {
        i += 1;
        out += '""';
        templateBraceDepths.push(0);
        lastSig = "{";
        return;
      }
      if (c === "`") {
        out += isStart && inner === "apply_patch" ? '"apply_patch"' : '""';
        lastSig = "`";
        return;
      }
      inner += c;
    }
    out += '""';
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      out += " ";
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      let inner = "";
      i += 1;
      while (i < source.length) {
        const c = source[i];
        i += 1;
        if (c === "\\" && i < source.length) {
          inner += source[i];
          i += 1;
          continue;
        }
        if (c === quote) break;
        inner += c;
      }
      out += inner === "apply_patch" ? '"apply_patch"' : '""';
      lastSig = quote;
      continue;
    }

    if (ch === "`") {
      i += 1;
      scanTemplateChunk(true);
      continue;
    }

    if (templateBraceDepths.length > 0) {
      if (ch === "{") {
        templateBraceDepths[templateBraceDepths.length - 1] += 1;
      } else if (ch === "}") {
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) {
          templateBraceDepths.pop();
          i += 1;
          scanTemplateChunk(false);
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] -= 1;
      }
    }

    if (
      ch === "/" &&
      (lastSig === "" ||
        REGEX_PRECEDERS.has(lastSig) ||
        ["return", "case", "throw", "in", "of", "typeof", "void", "delete"].includes(prevWord()))
    ) {
      out += "/";
      i += 1;
      let inClass = false;
      while (i < source.length && source[i] !== "\n") {
        const c = source[i];
        out += c;
        i += 1;
        if (c === "\\" && i < source.length) {
          out += source[i];
          i += 1;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
      }
      lastSig = "/";
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) lastSig = ch;
    i += 1;
  }
  return out;
};

const CODEX_PATCH_ADAPTER_PATTERNS = [
  /(?:===?|!==?)\s*"apply_patch"/,
  /"apply_patch"\s*(?:===?|!==?)/,
  /\bcase\s+"apply_patch"\s*:/,
  /(?:"apply_patch"|\bapply_patch)\s*(?::|\()/,
  /\.(?:has|includes)\s*\(\s*"apply_patch"\s*\)/,
  /\[\s*(?:(?:""|[\w$.]+)\s*,\s*)*"apply_patch"\s*(?:,\s*(?:""|[\w$.]+)\s*)*\]/,
];

const hasCodexPatchAdapter = (source) => {
  const normalized = normalizeJsForAdapterCheck(source);
  return CODEX_PATCH_ADAPTER_PATTERNS.some((pattern) => pattern.test(normalized));
};

/**
 * Inspects actual safeguard enforcement paths on disk in `root` for every supported provider
 * (Claude, Codex, Antigravity). Fails closed: missing configs, missing guard scripts, missing
 * git hooks, or unverified runtime enforcement are reported as explicit gaps and set
 * `unattendedReady: false`.
 */
export const auditSafeguards = (root, options = {}) => {
  const { codexHookTrustVerified = false } = options;
  const sharedGaps = [];
  const sharedEnforced = [];
  const addGap = (list, code, message) => list.push({ code, message });

  const guardsFile = join(root, ".agents/hooks/guards.json");
  const runGuardsFile = join(root, ".agents/hooks/run-guards.mjs");
  const runGuardsSource = existsSync(runGuardsFile) ? readFileSync(runGuardsFile, "utf8") : "";

  if (!existsSync(runGuardsFile)) {
    addGap(
      sharedGaps,
      "missing-run-guards",
      ".agents/hooks/run-guards.mjs is missing; PreToolUse guards cannot execute.",
    );
  } else {
    sharedEnforced.push("hooks:run-guards");
  }

  if (!existsSync(guardsFile)) {
    addGap(sharedGaps, "missing-guards-manifest", ".agents/hooks/guards.json is missing.");
  } else {
    const parsed = readJsonSafe(guardsFile);
    if (!parsed.ok || !parsed.value?.guards || typeof parsed.value.guards !== "object") {
      addGap(
        sharedGaps,
        "invalid-guards-manifest",
        `.agents/hooks/guards.json could not be parsed (${parsed.ok ? "missing guards object" : parsed.error}).`,
      );
    } else {
      const listed = parsed.value.guards;
      for (const [guard, requiredClasses] of Object.entries(REQUIRED_GUARD_CLASSES)) {
        const classes = listed[guard];
        if (!Array.isArray(classes) || classes.length === 0) {
          addGap(
            sharedGaps,
            `missing-guard-${guard}`,
            `.agents/hooks/guards.json does not register required guard "${guard}".`,
          );
        } else {
          const invalidClasses = classes.filter(
            (cls) => typeof cls !== "string" || !VALID_TOOL_CLASSES.includes(cls),
          );
          if (invalidClasses.length > 0) {
            addGap(
              sharedGaps,
              `invalid-guard-classes-${guard}`,
              `.agents/hooks/guards.json registers unknown tool class(es) for "${guard}": ${invalidClasses.join(", ")}.`,
            );
          }
          const missingClasses = requiredClasses.filter((cls) => !classes.includes(cls));
          if (missingClasses.length > 0) {
            addGap(
              sharedGaps,
              `incomplete-guard-classes-${guard}`,
              `.agents/hooks/guards.json does not register "${guard}" for required tool class(es): ${missingClasses.join(", ")}.`,
            );
          }
          if (!existsSync(join(root, ".agents/hooks", `${guard}.mjs`))) {
            addGap(
              sharedGaps,
              `missing-guard-script-${guard}`,
              `.agents/hooks/${guard}.mjs is missing on disk.`,
            );
          }
        }
      }
      for (const [name, classes] of Object.entries(listed)) {
        if (!REQUIRED_GUARDS.includes(name)) {
          if (
            !Array.isArray(classes) ||
            classes.some((cls) => typeof cls !== "string" || !VALID_TOOL_CLASSES.includes(cls))
          ) {
            addGap(
              sharedGaps,
              `invalid-guard-classes-${name}`,
              `.agents/hooks/guards.json has invalid tool class list for "${name}".`,
            );
          }
          if (!existsSync(join(root, ".agents/hooks", `${name}.mjs`))) {
            addGap(
              sharedGaps,
              `missing-guard-script-${name}`,
              `.agents/hooks/${name}.mjs is listed in guards.json but missing on disk.`,
            );
          }
        }
      }
      if (sharedGaps.length === 0) sharedEnforced.push("hooks:guards-manifest");
    }
  }

  // Verify centralized session recognition and git/local backstops on disk.
  const requiredBackstops = [
    ["scripts/agent-session.mjs", "session:centralized"],
    ["scripts/pre-push-guard.mjs", "git:pre-push-script"],
    [".agents/hooks/pre-commit-guard.mjs", "git:pre-commit-script"],
    ["scripts/land.mjs", "script:land"],
  ];
  for (const [rel, tag] of requiredBackstops) {
    if (!existsSync(join(root, rel))) {
      addGap(sharedGaps, `missing-${tag}`, `${rel} is missing.`);
    } else {
      sharedEnforced.push(tag);
    }
  }

  const lefthookFile = join(root, "lefthook.yml");
  if (!existsSync(lefthookFile)) {
    addGap(
      sharedGaps,
      "missing-lefthook",
      "lefthook.yml is missing; git pre-commit, commit-msg, and pre-push backstops are not wired.",
    );
  } else {
    const lefthook = readFileSync(lefthookFile, "utf8");
    const preCommitCmds = lefthookActiveCommands(lefthook, "pre-commit");
    const commitMsgCmds = lefthookActiveCommands(lefthook, "commit-msg");
    const prePushCmds = lefthookActiveCommands(lefthook, "pre-push");

    if (!runsNodeScript(preCommitCmds, "scripts/gitleaks-protect.mjs")) {
      addGap(
        sharedGaps,
        "missing-lefthook-gitleaks",
        "lefthook.yml pre-commit does not unconditionally wire scripts/gitleaks-protect.mjs.",
      );
    }
    if (!runsNodeScript(preCommitCmds, ".agents/hooks/pre-commit-guard.mjs")) {
      addGap(
        sharedGaps,
        "missing-lefthook-pre-commit-guard",
        "lefthook.yml pre-commit does not unconditionally wire .agents/hooks/pre-commit-guard.mjs.",
      );
    } else {
      sharedEnforced.push("git:pre-commit");
    }
    if (!runsNodeScript(commitMsgCmds, ".agents/hooks/pre-commit-guard.mjs")) {
      addGap(
        sharedGaps,
        "missing-lefthook-commit-msg-guard",
        "lefthook.yml commit-msg does not unconditionally wire .agents/hooks/pre-commit-guard.mjs (required because Lefthook 2.2.2 skips pre-commit commands when staged diff against HEAD is empty, and Git writes MERGE_HEAD before commit-msg on clean merges).",
      );
    } else {
      sharedEnforced.push("git:commit-msg");
    }
    if (!runsNodeScript(prePushCmds, "scripts/pre-push-guard.mjs", { requireStdin: true })) {
      addGap(
        sharedGaps,
        "missing-lefthook-pre-push-guard",
        "lefthook.yml pre-push does not unconditionally wire scripts/pre-push-guard.mjs with use_stdin: true.",
      );
    } else {
      sharedEnforced.push("git:pre-push");
    }
  }

  const providers = {};

  // 1. Claude Code (.claude/settings.json)
  {
    const enforced = [...sharedEnforced];
    const gaps = [...sharedGaps];
    const settingsFile = join(root, ".claude/settings.json");
    if (!existsSync(settingsFile)) {
      addGap(
        gaps,
        "missing-pre-tool-use-config",
        ".claude/settings.json is missing; Claude PreToolUse guards are not configured.",
      );
    } else {
      const parsed = readJsonSafe(settingsFile);
      if (!parsed.ok) {
        addGap(
          gaps,
          "invalid-pre-tool-use-config",
          `.claude/settings.json could not be parsed (${parsed.error}).`,
        );
      } else {
        const pre = parsed.value?.hooks?.PreToolUse;
        const missing = checkToolClassHooks(pre, CLAUDE_TOOL_CLASSES, { requireClaudeFlag: true });
        if (missing.length > 0) {
          addGap(
            gaps,
            "incomplete-pre-tool-use-hooks",
            `.claude/settings.json does not wire run-guards.mjs --claude for: ${missing.join(", ")}.`,
          );
        } else {
          enforced.push("pre-tool-use:read", "pre-tool-use:write", "pre-tool-use:shell");
        }
        const deny = Array.isArray(parsed.value?.permissions?.deny)
          ? parsed.value.permissions.deny
          : [];
        if (!deny.includes("Read(**/.env*)") || !deny.includes("Edit(**/.env*)")) {
          addGap(
            gaps,
            "missing-env-permission-deny",
            ".claude/settings.json permissions.deny must block Read(**/.env*) and Edit(**/.env*).",
          );
        } else {
          enforced.push("permissions:deny-env");
        }
      }
    }
    providers.claude = {
      provider: "claude",
      sessionRecognized: PROVIDER_ENV_VARS.claude.length > 0,
      sessionVars: [...PROVIDER_ENV_VARS.claude],
      interactiveOnly: false,
      enforced,
      gaps,
      unattendedReady: gaps.length === 0,
    };
  }

  // 2. Codex CLI (.codex/hooks.json)
  {
    const enforced = [...sharedEnforced];
    const gaps = [...sharedGaps];
    const codexHooksFile = join(root, ".codex/hooks.json");
    if (!existsSync(codexHooksFile)) {
      addGap(
        gaps,
        "missing-pre-tool-use-config",
        ".codex/hooks.json is missing: none of the 8 PreToolUse guards (protect-env, worktree-guard, no-main-commit, protect-intent, pin-guard, test-lock, pr-body-guard, no-agent-merge) run on Codex tool calls.",
      );
      addGap(
        gaps,
        "unblocked-merge-and-hook-bypass",
        "Without Codex PreToolUse shell hooks, gh pr merge, gh api merge/ref-write calls, and --no-verify / LEFTHOOK=0 / core.hooksPath bypasses are not blocked before execution.",
      );
      addGap(
        gaps,
        "lefthook-pre-push-empty-diff-skip",
        "Lefthook 2.2.2 skips pre-push hooks when git diff HEAD @{push} is empty (e.g. git push origin HEAD:main right after pushing a branch), leaving a gap whenever PreToolUse no-agent-merge is absent.",
      );
    } else {
      const parsed = readJsonSafe(codexHooksFile);
      if (!parsed.ok) {
        addGap(
          gaps,
          "invalid-pre-tool-use-config",
          `.codex/hooks.json could not be parsed (${parsed.error}).`,
        );
      } else {
        const pre = parsed.value?.hooks?.PreToolUse;
        const missing = checkToolClassHooks(
          pre,
          { shell: ["Bash"], write: ["apply_patch"] },
          { codex: true },
        );
        if (missing.length > 0) {
          addGap(
            gaps,
            "incomplete-pre-tool-use-hooks",
            `.codex/hooks.json does not wire run-guards.mjs (CODEX_THREAD_ID default, --claude, || exit 2, a timeout) for: ${missing.join(", ")}.`,
          );
        } else {
          enforced.push("pre-tool-use:shell", "pre-tool-use:write");
        }
        if (!hasCodexPatchAdapter(runGuardsSource)) {
          addGap(
            gaps,
            "missing-codex-patch-adapter",
            ".agents/hooks/run-guards.mjs has no adapter for Codex apply_patch payloads.",
          );
        }
        if (!codexHookTrustVerified) {
          addGap(
            gaps,
            "codex-hook-trust-unverified",
            "Codex requires persisted hook trust (.hook-trust) before project hooks execute; verify hook trust on the target machine before unattended use.",
          );
        }
      }
    }
    // Hook trust does not close this one: no guard reads shell commands for reads.
    addGap(
      gaps,
      CODEX_ENV_READ_GAP,
      "Reading a .env file through the shell (cat .env.local) is not blocked: protect-env checks shell writes only, and Codex has no separate read tool for a permissions rule to deny (docs/codex-readiness.md, Gaps; Foundry #86).",
    );
    providers.codex = {
      provider: "codex",
      sessionRecognized: PROVIDER_ENV_VARS.codex.length > 0,
      sessionVars: [...PROVIDER_ENV_VARS.codex],
      interactiveOnly: false,
      enforced,
      gaps,
      unattendedReady: gaps.length === 0,
    };
  }

  // 3. Antigravity (.agents/hooks.json)
  {
    const enforced = [...sharedEnforced];
    const gaps = [...sharedGaps];
    const agyHooksFile = join(root, ".agents/hooks.json");
    if (!existsSync(agyHooksFile)) {
      addGap(
        gaps,
        "missing-pre-tool-use-config",
        ".agents/hooks.json is missing; Antigravity PreToolUse guards are not configured.",
      );
    } else {
      const parsed = readJsonSafe(agyHooksFile);
      if (!parsed.ok) {
        addGap(
          gaps,
          "invalid-pre-tool-use-config",
          `.agents/hooks.json could not be parsed (${parsed.error}).`,
        );
      } else {
        const pre = parsed.value?.["bloodtower-guards"]?.PreToolUse;
        const missing = checkToolClassHooks(pre, ANTIGRAVITY_TOOL_CLASSES);
        if (missing.length > 0) {
          addGap(
            gaps,
            "incomplete-pre-tool-use-hooks",
            `.agents/hooks.json does not wire run-guards.mjs for: ${missing.join(", ")}.`,
          );
        } else {
          enforced.push("pre-tool-use:read", "pre-tool-use:write", "pre-tool-use:shell");
        }
      }
    }
    addGap(
      gaps,
      "interactive-only-policy",
      "Antigravity is interactive-only in Bloodtower (AGENTS.md R3; no Hammer allowlist) and must not be dispatched unattended.",
    );
    providers.antigravity = {
      provider: "antigravity",
      sessionRecognized: PROVIDER_ENV_VARS.antigravity.length > 0,
      sessionVars: [...PROVIDER_ENV_VARS.antigravity],
      interactiveOnly: true,
      enforced,
      gaps,
      unattendedReady: false,
    };
  }

  // 4. Cursor / Grok Build (.cursor/hooks.json)
  {
    const enforced = [...sharedEnforced];
    const gaps = [...sharedGaps];
    const cursorHooksFile = join(root, ".cursor/hooks.json");
    if (!existsSync(cursorHooksFile)) {
      addGap(
        gaps,
        "missing-pre-tool-use-config",
        ".cursor/hooks.json is missing; Cursor / Grok Build guards are not configured.",
      );
    } else {
      const parsed = readJsonSafe(cursorHooksFile);
      if (!parsed.ok) {
        addGap(
          gaps,
          "invalid-pre-tool-use-config",
          `.cursor/hooks.json could not be parsed (${parsed.error}).`,
        );
      } else {
        const hooks = parsed.value?.hooks ?? {};
        const hasCursorGuard = (list, toolClass, requiredTools = []) =>
          Array.isArray(list) &&
          list.some(
            (entry) =>
              typeof entry?.command === "string" &&
              entry.command.includes("run-guards.mjs") &&
              entry.command.includes(` ${toolClass} --cursor`) &&
              entry.command.includes("CURSOR_AGENT") &&
              entry.command.includes("|| exit 2") &&
              entry.failClosed === true &&
              requiredTools.every((tool) => matcherCoversTool(entry.matcher, tool)),
          );
        const missing = [];
        if (!hasCursorGuard(hooks.beforeReadFile, "read")) missing.push("beforeReadFile (read)");
        if (!hasCursorGuard(hooks.beforeShellExecution, "shell")) {
          missing.push("beforeShellExecution (shell)");
        }
        if (
          !hasCursorGuard(hooks.preToolUse, "write", [
            "Write",
            "Edit",
            "StrReplace",
            "Delete",
            "MultiEdit",
          ])
        ) {
          missing.push("preToolUse (write)");
        }
        if (missing.length > 0) {
          addGap(
            gaps,
            "incomplete-pre-tool-use-hooks",
            `.cursor/hooks.json does not wire run-guards.mjs (--cursor, CURSOR_AGENT, || exit 2, failClosed: true) for: ${missing.join(", ")}.`,
          );
        } else {
          enforced.push("pre-tool-use:read", "pre-tool-use:write", "pre-tool-use:shell");
        }
      }
    }
    providers.cursor = {
      provider: "cursor",
      sessionRecognized: PROVIDER_ENV_VARS.cursor.length > 0,
      sessionVars: [...PROVIDER_ENV_VARS.cursor],
      interactiveOnly: false,
      enforced,
      gaps,
      unattendedReady: gaps.length === 0,
    };
  }

  return { sharedEnforced, sharedGaps, providers };
};

/**
 * Checks whether `provider` has verified safeguard enforcement for unattended execution in `root`.
 * Unknown providers fail closed (`unattendedReady: false`).
 */
export const checkUnattendedReadiness = (root, provider, options = {}) => {
  const normalized = String(provider ?? "")
    .trim()
    .toLowerCase();
  if (!AGENT_PROVIDERS.includes(normalized)) {
    return {
      provider: normalized || "(empty)",
      sessionRecognized: false,
      sessionVars: [],
      interactiveOnly: false,
      enforced: [],
      gaps: [
        {
          code: "unsupported-provider",
          message: `Unknown provider "${provider}" (supported: ${AGENT_PROVIDERS.join(", ")}). Unattended use refused.`,
        },
      ],
      unattendedReady: false,
    };
  }
  return auditSafeguards(root, options).providers[normalized];
};

const formatSafeguardReport = (audit) => {
  const lines = [];
  for (const name of AGENT_PROVIDERS) {
    const info = audit.providers[name];
    const status = info.unattendedReady ? "READY" : "BLOCKED";
    lines.push(`${name}: ${status} (session vars: ${info.sessionVars.join(", ")})`);
    lines.push(`  enforced: ${info.enforced.length > 0 ? info.enforced.join(", ") : "none"}`);
    if (info.gaps.length === 0) {
      lines.push("  gaps: none");
    } else {
      for (const gap of info.gaps) lines.push(`  gap [${gap.code}]: ${gap.message}`);
    }
  }
  return lines.join("\n");
};

const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isMain()) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const unattendedIndex = args.indexOf("--unattended");

  if (unattendedIndex !== -1) {
    const provider = args[unattendedIndex + 1];
    const report = checkUnattendedReadiness(root, provider);
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else if (report.unattendedReady) {
      console.log(`${report.provider}: READY for unattended execution`);
    } else {
      console.error(`${report.provider}: BLOCKED for unattended execution`);
      for (const gap of report.gaps) console.error(`  [${gap.code}] ${gap.message}`);
    }
    process.exit(report.unattendedReady ? 0 : 1);
  }

  if (args.includes("--safeguards")) {
    const audit = auditSafeguards(root);
    console.log(asJson ? JSON.stringify(audit, null, 2) : formatSafeguardReport(audit));
    process.exit(0);
  }

  const result = checkAgentConfig(root);
  for (const problem of result.problems) console.error(problem);
  process.exit(result.ok ? 0 : 1);
}
