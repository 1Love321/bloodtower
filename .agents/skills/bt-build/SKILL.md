---
name: bt-build
description: Build Bloodtower issues in this T3 thread. Use for bt-build, start a build, build the next batch, build N issues or build #123.
argument-hint: "[N | #id …] [--milestone TITLE] [--max N] [--until-done] | --reconcile-only"
---

# Build issues

The current thread owns the work through fixes and closeout. Delegate only
independent reviews (including eval verification). Follow the local AGENTS.md
block and [tool choices](../../../docs/build-tools.md). Use plan-run's
[format](../plan-run/PLAN-FORMAT.md) and scheduler directly. Its coordinator,
worker dispatch, default model and plan-wide lock do not apply to this entry point.

## Intake

1. Keep the active machine, provider and model. Check [selection and readiness](../../../docs/build-tools.md#selection-and-readiness)
   before claiming. No provider switches, creative work or asset scans.
   Standalone `--reconcile-only` runs [maintenance](references/reconcile-only.md) and stops.
2. Run `python3 .agents/skills/plan-run/plan.py --overlap group --max-running 2`.
   Pass the selected `--milestone "Plan: …"` on every pass. Ask once if ambiguous.
   A smaller positive `--max` lowers the cap. Repeat `--only NUMBER` for each
   requested issue. For owner-held creative work, machine mismatches, missing
   Touches and other unavailable issues, pass repeated `--paused NUMBER` and recompute.
   Stop on invalid plan data. Never silently change plans or expand a named list.
3. With no count freeze the initial eligible groups. A positive count starts
   at most N issues, restricting the final group with --only. With --until-done
   repeat until complete or blocked. Respect dependencies, cap and open PRs.
   Report scope and skips briefly. Ask only for a blocking owner decision.
   On resume read GitHub state and continue owned work first.

## One issue or area at a time

1. [Claim](references/ownership.md) one eligible group. Link issues with link_issue.
   Prepare an isolated worktree and branch from origin/main using the tool choices.
2. Read the issue, rulings, spec and brief. Resolve requirements, implement,
   test and fix in this thread, within Touches. Use [local testing](references/local-testing.md)
   when relevant. Run targeted checks and pnpm check. Respect hooks and safety rules.
3. Commit and push with the repository guards. Create a PR with pull_request_create,
   using every template section and closing reference. Link after each push.
   Record SHA and evidence. Check [reviews](references/reviewers.md) before waiting.
4. Process existing comments and checks. Use ci_logs and ci_rerun for diagnosed
   transient failures. Use watch_pull_request once and end the turn when waiting.
   On wake read the current head, ownership, reviews, CI and merge state again.
   Handle [updates](references/update-rounds.md), [blockers](references/blocker-bar.md)
   and [finding provenance](references/finding-provenance.md). Fix on the same
   branch yourself and refresh evidence. Never merge or enable auto-merge.
5. If a reviewer is unavailable, park the PR with the missing gate and SHA.
   Keep its ownership and overlap reservation. Continue other eligible work
   within the cap. Report parked PRs for resume. Never treat absence as approval.
6. On green checks, required approvals and all applicable evals passing, perform
   [closeout](references/closeout.md). Leave owner merges to Bob and watch automatic
   PRs through merge. On merge or close follow [after-merge](references/after-the-merge.md).
   Recompute the queue from GitHub before the next group. Report PRs, evidence,
   unresolved gates and remaining eligible issues. Keep the thread for later fixes.
