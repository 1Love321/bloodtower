// Review score (issue #701). Counts what each reviewer adds, from merged PRs' Round logs and
// review comments, so the two-week reviewer verdict (#706) can rest on data.
//
// Usage:
//   pnpm review:score [--since <YYYY-MM-DD>] [--limit N]    default: the last 20 merged PRs
//   With --since, --limit still caps the read; the report warns when the cap was hit.
//
// Sources:
//   - The PR body's `## Round log`, one row per finding (.github/pull_request_template.md):
//     `| Round | Head | Finding | Found by | Outcome | Tests added |`. `Found by` names every
//     source that raised the finding (A, Advisor, B, Low, CI, verifier, Bob), comma-separated; `Outcome`
//     is `fixed`, `dismissed: not a bug` or `follow-up`. PRs from before #701 have the older
//     `Findings fixed (reviewer)` table, or no Round log; they count as "no provenance".
//   - Review comments (and PR reviews) whose first line is the review header
//     `Review A (…)|Advisor (…)|Review B (…)|Low review (…), head <sha>, verdict <APPROVE|REQUEST_CHANGES>`,
//     from the repo's owner, members or collaborators only.
//
// Reads PRs with one `gh pr list` call, never `gh api` (Hammer's allowlist denies it). Writes
// nothing.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The seven sources the Round log names, in table order (B and verifier kept for history). */
export const SOURCES = ["A", "Advisor", "B", "Low", "CI", "verifier", "Bob"];

/** Sources that post review comments; the others get "—" for reviews. */
const REVIEWERS = new Set(["A", "Advisor", "B", "Low"]);

const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const ALIASES = new Map([
  ["a", "A"],
  ["review a", "A"],
  ["grok", "A"],
  ["grok bot", "A"],
  ["wright", "A"],
  ["advisor", "Advisor"],
  ["review advisor", "Advisor"],
  ["advisor review", "Advisor"],
  ["b", "B"],
  ["review b", "B"],
  ["low", "Low"],
  ["low review", "Low"],
  ["review low", "Low"],
  ["ci", "CI"],
  ["verifier", "verifier"],
  ["bob", "Bob"],
]);

const EMPTY = new Set(["", "—", "–", "-", "none", "n/a"]);

/** Every source in a `Found by` cell, normalized and without repeats. */
export const parseFoundBy = (cell) => {
  const names = [];
  const text = String(cell ?? "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[`[\]]/g, "")
    // `N/A` (any case or spacing) is one empty token. Turn it into a separator before the
    // split on `/`, so `A / N/A` and `N/A / B` never produce the names N and A.
    .replace(/\bn\s*\/\s*a\b/gi, ",");
  // Split on the other separators first and drop empty parts before splitting on `/`.
  for (const part of text.split(/,|\+|&|\band\b/i)) {
    if (EMPTY.has(part.replace(/\s+/g, "").toLowerCase())) continue;
    for (const piece of part.split("/")) {
      const token = piece.trim().replace(/\s+/g, " ");
      if (EMPTY.has(token.toLowerCase())) continue;
      const name = ALIASES.get(token.toLowerCase()) ?? token;
      if (!names.includes(name)) names.push(name);
    }
  }
  return names;
};

/** `fixed`, `dismissed`, `follow-up`, or `open` for anything else. */
export const parseOutcome = (cell) => {
  const text = String(cell ?? "")
    .replace(/^[\s`[]+/, "")
    .toLowerCase();
  if (text.startsWith("fixed")) return "fixed";
  if (text.startsWith("dismissed")) return "dismissed";
  if (/^follow[- ]?up/.test(text)) return "follow-up";
  return "open";
};

/** A Markdown table row's cells, splitting on unescaped pipes only. */
const cells = (line) => {
  const inner = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
};

/**
 * The lines with every fenced code block (``` or ~~~) blanked out, so a `## Round log` or a
 * table quoted inside a fence is never read. A fence closes on a line of the same character
 * at least as long as the opener; an unclosed fence runs to the end of the body.
 */
const withoutFences = (lines) => {
  let fence = null;
  return lines.map((line) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null) {
      if (!marker) return line;
      fence = marker;
      return "";
    }
    if (
      marker &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      line.trim() === marker
    ) {
      fence = null;
    }
    return "";
  });
};

const isSeparator = (line) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line.trim());

/**
 * The Round log of a PR body: `format` is `provenance` (the #701 table), `old` (a Round log
 * table without `Found by` and `Outcome`) or `none`, and `findings` lists each finding row.
 */
export const parseRoundLog = (body) => {
  const lines = withoutFences(String(body ?? "").split(/\r?\n/));
  const start = lines.findIndex((line) => /^##\s+Round log\s*$/i.test(line.trim()));
  if (start === -1) return { format: "none", findings: [] };
  const section = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line.trim())) break;
    section.push(line);
  }
  const headerAt = section.findIndex(
    (line, i) => line.trim().startsWith("|") && isSeparator(section[i + 1] ?? ""),
  );
  if (headerAt === -1) return { format: "none", findings: [] };
  const header = cells(section[headerAt]).map((name) => name.toLowerCase());
  const col = (name) => header.indexOf(name);
  const foundByAt = col("found by");
  const outcomeAt = col("outcome");
  if (foundByAt === -1 || outcomeAt === -1) return { format: "old", findings: [] };
  const findingAt = col("finding") === -1 ? col("findings") : col("finding");
  const roundAt = col("round");
  const findings = [];
  for (const line of section.slice(headerAt + 2)) {
    if (!line.trim().startsWith("|")) break;
    const row = cells(line);
    const finding = findingAt === -1 ? "" : (row[findingAt] ?? "");
    const foundBy = parseFoundBy(row[foundByAt]);
    if (EMPTY.has(finding.toLowerCase()) && foundBy.length === 0) continue;
    findings.push({
      round: roundAt === -1 ? "" : (row[roundAt] ?? ""),
      finding,
      foundBy,
      outcome: parseOutcome(row[outcomeAt]),
    });
  }
  return { format: "provenance", findings };
};

const REVIEW_LINE =
  /^(Review A|Advisor|Review B|Low review) \([^)]*\), head ([0-9a-f]{7,40}), verdict (APPROVE|REQUEST_CHANGES)\b/;

const KIND = { "Review A": "A", Advisor: "Advisor", "Review B": "B", "Low review": "Low" };

/** The review header on a comment's first line, or null. */
export const parseReviewLine = (body) => {
  const first = String(body ?? "")
    .trim()
    .split(/\r?\n/, 1)[0]
    .trim();
  const match = REVIEW_LINE.exec(first);
  return match ? { reviewer: KIND[match[1]], head: match[2], verdict: match[3] } : null;
};

const blankRow = (reviewer) => ({
  reviewer,
  reviews: 0,
  requestChanges: 0,
  raised: 0,
  fixed: 0,
  dismissed: 0,
  followUp: 0,
  only: 0,
});

/**
 * Scores PRs ([{number, body, comments, reviews}]). Returns one row per source and the PR
 * numbers by Round log format.
 */
export const score = (prs) => {
  const rows = new Map(SOURCES.map((name) => [name, blankRow(name)]));
  const row = (name) => {
    if (!rows.has(name)) rows.set(name, blankRow(name));
    return rows.get(name);
  };
  const withLog = [];
  const old = [];
  const none = [];
  for (const pr of prs) {
    // The latest verdict per reviewer and head, so a repeated review of one head counts once.
    // Comments and reviews are merged oldest first by time (as merge-policy does), so a newer
    // verdict wins wherever it was posted; entries with no time keep their list order.
    // An entry with no time sorts as "" and so comes before every timed entry: a timeless
    // verdict loses to any timed one. That's intended; `gh pr list` always gives the times.
    const verdicts = new Map();
    const timeline = [
      ...(pr.comments ?? []).map((entry) => ({ entry, at: entry.createdAt })),
      ...(pr.reviews ?? []).map((entry) => ({ entry, at: entry.submittedAt })),
    ]
      .map((item, index) => ({ ...item, index }))
      .sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "") || a.index - b.index);
    for (const { entry } of timeline) {
      if (!TRUSTED.has(entry.authorAssociation)) continue;
      const review = parseReviewLine(entry.body);
      if (review) verdicts.set(`${review.reviewer} ${review.head}`, review);
    }
    for (const { reviewer, verdict } of verdicts.values()) {
      row(reviewer).reviews += 1;
      if (verdict === "REQUEST_CHANGES") row(reviewer).requestChanges += 1;
    }
    const log = parseRoundLog(pr.body);
    ({ provenance: withLog, old, none })[log.format].push(pr.number);
    for (const { foundBy, outcome } of log.findings) {
      for (const name of foundBy) {
        const target = row(name);
        target.raised += 1;
        if (outcome === "fixed") target.fixed += 1;
        if (outcome === "dismissed") target.dismissed += 1;
        if (outcome === "follow-up") target.followUp += 1;
        // Bob (#751): only a fixed or follow-up finding is a unique find. A dismissed one
        // shows in the Dismissed column only.
        if (foundBy.length === 1 && (outcome === "fixed" || outcome === "follow-up")) {
          target.only += 1;
        }
      }
    }
  }
  return { rows: [...rows.values()], withLog, old, none, total: prs.length };
};

const prList = (numbers) => numbers.map((n) => `#${n}`).join(", ");

/** The printed report: a counts line, then the table. */
export const report = ({ rows, withLog, old, none, total }) => {
  const missing = [];
  if (old.length) missing.push(`old table ${prList(old)}`);
  if (none.length) missing.push(`no Round log ${prList(none)}`);
  const lines = [
    `Merged PRs read: ${total}. With a provenance Round log: ${withLog.length}${
      withLog.length ? ` (${prList(withLog)})` : ""
    }. No provenance: ${old.length + none.length}${missing.length ? ` (${missing.join("; ")})` : ""}.`,
    "",
    "| Reviewer | Reviews | Request changes | Blockers raised | Fixed | Dismissed | Follow-up | Found by nobody else |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of rows) {
    const reviewed = REVIEWERS.has(r.reviewer);
    lines.push(
      `| ${[
        r.reviewer,
        reviewed ? r.reviews : "—",
        reviewed ? r.requestChanges : "—",
        r.raised,
        r.fixed,
        r.dismissed,
        r.followUp,
        r.only,
      ].join(" | ")} |`,
    );
  }
  lines.push(
    "",
    "Reviews and Request changes come from review comments (one per reviewer and head). The other columns come from provenance Round logs only. Found by nobody else counts fixed and follow-up findings only; a dismissed one counts under Dismissed.",
  );
  return lines;
};

/** `--limit N` (default 20) and `--since YYYY-MM-DD`. */
export const parseArgs = (args) => {
  const options = { limit: 20, since: null };
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag === "--limit") {
      const limit = Number(value);
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error(`--limit needs a positive whole number, got: ${value ?? "nothing"}`);
      }
      options.limit = limit;
      i += 1;
    } else if (flag === "--since") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
        throw new Error(`--since needs a date like 2026-11-24, got: ${value ?? "nothing"}`);
      }
      options.since = value;
      i += 1;
    } else {
      throw new Error(
        `unknown argument: ${flag}. Usage: review:score [--since <date>] [--limit N]`,
      );
    }
  }
  return options;
};

/**
 * Merged PRs, newest merge first, from one `gh pr list` call. gh picks and orders them by
 * creation date, so they're re-sorted here by `mergedAt`.
 */
export const listMerged = ({ limit, since }, gh) => {
  const args = [
    "pr",
    "list",
    "--state",
    "merged",
    "--limit",
    String(limit),
    "--json",
    "number,mergedAt,body,comments,reviews",
  ];
  if (since) args.push("--search", `merged:>=${since}`);
  return JSON.parse(gh(args)).sort((a, b) =>
    String(b.mergedAt ?? "").localeCompare(String(a.mergedAt ?? "")),
  );
};

/**
 * A warning line when `--since` read as many PRs as `--limit`, so PRs merged in the window
 * may be missing; null otherwise. Without `--since` the limit is the window.
 */
export const windowWarning = ({ limit, since }, prs) =>
  since && prs.length >= limit
    ? `Warning: --since ${since} read ${prs.length} PRs, the --limit ${limit} cap, so the window may be cut short; raise --limit to read it all.`
    : null;

const realGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const prs = listMerged(options, realGh);
    const warning = windowWarning(options, prs);
    if (warning) console.log(warning);
    for (const line of report(score(prs))) console.log(line);
  } catch (error) {
    console.error(`review-score: ${error.message}`);
    process.exit(1);
  }
}
