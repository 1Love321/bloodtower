---
name: plan-run
description: Validate a GitHub plan, coordinate ready work and track reviewed PRs through owner merge.
argument-hint: "[--milestone TITLE] [--max-running N]"
---

# plan-run

For an enabled T3 `session-build` project, use the consumer's issue workflow
and ownership rules in AGENTS.md. Keep implementation, fixes and checks in
the selected thread. Only independent reviews may use delegation. Use native
worktree handoff, issue links, PR tools and watches first. Keep plan validation,
overlap checks, preflight, owner merge rules and review gates. Use a verified
per-job selection for schedules. Skip the legacy coordinator dispatch defaults
below when the consumer provides this workflow.

Read AGENTS.md and [PLAN-FORMAT.md](PLAN-FORMAT.md) before the first pass.
Apply the repository policy and milestone rulings. The Foundry references describe one deployment. Use those procedures only for an enabled integration and matching
policy. Keep stricter consumer gates, including Bloodtower Review A and B.

## Intake

Reconcile first. Confirm any ambiguous milestone, run boundary (this batch or
through completion), available machines and unresolved decisions together.
Record answers on affected issues before dispatch. Ask the owner before every
provider switch, specialist request requiring consent or permission escalation.
Follow [role selection](selection.md) before dispatch. On quota loss checkpoint and pause, never
retry in a loop or substitute a provider. Scheduled work requires a verified
guard and the configured default. For Foundry command restrictions and session
setup consult [host.md](host.md) when preparing that host.

## 1. Reconcile, then read and validate the plan

### Reconcile first

On the first pass of every session, before you read the plan below, bring GitHub up to date with work that merged while no coordinator was watching. Follow-ups found here go into the plan before anything is dispatched, so they're scheduled with the rest.

1. Run `python3 .agents/skills/plan-run/plan.py --milestone "<title>" --full` once, for the plan's closed issues (or `--all-open --full` for an unattended reconcile-only pass across every open `Plan:` milestone).
2. Run `gh pr list --state merged --limit 50 --json number,mergedAt,closingIssuesReferences`. Keep the PRs that close an issue in this plan.
3. For each one, `gh pr view <pr> --json body,comments,headRefOid,headRefName`. If no comment starts with `plan-run: after merge`, apply the closeout below once. Paginate beyond 50 when the last checkpoint is older.
4. Any closed issue in the plan that still has a `plan:*` label: remove the label.
5. **Assets.** If the repo's AGENTS.md (its local block) names an asset check, run it as written. For each missing or draft asset that no open `kind:art` or `kind:story` issue covers, file one (use the plan format), grouped by story or screen, not one issue per file. If AGENTS.md names no check, skip this.

Report what reconcile changed in one short list, then go on.

### Read the plan

```bash
python3 .agents/skills/plan-run/plan.py [--milestone "Plan: …"] [--max-running N] [--overlap group] [--grok-kind kind:art] [--grok-kind kind:story]
```

- Pass `--overlap group` when `forgekit.yml` sets `concurrency.overlapPolicy: group`, and omit it for `serialize` (the default).

- Pass `--grok-kind` for each kind that project policy assigns to Grok and whose assignment [role selection](selection.md) finds enabled and ready, and omit the others. If a required specialist is unavailable, pass `--paused <n>` for each affected issue instead, so no coding child takes it.
- **Exit 1 or 2 (`ok: false`): stop.** If `open_plans` has more than one entry (ambiguous milestone), ask the user which `Plan:` milestone to work during Intake and re-run with `--milestone "<title>"`. For any other error, show the user the `errors` list verbatim, say the plan must be fixed to match PLAN-FORMAT.md, and dispatch nothing. Don't fix the issues yourself unless the user asks.
- The output is compact: one line per issue that isn't done (done issues are only counted in `counts`), without URLs. Add `--full` only when you need a closed issue's details.
- Otherwise the JSON gives each open issue's `status`, the `running` list, `groups`, `routes` and `dispatch`: the ready issues that fit under the cap, lowest number first, minus any whose `Touches` overlaps work still running or awaiting merge. Those are in `held_for_overlap` with the issues they wait on; they start once those PRs merge. Under `group`, each entry of `groups` is one PR ([One PR per area](#one-pr-per-area)), `dispatch` is each group's lowest issue and `routes` gives each group's `where` pin and `long` flag. Under `serialize`, a group is its leader plus the overlaps held behind it, and only the leader starts. Report `warnings` (issues with no `Touches` line) once.
- `--max-running` defaults to 2 and counts `plan:in-progress` issues across **all** machines, because GitHub is the shared state; under `group`, claimed issues whose `Touches` overlap count once, as one PR. A claim that is also paused, ready or blocked still holds its slot, so `running` can differ from `counts.running`. Use a higher cap only within the approved project limit.
- `complete: true`: report that the plan is done and suggest closing the milestone.

Run it again at the start of every pass. Never work from a remembered status.

**One coordinator per plan.** If the JSON shows `running` issues whose claim comment names a different coordinator thread than this one, tell the user and dispatch nothing until they say which coordinator owns the plan.


## Claim and dispatch

**Coordinator gate.** Before you claim or send any work, run
[doctor](../doctor/SKILL.md) (or its preflight cache wrapper when installed)
once in each pass: `doctor.py coordinator --provider <provider>`, with the
selected provider. It must exit 0. Otherwise claim nothing, send nothing and
report the failed check names. An installed doctor that cannot run has failed.

**Worker gate.** Every handoff and child or reviewer brief includes it: run the
same doctor as `developer` in the isolated worktree before the first edit, or
as `reviewer` before a review, with that session's provider. On failure the
worker changes and posts nothing and reports the failed checks. Stop that work
until the operator resolves them. Never bypass a failed check, route around it
or replace it with a manual check.

Only when the installed release has no doctor at all, verify git, Python,
GitHub CLI authentication, repository identity, role permissions, provider
availability and project commands manually at those same points. Verify
isolation before writes. Pause if any required check cannot be verified. Never
log credentials.

Use only validated dispatch entries. Serialize overlapping Touches across
machines until merge. Never dispatch plan:hitl or blocked work. Check tool,
repository and provider readiness for the role. Pause only work affected by
drift or missing prerequisites. Respect machine pins and specialist limits.

Claim with plan:in-progress and a comment naming the coordinator and machine.
Recheck ownership before starting. Without delegation, hand off one issue at
a time to a separate implementation session in a git worktree. Include the
worker gate, issue, comments, allowed files, policy, tests, branch and PR
requirements.
Use a fresh branch from the fetched project default and one clean worktree
per issue. Verify repository, branch and base SHA before edits. Reuse that
worktree for fixes. With enabled T3 check advertised tools per operation,
request worktree isolation for implementation and link the issue and PR.
Use GitHub for missing operations where permitted. For Foundry with T3
consult [dispatch.md](dispatch.md) for linked host preflight and briefs.
Never raise access or send secrets. Remove failed
claims with an explanation unless a paused child retains the work.

### One PR per area

Under `overlapPolicy: group`, each entry of `groups` is one worker, one branch
(`plan/<lowest n>-<short-slug>`) and one PR.

- **Claim every issue** in the group, then dispatch once. Everything this skill
  does to "the issue" (labels, ticks, the done comment, `needs-owner`) it does
  to each of them.
- **The brief** names every issue and says: "Build them in one PR. Its body has
  a `## Issues` section with one checklist item per issue (`- [ ] #<n> <title>`,
  ticked when built) and a `Closes #<n>` line for each. Stay inside the union
  of their `Touches`."
- **Route the whole group** by its `routes` entry: any member's `where` pin or
  `size:long` binds the PR.
- **Mixed kinds are fine; the highest review gate wins.** Pass every member's
  kind to the review gate, so the PR needs every gate of its kinds (a full
  review covers a kind whose only gate is a Low review). Docs and tests ride in
  the PR that needs them; don't open a separate docs-only PR.
- Work found while a PR is open goes on its branch, not into a second PR.

## Gates and resume

Keep a run checkpoint outside the checkout for each claimed issue (worker,
branch, worktree, approved `Touches` scope, findings and the [review](../review/SKILL.md)
request with its `dispatched` records), as in
[checkpoint](../resume-work/references/checkpoint.md). Update it before you wait.

- **Gate.** Run `review/gate.py` on the PR's current head, with that request and
  the PR comments, before you mark a PR `plan:ready` and before you apply
  `needs-owner`. Mark ready only on exit 0 with green, mergeable checks.
  `needs-owner` comes only from the gate's own `needs-owner` status. Send
  reviewers only for gates it lists under `dispatch`.
- **Resume.** After compaction, a crash, quota loss or a new session, run
  [resume-work](../resume-work/SKILL.md) before any claim or dispatch. It reuses
  recorded verdicts, so a finished review is never repeated, and it pauses on
  unknown worker state or an unapproved provider change. Dispatch nothing for an
  issue it pauses.

## Review and completion

Record the PR and full head SHA. Only the coordinator watches. Without T3 use
GitHub notifications and re-read state on resume. For Foundry child completion
and reviewer briefs use [reviews.md](reviews.md). Require independent non-author
review or a human per project policy. Reviewers never push fixes. Verify reviewer
identity and verdict for the current head. Ignore stale approvals. For Bloodtower
dispatch Grok Bot once per reviewed head and an independent Review B for product
code. Use the configured Low review for config and art. Never let a specialist
review its own work.

Collect findings per head and send them to the author. Recheck the delta and
affected paths on each fix. The gate counts reviewed heads against the project round
limit (three for Foundry). A conflict-only default branch merge needs fresh
approvals but does not consume a round. When it returns needs-owner, mark
unresolved work needs-owner and stop. Never force push, bypass hooks or amend pushed commits.

For Foundry CI, fixes and merge events consult [events.md](events.md) on the
corresponding event. Require all expected checks including secret scanning.
A PR's review kinds are the kinds of every issue it closes; a mixed PR takes
its highest gate.
Missing or inaccessible checks are unresolved. Replace plan:in-progress with plan:ready only on green,
mergeable work whose gate exits 0 for the current head. Only the owner merges. On close without merge release
the claim and report it. After merge reconcile labels, evidence and follow-ups,
verify every closing issue against its acceptance checklist, apply
[Follow-ups](#follow-ups), then record `plan-run: after merge` with evidence,
follow-up links and the `Not filed:` list. Check for existing follow-ups before
retrying. Where the repository's merge workflow writes these records, follow it
instead. Recompute dispatch. Remove only owned, clean,
fully published worktrees after confirming merge. Never remove dirty or
unpushed work. For Foundry teardown consult [cleanup.md](cleanup.md) at stop.
Report intake decisions, completed issues, pending PRs, blockers, overlaps,
follow-ups and failures. Stop watchers when handing back.

## Follow-ups

Work is finished on the open PR. After it, an issue is filed only for:

- a **bug found after the merge**;
- a **security problem** the PR doesn't fix, whenever it's found;
- a **placeholder** shown in place of real art, voice or dialogue, as a
  `kind:art` or `kind:story` issue.

Nothing else becomes an issue or a PR: not a nit, a review's non-blocking
finding or `Follow-ups:` bullet, a `## Not verified` item or polish. Collect
those from the PR body's `## Follow-ups` and `## Not verified` sections, each
review's follow-ups, any finding the round log doesn't show as fixed or
dismissed, and any unticked "Done when" box, and list them under `Not filed:`
in the comment that closes the PR out, where the owner can read them. A "Done
when" item the PR could meet and doesn't is not a follow-up: the PR isn't ready.

**Depth is capped at 1.** Every filed issue's body has the line
`Follow-up depth: 1`. A PR that closes such an issue files no further bug or
security issue: report it to the owner instead.

Before filing, drop what an open issue in the plan already covers. File in this
plan's milestone, in PLAN-FORMAT.md's format (`Depends on:`, `Touches:`, What
to build with file and line, Done when), labelled with its `kind:*`, one issue
per area. An item only the owner can do also gets `plan:hitl`. If filing is
refused, list the drafts in your report.
