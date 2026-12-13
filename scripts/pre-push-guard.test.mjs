// scripts/pre-push-guard.mjs (issue #977): in an agent session, a push to main and a push that is
// not a fast-forward are refused. Fixture refs in a throwaway repo; no remote, no network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_ENV_VARS, PROVIDER_ENV_VARS, stripAgentEnv } from "./agent-session.mjs";

// The commit hook exports GIT_DIR and GIT_INDEX_FILE; left in place, the fixture's git calls would
// write to the real repo.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_") || name === "BLOODTOWER_HOME") delete process.env[name];
}

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "pre-push-guard.mjs");
const ZERO = "0".repeat(40);

let repo;
// base ← ahead (a fast-forward of base); base ← sideways (diverged from ahead).
let base;
let ahead;
let sideways;

const git = (...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: repo,
    encoding: "utf8",
  }).trim();

before(() => {
  repo = mkdtempSync(join(tmpdir(), "pre-push-guard-"));
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  base = git("rev-parse", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "ahead");
  ahead = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "side", base);
  git("commit", "-q", "--allow-empty", "-m", "sideways");
  sideways = git("rev-parse", "HEAD");
});
after(() => rmSync(repo, { recursive: true, force: true }));

/** Runs the hook as git would: remote name and URL as arguments, one ref update per stdin line. */
const prePush = (lines, { agent = "CLAUDECODE", value = "1", extraEnv = {} } = {}) => {
  const env = { ...stripAgentEnv(process.env), ...extraEnv };
  if (agent) env[agent] = value;
  return spawnSync(process.execPath, [SCRIPT, "origin", "git@example.invalid:o/r.git"], {
    cwd: repo,
    input: lines.map((line) => `${line}\n`).join(""),
    encoding: "utf8",
    env,
  });
};
const update = (localRef, localSha, remoteRef, remoteSha) =>
  `${localRef} ${localSha} ${remoteRef} ${remoteSha}`;

describe("pre-push-guard in an agent session", () => {
  it("allows a new plan branch", () => {
    const res = prePush([update("refs/heads/plan/1-x", ahead, "refs/heads/plan/1-x", ZERO)]);
    assert.equal(res.status, 0, res.stderr);
  });

  it("allows a fast-forward of an existing branch", () => {
    const res = prePush([update("refs/heads/plan/1-x", ahead, "refs/heads/plan/1-x", base)]);
    assert.equal(res.status, 0, res.stderr);
  });

  it("allows deleting a branch that is not main, and an empty push", () => {
    assert.equal(prePush([update("(delete)", ZERO, "refs/heads/plan/old", base)]).status, 0);
    assert.equal(prePush([]).status, 0);
  });

  it("rejects a push that is not a fast-forward", () => {
    const res = prePush([update("refs/heads/side", sideways, "refs/heads/plan/1-x", ahead)]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /not a fast-forward/);
    assert.match(res.stderr, /refs\/heads\/plan\/1-x/);
  });

  it("rejects a push over a remote commit this repo does not have, and shows git's error", () => {
    const unknown = "1234567890abcdef1234567890abcdef12345678";
    const res = prePush([update("refs/heads/plan/1-x", ahead, "refs/heads/plan/1-x", unknown)]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /could not check/);
    assert.match(res.stderr, /git fetch/);
    // Git's own message, not a guess (decision 0003).
    assert.match(res.stderr, /fatal: /);
  });

  it("still checks when run through a symlink to the script", () => {
    const link = join(repo, "linked-pre-push.mjs");
    symlinkSync(SCRIPT, link);
    const env = { ...process.env, CLAUDECODE: "1" };
    const res = spawnSync(process.execPath, [link, "origin", "x"], {
      cwd: repo,
      input: `${update("refs/heads/main", ahead, "refs/heads/main", base)}\n`,
      encoding: "utf8",
      env,
    });
    assert.equal(res.status, 1, res.stderr);
  });

  it("rejects a push to main, even a fast-forward or a new main", () => {
    for (const remoteSha of [base, ZERO]) {
      const res = prePush([update("refs/heads/main", ahead, "refs/heads/main", remoteSha)]);
      assert.equal(res.status, 1, remoteSha);
      assert.match(res.stderr, /main/);
      assert.match(res.stderr, /AGENTS\.md/);
    }
  });

  it("rejects deleting main", () => {
    const res = prePush([update("(delete)", ZERO, "refs/heads/main", base)]);
    assert.equal(res.status, 1);
  });

  it("rejects the whole push when one of its refs breaks a rule", () => {
    const res = prePush([
      update("refs/heads/plan/1-x", ahead, "refs/heads/plan/1-x", ZERO),
      update("refs/heads/main", ahead, "refs/heads/main", base),
    ]);
    assert.equal(res.status, 1);
  });

  it("treats every verified Claude, Codex, and Antigravity session variable as an agent session", () => {
    const toMain = update("refs/heads/main", ahead, "refs/heads/main", base);
    const forced = update("refs/heads/side", sideways, "refs/heads/plan/1-x", ahead);
    for (const agent of AGENT_ENV_VARS) {
      assert.equal(prePush([toMain], { agent }).status, 1, `main push blocked for ${agent}`);
      assert.equal(prePush([forced], { agent }).status, 1, `force push blocked for ${agent}`);
    }
    for (const agent of PROVIDER_ENV_VARS.codex) {
      assert.equal(
        prePush([toMain], { agent, value: "" }).status,
        1,
        `empty ${agent} still blocks`,
      );
    }
  });
});

describe("pre-push-guard outside an agent session", () => {
  it("allows a push to main and a forced push in ordinary human sessions", () => {
    const toMain = update("refs/heads/main", ahead, "refs/heads/main", base);
    const forced = update("refs/heads/side", sideways, "refs/heads/plan/1-x", ahead);
    assert.equal(prePush([toMain, forced], { agent: null }).status, 0);
    assert.equal(
      prePush([toMain, forced], {
        agent: null,
        extraEnv: {
          CODEX_HOME: "/Users/bob/.codex",
          OPENAI_API_KEY: "sk-test",
          CLAUDE_AGENT_SDK_VERSION: "0.2.0",
          CI: "true",
        },
      }).status,
      0,
    );
  });
});
