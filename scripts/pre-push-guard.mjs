// Git pre-push hook (lefthook.yml): inside an agent session, refuse a push to main and a push that
// is not a fast-forward (AGENTS.md, Rules: no force-push; main changes only by merged PR). It backs
// up .agents/hooks/no-agent-merge.mjs for tools that run no PreToolUse hooks, because git runs it
// whatever started the push.
//
// Git passes the remote name and URL as arguments and one line per ref on stdin:
//   <local ref> <local sha> <remote ref> <remote sha>
// An all-zero local sha deletes the remote ref; an all-zero remote sha creates it.
//
// Agent sessions are detected via scripts/agent-session.mjs (Claude, Codex, Antigravity). A
// person pushing from their own terminal is not checked.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isAgentSession } from "./agent-session.mjs";

const ZERO = /^0+$/;
const MAIN = "refs/heads/main";

const WHY =
  "Agents never force-push or push to main (AGENTS.md, Rules). Push your own branch with new commits on top and open a PR.";

export { isAgentSession };

/**
 * Whether `remoteSha` is an ancestor of `localSha` in the repo at `cwd`: `{ ok: true }`,
 * `{ ok: false }`, or `{ ok: false, error }` with git's own message when git could not tell.
 */
const fastForward = (cwd, remoteSha, localSha) => {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", remoteSha, localSha], {
    cwd,
    encoding: "utf8",
  });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status === 0) return { ok: true };
  if (result.status === 1) return { ok: false };
  const message =
    (result.stderr || "").trim() || `git exited with ${result.status ?? result.signal}`;
  return { ok: false, error: message };
};

/** The reasons to refuse the ref updates git passes on stdin; empty when the push may go. */
export const problems = (stdin, cwd) => {
  const found = [];
  for (const line of stdin.split("\n")) {
    if (!line.trim()) continue;
    const [, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
    if (!localSha || !remoteRef || !remoteSha) {
      found.push(`git passed a ref line this hook cannot read: "${line}"`);
    } else if (remoteRef === MAIN) {
      found.push(`${remoteRef}: agents never push to main`);
    } else if (!ZERO.test(localSha) && !ZERO.test(remoteSha)) {
      const { ok, error } = fastForward(cwd, remoteSha, localSha);
      if (error) {
        found.push(
          `${remoteRef}: could not check that this is a fast-forward of ${remoteSha} (git: ${error}). Run git fetch and push again.`,
        );
      } else if (!ok) {
        found.push(`${remoteRef}: not a fast-forward of the remote, so it would overwrite commits`);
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
    // No such path: this file was imported, not run.
    return false;
  }
};

if (isMain()) {
  if (isAgentSession()) {
    try {
      const found = problems(readFileSync(0, "utf8"), process.cwd());
      if (found.length > 0) {
        for (const reason of found) process.stderr.write(`pre-push: ${reason}\n`);
        process.stderr.write(`pre-push: push refused. ${WHY}\n`);
        process.exit(1);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`pre-push: the check failed (${message}), so the push is refused.\n`);
      process.exit(1);
    }
  }
}
