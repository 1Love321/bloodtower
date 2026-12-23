// Deterministic PR state parser for bt-build coordinators and --reconcile-only (#927).
// Replaces prose comment-precedence parsing with a single structured JSON read.
//
// Usage:
//   node scripts/bt-build-state.mjs --pr <number> [--repo <owner/repo>]
//   node scripts/bt-build-state.mjs --reconcile-window [days]
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { REVIEW_LINE } from "./merge-policy.mjs";

const REVIEW_A_ATTEMPT =
  /^bt-build: Review A attempt (1|2|bob) for head ([0-9a-f]{40}), task (.+)$/;
const REVIEW_A_UNAVAILABLE = /^bt-build: Review A unavailable for head ([0-9a-f]{40}): (.+)$/;
const REVIEW_A_RETRY_BOB = /^bt-build: Review A retry by Bob for head ([0-9a-f]{40})\b/;
const ROUND_RECORD = /^bt-build: (fix|update) round for head ([0-9a-f]{40}), thread (.+)$/;
const CLOSEOUT_READY = /^bt-build: closeout ready: head ([0-9a-f]{40})\b/;
const AFTER_MERGE = /^plan-run: after merge\b/;
const MERGE_RECORD = /^merge-record:\s*(.*)$/;
const EVAL_TABLE = /^## Eval table\b/;

const firstLine = (body) =>
  String(body ?? "")
    .trim()
    .split("\n")[0]
    .trim();

/**
 * Summarizes bt-build PR comment records for `headSha` (reviews, attempts, rounds, closeout, merge).
 * Follows bt-build's "first line only" rule so quoted records in prose are ignored.
 */
export const parsePrState = (comments, headSha) => {
  const reviews = {};
  const reviewAAttempts = [];
  let reviewALatestRecord = null;
  let roundRecord = null;
  let closeoutHead = null;
  let afterMergePosted = false;
  let mergeRecord = null;
  let evalTableCount = 0;

  for (const comment of comments ?? []) {
    const line = firstLine(comment?.body);
    if (!line) continue;

    const rev = REVIEW_LINE.exec(line);
    if (rev && rev[3] === headSha) {
      reviews[rev[1]] = { who: rev[2], verdict: rev[4] };
      continue;
    }

    const att = REVIEW_A_ATTEMPT.exec(line);
    if (att && att[2] === headSha) {
      reviewAAttempts.push({ attempt: att[1], task: att[3].trim() });
      reviewALatestRecord = { type: "attempt", attempt: att[1], task: att[3].trim() };
      continue;
    }

    const unavail = REVIEW_A_UNAVAILABLE.exec(line);
    if (unavail && unavail[1] === headSha) {
      const isNeedsOwner = unavail[2].startsWith("needs-owner:");
      reviewALatestRecord = {
        type: isNeedsOwner ? "unavailable_needs_owner" : "unavailable",
        detail: unavail[2],
      };
      continue;
    }

    const retry = REVIEW_A_RETRY_BOB.exec(line);
    if (retry && retry[1] === headSha) {
      reviewALatestRecord = { type: "retry_by_bob" };
      continue;
    }

    const rnd = ROUND_RECORD.exec(line);
    if (rnd && rnd[2] === headSha) {
      roundRecord = { kind: rnd[1], thread: rnd[3].trim() };
      continue;
    }

    const closeout = CLOSEOUT_READY.exec(line);
    if (closeout) {
      closeoutHead = closeout[1];
      continue;
    }

    if (AFTER_MERGE.test(line)) {
      afterMergePosted = true;
      continue;
    }

    const mr = MERGE_RECORD.exec(line);
    if (mr) {
      mergeRecord = mr[1];
      continue;
    }

    if (EVAL_TABLE.test(line) && String(comment?.body ?? "").includes(headSha)) {
      evalTableCount += 1;
    }
  }

  return {
    headSha,
    reviews,
    reviewA: {
      posted: Boolean(reviews["Review A"]),
      attempts: reviewAAttempts,
      latestRecord: reviewALatestRecord,
      canDispatch:
        !reviews["Review A"] &&
        (reviewALatestRecord === null ||
          reviewALatestRecord.type === "retry_by_bob" ||
          (reviewALatestRecord.type === "attempt" &&
            reviewALatestRecord.attempt === "1" &&
            reviewAAttempts.length === 1)),
    },
    roundRecord,
    closeoutMatchesHead: closeoutHead === headSha,
    closeoutHead,
    afterMergePosted,
    mergeRecord,
    evalTableCount,
  };
};

/** Returns a `merged:>=YYYY-MM-DD` search filter for `--reconcile-only`. */
export const recentMergedFilter = (days = 7, now = new Date()) => {
  const n = Number(days);
  if (!Number.isFinite(n) || n < 1) throw new Error(`invalid days: ${days}`);
  const cutoff = new Date(now.getTime() - n * 86_400_000);
  return `merged:>=${cutoff.toISOString().slice(0, 10)}`;
};

const runGh = (args) => execFileSync("gh", args, { encoding: "utf8" });

const main = (argv) => {
  const idxWin = argv.indexOf("--reconcile-window");
  if (idxWin !== -1) {
    const days = argv[idxWin + 1] && !argv[idxWin + 1].startsWith("-") ? argv[idxWin + 1] : 7;
    process.stdout.write(`${recentMergedFilter(days)}\n`);
    return;
  }

  const idxPr = argv.indexOf("--pr");
  if (idxPr === -1 || !argv[idxPr + 1]) {
    throw new Error(
      "usage: bt-build-state.mjs --pr <n> [--repo <owner/repo>] | --reconcile-window [days]",
    );
  }
  const pr = argv[idxPr + 1];
  const idxRepo = argv.indexOf("--repo");
  const repoArgs = idxRepo !== -1 && argv[idxRepo + 1] ? ["--repo", argv[idxRepo + 1]] : [];
  const raw = JSON.parse(
    runGh(["pr", "view", String(pr), ...repoArgs, "--json", "headRefOid,comments,reviews"]),
  );
  const allComments = [...(raw.comments ?? []), ...(raw.reviews ?? [])];
  process.stdout.write(`${JSON.stringify(parsePrState(allComments, raw.headRefOid), null, 2)}\n`);
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
