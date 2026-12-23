// Portable worktree & branch cleanup audit for ForgeKit consumers.
//
// Usage:
//   node .agents/skills/cleanup-worktrees/cleanup-worktrees.mjs [--apply] [--json] [--keep <name>]...
//
// Classifies every local worktree and branch (except the default branch and the main checkout) into:
//   - SAFE
//   - KEEP: unsettled thread
//   - KEEP: settled thread
//   - KEEP: no thread
//
// Without --apply it only reports. Never touches the default branch, the main checkout, the
// worktree it runs in, or anything on the remote. Never uses `git worktree remove --force`.
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const run = (cmd, cwd, ...args) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = (cwd, ...args) => run("git", cwd, ...args);

/** Detects the repo's default branch name (`main`, `master`, etc.) from origin/HEAD or fallback. */
export const detectDefaultBranch = (root) => {
  try {
    const ref = git(root, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD");
    if (ref.startsWith("refs/remotes/origin/")) {
      return ref.slice("refs/remotes/origin/".length);
    }
  } catch {
    // fallback below
  }
  return "main";
};

/**
 * Reads non-archived, non-deleted T3 threads from `statev2.sqlite`.
 * Returns `{ byPath: Map<realpath, ThreadInfo[]>, byBranch: Map<branch, ThreadInfo[]> }`.
 */
export const readT3Threads = ({
  dbPath = join(homedir(), ".t3", "userdata", "statev2.sqlite"),
} = {}) => {
  const byPath = new Map();
  const byBranch = new Map();
  const push = (map, key, value) => {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  };
  if (!existsSync(dbPath)) return { byPath, byBranch };
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare(
        "SELECT thread_id, title, payload_json FROM orchestration_v2_projection_threads WHERE archived_at IS NULL AND deleted_at IS NULL",
      )
      .all();
    for (const row of rows) {
      if (typeof row.payload_json !== "string") continue;
      const payload = JSON.parse(row.payload_json);
      const id = String(row.thread_id || "");
      const info = {
        id,
        title: String(row.title || "untitled thread"),
        settled: Boolean(payload?.settledAt),
        isSubagent: id.startsWith("thread:delegated-task:"),
        worktreePath:
          typeof payload?.worktreePath === "string" && payload.worktreePath
            ? real(payload.worktreePath)
            : null,
        branch: typeof payload?.branch === "string" && payload.branch ? payload.branch : null,
      };
      if (info.worktreePath) push(byPath, info.worktreePath, info);
      if (info.branch) push(byBranch, info.branch, info);
    }
  } catch (error) {
    console.error(
      `cleanup-worktrees: could not read T3 threads from ${dbPath}: ${error instanceof Error ? error.message : error}`,
    );
  } finally {
    db?.close();
  }
  return { byPath, byBranch };
};

/** Parses `git worktree list --porcelain` into `{path, head, branch}`; `branch` is null when detached. */
export const parseWorktrees = (porcelain) =>
  porcelain
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const entry = { path: "", head: "", branch: null };
      for (const line of block.split("\n")) {
        if (line.startsWith("worktree ")) entry.path = line.slice("worktree ".length);
        else if (line.startsWith("HEAD ")) entry.head = line.slice("HEAD ".length);
        else if (line.startsWith("branch ")) {
          entry.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
        }
      }
      return entry;
    });

const threadBucket = (threads) => {
  if (!threads || threads.length === 0) {
    return { action: "KEEP: no thread", threadNote: "" };
  }
  const unsettled = threads.find((t) => !t.settled);
  if (unsettled) {
    const kind = unsettled.isSubagent ? "subagent" : "top-level";
    return { action: "KEEP: unsettled thread", threadNote: `${kind}: ${unsettled.title}` };
  }
  const first = threads.find((t) => !t.isSubagent) ?? threads[0];
  const kind = first.isSubagent ? "subagent" : "top-level";
  return { action: "KEEP: settled thread", threadNote: `${kind}: ${first.title}` };
};

/**
 * Pure classification into one of the 4 buckets:
 *   SAFE | KEEP: unsettled thread | KEEP: settled thread | KEEP: no thread
 */
export const classify = ({
  current = false,
  threads = [],
  dirtyCount = 0,
  ahead = 0,
  openPr = null,
  merged = [],
  defaultRef = "origin/main",
}) => {
  const { action: keepBucket, threadNote } = threadBucket(threads);
  const withThread = (reason) => (threadNote ? `${reason}; ${threadNote}` : reason);

  if (current) {
    return { action: keepBucket, reason: withThread("the worktree this command runs in") };
  }
  if (threads.some((t) => !t.settled)) {
    return { action: "KEEP: unsettled thread", reason: `unsettled T3 thread (${threadNote})` };
  }
  if (dirtyCount > 0) {
    return {
      action: keepBucket,
      reason: withThread(`${dirtyCount} uncommitted or untracked file(s)`),
    };
  }
  if (openPr) {
    return { action: keepBucket, reason: withThread(`PR #${openPr} is open`) };
  }
  const landed = merged.find((pr) => pr.relation === "head" || pr.relation === "inside");
  if (landed) {
    const where = landed.relation === "head" ? "is its head" : "is inside its head";
    return { action: "SAFE", reason: `PR #${landed.number} merged; the tip ${where}` };
  }
  if (ahead === 0) {
    return { action: "SAFE", reason: `no commit beyond ${defaultRef}` };
  }
  const pr = merged[0];
  if (pr?.relation === "unknown") {
    return {
      action: keepBucket,
      reason: withThread(`could not compare the tip with PR #${pr.number}: ${pr.error}`),
    };
  }
  if (pr) {
    return {
      action: keepBucket,
      reason: withThread(
        `${ahead} commit(s) are not in PR #${pr.number}'s head, so they never merged`,
      ),
    };
  }
  return {
    action: keepBucket,
    reason: withThread(`${ahead} commit(s) beyond ${defaultRef} and no merged PR`),
  };
};

const relateToPr = (root, tip, pr, fetchPrHead) => {
  if (tip === pr.headRefOid) return { number: pr.number, relation: "head" };
  const fetched = fetchPrHead(pr.number);
  if (!fetched.ok) return { number: pr.number, relation: "unknown", error: fetched.error };
  try {
    git(root, "merge-base", "--is-ancestor", tip, fetched.sha);
    return { number: pr.number, relation: "inside" };
  } catch (error) {
    if (error.status === 1) return { number: pr.number, relation: "outside" };
    return {
      number: pr.number,
      relation: "unknown",
      error: String(error.stderr || error.message).trim(),
    };
  }
};

const fetchPrHeadFromOrigin = (root) => (number) => {
  try {
    git(root, "fetch", "--quiet", "origin", `pull/${number}/head`);
    return { ok: true, sha: git(root, "rev-parse", "FETCH_HEAD") };
  } catch (error) {
    return { ok: false, error: String(error.stderr || error.message).trim() };
  }
};

export const readPrs = (root) => {
  const list = (state, limit) =>
    JSON.parse(
      run(
        "gh",
        root,
        "pr",
        "list",
        "--state",
        state,
        "--limit",
        String(limit),
        "--json",
        "number,headRefName,headRefOid",
      ),
    );
  return { merged: list("merged", 1000), open: list("open", 200) };
};

const matchThreads = ({ t3Threads, path, branch }) => {
  const seen = new Map();
  if (path) {
    for (const t of t3Threads.byPath.get(real(path)) ?? []) seen.set(t.id, t);
  }
  if (branch) {
    for (const t of t3Threads.byBranch.get(branch) ?? []) seen.set(t.id, t);
  }
  return [...seen.values()];
};

export const survey = ({
  root,
  prs,
  defaultBranch = detectDefaultBranch(root),
  fetchPrHead = fetchPrHeadFromOrigin(root),
  t3Threads = { byPath: new Map(), byBranch: new Map() },
}) => {
  const defaultRef = `origin/${defaultBranch}`;
  const worktrees = parseWorktrees(git(root, "worktree", "list", "--porcelain"));
  const mainCheckout = worktrees[0]?.path;
  const here = realpathSync(git(root, "rev-parse", "--show-toplevel"));
  const byBranch = new Map(worktrees.filter((w) => w.branch).map((w) => [w.branch, w]));
  const branches = git(root, "for-each-ref", "refs/heads", "--format=%(refname:short)")
    .split("\n")
    .filter(Boolean);

  const dirtyIn = (path) => git(path, "status", "--porcelain").split("\n").filter(Boolean).length;
  const aheadOf = (ref) => Number(git(root, "rev-list", "--count", `${defaultRef}..${ref}`));

  const rows = [];
  for (const branch of branches) {
    if (branch === defaultBranch) continue;
    const wt = byBranch.get(branch);
    if (wt && wt.path === mainCheckout) continue;
    const tip = git(root, "rev-parse", `refs/heads/${branch}`);
    const mergedForName = prs.merged.filter((pr) => pr.headRefName === branch);
    const merged = mergedForName.map((pr) => relateToPr(root, tip, pr, fetchPrHead));
    const openPr = prs.open.find((pr) => pr.headRefName === branch)?.number ?? null;
    const threads = matchThreads({ t3Threads, path: wt?.path ?? null, branch });
    rows.push({
      kind: "branch",
      name: branch,
      path: wt?.path ?? null,
      threads,
      ...classify({
        current: wt?.path ? realpathSync(wt.path) === here : false,
        threads,
        dirtyCount: wt?.path ? dirtyIn(wt.path) : 0,
        ahead: aheadOf(`refs/heads/${branch}`),
        openPr,
        merged,
        defaultRef,
      }),
    });
  }
  for (const wt of worktrees) {
    if (wt.branch || wt.path === mainCheckout) continue;
    const merged = prs.merged
      .filter((pr) => pr.headRefOid === wt.head)
      .map((pr) => ({ number: pr.number, relation: "head" }));
    const threads = matchThreads({ t3Threads, path: wt.path, branch: null });
    rows.push({
      kind: "detached",
      name: `(detached ${wt.head.slice(0, 8)})`,
      path: wt.path,
      threads,
      ...classify({
        current: realpathSync(wt.path) === here,
        threads,
        dirtyCount: dirtyIn(wt.path),
        ahead: aheadOf(wt.head),
        openPr: prs.open.find((pr) => pr.headRefOid === wt.head)?.number ?? null,
        merged,
        defaultRef,
      }),
    });
  }
  return rows;
};

export const applyCleanup = ({ root, rows }) => {
  const results = [];
  for (const row of rows.filter((r) => r.action === "SAFE")) {
    if (row.path) {
      try {
        git(root, "worktree", "remove", row.path);
      } catch (error) {
        results.push({
          name: row.name,
          ok: false,
          message: `worktree remove failed: ${String(error.stderr || error.message).trim()}`,
        });
        continue;
      }
    }
    if (row.kind === "branch") {
      try {
        git(root, "branch", "-D", row.name);
      } catch (error) {
        results.push({
          name: row.name,
          ok: false,
          message: `branch delete failed: ${String(error.stderr || error.message).trim()}`,
        });
        continue;
      }
    }
    results.push({ name: row.name, ok: true, message: "removed" });
  }
  git(root, "worktree", "prune");
  return results;
};

const ORDER = {
  SAFE: 0,
  "KEEP: unsettled thread": 1,
  "KEEP: settled thread": 2,
  "KEEP: no thread": 3,
};

export const formatTable = (rows) => {
  const sorted = [...rows].sort(
    (a, b) => (ORDER[a.action] ?? 9) - (ORDER[b.action] ?? 9) || a.name.localeCompare(b.name),
  );
  const lines = ["| action | branch | worktree | why |", "|---|---|---|---|"];
  for (const row of sorted) {
    lines.push(`| ${row.action} | ${row.name} | ${row.path ?? "none"} | ${row.reason} |`);
  }
  const counts = Object.keys(ORDER).map(
    (bucket) => `${rows.filter((r) => r.action === bucket).length} ${bucket}`,
  );
  lines.push("", `${counts.join(", ")}.`);
  return lines.join("\n");
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    const root = git(process.cwd(), "rev-parse", "--show-toplevel");
    git(root, "fetch", "--prune", "--quiet");
    const held = new Set(args.flatMap((a, i) => (args[i - 1] === "--keep" ? [a] : [])));
    const rows = survey({
      root,
      prs: readPrs(root),
      t3Threads: readT3Threads(),
    }).map((row) =>
      held.has(row.name) && row.action === "SAFE"
        ? { ...row, action: "KEEP: no thread", reason: "held back with --keep" }
        : row,
    );
    if (args.includes("--json")) console.log(JSON.stringify(rows, null, 2));
    else console.log(formatTable(rows));
    if (args.includes("--apply")) {
      const results = applyCleanup({ root, rows });
      for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}: ${r.message}`);
      if (results.some((r) => !r.ok)) process.exit(1);
    } else if (!args.includes("--json")) {
      console.log("\nReport only. Re-run with --apply to remove the SAFE rows.");
    }
  } catch (error) {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
