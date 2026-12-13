// .agents/hooks/pre-commit-guard.mjs (issue #1070): git pre-commit backstop for recognized agent
// sessions (Claude, Codex, Antigravity). Uses isolated throwaway git repositories.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_ENV_VARS, PROVIDER_ENV_VARS, stripAgentEnv } from "../../scripts/agent-session.mjs";

// Clear git hook environment inherited from any outer pre-commit run so fixtures stay isolated.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_") || name === "BLOODTOWER_HOME") delete process.env[name];
}

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "pre-commit-guard.mjs");

let tmp;

const gitEnv = {
  ...stripAgentEnv(process.env),
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

const gitIn = (cwd, ...args) =>
  execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    env: gitEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const makeRepo = (name, { branch = "plan/1070-fixture", unborn = false } = {}) => {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  gitIn(dir, "init", "-q", "-b", "main");
  if (!unborn) {
    writeFileSync(join(dir, "README.md"), "# Fixture\n");
    gitIn(dir, "add", "README.md");
    gitIn(dir, "commit", "-q", "-m", "init");
    if (branch !== "main") gitIn(dir, "checkout", "-q", "-b", branch);
  } else if (branch !== "main") {
    gitIn(dir, "checkout", "-q", "-b", branch);
  }
  return dir;
};

const stage = (dir, rel, content = "test\n") => {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  gitIn(dir, "add", "-f", rel);
};

const runGuard = (cwd, { agent = "CODEX_THREAD_ID", value = "thread-1", extraEnv = {} } = {}) => {
  const env = { ...stripAgentEnv(process.env), ...extraEnv };
  if (agent) env[agent] = value;
  return spawnSync(process.execPath, [SCRIPT], { cwd, env, encoding: "utf8" });
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "pre-commit-guard-"));
});
after(() => rmSync(tmp, { recursive: true, force: true }));

describe("pre-commit-guard in recognized agent sessions", () => {
  it("blocks commits on main across Claude, Codex, and Antigravity (including unborn main)", () => {
    const onMain = makeRepo("on-main", { branch: "main" });
    stage(onMain, "notes.txt", "change\n");

    for (const agent of AGENT_ENV_VARS) {
      const res = runGuard(onMain, { agent });
      assert.equal(res.status, 1, `main commit should block for ${agent}`);
      assert.match(res.stderr, /main/);
      assert.match(res.stderr, /AGENTS\.md/);
    }

    const unbornMain = makeRepo("unborn-main", { branch: "main", unborn: true });
    stage(unbornMain, "notes.txt", "initial\n");
    assert.equal(runGuard(unbornMain, { agent: "CODEX_THREAD_ID" }).status, 1);
  });

  it("blocks staged intent files (add, edit, and delete) for every agent provider", () => {
    const dir = makeRepo("intent-branch");
    stage(dir, "apps/bloodtower/intent/0001-bob.md", "bob's words\n");

    for (const agent of [
      PROVIDER_ENV_VARS.claude[0],
      PROVIDER_ENV_VARS.codex[0],
      PROVIDER_ENV_VARS.antigravity[0],
    ]) {
      const res = runGuard(dir, { agent });
      assert.equal(res.status, 1, `staged intent should block for ${agent}`);
      assert.match(res.stderr, /intent/);
    }

    // Commit it as a human, then stage its deletion and confirm the guard catches deletions too.
    gitIn(dir, "commit", "-q", "-m", "human adds intent");
    gitIn(dir, "rm", "-q", "apps/bloodtower/intent/0001-bob.md");
    const delRes = runGuard(dir, { agent: "CODEX_CI" });
    assert.equal(delRes.status, 1);
    assert.match(delRes.stderr, /intent/);
  });

  it("blocks staged .env* files for every agent provider", () => {
    const dir = makeRepo("env-branch");
    stage(dir, "apps/bloodtower/.env.local", "SECRET=1\n");

    for (const agent of [
      PROVIDER_ENV_VARS.claude[0],
      PROVIDER_ENV_VARS.codex[0],
      PROVIDER_ENV_VARS.antigravity[0],
    ]) {
      const res = runGuard(dir, { agent });
      assert.equal(res.status, 1, `staged .env should block for ${agent}`);
      assert.match(res.stderr, /\.env/);
    }
  });

  it("allows ordinary feature-branch commits for Claude, Codex, and Antigravity", () => {
    const dir = makeRepo("clean-branch");
    stage(dir, "apps/bloodtower/spec.md", "updated spec\n");
    stage(dir, "src/env.ts", "export const ok = true;\n");

    for (const agent of AGENT_ENV_VARS) {
      const res = runGuard(dir, { agent });
      assert.equal(res.status, 0, `${agent} stderr: ${res.stderr}`);
    }
  });

  it("enforces through a symlink and fails closed outside a git repository", () => {
    const onMain = makeRepo("symlink-main", { branch: "main" });
    stage(onMain, "a.txt", "a\n");
    const link = join(onMain, "linked-pre-commit.mjs");
    symlinkSync(SCRIPT, link);
    const res = spawnSync(process.execPath, [link], {
      cwd: onMain,
      env: { ...stripAgentEnv(process.env), CODEX_SANDBOX: "seatbelt" },
      encoding: "utf8",
    });
    assert.equal(res.status, 1, res.stderr);

    const notGit = join(tmp, "not-a-repo");
    mkdirSync(notGit, { recursive: true });
    const failClosed = runGuard(notGit, { agent: "CODEX_THREAD_ID" });
    assert.equal(failClosed.status, 1);
    assert.match(failClosed.stderr, /could not determine current branch/);
  });
});

describe("pre-commit-guard outside an agent session and via real git hook", () => {
  it("allows human commits on main and to intent/.env files, even with config env vars", () => {
    const dir = makeRepo("human-main", { branch: "main" });
    stage(dir, "apps/bloodtower/intent/0001-bob.md", "bob's words\n");
    stage(dir, ".env.example", "FOO=bar\n");

    const res = runGuard(dir, {
      agent: null,
      extraEnv: {
        CODEX_HOME: "/Users/bob/.codex",
        OPENAI_API_KEY: "sk-test",
        CLAUDE_AGENT_SDK_VERSION: "0.2.0",
      },
    });
    assert.equal(res.status, 0, res.stderr);
  });

  it("demonstrates real git pre-commit hook enforcement for Codex and Claude while allowing humans", () => {
    const dir = makeRepo("real-hook", { branch: "main" });
    const hookFile = join(dir, ".git", "hooks", "pre-commit");
    writeFileSync(hookFile, `#!/bin/sh\nexec "${process.execPath}" "${SCRIPT}"\n`);
    chmodSync(hookFile, 0o755);

    stage(dir, "notes.txt", "direct on main\n");

    const codexCommit = spawnSync("git", ["-c", "commit.gpgsign=false", "commit", "-m", "codex"], {
      cwd: dir,
      env: { ...gitEnv, CODEX_THREAD_ID: "019d0000-0000-7000-8000-000000000001" },
      encoding: "utf8",
    });
    assert.notEqual(codexCommit.status, 0, "real git commit on main blocked for Codex");
    assert.match(codexCommit.stderr, /pre-commit-guard/);

    const claudeCommit = spawnSync(
      "git",
      ["-c", "commit.gpgsign=false", "commit", "-m", "claude"],
      {
        cwd: dir,
        env: { ...gitEnv, CLAUDECODE: "1" },
        encoding: "utf8",
      },
    );
    assert.notEqual(claudeCommit.status, 0, "real git commit on main blocked for Claude");

    const humanCommit = spawnSync("git", ["-c", "commit.gpgsign=false", "commit", "-m", "human"], {
      cwd: dir,
      env: gitEnv,
      encoding: "utf8",
    });
    assert.equal(humanCommit.status, 0, `human commit should succeed: ${humanCommit.stderr}`);
  });
});
