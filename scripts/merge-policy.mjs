// Merge-policy classifier (issue #702). Labels every PR `merge:auto`, `merge:trial` or
// `merge:bob`. Nothing here merges: .github/workflows/merge-policy.yml turns GitHub auto-merge
// on for merge:auto PRs (#704) and merge:trial PRs (#705; a standing tier since #992).
//
// Tiers (Bob, 2026-11-30):
//   auto   every path is game-design, a brief or plan, the asset inventory, accepted pack
//          text, a pack's top-level copy note or an app's top-level README (#721), tests (no deleted or skipped test, no added `.fails`), or draft art with an
//          approving Low review on the head.
//   trial  `kind:code`, at most 300 changed lines, every path inside the issue's Touches, no
//          tower-safety, protocol, schema, migration or dependency file, not a gate step,
//          code the e2e suite runs for (#705), and all required reviews APPROVE on the
//          head. They auto-merge like auto, with no end date (Bob, 2026-12-11, #992).
//   Required reviews (AGENTS.md's matrix, highest gate wins across every linked issue's and the
//   PR's kind labels): routine code needs Review A, complex/critical (and --advisor builds) add
//   Advisor, else kind:config or kind:art needs a Low review. auto and trial wait (bob) until
//   each has posted APPROVE on the head, and any REQUEST_CHANGES on the head blocks them.
//   bob    everything else. Always for agent and process files, `.github`, `scripts`, any
//          package.json, lockfiles, pins, final art, `needs-owner`, `plan:hitl`, any PR
//          touching this policy, and any path in BOB_AFTER_REVERT. Paths are an allowlist: an
//          unknown path is bob.
//
// Usage:
//   node scripts/merge-policy.mjs --dry-run <pr> [<pr> ...]   prints a tier table, writes nothing
//   node scripts/merge-policy.mjs --apply <pr>                sets the PR's merge:* label
//   node scripts/merge-policy.mjs --parse-result <pr>         reads the --apply output on stdin,
//                                                             prints `<tier> <head>`
//   node scripts/merge-policy.mjs --auto-merges <label>       prints yes or no: does that tier
//                                                             auto-merge
//   node scripts/merge-policy.mjs --digest <issue>            comments yesterday's auto and trial
//                                                             merges on the Auto-merge log issue
//   node scripts/merge-policy.mjs --stray-hint <pr> <json>    prints the hint for merge:* labels
//                                                             that aren't tiers, or nothing
//   node scripts/merge-policy.mjs --log-safe <text>           prints the text through logSafe
//
// Anything printed from PR data goes through logSafe, so it can't write workflow commands.
//
// Both read PRs with `gh pr view`, `gh pr diff` and `gh issue view`, never `gh api` (Hammer's
// allowlist denies it). `--apply` runs only in .github/workflows/merge-policy.yml, from main's
// copy of this file, so a PR can't change how it is labelled.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classify as ciScope } from "./ci-scope.mjs";

export const TIER_LABELS = ["merge:auto", "merge:trial", "merge:bob"];

/**
 * Revert first (AGENTS.md, issue #705): a kind of change that needed a revert after merging
 * without Bob moves to merge:bob. Each entry is a path glob in the Touches format; any PR that
 * touches a matching path is bob, whatever its tier would have been. Adding one is a merge:bob
 * PR, since it touches this file.
 */
export const BOB_AFTER_REVERT = [];

/** Whether a PR with tier label `label` auto-merges: merge:auto and merge:trial do (#992). */
export const autoMerges = (label) => label === "merge:auto" || label === "merge:trial";

const LABEL_STYLE = {
  "merge:auto": {
    color: "0e8a16",
    description: "Merge policy tier: auto (scripts/merge-policy.mjs)",
  },
  "merge:trial": {
    color: "fbca04",
    description: "Merge policy tier: trial (scripts/merge-policy.mjs)",
  },
  "merge:bob": {
    color: "b60205",
    description: "Merge policy tier: bob (scripts/merge-policy.mjs)",
  },
};

const TRIAL_MAX_LINES = 300;

const POLICY_FILES = [
  "scripts/merge-policy.mjs",
  "scripts/merge-policy.test.mjs",
  ".github/workflows/merge-policy.yml",
  // The For Bob check (issue #703) runs this classifier and judges PRs by its tier.
  "scripts/check-for-bob.mjs",
  "scripts/check-for-bob.test.mjs",
];

const BOB_LABELS = ["needs-owner", "plan:hitl", "needs-bob"];

const ADVISOR_PLAN_LINE =
  /^(?:bt-build: advisor plan v\d+\b|Advisor plan \([^)]+\), plan v\d+, verdict (?:APPROVE|REQUEST_CHANGES)\b)/;

const hasAdvisorPlan = (issues) =>
  issues.some((issue) =>
    (issue.comments ?? []).some(
      (c) =>
        TRUSTED.has(c.authorAssociation) &&
        ADVISOR_PLAN_LINE.test((c.body ?? "").trim().split("\n")[0].trim()),
    ),
  );

/** Shared by review dispatch and the base-branch merge classifier. Labels can only raise risk. */
export const reviewPlan = (pr) => {
  const issues = pr.issues ?? (pr.issue ? [pr.issue] : []);
  const labels = new Set([...(pr.labels ?? []), ...issues.flatMap((i) => i.labels ?? [])]);
  const files = pr.files ?? [];
  const sources = parseDiff(pr.diff)?.renamedFrom;
  const paths = files.flatMap((f) =>
    f.changeType === "RENAMED" ? [f.path, sources?.get(f.path)] : [f.path],
  );
  const incomplete =
    !paths.length ||
    paths.includes(undefined) ||
    pr.changedFiles > files.length ||
    pr.unreadIssues?.length;
  const full = ["Review A", "Advisor"];
  const advisorRequested =
    labels.has("advisor") || labels.has("review:advisor") || hasAdvisorPlan(issues);
  const plan = (risk, required) => ({ risk, required });
  if (
    incomplete ||
    labels.has("risk:critical") ||
    paths.some(
      (p) =>
        POLICY_FILES.includes(p) ||
        p === "scripts/bt-build.mjs" ||
        /^(?:AGENTS\.md$|apps\/[^/]+\/intent\/|\.(?:claude|codex)\/|\.agents\/hooks\/)/.test(p),
    ) ||
    issues.some((i) => /\bgate\b/i.test(i.title ?? ""))
  )
    return plan("critical", full);
  const production = paths.filter(
    (p) => !AUTO_KINDS.has(pathKind(p)) && (isCode(p) || !p.endsWith(".md")),
  );
  if (
    [...production, ...paths.filter(isTest)].some(
      (p) =>
        sensitive(p) ||
        /(^|[./_-])(security|auth|permissions?|guards?|gates?)([./_-]|$)|merge-policy|forgekit\.yml|\.github\/workflows|\.agents\/hooks/i.test(
          p,
        ),
    )
  )
    return plan("critical", full);
  const lines = files.reduce((sum, f) => sum + f.additions + f.deletions, 0);
  const code = labels.has("kind:code") || production.some(isCode);
  const complex =
    labels.has("risk:complex") ||
    production.some((p) =>
      /persist|sqlite|database|storage|concurren|mutex|transaction|reconnect|\/db\//i.test(p),
    ) ||
    (production.length &&
      (production.length > 8 || lines > TRIAL_MAX_LINES || !Number.isFinite(lines)));
  if (complex) return plan("complex", full);
  if (code || labels.has("risk:standard"))
    return plan(
      lines <= 100 && production.length <= 2 && !labels.has("risk:standard") ? "small" : "standard",
      advisorRequested ? full : ["Review A"],
    );
  if (
    labels.has("kind:config") ||
    labels.has("kind:art") ||
    paths.some(isArt) ||
    production.length > 0
  )
    return plan("small", advisorRequested ? ["Low review", "Advisor"] : ["Low review"]);
  return plan("trivial", advisorRequested ? ["Advisor"] : []);
};

const reviewBlocks = (required, verdicts) => [
  ...required
    .filter((kind) => verdicts[kind] !== "APPROVE")
    .map((kind) => `no ${kind} APPROVE on the head`),
  ...Object.entries(verdicts)
    .filter(([kind, verdict]) => verdict === "REQUEST_CHANGES" && !required.includes(kind))
    .map(([kind]) => `${kind} requests changes on the head`),
];

/** Only these associations count as a reviewer's line (anyone can comment on a public PR). */
export const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const under = (path, tree) => path === tree || path.startsWith(`${tree}/`);
const basename = (path) => path.slice(path.lastIndexOf("/") + 1);
const segments = (path) => path.split("/");

/** Always bob, whatever else the PR holds. Returns why, or null. */
const alwaysBob = (path) => {
  if (POLICY_FILES.includes(path)) return `touches the merge policy (${path})`;
  const name = basename(path);
  if (["AGENTS.md", "CLAUDE.md", "GEMINI.md"].includes(name)) return `agent instructions (${path})`;
  for (const tree of [".claude", ".agents", ".github", "scripts"]) {
    if (under(path, tree)) return `${tree}/** (${path})`;
  }
  if (name === "package.json") return `package.json (${path})`;
  if (["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "pnpm-workspace.yaml"].includes(name)) {
    return `lockfile or workspace (${path})`;
  }
  if ([".npmrc", ".nvmrc"].includes(name)) return `pins (${path})`;
  return null;
};

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** Tests live in the apps and packages; a `*.test.*` anywhere else is not a test. */
const isTest = (path) =>
  /^(apps|packages)\//.test(path) &&
  (TEST_FILE.test(path) ||
    /(^|\/)e2e\/tests\//.test(path) ||
    segments(path).includes("fixtures") ||
    segments(path).includes("__fixtures__"));

/** Design and story records of Bob's rulings, and the pack text he accepted. */
const isDesign = (path) => under(path, "design/game-design");
const isPackText = (path) =>
  /^packs\/[^/]+\/(pack|script|cast)\.ya?ml$/.test(path) ||
  /^packs\/fixture\/[^/]+\/pack\.json$/.test(path);
const isArt = (path) =>
  /^packs\/[^/]+\/assets\//.test(path) || /^packs\/fixture\/[^/]+\/(assets|audio)\//.test(path);

/**
 * Briefs, plans, the inventory, and (Bob, issue #721) a pack's top-level copy notes and an
 * app's top-level README. Top level only: `packs/<pack>/assets/**` stays art and a README under
 * `apps/<app>/src/` stays code. Process docs (docs/sdlc.md, AGENTS.md, …) are not here.
 */
const DOC_TREES = ["docs/audits", "docs/deliveries", "docs/ui-mocks", "docs/research"];
const isDoc = (path) =>
  /^apps\/[^/]+\/(plans|docs)\//.test(path) ||
  /^apps\/[^/]+\/README\.md$/.test(path) ||
  /^packs\/[^/]+\/[^/]+\.md$/.test(path) ||
  path === "docs/assets/inventory.md" ||
  DOC_TREES.some((tree) => under(path, tree));

const isCode = (path) => /^(apps|packages)\/[^/]+\/src\//.test(path);

/** What a path is. Order matters: tests under src are tests, not code; art is never a test. */
const pathKind = (path) => {
  if (isDesign(path)) return "design";
  if (isArt(path)) return "art";
  if (isTest(path)) return "test";
  if (isPackText(path)) return "pack text";
  if (isDoc(path)) return "docs";
  if (isCode(path)) return "code";
  return null;
};

const AUTO_KINDS = new Set(["design", "test", "art", "pack text", "docs"]);

/** Files a trial PR may not touch. Returns why, or null. */
const sensitive = (path) => {
  const name = basename(path);
  const parts = segments(path);
  if (under(path, "packages/tower") || under(path, "apps/tower-poc")) return "tower safety";
  if (parts.includes("tower") || /^tower/i.test(name)) return "tower safety";
  if (parts.includes("protocols") || /protocol/i.test(name)) return "protocol";
  if (/schema/i.test(name)) return "schema";
  if (/migrat/i.test(path) || name.endsWith(".sql")) return "migration";
  return null;
};

const push = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

/**
 * What a unified diff says per file: the lines it adds and removes, and the source path of each
 * rename (`rename from`). `null` in, `null` out.
 */
const parseDiff = (diff) => {
  if (diff == null) return null;
  const added = new Map();
  const removed = new Map();
  const renamedFrom = new Map();
  let path = null;
  let from = null;
  let header = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      header = true;
      const match = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
      path = match?.[2] ?? null;
      from = null;
      if (match && match[1] !== match[2]) renamedFrom.set(match[2], match[1]);
      continue;
    }
    if (header) {
      if (line.startsWith("rename from ")) from = line.slice(12);
      if (line.startsWith("rename to ")) {
        path = line.slice(10);
        if (from) renamedFrom.set(path, from);
      }
      if (line.startsWith("+++ b/")) path = line.slice(6);
      if (line.startsWith("@@")) header = false;
      continue;
    }
    if (!path) continue;
    if (line.startsWith("+")) push(added, path, line.slice(1));
    else if (line.startsWith("-")) push(removed, path, line.slice(1));
  }
  return { added, removed, renamedFrom };
};

const SKIP_MARKER =
  /\b(?:it|test|describe|suite)\.(?:skip|only|todo|fails|fixme)\b|\btest\.fail\b|\bx(?:it|test|describe)\s*\(/;

/**
 * A line that declares a running test or group (`it(`, `test.describe.serial(`, …). A removed
 * `.skip`, `.only`, `.todo`, `.fails` or `.fixme` line is not one: removing it runs more tests.
 */
const TEST_DECL =
  /^\s*(?:it|test|describe|suite)(?:\.(?:describe|serial|parallel|concurrent|each))*\s*\(/;

/**
 * A line that marks an asset final, in each shape the repo writes: block YAML (`status: final`),
 * a flow mapping (`{ id: x, status: final }`), JSON (`"status": "final"`), and an inventory state
 * cell, bare or annotated (`| final |`, `| final (Bob 2026-11-27) |`). `final text` is the
 * inventory's name for a blocker (the words aren't final yet), not a state.
 */
const FINAL_STATUS = /(?:^|[\s{,])["']?status["']?\s*:\s*["']?final\b/;
const FINAL_CELL = /\|\s*final\b(?!\s+text)[^|]*\|/;

/** Files whose added lines must be read to rule out final art. */
const mayMarkFinal = (path) => under(path, "packs") || path === "docs/assets/inventory.md";

const marksFinal = (path, line) =>
  (under(path, "packs") && FINAL_STATUS.test(line)) ||
  (path === "docs/assets/inventory.md" && FINAL_CELL.test(line));

export const REVIEW_LINE =
  /^(Review A|Advisor|Review B|Low review) \(([^)]*)\), head ([0-9a-f]{40}), verdict (APPROVE|REQUEST_CHANGES)\b/;

/** The latest review of each kind on `head` (or carried forward from clean-merge `approvedAncestors`), from trusted comments in order: { kind: {who, verdict} }. */
export const reviewsOn = (comments, head, approvedAncestors = []) => {
  const byHead = new Map();
  for (const comment of comments ?? []) {
    if (!TRUSTED.has(comment.authorAssociation)) continue;
    const first = (comment.body ?? "").trim().split("\n")[0].trim();
    const match = REVIEW_LINE.exec(first);
    if (!match) continue;
    const [, kind, who, sha, verdict] = match;
    if (!byHead.has(sha)) byHead.set(sha, {});
    byHead.get(sha)[kind] = { who, verdict };
  }
  const reviews = { ...(byHead.get(head) ?? {}) };
  for (const ancestor of approvedAncestors) {
    const older = byHead.get(ancestor);
    if (!older) continue;
    for (const [kind, entry] of Object.entries(older)) {
      if (!reviews[kind]) reviews[kind] = entry;
    }
  }
  return reviews;
};

// Modern headers end in a session ID. Legacy headers identify the reviewer by name.
const reviewerId = (who) =>
  who.normalize("NFKC").toLowerCase().split(",").at(-1).trim().replace(/\s+/g, " ");

const result = (tier, reasons) => ({ tier, label: `merge:${tier}`, reasons });

const short = (paths) =>
  paths.length > 5
    ? `${paths.slice(0, 5).join(", ")} and ${paths.length - 5} more`
    : paths.join(", ");

/** Globs as PLAN-FORMAT.md writes them. A path with no wildcard is a file or a folder. */
const inGlob = (path, glob) => {
  if (!/[*?]/.test(glob)) {
    const tree = glob.replace(/\/$/, "");
    return path === tree || path.startsWith(`${tree}/`);
  }
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (glob.startsWith("**/", i)) {
      source += "(?:.*/)?";
      i += 2;
    } else if (glob.startsWith("**", i)) {
      source += ".*";
      i += 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`).test(path);
};

/** The paths in an issue body's `Touches:` line, or null when it has none. */
export const parseTouches = (body) => {
  const match = /^\s*Touches:\s*(.*)$/m.exec(body ?? "");
  if (!match) return null;
  return match[1]
    .split(",")
    .map((entry) => entry.replaceAll("`", "").trim().split(/\s+/)[0])
    .filter(Boolean);
};

/**
 * Tier for one PR. `pr` is { headSha, labels, files: [{path, additions, deletions, changeType}],
 * changedFiles?, diff (unified diff text, or null when it could not be read), comments: [{body,
 * authorAssociation}] in posting order, issue: {number, title, labels, touches} | null,
 * issues?: every linked issue (defaults to [issue]), unreadIssues?: linked issue numbers that
 * could not be read }.
 *
 * Every check fails toward bob: a diff, rename source or issue that can't be read is bob.
 *
 * `options.bobAfterRevert` is the reverted path globs (default BOB_AFTER_REVERT).
 */
export const classify = (pr, options = {}) => {
  const bobAfterRevert = options.bobAfterRevert ?? BOB_AFTER_REVERT;
  const files = pr.files ?? [];
  if (files.length === 0) return result("bob", ["no changed files listed"]);
  if (pr.changedFiles != null && pr.changedFiles > files.length) {
    return result("bob", [`file list is incomplete (${files.length} of ${pr.changedFiles} files)`]);
  }

  const reasons = [];
  const issues = pr.issues ?? (pr.issue ? [pr.issue] : []);
  for (const number of pr.unreadIssues ?? [])
    reasons.push(`linked issue #${number} could not be read`);
  const labels = new Set([...(pr.labels ?? []), ...issues.flatMap((issue) => issue.labels ?? [])]);
  for (const label of BOB_LABELS) if (labels.has(label)) reasons.push(`labelled ${label}`);
  // The kind comes from the linked issue only (#768): a kind:code label added on the PR by hand
  // doesn't make it trial. Bob labels (needs-owner, …) still count from either.
  const issueLabels = new Set(issues.flatMap((issue) => issue.labels ?? []));

  const diff = parseDiff(pr.diff);

  // A rename touches two paths. GitHub's file list names only the new one; the diff names the old.
  const sources = new Map();
  for (const { path, changeType } of files) {
    if (changeType !== "RENAMED") continue;
    const from = diff?.renamedFrom.get(path);
    if (from) sources.set(path, from);
    else reasons.push(`renamed from an unknown path (${path})`);
  }
  const paths = [...new Set([...files.map(({ path }) => path), ...sources.values()])];

  for (const path of paths) {
    const why = alwaysBob(path);
    if (why) reasons.push(why);
  }
  for (const glob of bobAfterRevert) {
    const hit = paths.filter((path) => inGlob(path, glob));
    if (hit.length > 0) {
      reasons.push(
        `this kind of change was reverted before and is merge:bob now (${glob}: ${short(hit)})`,
      );
    }
  }
  const unknown = paths.filter((path) => !alwaysBob(path) && !pathKind(path));
  if (unknown.length > 0) reasons.push(`not on the allowlist: ${short(unknown)}`);

  if (diff == null) {
    const unchecked = files.map(({ path }) => path).filter(mayMarkFinal);
    if (unchecked.length > 0) {
      reasons.push(
        `the diff could not be read, so final art can't be ruled out (${short(unchecked)})`,
      );
    }
  }
  for (const [path, lines] of diff?.added ?? []) {
    if (lines.some((line) => marksFinal(path, line))) reasons.push(`marks final art (${path})`);
  }

  const tests = files.filter(
    ({ path }) => pathKind(path) === "test" || pathKind(sources.get(path) ?? "") === "test",
  );
  if (tests.length > 0 && diff == null) {
    reasons.push("the diff could not be read, so skipped or removed tests can't be ruled out");
  }
  for (const { path, changeType } of tests) {
    const from = sources.get(path);
    if (changeType === "DELETED") reasons.push(`deletes a test (${path})`);
    else if (from && pathKind(path) !== "test") reasons.push(`deletes a test (${from} → ${path})`);
    const added = diff?.added.get(path) ?? [];
    if (added.some((line) => SKIP_MARKER.test(line))) {
      reasons.push(`adds a skipped, only or .fails test (${path})`);
    }
    const kept = new Set(added.map((line) => line.trim()));
    const lost = (diff?.removed.get(path) ?? []).filter(
      (line) => TEST_DECL.test(line) && !kept.has(line.trim()),
    );
    if (changeType !== "DELETED" && lost.length > 0) {
      reasons.push(`removes a test case (${path}: ${lost[0].trim()})`);
    }
  }
  if (reasons.length > 0) return result("bob", reasons);

  const kinds = new Set(paths.map((path) => pathKind(path)));
  const reviews = reviewsOn(pr.comments, pr.headSha, pr.approvedAncestors);
  const verdicts = Object.fromEntries(
    Object.entries(reviews).map(([gate, r]) => [gate, r.verdict]),
  );

  const { risk, required } = reviewPlan(pr);
  if (risk === "critical") {
    const hit = paths.find(sensitive);
    return result("bob", [
      hit ? `${sensitive(hit)} file (${hit})` : "critical change requires owner",
    ]);
  }
  const approvals = Object.values(reviews).filter((r) => r.verdict === "APPROVE");
  if (approvals.some((r) => !reviewerId(r.who) || !r.who.split(",")[0].trim()))
    return result("bob", ["missing reviewer identity"]);
  const ids = required.filter((g) => reviews[g]).map((g) => reviewerId(reviews[g].who));
  if (new Set(ids).size !== ids.length) return result("bob", ["two distinct reviewers required"]);

  if ([...kinds].every((kind) => AUTO_KINDS.has(kind))) {
    if (
      (kinds.has("art") || labels.has("kind:art")) &&
      !approvals.some((r) => !/grok|wright|cursor|illusionist/i.test(r.who))
    ) {
      return result("bob", ["art needs an independent non-Grok approval on the head"]);
    }
    const blocks = reviewBlocks(required, verdicts);
    if (blocks.length > 0) return result("bob", blocks);
    return result("auto", [`only ${[...kinds].sort().join(", ")}`]);
  }

  const lines = files.reduce((sum, { additions, deletions }) => sum + additions + deletions, 0);
  const [issue] = issues;
  const trial = [];
  if (!issue) trial.push("code with no linked issue");
  else if (issues.length > 1) trial.push(`code that closes ${issues.length} issues`);
  else {
    if (!issueLabels.has("kind:code")) trial.push("code, but the issue is not kind:code");
    if (/\bgate\b/i.test(issue.title ?? "")) trial.push(`issue #${issue.number} is a gate step`);
    if (issue.touches == null) trial.push(`issue #${issue.number} has no Touches line`);
    else {
      const outside = paths.filter((path) => !issue.touches.some((glob) => inGlob(path, glob)));
      if (outside.length > 0) trial.push(`outside Touches: ${short(outside)}`);
    }
  }
  if (!Number.isFinite(lines)) trial.push("invalid line count");
  if (lines > TRIAL_MAX_LINES) trial.push(`${lines} changed lines (trial cap ${TRIAL_MAX_LINES})`);
  if (kinds.has("art")) trial.push("code mixed with art");
  for (const path of paths) {
    const why = sensitive(path);
    if (why) trial.push(`${why} file (${path})`);
  }
  // `check` (check.yml) runs the full e2e suite only for paths that can reach the Bloodtower
  // build. A trial PR must be one of those, so a green `check` includes a green e2e suite.
  if (!ciScope(paths).needs_e2e) trial.push("code the e2e suite doesn't run for");
  trial.push(...reviewBlocks(required, verdicts));
  if (trial.length > 0) return result("bob", trial);
  return result("trial", [
    `kind:code, ${lines} changed lines, inside Touches, ${required.join(" and ")} approved`,
  ]);
};

const PR_FIELDS =
  "number,headRefOid,body,labels,files,changedFiles,comments,reviews,closingIssuesReferences";

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi;

/** Every issue the PR closes: GitHub's closing references, else each `Closes #n` in the body. */
const linkedIssueNumbers = (view) => {
  const listed = (view.closingIssuesReferences ?? []).map(({ number }) => number);
  const numbers =
    listed.length > 0
      ? listed
      : [...(view.body ?? "").matchAll(CLOSES)].map((match) => Number(match[1]));
  return [...new Set(numbers)];
};

/** A PR's comments and reviews in posting order, as { body, authorAssociation }. */
export const timeline = (view) =>
  [
    ...(view.comments ?? []).map((c) => ({ ...c, at: c.createdAt })),
    ...(view.reviews ?? []).map((r) => ({ ...r, at: r.submittedAt })),
  ]
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.at ?? "").localeCompare(b.entry.at ?? "") || a.index - b.index)
    .map(({ entry }) => ({ body: entry.body, authorAssociation: entry.authorAssociation }));

const runGit = (args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * Walks up to 5 first-parent clean merges of `origin/main` (or `main`) from `headSha`.
 * Only merges whose tree matches `git merge-tree --write-tree p1 p2` exactly qualify,
 * so conflict-resolution or manual code edits never carry forward earlier approvals.
 */
export const cleanMergeAncestors = (headSha, git = runGit) => {
  const ancestors = [];
  let cur = headSha;
  for (let i = 0; i < 5 && cur; i += 1) {
    try {
      const parts = git(["rev-list", "--parents", "-n", "1", cur]).split(/\s+/);
      if (parts.length !== 3) break;
      const [, p1, p2] = parts;
      let onMain = false;
      for (const ref of ["origin/main", "main"]) {
        try {
          git(["merge-base", "--is-ancestor", p2, ref]);
          onMain = true;
          break;
        } catch {
          // Try next main ref.
        }
      }
      if (!onMain) break;
      const mergeTree = git(["merge-tree", "--write-tree", p1, p2]).split(/\s+/)[0];
      const curTree = git(["rev-parse", `${cur}^{tree}`]);
      if (!mergeTree || mergeTree !== curTree) break;
      ancestors.push(p1);
      cur = p1;
    } catch {
      break;
    }
  }
  return ancestors;
};

/** Reads one PR through `gh` (a function taking argv and returning stdout). */
export const loadPr = (number, gh, git = runGit) => {
  const view = JSON.parse(gh(["pr", "view", String(number), "--json", PR_FIELDS]));

  const issues = [];
  const unreadIssues = [];
  for (const issueNumber of linkedIssueNumbers(view)) {
    try {
      const raw = JSON.parse(
        gh(["issue", "view", String(issueNumber), "--json", "number,title,body,labels,comments"]),
      );
      issues.push({
        number: raw.number,
        title: raw.title,
        labels: (raw.labels ?? []).map(({ name }) => name),
        touches: parseTouches(raw.body),
        comments: raw.comments ?? [],
      });
    } catch (error) {
      // Not recovered: classify() sends the PR to bob for it.
      console.error(
        `merge-policy: #${number}: could not read issue #${issueNumber}: ${logSafe(error.message)}`,
      );
      unreadIssues.push(issueNumber);
    }
  }

  let diff = null;
  try {
    diff = gh(["pr", "diff", String(number)]);
  } catch (error) {
    console.error(`merge-policy: #${number}: could not read the diff: ${logSafe(error.message)}`);
  }

  return {
    number: view.number,
    headSha: view.headRefOid,
    labels: (view.labels ?? []).map(({ name }) => name),
    files: view.files ?? [],
    changedFiles: view.changedFiles,
    diff,
    comments: timeline(view),
    approvedAncestors: cleanMergeAncestors(view.headRefOid, git),
    issue: issues[0] ?? null,
    issues,
    unreadIssues,
  };
};

const cell = (text) => text.replaceAll("|", "\\|");

/** A markdown table of the tier of each PR. Writes nothing. */
export const dryRun = (numbers, gh) => {
  const rows = numbers.map((number) => {
    const { label, reasons } = classify(loadPr(number, gh));
    return `| #${number} | ${label} | ${cell(reasons.join("; "))} |`;
  });
  return ["| PR | Tier | Why |", "| --- | --- | --- |", ...rows];
};

/**
 * Gives PR `number` the label `label` and drops its other merge:* labels. Creates any missing
 * merge:* label first. Touches no other label.
 */
export const applyLabels = (number, label, current, gh) => {
  const existing = new Set(
    JSON.parse(gh(["label", "list", "--search", "merge:", "--json", "name", "--limit", "100"])).map(
      ({ name }) => name,
    ),
  );
  for (const name of TIER_LABELS) {
    if (existing.has(name)) continue;
    const { color, description } = LABEL_STYLE[name];
    try {
      gh(["label", "create", name, "--color", color, "--description", description]);
    } catch (error) {
      // Another run made it first: that is the outcome we wanted.
      if (!/already exists/i.test(error.message)) throw error;
      console.log(`merge-policy: debug: label ${name} already exists`);
    }
  }
  const remove = current.filter((name) => TIER_LABELS.includes(name) && name !== label);
  if (current.includes(label) && remove.length === 0) return;
  const args = ["pr", "edit", String(number)];
  if (!current.includes(label)) args.push("--add-label", label);
  for (const name of remove) args.push("--remove-label", name);
  gh(args);
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The digest covers the whole previous UTC day, so a scheduled run that starts late still
 * covers each day once. `search` is a GitHub search a day wider, so no timezone reading of
 * the qualifier can drop a PR; the rows are then cut to [start, end) by `mergedAt`.
 */
export const digestWindow = (now) => {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - DAY_MS);
  const before = new Date(start.getTime() - DAY_MS);
  return {
    day: start.toISOString().slice(0, 10),
    start: start.toISOString(),
    end: end.toISOString(),
    search: `merged:>=${before.toISOString().slice(0, 10)}`,
  };
};

const DIGEST_LIMIT = 200;
const DIGEST_TIERS = ["merge:auto", "merge:trial"];
const REVIEW_KINDS = ["Review A", "Advisor", "Review B", "Low review"];

/** A reviewer's name from a review line, safe inside a code span in a table cell. */
const plainName = (who) => who.replace(/[`|\r\n]/g, "");

/**
 * Comments, on issue `issue`, every merge:auto and merge:trial PR merged on the previous UTC
 * day: tier, changed lines, the reviews on the merged head, and a link. No PR title or body is
 * copied. Posts nothing on a day with none. Returns the comment body, or null. Any gh failure
 * throws, so the job fails (decision 0003).
 */
export const runDigest = (issue, gh, now = new Date()) => {
  const window = digestWindow(now);
  const listed = JSON.parse(
    gh([
      "pr",
      "list",
      "--state",
      "merged",
      "--search",
      window.search,
      "--limit",
      String(DIGEST_LIMIT),
      "--json",
      "number,url,mergedAt,labels,additions,deletions,headRefOid,comments,reviews",
    ]),
  );
  if (listed.length >= DIGEST_LIMIT) {
    throw new Error(`gh listed ${listed.length} merged PRs: the list may be cut off`);
  }
  const rows = listed
    .filter(({ mergedAt }) => {
      const at = Date.parse(mergedAt);
      if (Number.isNaN(at)) throw new Error(`gh gave a merged PR with no merge time: ${mergedAt}`);
      return at >= Date.parse(window.start) && at < Date.parse(window.end);
    })
    .map((view) => ({
      view,
      tier: (view.labels ?? []).map(({ name }) => name).find((name) => DIGEST_TIERS.includes(name)),
    }))
    .filter(({ tier }) => tier)
    .sort((a, b) => a.view.number - b.view.number)
    .map(({ view, tier }) => {
      const reviews = reviewsOn(timeline(view), view.headRefOid);
      const seen = REVIEW_KINDS.filter((kind) => reviews[kind]).map(
        (kind) => `${kind} (\`${plainName(reviews[kind].who)}\`) ${reviews[kind].verdict}`,
      );
      const lines = view.additions + view.deletions;
      return `| [#${view.number}](${view.url}) | ${tier} | ${lines} (+${view.additions} −${view.deletions}) | ${seen.join("; ") || "none"} |`;
    });
  if (rows.length === 0) {
    console.log(`merge-policy: debug: no merge:auto or merge:trial PR merged on ${window.day}`);
    return null;
  }
  const body = [
    `**${window.day} (UTC)**: ${rows.length} merged PR${rows.length === 1 ? "" : "s"} labelled merge:auto or merge:trial (issues #705, #992). Picked by tier label, not by who merged.`,
    "",
    "| PR | Tier | Changed lines | Reviews on the merged head |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
  gh(["issue", "comment", String(issue), "--body", body]);
  return body;
};

const SHA = /^[0-9a-f]{40}$/;

/**
 * Makes PR text (file paths, label names, gh errors) safe to print in a workflow log (#779).
 * The runner reads any log line that starts with `::` as a workflow command, so a path with a
 * newline could write `::error::`, `::add-mask::` or `::stop-commands::` lines. Every control
 * character (newlines and carriage returns among them) is written as a `\uXXXX` escape, a
 * backslash as `\\` so the escapes stay unambiguous, and every `:` followed by another `:` as
 * `:\` (`::` → `:\:`, `:::` → `:\:\:`, #794), so the output holds no line break and no `::`
 * anywhere: no printed text can start a line or hold a command marker.
 */
export const logSafe = (text) =>
  String(text)
    .replaceAll("\\", "\\\\")
    .replace(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point.
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    )
    .replace(/:(?=:)/g, ":\\");

/**
 * The `--apply` result line the workflow reads: `#<n>: <tier>: head <sha>: <reasons>`. The tier
 * and the classified head come first, in a fixed shape; the reasons (which can hold PR file paths)
 * only after them, through logSafe, so the line is one line and holds no `::`. The workflow pins
 * auto-merge to that head (#768).
 */
export const resultLine = (number, label, headSha, reasons) => {
  if (!SHA.test(headSha ?? "")) {
    throw new Error(`#${number}: unexpected head from gh: ${logSafe(headSha)}`);
  }
  return `#${number}: ${label}: head ${headSha}: ${logSafe(reasons.join("; "))}`;
};

const RESULT_PREFIX = /^(merge:auto|merge:trial|merge:bob): head ([0-9a-f]{40}): /;

/**
 * The workflow's read of the `--apply` output (#786, moved here from bash so it is tested): the
 * tier and head from the first line that starts with `#<n>: `, and only from its fixed prefix
 * (`<tier>: head <40-hex sha>: `). Every other line, and the reasons after the prefix, are
 * ignored, so PR text can't change either value. Throws when that line is missing or its prefix
 * doesn't match.
 */
export const parseResultLine = (number, output) => {
  const start = `#${number}: `;
  const line = String(output)
    .split("\n")
    .find((text) => text.startsWith(start));
  if (line == null) throw new Error(`#${number}: the classifier printed no tier line`);
  const match = RESULT_PREFIX.exec(line.slice(start.length));
  if (!match) throw new Error(`#${number}: the classifier's tier line has no tier and head SHA`);
  return { tier: match[1], head: match[2] };
};

/** Quotes a label name for a bash command line, and for gh's comma-split label lists. */
const shellLabel = (name) => {
  const csv = /[,"]/.test(name) || name !== name.trim() ? `"${name.replaceAll('"', '""')}"` : name;
  return `'${csv.replaceAll("'", `'"'"'`)}'`;
};

/**
 * The read-back step's hint (#779) for merge:* labels that aren't one of the three tiers: each
 * name quoted (a name can hold a comma, which the step's comma-joined read would split), with
 * the command that removes it. `gh pr edit --remove-label` splits its value on commas unless the
 * name is in double quotes, so the command quotes it that way too. Empty when every merge:* label
 * is a tier. Log-safe.
 */
export const strayLabelHint = (number, names) => {
  const stray = names.filter((name) => name.startsWith("merge:") && !TIER_LABELS.includes(name));
  if (stray.length === 0) return "";
  const list = stray.map((name) => JSON.stringify(name)).join(", ");
  const commands = stray
    .map((name) => `gh pr edit ${number} --remove-label ${shellLabel(name)}`)
    .join("; ");
  return logSafe(
    `merge-policy: #${number} has merge:* labels that aren't tiers: ${list}. Remove them from the PR (${commands}); the removal re-runs this job.`,
  );
};

const realGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const prNumbers = (args) => {
  const numbers = args.map(Number);
  if (numbers.length === 0 || numbers.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new Error(`expected PR numbers, got: ${args.join(" ") || "nothing"}`);
  }
  return numbers;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  try {
    if (mode === "--reviews") {
      const [number] = prNumbers(rest);
      const pr = loadPr(number, realGh);
      console.log(JSON.stringify({ head: pr.headSha, ...reviewPlan(pr) }));
    } else if (mode === "--dry-run") {
      for (const line of dryRun(prNumbers(rest), realGh)) console.log(line);
    } else if (mode === "--apply") {
      const [number] = prNumbers(rest);
      const pr = loadPr(number, realGh);
      const { label, reasons } = classify(pr);
      // Checked before labelling, so a bad head writes nothing and fails the job.
      const line = resultLine(number, label, pr.headSha, reasons);
      applyLabels(number, label, pr.labels, realGh);
      console.log(line);
    } else if (mode === "--parse-result") {
      // stdin is the `--apply` output; stdout is exactly `<tier> <head>`: the workflow reads it.
      if (rest.length !== 1) throw new Error("usage: merge-policy.mjs --parse-result <pr>");
      const [number] = prNumbers(rest);
      const { tier, head } = parseResultLine(number, readFileSync(0, "utf8"));
      console.log(`${tier} ${head}`);
    } else if (mode === "--auto-merges") {
      // stdout is exactly `yes` or `no`: the workflow reads it.
      if (rest.length !== 1) throw new Error("usage: merge-policy.mjs --auto-merges <label>");
      console.log(autoMerges(rest[0]) ? "yes" : "no");
    } else if (mode === "--digest") {
      const [issue] = prNumbers(rest);
      runDigest(issue, realGh);
    } else if (mode === "--stray-hint") {
      // stdout is one log-safe line, empty when every merge:* label is a tier: the workflow
      // reads it. The names are the PR's merge:* labels as a JSON array of strings.
      if (rest.length !== 2) throw new Error("usage: merge-policy.mjs --stray-hint <pr> <json>");
      const [number] = prNumbers([rest[0]]);
      const names = JSON.parse(rest[1]);
      if (!Array.isArray(names) || names.some((name) => typeof name !== "string")) {
        throw new Error("--stray-hint: expected a JSON array of label names");
      }
      console.log(strayLabelHint(number, names));
    } else if (mode === "--log-safe") {
      // stdout is the one argument through logSafe, one line: the read-back step prints raw
      // label names only this way (#794).
      if (rest.length !== 1) throw new Error("usage: merge-policy.mjs --log-safe <text>");
      console.log(logSafe(rest[0]));
    } else {
      throw new Error(
        "usage: merge-policy.mjs --dry-run <pr>... | --apply <pr> | --parse-result <pr> | --auto-merges <label> | --digest <issue> | --stray-hint <pr> <json> | --log-safe <text>",
      );
    }
  } catch (error) {
    console.error(`merge-policy: ${logSafe(error.message)}`);
    process.exit(1);
  }
}
