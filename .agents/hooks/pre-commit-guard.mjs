// Git pre-commit guard (lefthook.yml): inside a recognized agent session (Claude, Codex,
// Antigravity), refuse direct commits on `main` and refuse staging protected `apps/*/intent/**`
// or `.env*` files. This backs up PreToolUse guards for tools that run no PreToolUse hooks
// (such as Codex without `.codex/hooks.json`). Human commits are unaffected.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { isAgentSession } from "../../scripts/agent-session.mjs";

const INTENT_PATH = /^apps\/[^/]+\/intent(?:\/|$)/;
const MAIN_WHY =
  "Agents never commit directly to main (AGENTS.md, Rules). Switch to a feature or plan branch and open a PR.";
const INTENT_WHY =
  "Intent is written by Bob only (AGENTS.md, docs/sdlc.md). Unstage intent files and put design changes in spec.md instead.";
const ENV_WHY =
  "Secrets belong in env only and .env* files are off limits to agents (AGENTS.md, docs/sdlc.md).";

export { isAgentSession };

const runGit = (cwd, args, env) => {
  const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  if (result.error) return { ok: false, error: result.error.message, status: null, stdout: "" };
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? "",
    error: (result.stderr ?? "").trim() || `git exited with ${result.status ?? result.signal}`,
  };
};

/**
 * Resolves the branch being committed to, handling unborn branches (initial commit) as well as
 * normal branches and detached HEAD. Fails closed when git cannot report the branch.
 */
const resolveCommitBranch = (cwd, env) => {
  const symbolic = runGit(cwd, ["symbolic-ref", "--short", "HEAD"], env);
  if (symbolic.ok) return { ok: true, branch: symbolic.stdout.trim() };

  const abbrev = runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], env);
  if (abbrev.ok) return { ok: true, branch: abbrev.stdout.trim() };

  return { ok: false, error: abbrev.error || symbolic.error };
};

/** Lists repo-relative staged paths (including deletions/renames) without renaming collapse. */
const listStagedFiles = (cwd, env) => {
  const res = runGit(cwd, ["diff", "--cached", "--name-only", "--no-renames", "-z"], env);
  if (!res.ok) return { ok: false, error: res.error, files: [] };
  const files = res.stdout
    .split("\0")
    .filter(Boolean)
    .map((file) => file.replaceAll("\\", "/"));
  return { ok: true, files };
};

/** Checks the current branch and staged paths in `cwd`. Returns a list of refusal reasons. */
export const problems = (cwd = process.cwd(), env = process.env) => {
  const found = [];

  const branchResult = resolveCommitBranch(cwd, env);
  if (!branchResult.ok) {
    found.push(`could not determine current branch (git: ${branchResult.error})`);
  } else if (branchResult.branch === "main") {
    found.push(`main: direct commit on main refused. ${MAIN_WHY}`);
  }

  const stagedResult = listStagedFiles(cwd, env);
  if (!stagedResult.ok) {
    found.push(`could not inspect staged files (git: ${stagedResult.error})`);
  } else {
    for (const file of stagedResult.files) {
      if (INTENT_PATH.test(file)) {
        found.push(`${file}: staged intent file refused. ${INTENT_WHY}`);
      }
      if (basename(file).startsWith(".env")) {
        found.push(`${file}: staged .env file refused. ${ENV_WHY}`);
      }
    }
  }

  return found;
};

/** True when this file is the script node was asked to run, even through a symlink. */
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isMain()) {
  if (isAgentSession()) {
    try {
      const found = problems(process.cwd(), process.env);
      if (found.length > 0) {
        for (const reason of found) process.stderr.write(`pre-commit-guard: ${reason}\n`);
        process.exit(1);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `pre-commit-guard: the check failed (${message}), so the commit is refused.\n`,
      );
      process.exit(1);
    }
  }
}
