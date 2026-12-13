// Git commit/merge guard (lefthook.yml: pre-commit, commit-msg): inside a
// recognized agent session (Claude, Codex, Antigravity), refuse direct commits on `main` and
// refuse staging, editing, or dropping protected `apps/*/intent/**` or `.env*` files. This backs
// up PreToolUse guards for tools that run no PreToolUse hooks (such as Codex without
// `.codex/hooks.json`). Human commits are unaffected.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isAgentSession } from "../../scripts/agent-session.mjs";

const INTENT_PATH = /^apps\/[^/]+\/intent(?:\/|$)/;
const MAIN_WHY =
  "Agents never commit directly to main (AGENTS.md, Rules). Switch to a feature or plan branch and open a PR.";
const INTENT_WHY_CORE = "Intent is written by Bob only (AGENTS.md, docs/sdlc.md).";
const INTENT_WHY = `${INTENT_WHY_CORE} Ask Bob to remove or revert the staged intent change, and put design changes in spec.md instead.`;
const ENV_WHY =
  "Secrets belong in env only and .env* files are off limits to agents (AGENTS.md, docs/sdlc.md). Ask Bob if a variable needs to be set.";
const MERGE_ABORT_REMERGE =
  "Abort with `git merge --abort` and re-merge main without touching protected files (or ask Bob).";
const MERGE_ABORT_NON_MAIN =
  "Only unmodified incoming protected files from main are permitted in a merge; abort with `git merge --abort` (merge main directly first if this change came from main, or ask Bob).";
const MAIN_REFS = ["refs/heads/main", "refs/remotes/origin/main"];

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

const protectedKinds = (file) => {
  const kinds = [];
  if (INTENT_PATH.test(file)) kinds.push("intent");
  if (basename(file).startsWith(".env")) kinds.push(".env");
  return kinds;
};

const kindLabel = (kinds) => {
  if (kinds.length === 2) return "intent/.env file";
  return kinds[0] === "intent" ? "intent file" : ".env file";
};

const whyForKinds = (kinds) =>
  kinds.map((kind) => (kind === "intent" ? INTENT_WHY_CORE : ENV_WHY)).join(" ");

const parseNulPaths = (stdout) =>
  stdout
    .split("\0")
    .filter(Boolean)
    .map((file) => file.replaceAll("\\", "/"));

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

const resolveTopLevel = (cwd, env) => {
  const top = runGit(cwd, ["rev-parse", "--show-toplevel"], env);
  if (!top.ok || !top.stdout.trim()) return { ok: false, error: top.error };
  return { ok: true, root: top.stdout.trim() };
};

/** Lists repo-relative staged paths (including deletions/renames) without renaming collapse. */
const listStagedFiles = (cwd, env) => {
  const res = runGit(cwd, ["diff", "--cached", "--name-only", "--no-renames", "-z"], env);
  if (!res.ok) return { ok: false, error: res.error, files: [] };
  return { ok: true, files: parseNulPaths(res.stdout) };
};

const listDiffFiles = (cwd, env, fromRev, toRev) => {
  const res = runGit(cwd, ["diff", "--name-only", "--no-renames", "-z", fromRev, toRev], env);
  if (!res.ok) return { ok: false, error: res.error, files: [] };
  return { ok: true, files: parseNulPaths(res.stdout) };
};

const listUnmergedFiles = (cwd, env) => {
  const res = runGit(cwd, ["ls-files", "--unmerged", "-z"], env);
  if (!res.ok) return { ok: false, error: res.error, files: [] };
  const files = new Set();
  for (const raw of res.stdout.split("\0").filter(Boolean)) {
    const tab = raw.indexOf("\t");
    if (tab !== -1) files.add(raw.slice(tab + 1).replaceAll("\\", "/"));
  }
  return { ok: true, files: [...files] };
};

/**
 * Checks whether a merge is in progress (`MERGE_HEAD` exists) and, if so, whether `MERGE_HEAD`
 * is a single verified commit that is an ancestor of `refs/heads/main` or `refs/remotes/origin/main`.
 */
const readMergeState = (repoRoot, env) => {
  const gitPath = runGit(repoRoot, ["rev-parse", "--git-path", "MERGE_HEAD"], env);
  if (!gitPath.ok || !gitPath.stdout.trim()) {
    return { ok: false, error: gitPath.error };
  }
  const mergeHeadFile = resolve(repoRoot, gitPath.stdout.trim());
  if (!existsSync(mergeHeadFile)) return { ok: true, merging: false };

  let raw;
  try {
    raw = readFileSync(mergeHeadFile, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `could not read MERGE_HEAD (${message})` };
  }

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return { ok: false, error: "MERGE_HEAD is empty" };

  const mergeHeads = [];
  for (const line of lines) {
    const verified = runGit(
      repoRoot,
      ["rev-parse", "--verify", "--quiet", `${line}^{commit}`],
      env,
    );
    if (!verified.ok || !verified.stdout.trim()) {
      return {
        ok: false,
        error: `MERGE_HEAD entry "${line}" is not a valid commit (${verified.error})`,
      };
    }
    mergeHeads.push(verified.stdout.trim());
  }

  if (mergeHeads.length > 1) {
    return { ok: true, merging: true, onMain: false, octopus: true, mergeHeads };
  }

  const mergeHead = mergeHeads[0];

  let onMain = false;
  for (const ref of MAIN_REFS) {
    const refCheck = runGit(repoRoot, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], env);
    if (!refCheck.ok) {
      if (refCheck.status === 1) continue;
      return { ok: false, error: `could not inspect ${ref} (${refCheck.error})` };
    }
    const anc = runGit(repoRoot, ["merge-base", "--is-ancestor", mergeHead, ref], env);
    if (anc.status === 0) {
      onMain = true;
      break;
    }
    if (anc.status !== 1) {
      return { ok: false, error: `could not verify MERGE_HEAD against ${ref} (${anc.error})` };
    }
  }

  return { ok: true, merging: true, onMain, octopus: false, mergeHead, mergeHeads };
};

const readTreeObject = (repoRoot, env, rev, file) => {
  const res = runGit(repoRoot, ["--literal-pathspecs", "ls-tree", "-z", rev, "--", file], env);
  if (!res.ok) return { ok: false, error: res.error, entry: null };
  for (const raw of res.stdout.split("\0").filter(Boolean)) {
    const tab = raw.indexOf("\t");
    if (tab === -1) return { ok: false, error: `unexpected ls-tree output: ${raw}`, entry: null };
    const meta = raw.slice(0, tab).split(" ");
    const entryPath = raw.slice(tab + 1).replaceAll("\\", "/");
    if (meta.length < 3) {
      return { ok: false, error: `unexpected ls-tree metadata: ${raw}`, entry: null };
    }
    if (entryPath === file) {
      return { ok: true, entry: { mode: meta[0], type: meta[1], hash: meta[2] } };
    }
  }
  return { ok: true, entry: null };
};

const readIndexObject = (repoRoot, env, file) => {
  const res = runGit(
    repoRoot,
    ["--literal-pathspecs", "ls-files", "--stage", "-z", "--", file],
    env,
  );
  if (!res.ok) return { ok: false, error: res.error, entry: null };
  let stageZero = null;
  for (const raw of res.stdout.split("\0").filter(Boolean)) {
    const tab = raw.indexOf("\t");
    if (tab === -1) return { ok: false, error: `unexpected ls-files output: ${raw}`, entry: null };
    const meta = raw.slice(0, tab).split(" ");
    const entryPath = raw.slice(tab + 1).replaceAll("\\", "/");
    if (meta.length < 3) {
      return { ok: false, error: `unexpected ls-files metadata: ${raw}`, entry: null };
    }
    if (entryPath !== file) continue;
    const [mode, hash, stage] = meta;
    if (stage !== "0") return { ok: true, entry: { unmerged: true } };
    stageZero = { mode, hash, unmerged: false };
  }
  return { ok: true, entry: stageZero };
};

const sameObject = (a, b) => {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (a.unmerged || b.unmerged) return false;
  return a.mode === b.mode && a.hash === b.hash;
};

const checkMainMergeProtectedFiles = (repoRoot, env, mergeHead, found) => {
  const headVerify = runGit(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], env);
  if (!headVerify.ok || !headVerify.stdout.trim()) {
    found.push(`could not resolve HEAD during merge (git: ${headVerify.error})`);
    return;
  }

  const baseRes = runGit(repoRoot, ["merge-base", "HEAD", mergeHead], env);
  if (!baseRes.ok || !baseRes.stdout.trim()) {
    found.push(
      `could not determine merge base between HEAD and MERGE_HEAD (git: ${baseRes.error})`,
    );
    return;
  }
  const mergeBase = baseRes.stdout.trim();

  const headDiff = listDiffFiles(repoRoot, env, mergeBase, "HEAD");
  if (!headDiff.ok) {
    found.push(`could not inspect HEAD changes against merge base (git: ${headDiff.error})`);
    return;
  }
  const mergeDiff = listDiffFiles(repoRoot, env, mergeBase, mergeHead);
  if (!mergeDiff.ok) {
    found.push(`could not inspect MERGE_HEAD changes against merge base (git: ${mergeDiff.error})`);
    return;
  }
  const headToMergeDiff = listDiffFiles(repoRoot, env, "HEAD", mergeHead);
  if (!headToMergeDiff.ok) {
    found.push(`could not inspect HEAD against MERGE_HEAD (git: ${headToMergeDiff.error})`);
    return;
  }
  const staged = listStagedFiles(repoRoot, env);
  if (!staged.ok) {
    found.push(`could not inspect staged files (git: ${staged.error})`);
    return;
  }
  const unmerged = listUnmergedFiles(repoRoot, env);
  if (!unmerged.ok) {
    found.push(`could not inspect unmerged index entries (git: ${unmerged.error})`);
    return;
  }

  const candidates = new Set([
    ...headDiff.files,
    ...mergeDiff.files,
    ...headToMergeDiff.files,
    ...staged.files,
    ...unmerged.files,
  ]);
  const protectedFiles = [...candidates].filter((file) => protectedKinds(file).length > 0).sort();

  for (const file of protectedFiles) {
    const baseObj = readTreeObject(repoRoot, env, mergeBase, file);
    const headObj = readTreeObject(repoRoot, env, "HEAD", file);
    const mergeObj = readTreeObject(repoRoot, env, mergeHead, file);
    const indexObj = readIndexObject(repoRoot, env, file);

    if (!baseObj.ok || !headObj.ok || !mergeObj.ok || !indexObj.ok) {
      const detail = baseObj.error || headObj.error || mergeObj.error || indexObj.error;
      found.push(`${file}: could not verify protected file state during merge (git: ${detail})`);
      continue;
    }

    const kinds = protectedKinds(file);
    const label = kindLabel(kinds);
    const why = whyForKinds(kinds);

    if (indexObj.entry?.unmerged) {
      found.push(
        `${file}: unmerged conflict on protected ${label} refused during merge. Agents cannot resolve conflicts on protected files; abort with \`git merge --abort\` and ask Bob. ${why}`,
      );
      continue;
    }

    const headChanged = !sameObject(headObj.entry, baseObj.entry);
    const mergeChanged = !sameObject(mergeObj.entry, baseObj.entry);

    if (mergeChanged && !headChanged) {
      if (sameObject(indexObj.entry, mergeObj.entry)) continue;
      if (mergeObj.entry !== null && indexObj.entry === null) {
        found.push(
          `${file}: incoming main ${label} was dropped from the merge commit. ${MERGE_ABORT_REMERGE} ${why}`,
        );
      } else if (mergeObj.entry !== null && indexObj.entry !== null) {
        found.push(
          `${file}: incoming main ${label} was modified during the merge. ${MERGE_ABORT_REMERGE} ${why}`,
        );
      } else {
        found.push(
          `${file}: ${label} deleted on main was resurrected in the merge commit. ${MERGE_ABORT_REMERGE} ${why}`,
        );
      }
      continue;
    }

    if (headChanged && !mergeChanged) {
      if (sameObject(indexObj.entry, headObj.entry)) continue;
      if (headObj.entry === null) {
        found.push(
          `${file}: protected ${label} deleted on HEAD was resurrected during the merge. ${MERGE_ABORT_REMERGE} ${why}`,
        );
      } else {
        found.push(
          `${file}: protected ${label} on HEAD was altered or dropped during the merge. ${MERGE_ABORT_REMERGE} ${why}`,
        );
      }
      continue;
    }

    if (!headChanged && !mergeChanged) {
      if (sameObject(indexObj.entry, headObj.entry)) continue;
      found.push(
        `${file}: invented ${label} change refused during merge. ${MERGE_ABORT_REMERGE} ${why}`,
      );
      continue;
    }

    // Both HEAD and MERGE_HEAD changed this protected path since merge-base.
    if (!sameObject(headObj.entry, mergeObj.entry)) {
      found.push(
        `${file}: conflict on protected ${label} between HEAD and main refused. Agents cannot resolve conflicts on protected files; abort with \`git merge --abort\` and ask Bob. ${why}`,
      );
    } else if (!sameObject(indexObj.entry, headObj.entry)) {
      found.push(
        `${file}: protected ${label} was altered during the merge. ${MERGE_ABORT_REMERGE} ${why}`,
      );
    }
  }
};

const checkNonMainMergeProtectedFiles = (repoRoot, env, mergeHeads, found) => {
  const headVerify = runGit(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], env);
  if (!headVerify.ok || !headVerify.stdout.trim()) {
    found.push(`could not resolve HEAD during merge (git: ${headVerify.error})`);
    return;
  }

  const staged = listStagedFiles(repoRoot, env);
  if (!staged.ok) {
    found.push(`could not inspect staged files (git: ${staged.error})`);
    return;
  }
  const unmerged = listUnmergedFiles(repoRoot, env);
  if (!unmerged.ok) {
    found.push(`could not inspect unmerged index entries (git: ${unmerged.error})`);
    return;
  }

  const candidates = new Set([...staged.files, ...unmerged.files]);
  const parents = [];
  for (const mergeHead of mergeHeads) {
    const headToMerge = listDiffFiles(repoRoot, env, "HEAD", mergeHead);
    if (!headToMerge.ok) {
      found.push(`could not inspect HEAD against MERGE_HEAD (git: ${headToMerge.error})`);
      return;
    }
    for (const file of headToMerge.files) candidates.add(file);

    const basesRes = runGit(repoRoot, ["merge-base", "--all", "HEAD", mergeHead], env);
    if (!basesRes.ok) {
      found.push(
        `could not determine merge base between HEAD and MERGE_HEAD (git: ${basesRes.error})`,
      );
      return;
    }
    const bases = basesRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (bases.length === 0) {
      found.push("could not determine merge base between HEAD and MERGE_HEAD");
      return;
    }
    parents.push({ mergeHead, bases });
  }

  const protectedFiles = [...candidates].filter((file) => protectedKinds(file).length > 0).sort();

  for (const file of protectedFiles) {
    const headObj = readTreeObject(repoRoot, env, "HEAD", file);
    const indexObj = readIndexObject(repoRoot, env, file);
    if (!headObj.ok || !indexObj.ok) {
      const detail = headObj.error || indexObj.error;
      found.push(
        `${file}: could not verify protected file state during non-main merge (git: ${detail})`,
      );
      continue;
    }

    const kinds = protectedKinds(file);
    const label = kindLabel(kinds);
    const why = whyForKinds(kinds);

    if (indexObj.entry?.unmerged) {
      found.push(
        `${file}: unmerged conflict on protected ${label} refused during merge of a non-main commit. Agents cannot resolve conflicts on protected files; abort with \`git merge --abort\` and ask Bob. ${why}`,
      );
      continue;
    }

    let anyMergeChanged = false;
    let droppedOrAltered = false;
    let readFailed = null;

    for (const { mergeHead, bases } of parents) {
      const mhObj = readTreeObject(repoRoot, env, mergeHead, file);
      if (!mhObj.ok) {
        readFailed = mhObj.error;
        break;
      }
      if (sameObject(headObj.entry, mhObj.entry)) continue;

      let parentChanged = false;
      for (const base of bases) {
        const baseObj = readTreeObject(repoRoot, env, base, file);
        if (!baseObj.ok) {
          readFailed = baseObj.error;
          break;
        }
        if (!sameObject(mhObj.entry, baseObj.entry)) {
          parentChanged = true;
          break;
        }
      }
      if (readFailed) break;

      if (parentChanged) {
        anyMergeChanged = true;
        if (!sameObject(indexObj.entry, mhObj.entry)) droppedOrAltered = true;
      }
    }

    if (readFailed) {
      found.push(
        `${file}: could not verify protected file state during non-main merge (git: ${readFailed})`,
      );
      continue;
    }

    if (anyMergeChanged) {
      if (droppedOrAltered) {
        found.push(
          `${file}: protected ${label} changed by a non-main merge parent was dropped or altered (which can silently delete main's protected files if that branch merged main). ${MERGE_ABORT_NON_MAIN} ${why}`,
        );
      } else {
        found.push(
          `${file}: incoming ${label} refused during merge of a non-main commit. ${MERGE_ABORT_NON_MAIN} ${why}`,
        );
      }
      continue;
    }

    if (!sameObject(indexObj.entry, headObj.entry)) {
      found.push(
        `${file}: protected ${label} was altered, dropped, or invented during a non-main merge. Abort with \`git merge --abort\` and re-run without touching protected files (or ask Bob). ${why}`,
      );
    }
  }
};

/** Checks the current branch and staged paths in `cwd`. Returns a list of refusal reasons. */
export const problems = (cwd = process.cwd(), env = process.env) => {
  const found = [];

  const branchResult = resolveCommitBranch(cwd, env);
  if (!branchResult.ok) {
    found.push(`could not determine current branch (git: ${branchResult.error})`);
    return found;
  }
  if (branchResult.branch === "main") {
    found.push(`main: direct commit on main refused. ${MAIN_WHY}`);
  }

  const topResult = resolveTopLevel(cwd, env);
  if (!topResult.ok) {
    found.push(`could not determine repository root (git: ${topResult.error})`);
    return found;
  }
  const repoRoot = topResult.root;

  const mergeState = readMergeState(repoRoot, env);
  if (!mergeState.ok) {
    found.push(`could not inspect merge state (git: ${mergeState.error})`);
    return found;
  }

  if (mergeState.merging) {
    if (mergeState.onMain) {
      checkMainMergeProtectedFiles(repoRoot, env, mergeState.mergeHead, found);
    } else {
      checkNonMainMergeProtectedFiles(repoRoot, env, mergeState.mergeHeads, found);
    }
    return found;
  }

  const stagedResult = listStagedFiles(repoRoot, env);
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
