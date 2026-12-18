import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  auditSafeguards,
  checkAgentConfig,
  checkUnattendedReadiness,
  forgekitDigest,
  githubSlug,
  REQUIRED_GUARD_CLASSES,
  REQUIRED_GUARDS,
} from "./check-agent-config.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "check-agent-config.mjs");

/** Git must never see the commit hook's GIT_DIR or GIT_INDEX_FILE, or a fixture could write to the real repo. */
const cleanEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_") || key === "BLOODTOWER_HOME") delete env[key];
  }
  return env;
};

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: cleanEnv(), stdio: "pipe" });

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A small repo that passes the check, with `files` (path -> text) written over it. */
const fixture = (files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-config-"));
  made.push(dir);
  git(dir, "init", "-q");
  const base = {
    "AGENTS.md": "# Agents\n\n## Rules\n\nSee [docs](docs/sdlc.md#process) and [rules](#rules).\n",
    "CLAUDE.md": "# Claude\n",
    "GEMINI.md": "# Gemini\n",
    "README.md": "# Readme\n",
    "REVIEW.md": "# Review\n",
    "docs/review-a.md": "# Review A\n",
    ".gitignore":
      "node_modules/\napps/*/assets/inbox/\napps/real/data/\npacks/**/assets/index.json\n",
    "apps/real/README.md": "# Real\n",
    "docs/sdlc.md": "# SDLC\n\n## Process\n\nText.\n",
    ".agents/skills/demo/SKILL.md": "# Demo\n\nSee `docs/sdlc.md`.\n",
  };
  for (const [path, text] of Object.entries({ ...base, ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

/** Fixtures run with no known exceptions, so every rule is live. */
const run = (dir) => checkAgentConfig(dir, { exceptions: [] });
const problemsOf = (dir) => run(dir).problems.join("\n");

describe("check-agent-config on the repo", () => {
  it("passes on the current tree", () => {
    const result = checkAgentConfig(repoRoot);
    assert.deepEqual(result.problems, []);
    assert.equal(result.ok, true);
  });
});

describe("check-agent-config on fixtures", () => {
  it("passes a clean fixture", () => {
    assert.deepEqual(run(fixture()).problems, []);
  });

  it("hides a problem a known exception names, and reports an exception that matches nothing", () => {
    const dir = fixture({ "AGENTS.md": "# A\n\nSee [gone](docs/missing.md).\n" });
    const known = { pattern: /missing\.md/, why: "test" };
    assert.deepEqual(checkAgentConfig(dir, { exceptions: [known] }).problems, []);
    const stale = checkAgentConfig(fixture(), { exceptions: [known] });
    assert.equal(stale.ok, false);
    assert.match(stale.problems.join("\n"), /stale exception/);
  });

  it("fails on a link to a path that does not exist", () => {
    const dir = fixture({ "AGENTS.md": "# A\n\nSee [gone](docs/missing.md).\n" });
    assert.match(problemsOf(dir), /AGENTS\.md.*docs\/missing\.md/);
  });

  it("fails on a backticked repo path that does not exist", () => {
    const dir = fixture({ "CLAUDE.md": "# C\n\nRun `scripts/nope.mjs`.\n" });
    assert.match(problemsOf(dir), /CLAUDE\.md.*scripts\/nope\.mjs/);
  });

  it("fails on an anchor no heading matches, in another file and in the same file", () => {
    const other = fixture({ "AGENTS.md": "# A\n\n[x](docs/sdlc.md#nope)\n" });
    assert.match(problemsOf(other), /#nope/);
    const same = fixture({ "AGENTS.md": "# A\n\n[x](#nope)\n" });
    assert.match(problemsOf(same), /#nope/);
  });

  it("fails on a dangling symlink under .claude/", () => {
    const dir = fixture();
    mkdirSync(join(dir, ".claude"), { recursive: true });
    symlinkSync("../.agents/nothing", join(dir, ".claude/skills"));
    assert.match(problemsOf(dir), /\.claude\/skills.*dangling symlink/);
  });

  it("fails on a SKILL.md over 24,000 bytes or 800 lines", () => {
    const bytes = fixture({ ".agents/skills/big/SKILL.md": `# Big\n\n${"x".repeat(24_001)}\n` });
    assert.match(problemsOf(bytes), /big\/SKILL\.md.*bytes/);
    const lines = fixture({ ".agents/skills/long/SKILL.md": `# Long\n${"\n".repeat(800)}` });
    assert.match(problemsOf(lines), /long\/SKILL\.md.*lines/);
  });

  it("fails on a tracked packs/*/assets/index.json", () => {
    const dir = fixture({ "packs/base/assets/index.json": "{}" });
    git(dir, "add", "-f", "packs/base/assets/index.json");
    assert.match(problemsOf(dir), /packs\/base\/assets\/index\.json.*tracked/);
  });

  it("fails on a tracked index.json at any depth under packs/", () => {
    const dir = fixture({ "packs/fixture/story/assets/index.json": "{}" });
    git(dir, "add", "-f", "packs/fixture/story/assets/index.json");
    assert.match(problemsOf(dir), /packs\/fixture\/story\/assets\/index\.json.*tracked/);
  });

  it("fails when .gitignore names an apps/<x>/ folder that does not exist", () => {
    const dir = fixture({
      ".gitignore": "apps/*/assets/inbox/\napps/real/data/\napps/gone/data/\n",
    });
    const problems = problemsOf(dir);
    assert.match(problems, /\.gitignore.*apps\/gone\//);
    assert.doesNotMatch(problems, /apps\/real|apps\/\*/);
  });

  it("fails when a stray backtick would hide a bad link on a later line", () => {
    const dir = fixture({
      "AGENTS.md": "# A\n\nOne stray ` tick.\n\n[gone](docs/missing.md)\n\nAnother ` tick.\n",
    });
    assert.match(problemsOf(dir), /docs\/missing\.md/);
  });

  it("fails when a listed doc or a skill's SKILL.md is missing", () => {
    const doc = fixture();
    rmSync(join(doc, "REVIEW.md"));
    assert.match(problemsOf(doc), /REVIEW\.md.*missing/);
    const skill = fixture();
    mkdirSync(join(skill, ".agents/skills/empty"), { recursive: true });
    assert.match(problemsOf(skill), /skills\/empty\/SKILL\.md.*missing/);
  });

  it("ignores an untracked index.json", () => {
    const dir = fixture({ "packs/base/assets/index.json": "{}" });
    assert.deepEqual(run(dir).problems, []);
  });

  it("does not read fenced code, URLs, mailto, placeholders or commands as links", () => {
    const dir = fixture({
      "AGENTS.md": [
        "# A",
        "",
        "```sh",
        "[x](docs/in-fence.md) `scripts/in-fence.mjs`",
        "```",
        "",
        "[web](https://example.com/a.md) [mail](mailto:a@b.c)",
        "Use `docs/<app>/x.md`, `pnpm check` and `git -C scripts`.",
      ].join("\n"),
    });
    assert.deepEqual(run(dir).problems, []);
  });
});

describe("check-agent-config: Forgekit managed files (#1062)", () => {
  const agents =
    "# Agents\n\n## Rules\n\nShared.\n\n<!-- forgekit:local:start -->\nLocal.\n<!-- forgekit:local:end -->\n";
  const claude = "# Claude\n\n<!-- forgekit:local:start -->\n<!-- forgekit:local:end -->\n";
  const skill = ".agents/skills/plan-run/SKILL.md";

  /** A fixture with a Forgekit install whose manifest matches it. */
  const installed = (version = "0.4.0") => {
    const dir = fixture({
      "AGENTS.md": agents,
      "CLAUDE.md": claude,
      [skill]: "# Plan run\n",
      "forgekit.yml": `schemaVersion: 1\n\nrelease:\n  # pinned\n  version: "${version}"\n`,
      ".forgekit/VERSION": "0.4.0\n",
    });
    mkdirSync(join(dir, ".claude"), { recursive: true });
    symlinkSync("../.agents/skills", join(dir, ".claude/skills"));
    const sha256 = {};
    for (const path of ["AGENTS.md", "CLAUDE.md", skill]) {
      sha256[path] = forgekitDigest(path, readFileSync(join(dir, path)));
    }
    const manifest = { schemaVersion: 1, version: "0.4.0", sha256, links: {} };
    manifest.links[".claude/skills"] = "../.agents/skills";
    writeFileSync(join(dir, ".forgekit/manifest.json"), JSON.stringify(manifest));
    return dir;
  };

  it("passes a matching install, and the local blocks are free to change", () => {
    const dir = installed();
    writeFileSync(join(dir, "AGENTS.md"), agents.replace("Local.", "Local, edited.\nMore."));
    assert.deepEqual(run(dir).problems, []);
  });

  it("hashes like Forgekit: the local block's lines are left out, markers kept", () => {
    const data = Buffer.from(
      "A\n<!-- forgekit:local:start -->\nx\n<!-- forgekit:local:end -->\nB\n",
    );
    const kept = "A\n<!-- forgekit:local:start -->\n<!-- forgekit:local:end -->\nB\n";
    assert.equal(forgekitDigest("AGENTS.md", data), forgekitDigest("other.md", Buffer.from(kept)));
    assert.equal(forgekitDigest("AGENTS.md", Buffer.from("no markers\n")), null);
  });

  it("fails on an edit to a managed skill or to AGENTS.md outside its local block", () => {
    const dir = installed();
    writeFileSync(join(dir, skill), "# Plan run, edited\n");
    writeFileSync(join(dir, "AGENTS.md"), agents.replace("Shared.", "Shared, edited."));
    const problems = problemsOf(dir);
    assert.match(problems, /managed drift at \.agents\/skills\/plan-run\/SKILL\.md/);
    assert.match(problems, /managed drift at AGENTS\.md/);
  });

  it("fails on a file added inside a managed skill, and on a removed managed file", () => {
    const dir = installed();
    writeFileSync(join(dir, ".agents/skills/plan-run/extra.md"), "# Extra\n");
    assert.match(problemsOf(dir), /managed drift at \.agents\/skills\/plan-run\/extra\.md/);
    rmSync(join(dir, skill));
    assert.match(problemsOf(dir), /managed file \.agents\/skills\/plan-run\/SKILL\.md is missing/);
  });

  it("fails when a managed link changes", () => {
    const dir = installed();
    unlinkSync(join(dir, ".claude/skills"));
    symlinkSync("../.agents", join(dir, ".claude/skills"));
    assert.match(problemsOf(dir), /managed drift at \.claude\/skills/);
  });

  it("fails when forgekit.yml pins another release than the manifest, or the manifest is gone", () => {
    assert.match(problemsOf(installed("0.5.0")), /release\.version \(0\.5\.0\) does not match/);
    const dir = installed();
    rmSync(join(dir, ".forgekit/manifest.json"));
    assert.match(problemsOf(dir), /manifest\.json is missing/);
  });
});

describe("githubSlug", () => {
  it("matches GitHub's heading slugs", () => {
    assert.equal(githubSlug("Where IDs live"), "where-ids-live");
    assert.equal(githubSlug("Review B and Low reviews (#696)"), "review-b-and-low-reviews-696");
    assert.equal(githubSlug("`merge:trial` tier"), "mergetrial-tier");
  });
});

/** Builds an isolated repo fixture with complete safeguard wiring that can be selectively broken. */
const safeguardFixture = (overrides = {}) => {
  const guards = Object.fromEntries(
    Object.entries(REQUIRED_GUARD_CLASSES).map(([name, classes]) => [name, [...classes]]),
  );
  const base = {
    ".agents/hooks/guards.json": JSON.stringify({ guards }, null, 2),
    ".agents/hooks/run-guards.mjs": "// runner\n",
    ".agents/hooks/pre-commit-guard.mjs": "// pre-commit\n",
    ...Object.fromEntries(
      REQUIRED_GUARDS.map((name) => [`.agents/hooks/${name}.mjs`, "// guard\n"]),
    ),
    "scripts/agent-session.mjs": "// session\n",
    "scripts/pre-push-guard.mjs": "// pre-push\n",
    "scripts/land.mjs": "// land\n",
    "lefthook.yml": [
      "pre-commit:",
      "  commands:",
      "    agent-commit-guard:",
      "      run: node .agents/hooks/pre-commit-guard.mjs",
      "    gitleaks:",
      "      run: node scripts/gitleaks-protect.mjs",
      "commit-msg:",
      "  commands:",
      "    agent-commit-guard:",
      "      run: node .agents/hooks/pre-commit-guard.mjs",
      "pre-push:",
      "  commands:",
      "    no-agent-merge:",
      "      use_stdin: true",
      "      run: node scripts/pre-push-guard.mjs",
      "",
    ].join("\n"),
    ".claude/settings.json": JSON.stringify({
      permissions: { deny: ["Read(**/.env*)", "Edit(**/.env*)"] },
      hooks: {
        PreToolUse: [
          {
            matcher: "Read",
            hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" read --claude' }],
          },
          {
            matcher: "Edit|Write|MultiEdit|NotebookEdit",
            hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" write --claude' }],
          },
          {
            matcher: "Bash",
            hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" shell --claude' }],
          },
        ],
      },
    }),
    ".agents/hooks.json": JSON.stringify({
      "bloodtower-guards": {
        PreToolUse: [
          {
            matcher: "read_file|view_file",
            hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" read' }],
          },
          {
            matcher:
              "write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content",
            hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" write' }],
          },
          {
            matcher: "run_command",
            hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" shell' }],
          },
        ],
      },
    }),
  };

  const files = { ...base, ...overrides };
  const filtered = Object.fromEntries(Object.entries(files).filter(([, value]) => value !== null));
  return fixture(filtered);
};

describe("safeguard enforcement audit and unattended readiness", () => {
  it("verifies Claude ready, Antigravity interactive-only, and Codex blocked only on hook trust", () => {
    const audit = auditSafeguards(repoRoot);
    assert.deepEqual(audit.sharedGaps, []);

    assert.equal(audit.providers.claude.sessionRecognized, true);
    assert.equal(audit.providers.claude.unattendedReady, true);
    assert.deepEqual(audit.providers.claude.gaps, []);
    assert.ok(audit.providers.claude.enforced.includes("pre-tool-use:shell"));
    assert.ok(audit.providers.claude.enforced.includes("git:pre-commit"));
    assert.ok(audit.providers.claude.enforced.includes("git:commit-msg"));
    assert.ok(audit.providers.claude.enforced.includes("git:pre-push"));

    assert.equal(audit.providers.codex.sessionRecognized, true);
    assert.equal(audit.providers.codex.unattendedReady, false);
    assert.ok(audit.providers.codex.enforced.includes("git:pre-commit"));
    assert.ok(audit.providers.codex.enforced.includes("git:commit-msg"));
    assert.ok(audit.providers.codex.enforced.includes("git:pre-push"));
    // .codex/hooks.json and the apply_patch adapter are in the repo (#1073). Hook trust is per
    // machine and stays unverified here, and shell reads of .env stay unguarded, so Codex is still
    // not ready for unattended use.
    assert.ok(audit.providers.codex.enforced.includes("pre-tool-use:shell"));
    assert.ok(audit.providers.codex.enforced.includes("pre-tool-use:write"));
    assert.deepEqual(
      audit.providers.codex.gaps.map((gap) => gap.code),
      ["codex-hook-trust-unverified", "codex-env-read-unguarded"],
    );

    assert.equal(audit.providers.antigravity.sessionRecognized, true);
    assert.equal(audit.providers.antigravity.interactiveOnly, true);
    assert.equal(audit.providers.antigravity.unattendedReady, false);
    assert.ok(audit.providers.antigravity.enforced.includes("pre-tool-use:shell"));
    assert.deepEqual(
      audit.providers.antigravity.gaps.map((gap) => gap.code),
      ["interactive-only-policy"],
    );
  });

  it("fails closed for unknown providers", () => {
    const unknown = checkUnattendedReadiness(repoRoot, "unknown-tool");
    assert.equal(unknown.unattendedReady, false);
    assert.equal(unknown.gaps[0].code, "unsupported-provider");
  });

  it("flags broken Claude or shared hook wiring in isolated fixtures", () => {
    const healthy = safeguardFixture();
    assert.equal(checkUnattendedReadiness(healthy, "claude").unattendedReady, true);
    assert.deepEqual(run(healthy).problems, []);

    const missingGuard = safeguardFixture({ ".agents/hooks/no-agent-merge.mjs": null });
    assert.equal(checkUnattendedReadiness(missingGuard, "claude").unattendedReady, false);
    assert.match(problemsOf(missingGuard), /missing-guard-script-no-agent-merge/);

    const missingLefthookPush = safeguardFixture({
      "lefthook.yml":
        "pre-commit:\n  commands:\n    gitleaks:\n      run: node scripts/gitleaks-protect.mjs\n",
    });
    assert.equal(checkUnattendedReadiness(missingLefthookPush, "claude").unattendedReady, false);
    assert.match(problemsOf(missingLefthookPush), /missing-lefthook-pre-push-guard/);

    const brokenClaude = safeguardFixture({
      ".claude/settings.json": JSON.stringify({
        permissions: { deny: ["Read(**/.env*)"] },
        hooks: { PreToolUse: [] },
      }),
    });
    const claudeReport = checkUnattendedReadiness(brokenClaude, "claude");
    assert.equal(claudeReport.unattendedReady, false);
    assert.ok(claudeReport.gaps.some((gap) => gap.code === "incomplete-pre-tool-use-hooks"));
    assert.ok(claudeReport.gaps.some((gap) => gap.code === "missing-env-permission-deny"));
  });

  it("refuses unattended Codex until hooks.json, apply_patch adapter, and hook trust are all verified", () => {
    // The committed config, so this fixture wires the hooks the way the repo check requires.
    const stubCodexHooks = readFileSync(join(repoRoot, ".codex/hooks.json"), "utf8");

    const partial = safeguardFixture({ ".codex/hooks.json": stubCodexHooks });
    const partialReport = checkUnattendedReadiness(partial, "codex");
    assert.equal(partialReport.unattendedReady, false);
    assert.deepEqual(
      partialReport.gaps.map((gap) => gap.code),
      ["missing-codex-patch-adapter", "codex-hook-trust-unverified", "codex-env-read-unguarded"],
    );

    const commentOnly = safeguardFixture({
      ".codex/hooks.json": stubCodexHooks,
      ".agents/hooks/run-guards.mjs":
        '// handles apply_patch\n/* if (name === "apply_patch") {} */\nthrow new Error("apply_patch: unsupported");\n',
    });
    const commentReport = checkUnattendedReadiness(commentOnly, "codex", {
      codexHookTrustVerified: true,
    });
    assert.equal(commentReport.unattendedReady, false);
    assert.deepEqual(
      commentReport.gaps.map((gap) => gap.code),
      ["missing-codex-patch-adapter", "codex-env-read-unguarded"],
    );

    const complete = safeguardFixture({
      ".codex/hooks.json": stubCodexHooks,
      ".agents/hooks/run-guards.mjs":
        'export const translatePayload = (input) => {\n  if (input.tool_name === "apply_patch") return { tool_name: "Write" };\n};\n',
    });
    assert.equal(
      checkUnattendedReadiness(complete, "codex", { codexHookTrustVerified: false })
        .unattendedReady,
      false,
    );
    // Verified hook trust closes every gap but the shell .env read, which no hook guards yet.
    const trusted = checkUnattendedReadiness(complete, "codex", { codexHookTrustVerified: true });
    assert.equal(trusted.unattendedReady, false);
    assert.deepEqual(
      trusted.gaps.map((gap) => gap.code),
      ["codex-env-read-unguarded"],
    );

    // Recognizes Set- and object-array-based apply_patch adapters (K6 style) while still rejecting
    // comment-only or bare error-message mentions.
    for (const source of [
      'const WRITE_TOOLS = new Set(["apply_patch"]);\n',
      'const MAP = { write: ["apply_patch"] };\n',
      'const PATCH_TOOLS = ["Write", "apply_patch"];\n',
    ]) {
      const adapterFixture = safeguardFixture({
        ".codex/hooks.json": stubCodexHooks,
        ".agents/hooks/run-guards.mjs": source,
      });
      assert.deepEqual(
        checkUnattendedReadiness(adapterFixture, "codex", {
          codexHookTrustVerified: true,
        }).gaps.map((gap) => gap.code),
        ["codex-env-read-unguarded"],
        `expected adapter to be recognized: ${source}`,
      );
    }

    const errorOnly = safeguardFixture({
      ".codex/hooks.json": stubCodexHooks,
      ".agents/hooks/run-guards.mjs":
        '// new Set(["apply_patch"])\nthrow new Error("apply_patch");\n',
    });
    assert.deepEqual(
      checkUnattendedReadiness(errorOnly, "codex", { codexHookTrustVerified: true }).gaps.map(
        (gap) => gap.code,
      ),
      ["missing-codex-patch-adapter", "codex-env-read-unguarded"],
    );
  });

  it("fails the repo check when .codex/hooks.json stops wiring a guard, but not on hook trust", () => {
    const codexHooks = (tools, edit = (command) => command, timeout = 15) =>
      JSON.stringify({
        hooks: {
          PreToolUse: tools.map(([matcher, toolClass]) => ({
            matcher,
            hooks: [
              {
                type: "command",
                command: edit(
                  `d="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"; CODEX_THREAD_ID="\${CODEX_THREAD_ID:-codex-hook}" node "$d/.agents/hooks/run-guards.mjs" ${toolClass} --claude || exit 2`,
                ),
                ...(timeout === null ? {} : { timeout }),
              },
            ],
          })),
        },
      });
    const adapter =
      'export const claudePayloads = (input) => (input.tool_name === "apply_patch" ? [] : [input]);\n';

    const wired = safeguardFixture({
      ".codex/hooks.json": codexHooks([
        ["Bash", "shell"],
        ["apply_patch", "write"],
      ]),
      ".agents/hooks/run-guards.mjs": adapter,
    });
    assert.deepEqual(run(wired).problems, []);

    const noPatchHook = safeguardFixture({
      ".codex/hooks.json": codexHooks([["Bash", "shell"]]),
      ".agents/hooks/run-guards.mjs": adapter,
    });
    assert.match(
      problemsOf(noPatchHook),
      /codex safeguards \(incomplete-pre-tool-use-hooks\).*write:apply_patch/,
    );

    const noAdapter = safeguardFixture({
      ".codex/hooks.json": codexHooks([
        ["Bash", "shell"],
        ["apply_patch", "write"],
      ]),
    });
    assert.match(problemsOf(noAdapter), /codex safeguards \(missing-codex-patch-adapter\)/);
    assert.doesNotMatch(
      problemsOf(noAdapter),
      /codex-hook-trust-unverified|codex-env-read-unguarded/,
    );

    const unparsable = safeguardFixture({ ".codex/hooks.json": "{" });
    assert.match(problemsOf(unparsable), /codex safeguards \(invalid-pre-tool-use-config\)/);

    // Each piece a Codex hook needs: dropping any one of them fails the repo check.
    const both = [
      ["Bash", "shell"],
      ["apply_patch", "write"],
    ];
    for (const [label, edit, timeout] of [
      // Without --claude the runner prints JSON and exits 0, so Codex allows every call.
      ["no --claude", (command) => command.replace(" --claude", ""), 15],
      ["no || exit 2", (command) => command.replace(" || exit 2", ""), 15],
      ["exit 1", (command) => command.replace("exit 2", "exit 1"), 15],
      ["no CODEX_THREAD_ID", (command) => command.replace(/CODEX_THREAD_ID="[^"]*" /, ""), 15],
      // Anything that runs before the guards could end the hook first.
      ["exit 0 first", (command) => `exit 0; ${command}`, 15],
      [
        "exit 0 before the guards",
        (command) => command.replace("; CODEX_THREAD_ID", "; exit 0; CODEX_THREAD_ID"),
        15,
      ],
      [
        "a command in the thread id",
        (command) => command.replace(":-codex-hook}", ":-$(exit)}"),
        15,
      ],
      ["another runner", (command) => command.replace("$d/.agents", "/tmp/x/.agents"), 15],
      ["no timeout", (command) => command, null],
      ["zero timeout", (command) => command, 0],
    ]) {
      const weakened = safeguardFixture({
        ".codex/hooks.json": codexHooks(both, edit, timeout),
        ".agents/hooks/run-guards.mjs": adapter,
      });
      assert.match(
        problemsOf(weakened),
        /codex safeguards \(incomplete-pre-tool-use-hooks\).*shell:Bash, write:apply_patch/,
        label,
      );
    }
  });

  it("rejects commented-out or skipped lefthook guard lines and incomplete guard class lists", () => {
    const commentedLefthook = safeguardFixture({
      "lefthook.yml": [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        "      # run: node .agents/hooks/pre-commit-guard.mjs",
        '      run: "true"',
        "    gitleaks:",
        '      run: "true" # run: node scripts/gitleaks-protect.mjs',
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        "      # run: node scripts/pre-push-guard.mjs",
        '      run: "true"',
        "",
      ].join("\n"),
    });
    const commentedReport = checkUnattendedReadiness(commentedLefthook, "claude");
    assert.equal(commentedReport.unattendedReady, false);
    const commentedCodes = commentedReport.gaps.map((gap) => gap.code);
    assert.ok(commentedCodes.includes("missing-lefthook-gitleaks"));
    assert.ok(commentedCodes.includes("missing-lefthook-pre-commit-guard"));
    assert.ok(commentedCodes.includes("missing-lefthook-pre-push-guard"));
    assert.equal(run(commentedLefthook).ok, false);

    const skippedLefthook = safeguardFixture({
      "lefthook.yml": [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        "      skip: true",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "    gitleaks:",
        "      run: node scripts/gitleaks-protect.mjs",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        "      run: node scripts/pre-push-guard.mjs",
        "",
      ].join("\n"),
    });
    const skippedReport = checkUnattendedReadiness(skippedLefthook, "claude");
    assert.equal(skippedReport.unattendedReady, false);
    assert.ok(skippedReport.gaps.some((gap) => gap.code === "missing-lefthook-pre-commit-guard"));

    const quotedLefthook = safeguardFixture({
      "lefthook.yml": [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        '      run: "node .agents/hooks/pre-commit-guard.mjs"',
        "    gitleaks:",
        "      run: 'node scripts/gitleaks-protect.mjs'",
        "commit-msg:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: 'node .agents/hooks/pre-commit-guard.mjs'",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        '      run: "node scripts/pre-push-guard.mjs"',
        "",
      ].join("\n"),
    });
    assert.equal(checkUnattendedReadiness(quotedLefthook, "claude").unattendedReady, true);

    // Rejects `only: merge` (scalar, inline array, block list, hook-level) on guard hooks/commands.
    const onlyMergeFixtures = [
      [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        "      only: merge",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "    gitleaks:",
        "      run: node scripts/gitleaks-protect.mjs",
        "commit-msg:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        "      run: node scripts/pre-push-guard.mjs",
        "",
      ].join("\n"),
      [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        "      only:",
        "        - merge",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "    gitleaks:",
        "      run: node scripts/gitleaks-protect.mjs",
        "commit-msg:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        "      run: node scripts/pre-push-guard.mjs",
        "",
      ].join("\n"),
      [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "    gitleaks:",
        "      run: node scripts/gitleaks-protect.mjs",
        "  only: merge",
        "commit-msg:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        "      run: node scripts/pre-push-guard.mjs",
        "",
      ].join("\n"),
      [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        '      glob: "*.md"',
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "    gitleaks:",
        "      run: node scripts/gitleaks-protect.mjs",
        "commit-msg:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      use_stdin: true",
        "      run: node scripts/pre-push-guard.mjs",
        "",
      ].join("\n"),
    ];
    for (const yml of onlyMergeFixtures) {
      const dir = safeguardFixture({ "lefthook.yml": yml });
      const report = checkUnattendedReadiness(dir, "claude");
      assert.equal(report.unattendedReady, false, `restricted lefthook must fail:\n${yml}`);
      assert.ok(
        report.gaps.some((gap) => gap.code === "missing-lefthook-pre-commit-guard"),
        `expected missing-lefthook-pre-commit-guard for:\n${yml}`,
      );
    }

    // Rejects `|| true`, `|| :`, `; true`, and piped commands appended after `run:`.
    for (const badRun of [
      "node .agents/hooks/pre-commit-guard.mjs || true",
      "node .agents/hooks/pre-commit-guard.mjs || :",
      "node .agents/hooks/pre-commit-guard.mjs; true",
      "node .agents/hooks/pre-commit-guard.mjs | cat",
    ]) {
      const dir = safeguardFixture({
        "lefthook.yml": [
          "pre-commit:",
          "  commands:",
          "    agent-commit-guard:",
          `      run: ${badRun}`,
          "    gitleaks:",
          "      run: node scripts/gitleaks-protect.mjs",
          "commit-msg:",
          "  commands:",
          "    agent-commit-guard:",
          "      run: node .agents/hooks/pre-commit-guard.mjs",
          "pre-push:",
          "  commands:",
          "    no-agent-merge:",
          "      use_stdin: true",
          "      run: node scripts/pre-push-guard.mjs",
          "",
        ].join("\n"),
      });
      const report = checkUnattendedReadiness(dir, "claude");
      assert.equal(report.unattendedReady, false, `weakened run must fail: ${badRun}`);
      assert.ok(report.gaps.some((gap) => gap.code === "missing-lefthook-pre-commit-guard"));
    }

    // Rejects missing commit-msg or pre-push without use_stdin: true.
    const missingCommitMsg = safeguardFixture({
      "lefthook.yml": [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        "      run: node .agents/hooks/pre-commit-guard.mjs",
        "    gitleaks:",
        "      run: node scripts/gitleaks-protect.mjs",
        "pre-push:",
        "  commands:",
        "    no-agent-merge:",
        "      run: node scripts/pre-push-guard.mjs",
        "",
      ].join("\n"),
    });
    const missingHookCodes = checkUnattendedReadiness(missingCommitMsg, "claude").gaps.map(
      (gap) => gap.code,
    );
    assert.ok(missingHookCodes.includes("missing-lefthook-commit-msg-guard"));
    assert.ok(missingHookCodes.includes("missing-lefthook-pre-push-guard"));

    // Rejects `|| true` or `|| exit 0` appended to Claude PreToolUse commands.
    const swallowedClaude = safeguardFixture({
      ".claude/settings.json": JSON.stringify({
        permissions: { deny: ["Read(**/.env*)", "Edit(**/.env*)"] },
        hooks: {
          PreToolUse: [
            {
              matcher: "Read",
              hooks: [{ command: 'node "$d/.agents/hooks/run-guards.mjs" read --claude || true' }],
            },
            {
              matcher: "Edit|Write|MultiEdit|NotebookEdit",
              hooks: [
                { command: 'node "$d/.agents/hooks/run-guards.mjs" write --claude || exit 0' },
              ],
            },
            {
              matcher: "Bash",
              hooks: [
                { command: 'node "$d/.agents/hooks/run-guards.mjs" shell --claude || exit 2' },
              ],
            },
          ],
        },
      }),
    });
    const swallowedReport = checkUnattendedReadiness(swallowedClaude, "claude");
    assert.equal(swallowedReport.unattendedReady, false);
    assert.ok(swallowedReport.gaps.some((gap) => gap.code === "incomplete-pre-tool-use-hooks"));

    const shellOnlyGuards = safeguardFixture({
      ".agents/hooks/guards.json": JSON.stringify(
        { guards: Object.fromEntries(REQUIRED_GUARDS.map((name) => [name, ["shell"]])) },
        null,
        2,
      ),
    });
    const shellOnlyReport = checkUnattendedReadiness(shellOnlyGuards, "claude");
    assert.equal(shellOnlyReport.unattendedReady, false);
    const shellOnlyCodes = shellOnlyReport.gaps.map((gap) => gap.code);
    assert.ok(shellOnlyCodes.includes("incomplete-guard-classes-protect-env"));
    assert.ok(shellOnlyCodes.includes("incomplete-guard-classes-worktree-guard"));
    assert.ok(shellOnlyCodes.includes("incomplete-guard-classes-protect-intent"));
    assert.ok(shellOnlyCodes.includes("incomplete-guard-classes-pin-guard"));
    assert.ok(shellOnlyCodes.includes("incomplete-guard-classes-test-lock"));
    assert.equal(run(shellOnlyGuards).ok, false);

    const unknownClassGuards = safeguardFixture({
      ".agents/hooks/guards.json": JSON.stringify(
        {
          guards: {
            ...Object.fromEntries(
              Object.entries(REQUIRED_GUARD_CLASSES).map(([name, classes]) => [name, [...classes]]),
            ),
            "protect-env": ["read", "write", "shell", "network"],
          },
        },
        null,
        2,
      ),
    });
    assert.ok(
      checkUnattendedReadiness(unknownClassGuards, "claude").gaps.some(
        (gap) => gap.code === "invalid-guard-classes-protect-env",
      ),
    );
  });

  it("exposes --safeguards and --unattended CLI flags with fail-closed exit codes", () => {
    const safeguards = spawnSync(process.execPath, [SCRIPT, "--safeguards", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    assert.equal(safeguards.status, 0, safeguards.stderr);
    const parsed = JSON.parse(safeguards.stdout);
    assert.equal(parsed.providers.claude.unattendedReady, true);
    assert.equal(parsed.providers.codex.unattendedReady, false);

    const claudeCli = spawnSync(process.execPath, [SCRIPT, "--unattended", "claude"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    assert.equal(claudeCli.status, 0, claudeCli.stderr);

    const codexCli = spawnSync(process.execPath, [SCRIPT, "--unattended", "codex"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    assert.equal(codexCli.status, 1);
    assert.match(codexCli.stderr, /codex-hook-trust-unverified/);
    assert.match(codexCli.stderr, /codex-env-read-unguarded/);
    assert.doesNotMatch(codexCli.stderr, /missing-pre-tool-use-config|missing-codex-patch-adapter/);

    const agyCli = spawnSync(process.execPath, [SCRIPT, "--unattended", "antigravity"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    assert.equal(agyCli.status, 1);
    assert.match(agyCli.stderr, /interactive-only-policy/);
  });
});
