// .agents/hooks/pre-commit-guard.mjs (issue #1070): git pre-commit backstop for recognized agent
// sessions (Claude, Codex, Antigravity). Uses isolated throwaway git repositories.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_ENV_VARS, PROVIDER_ENV_VARS, stripAgentEnv } from "../../scripts/agent-session.mjs";

// Clear git hook environment inherited from any outer pre-commit run so fixtures stay isolated.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_") || name === "BLOODTOWER_HOME") delete process.env[name];
}

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "pre-commit-guard.mjs");
const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HOOKS_DIR, "../..");
const LEFTHOOK_BIN = join(REPO_ROOT, "node_modules/.bin/lefthook");
const UNSAFE_RECOVERY = /\bgit\s+(?:checkout|rm|restore)\b/;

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

describe("pre-commit-guard during conflicted merges", () => {
  const installHook = (dir) => {
    const hookFile = join(dir, ".git", "hooks", "pre-commit");
    writeFileSync(hookFile, `#!/bin/sh\nexec "${process.execPath}" "${SCRIPT}"\n`);
    chmodSync(hookFile, 0o755);
  };

  const gitRun = (cwd, args, env = gitEnv) =>
    spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
      cwd,
      env,
      encoding: "utf8",
    });

  const startConflictedMerge = (dir, targetRef) => {
    const res = gitRun(dir, ["merge", targetRef]);
    assert.notEqual(res.status, 0, `expected merge conflict with ${targetRef}`);
    writeFileSync(join(dir, "src/code.txt"), "resolved\n");
    gitIn(dir, "add", "src/code.txt");
  };

  const setupDivergedRepo = (name, { baseFiles = {}, mainChanges, branchChanges }) => {
    const dir = makeRepo(name, { branch: "main" });
    stage(dir, "src/code.txt", "base\n");
    for (const [rel, content] of Object.entries(baseFiles)) stage(dir, rel, content);
    gitIn(dir, "commit", "-q", "-m", "base");

    gitIn(dir, "checkout", "-q", "-b", "plan/1070-merge");
    stage(dir, "src/code.txt", "branch version\n");
    if (branchChanges) branchChanges(dir);
    gitIn(dir, "commit", "-q", "-m", "branch work");

    gitIn(dir, "checkout", "-q", "main");
    stage(dir, "src/code.txt", "main version\n");
    if (mainChanges) mainChanges(dir);
    gitIn(dir, "commit", "-q", "-m", "main work");

    gitIn(dir, "checkout", "-q", "plan/1070-merge");
    installHook(dir);
    return dir;
  };

  it("allows concluding a conflicted merge of main that adds intent and .env* files across Claude, Codex, and Antigravity", () => {
    for (const [label, agentVar] of [
      ["claude", PROVIDER_ENV_VARS.claude[0]],
      ["codex", PROVIDER_ENV_VARS.codex[0]],
      ["antigravity", PROVIDER_ENV_VARS.antigravity[0]],
    ]) {
      const dir = setupDivergedRepo(`merge-add-${label}`, {
        mainChanges: (repo) => {
          stage(repo, "apps/foo/intent/0002.md", "bob's new intent\n");
          stage(repo, "apps/foo/.env.example", "FOO=bar\n");
        },
      });
      startConflictedMerge(dir, "main");

      const guardRes = runGuard(dir, { agent: agentVar });
      assert.equal(guardRes.status, 0, `${label} guard stderr: ${guardRes.stderr}`);

      const commitRes = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, [agentVar]: "1" });
      assert.equal(commitRes.status, 0, `${label} merge commit stderr: ${commitRes.stderr}`);
      assert.equal(gitIn(dir, "show", "HEAD:apps/foo/intent/0002.md"), "bob's new intent");
      assert.equal(gitIn(dir, "show", "HEAD:apps/foo/.env.example"), "FOO=bar");
    }
  });

  it("refuses dropping an incoming main intent file with PreToolUse-safe recovery guidance", () => {
    const dir = setupDivergedRepo("merge-drop-added", {
      mainChanges: (repo) => {
        stage(repo, "apps/foo/intent/0002.md", "bob's new intent\n");
      },
    });
    startConflictedMerge(dir, "main");

    // Simulate unstaging main's added intent file (dropping it from the merge).
    gitIn(dir, "restore", "--staged", "apps/foo/intent/0002.md");

    const guardRes = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(guardRes.status, 1, "dropping main's added intent file must fail");
    assert.match(guardRes.stderr, /apps\/foo\/intent\/0002\.md/);
    assert.match(guardRes.stderr, /dropped/);
    assert.match(guardRes.stderr, /git merge --abort/);
    assert.doesNotMatch(guardRes.stderr, UNSAFE_RECOVERY);

    const commitRes = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.notEqual(
      commitRes.status,
      0,
      "git commit must fail when incoming intent file is dropped",
    );

    // Following the advised safe recovery (`git merge --abort`, then re-merge without touching
    // protected files) succeeds and preserves main's file.
    gitIn(dir, "merge", "--abort");
    rmSync(join(dir, "apps/foo/intent/0002.md"), { force: true });
    startConflictedMerge(dir, "main");
    const fixedCommit = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(fixedCommit.status, 0, fixedCommit.stderr);
    assert.equal(gitIn(dir, "show", "HEAD:apps/foo/intent/0002.md"), "bob's new intent");
  });

  it("advises only commands allowed by protect-intent and protect-env PreToolUse guards", () => {
    const runPreToolGuard = (guardName, command) =>
      spawnSync(process.execPath, [join(HOOKS_DIR, `${guardName}.mjs`)], {
        cwd: REPO_ROOT,
        input: JSON.stringify({
          tool_name: "Bash",
          cwd: REPO_ROOT,
          tool_input: { command },
        }),
        encoding: "utf8",
      });

    // Previously advised recovery commands are blocked by PreToolUse guards.
    assert.equal(
      runPreToolGuard("protect-intent", "git checkout MERGE_HEAD -- apps/foo/intent/0002.md")
        .status,
      2,
    );
    assert.equal(runPreToolGuard("protect-intent", "git rm -- apps/foo/intent/0002.md").status, 2);
    assert.equal(
      runPreToolGuard("protect-env", "git checkout MERGE_HEAD -- apps/foo/.env.example").status,
      2,
    );
    assert.equal(runPreToolGuard("protect-env", "git rm -- apps/foo/.env.example").status, 2);

    // The advised recovery command (`git merge --abort`) is permitted by both guards.
    assert.equal(runPreToolGuard("protect-intent", "git merge --abort").status, 0);
    assert.equal(runPreToolGuard("protect-env", "git merge --abort").status, 0);
  });

  it("handles conflicted merge where main modified an intent file: untouched succeeds, edit/mode-change/drop fail", () => {
    const dir = setupDivergedRepo("merge-modify", {
      baseFiles: { "apps/foo/intent/0001.md": "v1\n" },
      mainChanges: (repo) => {
        stage(repo, "apps/foo/intent/0001.md", "v2 from bob\n");
      },
    });
    startConflictedMerge(dir, "main");

    // Untouched incoming version succeeds.
    assert.equal(runGuard(dir, { agent: "CODEX_THREAD_ID" }).status, 0);

    // Editing incoming main's intent file fails.
    stage(dir, "apps/foo/intent/0001.md", "agent tampered\n");
    const editRes = runGuard(dir, { agent: "CODEX_THREAD_ID" });
    assert.equal(editRes.status, 1);
    assert.match(editRes.stderr, /modified/);
    assert.doesNotMatch(editRes.stderr, /git restore --staged/);

    // Mode-only change on incoming main's intent file fails.
    gitIn(dir, "checkout", "MERGE_HEAD", "--", "apps/foo/intent/0001.md");
    chmodSync(join(dir, "apps/foo/intent/0001.md"), 0o755);
    gitIn(dir, "add", "apps/foo/intent/0001.md");
    const modeRes = runGuard(dir, { agent: "CODEX_THREAD_ID" });
    assert.equal(modeRes.status, 1, "mode-only tamper on incoming intent file must fail");

    // Dropping/unstaging back to HEAD's older v1 fails.
    gitIn(dir, "checkout", "HEAD", "--", "apps/foo/intent/0001.md");
    const revertToHead = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(revertToHead.status, 1);
    assert.doesNotMatch(revertToHead.stderr, /git restore --staged/);

    // Removing from index completely fails.
    gitIn(dir, "rm", "-q", "-f", "apps/foo/intent/0001.md");
    const droppedRes = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(droppedRes.status, 1);
    assert.match(droppedRes.stderr, /dropped/);

    // Restoring MERGE_HEAD's exact version allows the real merge commit.
    gitIn(dir, "checkout", "MERGE_HEAD", "--", "apps/foo/intent/0001.md");
    const commitRes = gitRun(dir, ["commit", "--no-edit"], {
      ...gitEnv,
      CODEX_THREAD_ID: "thread-merge",
    });
    assert.equal(commitRes.status, 0, commitRes.stderr);
    assert.equal(gitIn(dir, "show", "HEAD:apps/foo/intent/0001.md"), "v2 from bob");
  });

  it("handles conflicted merge where main deleted an intent file: keeping deletion succeeds, resurrecting fails", () => {
    const dir = setupDivergedRepo("merge-delete", {
      baseFiles: { "apps/foo/intent/0001.md": "to be deleted\n" },
      mainChanges: (repo) => {
        gitIn(repo, "rm", "-q", "apps/foo/intent/0001.md");
      },
    });
    startConflictedMerge(dir, "main");

    // Keeping main's deletion succeeds.
    assert.equal(runGuard(dir, { agent: "CLAUDECODE" }).status, 0);

    // Resurrecting the deleted file fails.
    gitIn(dir, "checkout", "HEAD", "--", "apps/foo/intent/0001.md");
    const resurrectRes = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(resurrectRes.status, 1, "resurrecting main's deleted intent file must fail");
    assert.match(resurrectRes.stderr, /resurrected/);
    assert.match(resurrectRes.stderr, /git merge --abort/);
    assert.doesNotMatch(resurrectRes.stderr, UNSAFE_RECOVERY);

    // Re-applying the deletion allows the real merge commit.
    gitIn(dir, "rm", "-q", "apps/foo/intent/0001.md");
    const commitRes = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(commitRes.status, 0, commitRes.stderr);
  });

  it("refuses invented intent/.env* add, edit, or delete during a conflicted main merge", () => {
    const dir = setupDivergedRepo("merge-invented", {
      baseFiles: {
        "apps/foo/intent/0001.md": "existing intent\n",
        ".env.example": "KEY=base\n",
      },
    });
    startConflictedMerge(dir, "main");

    // Clean conflict resolution with no protected changes succeeds.
    assert.equal(runGuard(dir, { agent: "CLAUDECODE" }).status, 0);

    // Invented new intent file fails.
    stage(dir, "apps/foo/intent/0099-sneaky.md", "invented\n");
    const addIntent = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(addIntent.status, 1);
    assert.match(addIntent.stderr, /invented/);
    gitIn(dir, "rm", "-q", "-f", "apps/foo/intent/0099-sneaky.md");

    // Invented edit to existing intent file fails.
    stage(dir, "apps/foo/intent/0001.md", "edited during merge\n");
    const editIntent = runGuard(dir, { agent: "CODEX_THREAD_ID" });
    assert.equal(editIntent.status, 1);
    assert.match(editIntent.stderr, /invented/);
    gitIn(dir, "checkout", "HEAD", "--", "apps/foo/intent/0001.md");

    // Invented deletion of existing .env* file fails.
    gitIn(dir, "rm", "-q", ".env.example");
    const delEnv = runGuard(dir, { agent: "ANTIGRAVITY_AGENT" });
    assert.equal(delEnv.status, 1);
    assert.match(delEnv.stderr, /\.env/);
    assert.match(delEnv.stderr, /invented/);
    gitIn(dir, "checkout", "HEAD", "--", ".env.example");

    // Invented new .env file fails.
    stage(dir, "apps/foo/.env.local", "SECRET=1\n");
    const addEnv = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(addEnv.status, 1);
    assert.match(addEnv.stderr, /\.env/);
  });

  it("refuses true conflicts on a protected path between HEAD and main", () => {
    const dir = setupDivergedRepo("merge-protected-conflict", {
      baseFiles: { "apps/foo/intent/0001.md": "v1\n" },
      branchChanges: (repo) => {
        stage(repo, "apps/foo/intent/0001.md", "branch edit\n");
      },
      mainChanges: (repo) => {
        stage(repo, "apps/foo/intent/0001.md", "main edit\n");
      },
    });
    startConflictedMerge(dir, "main");

    // Even if the agent tries to resolve by picking main's version, true protected conflicts are refused.
    gitIn(dir, "checkout", "MERGE_HEAD", "--", "apps/foo/intent/0001.md");
    const res = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /conflict/);
    assert.match(res.stderr, /git merge --abort/);
  });

  it("allows conflicted merge of origin/main when local main is behind origin/main", () => {
    const remote = join(tmp, "origin-remote.git");
    mkdirSync(remote, { recursive: true });
    gitIn(remote, "init", "-q", "--bare", "-b", "main");

    const seed = makeRepo("origin-seed", { branch: "main" });
    gitIn(seed, "remote", "add", "origin", remote);
    stage(seed, "src/code.txt", "base\n");
    gitIn(seed, "commit", "-q", "-m", "base");
    gitIn(seed, "push", "-q", "-u", "origin", "main");

    // Clone a working repo whose local `main` stays at base.
    const work = join(tmp, "origin-work");
    execFileSync("git", ["clone", "-q", remote, work], { env: gitEnv, stdio: "pipe" });
    gitIn(work, "checkout", "-q", "-b", "plan/1070-origin");
    stage(work, "src/code.txt", "branch change\n");
    gitIn(work, "commit", "-q", "-m", "branch work");

    // Advance origin/main from seed without advancing work's local main.
    stage(seed, "src/code.txt", "origin main change\n");
    stage(seed, "apps/foo/intent/0003.md", "bob pushed to origin/main\n");
    gitIn(seed, "commit", "-q", "-m", "origin main work");
    gitIn(seed, "push", "-q", "origin", "main");

    gitIn(work, "fetch", "-q", "origin", "main");
    installHook(work);
    startConflictedMerge(work, "origin/main");

    const commitRes = gitRun(work, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(commitRes.status, 0, commitRes.stderr);
    assert.equal(gitIn(work, "show", "HEAD:apps/foo/intent/0003.md"), "bob pushed to origin/main");
  });

  it("refuses conflicted merge of a non-main branch carrying a protected intent file", () => {
    const dir = makeRepo("merge-non-main", { branch: "main" });
    stage(dir, "src/code.txt", "base\n");
    gitIn(dir, "commit", "-q", "-m", "base");

    gitIn(dir, "checkout", "-q", "-b", "other-feature");
    stage(dir, "src/code.txt", "other branch\n");
    stage(dir, "apps/foo/intent/0004.md", "sneaky intent on non-main branch\n");
    gitIn(dir, "commit", "-q", "-m", "other feature");

    gitIn(dir, "checkout", "-q", "main");
    gitIn(dir, "checkout", "-q", "-b", "plan/1070-target");
    stage(dir, "src/code.txt", "target branch\n");
    gitIn(dir, "commit", "-q", "-m", "target work");

    installHook(dir);
    startConflictedMerge(dir, "other-feature");

    const res = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(res.status, 1, "merging a non-main branch with an intent file must fail");
    assert.match(res.stderr, /non-main/);
    assert.match(res.stderr, /git merge --abort/);
    assert.doesNotMatch(res.stderr, UNSAFE_RECOVERY);

    const commitRes = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.notEqual(commitRes.status, 0);

    // Unstaging/dropping the incoming non-main intent file must also be refused.
    gitIn(dir, "rm", "--cached", "apps/foo/intent/0004.md");
    const droppedRes = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(droppedRes.status, 1, "dropping non-main incoming intent file must fail");
    assert.match(droppedRes.stderr, /dropped or altered/);
    assert.match(droppedRes.stderr, /git merge --abort/);
    assert.doesNotMatch(droppedRes.stderr, UNSAFE_RECOVERY);
  });

  it("refuses dropping or editing an incoming main .env* file during a conflicted merge", () => {
    const dir = setupDivergedRepo("merge-env-tamper", {
      mainChanges: (repo) => {
        stage(repo, "apps/foo/.env.example", "SAFE=1\n");
      },
    });
    startConflictedMerge(dir, "main");

    // Dropping incoming main .env* file fails.
    gitIn(dir, "restore", "--staged", "apps/foo/.env.example");
    const dropped = runGuard(dir, { agent: "CODEX_THREAD_ID" });
    assert.equal(dropped.status, 1);
    assert.match(dropped.stderr, /\.env/);
    assert.match(dropped.stderr, /dropped/);

    // Modifying incoming main .env* file fails.
    stage(dir, "apps/foo/.env.example", "SAFE=tampered\n");
    const edited = runGuard(dir, { agent: "CODEX_THREAD_ID" });
    assert.equal(edited.status, 1);
    assert.match(edited.stderr, /\.env/);
    assert.match(edited.stderr, /modified/);

    // Restoring main's exact version succeeds.
    gitIn(dir, "checkout", "MERGE_HEAD", "--", "apps/foo/.env.example");
    const ok = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CODEX_THREAD_ID: "thread-env" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(gitIn(dir, "show", "HEAD:apps/foo/.env.example"), "SAFE=1");
  });

  it("preserves an unchanged HEAD protected file during a conflicted main merge and rejects altering it", () => {
    const dir = setupDivergedRepo("merge-head-protected", {
      branchChanges: (repo) => {
        stage(repo, "apps/foo/intent/0005.md", "bob wrote this on the branch\n");
      },
    });
    startConflictedMerge(dir, "main");

    // Keeping HEAD's intent file untouched succeeds.
    assert.equal(runGuard(dir, { agent: "CLAUDECODE" }).status, 0);

    // Altering HEAD's intent file during the merge fails.
    stage(dir, "apps/foo/intent/0005.md", "agent modified HEAD intent\n");
    const altered = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(altered.status, 1);
    assert.match(altered.stderr, /altered or dropped/);

    // Dropping HEAD's intent file fails.
    gitIn(dir, "rm", "-q", "-f", "apps/foo/intent/0005.md");
    const dropped = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(dropped.status, 1);
    assert.match(dropped.stderr, /altered or dropped/);

    // Restoring HEAD's exact version allows concluding the merge.
    gitIn(dir, "checkout", "HEAD", "--", "apps/foo/intent/0005.md");
    const commitRes = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(commitRes.status, 0, commitRes.stderr);
    assert.equal(
      gitIn(dir, "show", "HEAD:apps/foo/intent/0005.md"),
      "bob wrote this on the branch",
    );
  });

  it("handles conflicted merge of main inside a linked git worktree", () => {
    const mainRepo = makeRepo("wt-main-repo", { branch: "main" });
    stage(mainRepo, "src/code.txt", "base\n");
    gitIn(mainRepo, "commit", "-q", "-m", "base");

    const linkedWt = join(tmp, "wt-linked");
    gitIn(mainRepo, "worktree", "add", "-q", "-b", "plan/1070-wt", linkedWt, "main");
    stage(linkedWt, "src/code.txt", "worktree change\n");
    gitIn(linkedWt, "commit", "-q", "-m", "worktree work");

    stage(mainRepo, "src/code.txt", "main change\n");
    stage(mainRepo, "apps/foo/intent/0006.md", "bob intent in main\n");
    gitIn(mainRepo, "commit", "-q", "-m", "main work");

    installHook(mainRepo);
    startConflictedMerge(linkedWt, "main");

    const commitRes = gitRun(linkedWt, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(commitRes.status, 0, commitRes.stderr);
    assert.equal(gitIn(linkedWt, "show", "HEAD:apps/foo/intent/0006.md"), "bob intent in main");
  });

  it("refuses dropping or resurrecting protected files during octopus merges", () => {
    const dir = makeRepo("merge-octopus", { branch: "main" });
    stage(dir, "src/a.txt", "base\n");
    gitIn(dir, "commit", "-q", "-m", "base");

    gitIn(dir, "checkout", "-q", "-b", "branch-clean");
    stage(dir, "src/b.txt", "b\n");
    gitIn(dir, "commit", "-q", "-m", "b");

    gitIn(dir, "checkout", "-q", "main");
    gitIn(dir, "checkout", "-q", "-b", "branch-intent");
    stage(dir, "apps/foo/intent/0007.md", "intent on branch\n");
    gitIn(dir, "commit", "-q", "-m", "intent");

    gitIn(dir, "checkout", "-q", "main");
    gitIn(dir, "checkout", "-q", "-b", "plan/octopus");
    stage(dir, "src/c.txt", "c\n");
    gitIn(dir, "commit", "-q", "-m", "c");

    const mergeRes = gitRun(dir, ["merge", "--no-commit", "branch-clean", "branch-intent"]);
    assert.equal(mergeRes.status, 0, mergeRes.stderr);

    // Keeping the incoming intent file from one octopus parent fails.
    assert.equal(runGuard(dir, { agent: "CLAUDECODE" }).status, 1);

    // Dropping it from the index also fails.
    gitIn(dir, "rm", "--cached", "apps/foo/intent/0007.md");
    const droppedRes = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(droppedRes.status, 1);
    assert.match(droppedRes.stderr, /dropped or altered/);
  });

  it("allows non-main merge when only HEAD has a protected file and refuses altering HEAD's file", () => {
    const dir = makeRepo("merge-non-main-head-only", { branch: "main" });
    stage(dir, "src/code.txt", "base\n");
    gitIn(dir, "commit", "-q", "-m", "base");

    gitIn(dir, "checkout", "-q", "-b", "other-clean");
    stage(dir, "src/other.txt", "other\n");
    gitIn(dir, "commit", "-q", "-m", "other clean");

    gitIn(dir, "checkout", "-q", "main");
    gitIn(dir, "checkout", "-q", "-b", "plan/has-intent");
    stage(dir, "apps/foo/intent/0008.md", "bob on head\n");
    gitIn(dir, "commit", "-q", "-m", "head intent");

    const mergeRes = gitRun(dir, ["merge", "--no-commit", "other-clean"]);
    assert.equal(mergeRes.status, 0, mergeRes.stderr);
    assert.equal(runGuard(dir, { agent: "CLAUDECODE" }).status, 0);

    // Dropping HEAD's protected file during this non-main merge fails.
    gitIn(dir, "rm", "-q", "-f", "apps/foo/intent/0008.md");
    const dropped = runGuard(dir, { agent: "CLAUDECODE" });
    assert.equal(dropped.status, 1);
    assert.match(dropped.stderr, /altered, dropped, or invented/);
  });
});

describe("pre-commit-guard via real lefthook 2.2.2 hooks", () => {
  const gitRun = (cwd, args, env = gitEnv) =>
    spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
      cwd,
      env,
      encoding: "utf8",
    });

  const installRealLefthook = (dir) => {
    assert.equal(existsSync(LEFTHOOK_BIN), true, `expected lefthook binary at ${LEFTHOOK_BIN}`);
    const runCmd = JSON.stringify(`${JSON.stringify(process.execPath)} ${JSON.stringify(SCRIPT)}`);
    writeFileSync(
      join(dir, "lefthook.yml"),
      [
        "pre-commit:",
        "  commands:",
        "    agent-commit-guard:",
        `      run: ${runCmd}`,
        "commit-msg:",
        "  commands:",
        "    agent-commit-guard:",
        `      run: ${runCmd}`,
        "",
      ].join("\n"),
    );
    const installed = spawnSync(LEFTHOOK_BIN, ["install"], {
      cwd: dir,
      env: gitEnv,
      encoding: "utf8",
    });
    assert.equal(installed.status, 0, `lefthook install failed: ${installed.stderr}`);
  };

  it("repo lefthook.yml passes lefthook validate and wires pre-commit and commit-msg", () => {
    const validated = spawnSync(LEFTHOOK_BIN, ["validate"], {
      cwd: REPO_ROOT,
      env: gitEnv,
      encoding: "utf8",
    });
    assert.equal(validated.status, 0, `lefthook validate failed: ${validated.stderr}`);
    const config = readFileSync(join(REPO_ROOT, "lefthook.yml"), "utf8");
    assert.match(config, /^pre-commit:/m);
    assert.match(config, /^commit-msg:/m);
  });

  it("blocks empty-staged-diff intent drop and merge -s ours through real lefthook", () => {
    const setupCase = (name) => {
      const dir = makeRepo(name, { branch: "main" });
      stage(dir, "src/code.txt", "base\n");
      gitIn(dir, "commit", "-q", "-m", "base");

      gitIn(dir, "checkout", "-q", "-b", "plan/empty-diff");
      stage(dir, "src/code.txt", "branch side\n");
      gitIn(dir, "commit", "-q", "-m", "branch work");

      gitIn(dir, "checkout", "-q", "main");
      stage(dir, "src/code.txt", "main side\n");
      stage(dir, "apps/foo/intent/0002.md", "bob added on main\n");
      gitIn(dir, "commit", "-q", "-m", "main adds intent");

      gitIn(dir, "checkout", "-q", "plan/empty-diff");
      installRealLefthook(dir);
      return dir;
    };

    // Case 1: conflicted merge, keep HEAD's side of code.txt, git rm --cached intent -> empty staged diff!
    const dir1 = setupCase("lh-empty-staged-drop");
    const beforeHead1 = gitIn(dir1, "rev-parse", "HEAD");
    const merge1 = gitRun(dir1, ["merge", "main"], { ...gitEnv, CODEX_THREAD_ID: "t-empty" });
    assert.notEqual(merge1.status, 0);
    gitIn(dir1, "checkout", "--ours", "src/code.txt");
    gitIn(dir1, "add", "src/code.txt");
    gitIn(dir1, "rm", "--cached", "apps/foo/intent/0002.md");
    assert.equal(
      gitIn(dir1, "diff", "--cached", "--name-only"),
      "",
      "staged diff against HEAD must be empty to exercise Lefthook pre-commit skip",
    );

    const commit1 = gitRun(dir1, ["commit", "--no-edit"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-empty",
    });
    assert.notEqual(commit1.status, 0, "real lefthook must refuse empty-staged-diff intent drop");
    assert.match(commit1.stderr, /dropped/);
    assert.match(commit1.stderr, /git merge --abort/);
    assert.equal(gitIn(dir1, "rev-parse", "HEAD"), beforeHead1);

    // Safe recovery: abort, re-merge preserving intent, squash into main deletes nothing.
    gitIn(dir1, "merge", "--abort");
    rmSync(join(dir1, "apps/foo/intent/0002.md"), { force: true });
    const remerge = gitRun(dir1, ["merge", "main"], { ...gitEnv, CODEX_THREAD_ID: "t-empty" });
    assert.notEqual(remerge.status, 0);
    gitIn(dir1, "checkout", "--ours", "src/code.txt");
    gitIn(dir1, "add", "src/code.txt");
    const okCommit = gitRun(dir1, ["commit", "--no-edit"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-empty",
    });
    assert.equal(okCommit.status, 0, okCommit.stderr);
    gitIn(dir1, "checkout", "-q", "main");
    gitIn(dir1, "merge", "--squash", "plan/empty-diff");
    assert.doesNotMatch(gitIn(dir1, "diff", "--cached", "--name-status"), /^D\tapps\/foo\/intent/m);

    // Case 2: git merge -s ours --no-commit main followed by git commit --no-edit (empty staged diff).
    const dir2 = setupCase("lh-merge-ours-no-commit");
    const beforeHead2 = gitIn(dir2, "rev-parse", "HEAD");
    const oursNoCommit = gitRun(dir2, ["merge", "-s", "ours", "--no-commit", "main"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-ours",
    });
    assert.equal(oursNoCommit.status, 0, oursNoCommit.stderr);
    assert.equal(gitIn(dir2, "diff", "--cached", "--name-only"), "");
    const commit2 = gitRun(dir2, ["commit", "--no-edit"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-ours",
    });
    assert.notEqual(commit2.status, 0, "real lefthook must refuse merge -s ours --no-commit");
    assert.match(commit2.stderr, /dropped/);
    assert.equal(gitIn(dir2, "rev-parse", "HEAD"), beforeHead2);

    // Case 3: clean git merge -s ours --no-edit main (auto-commit merge, pre-merge-commit/commit-msg).
    const dir3 = setupCase("lh-merge-ours-auto");
    const beforeHead3 = gitIn(dir3, "rev-parse", "HEAD");
    const oursAuto = gitRun(dir3, ["merge", "-s", "ours", "--no-edit", "main"], {
      ...gitEnv,
      CLAUDECODE: "1",
    });
    assert.notEqual(oursAuto.status, 0, "real lefthook must refuse auto-commit merge -s ours");
    assert.match(oursAuto.stderr, /dropped/);
    assert.equal(gitIn(dir3, "rev-parse", "HEAD"), beforeHead3);

    // Case 4: git commit --allow-empty on main (empty staged diff on main).
    const dir4 = makeRepo("lh-empty-on-main", { branch: "main" });
    installRealLefthook(dir4);
    const emptyMain = gitRun(dir4, ["commit", "--allow-empty", "-m", "empty"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-main",
    });
    assert.notEqual(emptyMain.status, 0, "real lefthook must refuse --allow-empty on main");
    assert.match(emptyMain.stderr, /direct commit on main refused/);

    // Human --allow-empty on main still succeeds.
    const humanEmpty = gitRun(dir4, ["commit", "--allow-empty", "-m", "human empty"], gitEnv);
    assert.equal(humanEmpty.status, 0, humanEmpty.stderr);
  });

  it("blocks non-main merge drop of a copy branch that already merged main through real lefthook", () => {
    const dir = makeRepo("lh-non-main-copy-drop", { branch: "main" });
    stage(dir, "src/code.txt", "base\n");
    gitIn(dir, "commit", "-q", "-m", "base");

    gitIn(dir, "checkout", "-q", "-b", "plan/a");
    stage(dir, "src/code.txt", "plan-a\n");
    gitIn(dir, "commit", "-q", "-m", "plan a");

    gitIn(dir, "checkout", "-q", "-b", "plan/copy");

    gitIn(dir, "checkout", "-q", "main");
    stage(dir, "src/code.txt", "main-change\n");
    stage(dir, "apps/foo/intent/0002.md", "bob intent on main\n");
    gitIn(dir, "commit", "-q", "-m", "main adds intent");

    // plan/copy merges main cleanly/resolved, preserving main's intent file.
    gitIn(dir, "checkout", "-q", "plan/copy");
    gitRun(dir, ["merge", "main"]);
    stage(dir, "src/code.txt", "copy-resolved\n");
    gitIn(dir, "commit", "-q", "--no-edit");

    // plan/a advances independently, then merges plan/copy (non-main MERGE_HEAD).
    gitIn(dir, "checkout", "-q", "plan/a");
    stage(dir, "src/extra.txt", "extra\n");
    gitIn(dir, "commit", "-q", "-m", "plan a extra");
    installRealLefthook(dir);

    const beforeHead = gitIn(dir, "rev-parse", "HEAD");

    // Attempt 1: auto-commit merge of plan/copy carrying main's intent file -> refused.
    const autoMerge = gitRun(dir, ["merge", "--no-edit", "plan/copy"], {
      ...gitEnv,
      CLAUDECODE: "1",
    });
    assert.notEqual(autoMerge.status, 0, "merging non-main branch carrying intent must fail");
    assert.match(autoMerge.stderr, /non-main/);
    assert.equal(gitIn(dir, "rev-parse", "HEAD"), beforeHead);

    // Attempt 2: unstage/drop the intent file while src/code.txt is still staged -> refused.
    gitIn(dir, "rm", "--cached", "apps/foo/intent/0002.md");
    const dropWithStaged = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.notEqual(
      dropWithStaged.status,
      0,
      "unstaging intent during non-main merge must still fail",
    );
    assert.match(dropWithStaged.stderr, /dropped or altered/);
    assert.equal(gitIn(dir, "rev-parse", "HEAD"), beforeHead);

    // Attempt 3: revert src/code.txt to HEAD as well (empty staged diff) -> refused via commit-msg.
    gitIn(dir, "checkout", "HEAD", "--", "src/code.txt");
    assert.equal(gitIn(dir, "diff", "--cached", "--name-only"), "");
    const dropEmptyStaged = gitRun(dir, ["commit", "--no-edit"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-non-main",
    });
    assert.notEqual(
      dropEmptyStaged.status,
      0,
      "empty-staged-diff non-main merge drop must fail via real lefthook",
    );
    assert.match(dropEmptyStaged.stderr, /dropped or altered/);
    assert.equal(gitIn(dir, "rev-parse", "HEAD"), beforeHead);

    // Attempt 4: git merge -s ours --no-edit plan/copy -> refused via pre-merge-commit/commit-msg.
    gitIn(dir, "merge", "--abort");
    rmSync(join(dir, "apps/foo/intent/0002.md"), { force: true });
    const oursNonMain = gitRun(dir, ["merge", "-s", "ours", "--no-edit", "plan/copy"], {
      ...gitEnv,
      CODEX_THREAD_ID: "t-non-main",
    });
    assert.notEqual(oursNonMain.status, 0, "merge -s ours of non-main branch must fail");
    assert.equal(gitIn(dir, "rev-parse", "HEAD"), beforeHead);

    // Safe recovery: abort, merge main directly first, then merge plan/copy -> succeeds cleanly
    // and squashing back into main preserves bob's intent file (no D).
    gitIn(dir, "merge", "--abort");
    const mergeMain = gitRun(dir, ["merge", "main"], { ...gitEnv, CLAUDECODE: "1" });
    assert.notEqual(mergeMain.status, 0);
    stage(dir, "src/code.txt", "plan-a-with-main\n");
    const commitMain = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(commitMain.status, 0, commitMain.stderr);

    const mergeCopyAfterMain = gitRun(dir, ["merge", "--no-edit", "plan/copy"], {
      ...gitEnv,
      CLAUDECODE: "1",
    });
    if (mergeCopyAfterMain.status !== 0) {
      stage(dir, "src/code.txt", "plan-a-final\n");
      const commitCopy = gitRun(dir, ["commit", "--no-edit"], { ...gitEnv, CLAUDECODE: "1" });
      assert.equal(commitCopy.status, 0, commitCopy.stderr);
    }

    assert.equal(gitIn(dir, "show", "HEAD:apps/foo/intent/0002.md"), "bob intent on main");
    gitIn(dir, "checkout", "-q", "main");
    gitIn(dir, "merge", "--squash", "plan/a");
    assert.doesNotMatch(gitIn(dir, "diff", "--cached", "--name-status"), /^D\tapps\/foo\/intent/m);
  });

  it("allows clean auto-commit merge of main adding an intent file through real lefthook", () => {
    const dir = makeRepo("lh-clean-main-merge", { branch: "main" });
    stage(dir, "src/base.txt", "base\n");
    gitIn(dir, "commit", "-q", "-m", "base");

    gitIn(dir, "checkout", "-q", "-b", "plan/clean");
    stage(dir, "src/branch.txt", "branch\n");
    gitIn(dir, "commit", "-q", "-m", "branch work");

    gitIn(dir, "checkout", "-q", "main");
    stage(dir, "apps/foo/intent/0009.md", "bob clean merge intent\n");
    gitIn(dir, "commit", "-q", "-m", "main adds intent");

    gitIn(dir, "checkout", "-q", "plan/clean");
    installRealLefthook(dir);

    const mergeRes = gitRun(dir, ["merge", "--no-edit", "main"], { ...gitEnv, CLAUDECODE: "1" });
    assert.equal(mergeRes.status, 0, `clean merge of main must succeed: ${mergeRes.stderr}`);
    assert.equal(gitIn(dir, "show", "HEAD:apps/foo/intent/0009.md"), "bob clean merge intent");
  });
});
