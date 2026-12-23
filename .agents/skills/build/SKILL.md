---
name: build
description: Coordinate a batch of GitHub plan issues, resume a paused build or reconcile completed PRs.
argument-hint: "[N | #id …] [--milestone TITLE] [--max N] [--until-done] | --reconcile-only"
---

# Build a batch

For an enabled T3 `session-build` project, use the consumer's issue workflow
and ownership rules in AGENTS.md. Keep implementation, fixes and checks in
the selected thread. Only independent reviews may use delegation. Use native
worktree handoff, issue links, PR tools and watches first. Keep plan validation,
overlap checks, preflight, owner merge rules and review gates. Use a verified
per-job selection for schedules. Skip the legacy coordinator dispatch defaults
below when the consumer provides this workflow.

Follow [plan-run](../plan-run/SKILL.md) for validation, claims, isolation,
reviews and closeout. Start locally with the interactive provider. Read only
the references needed for the current operation.

1. For standalone `--reconcile-only`, validate `--all-open --full`, reconcile
   each milestone by number, report changes and stop. Never claim, start or
   watch anything. Stop on validation failure.
2. Otherwise select one open plan. Resolve ambiguity with the owner. Save
   its title and number and pass the exact `--milestone` on every call, even
   after a restart. Stop if its identity changes. Read milestone rulings and
   issue comments. Ask only about unresolved decisions.
3. Pass the lower of the requested maximum and project concurrency.maxRunning
   (default 2) as `--max-running`. Count retained claims across hosts.
   Without delegation work serially. Use repeated `--only NUMBER` for an
   explicit list, including on resume. Validate the whole milestone first.
   Never substitute unrelated work. Pass `--paused NUMBER` for unavailable
   candidates and recompute before filling free slots.
4. By default freeze the initial dispatch as this batch. For a positive count
   N, refill on each pass until N distinct issues have started. For an explicit
   list report every held or blocked member. For `--until-done` repeat batches
   until complete. Reject combined count, list and until-done modes. Start
   only current dispatch entries within the remaining allowance. Under the
   default `serialize` policy each group lists a leader and direct overlaps
   waiting behind it, and only the leader may start. Under `group` (pass
   `--overlap group`) each group is one PR built together, started from its
   lowest issue (plan-run, One PR per area). A bridge between groups waits in
   held_for_overlap.
5. Save scope, cap, started IDs, claims, worktrees, PRs, heads and review
   rounds with the provider checkpoint. On wake fetch the default branch,
   refresh merged policy and reconcile GitHub before resuming. Revalidate
   after every claim change, close or merge. Keep active claims on pause.
   If no progress is possible, report the exact unblock action and stop.
6. Hand back ready PRs for owner merge with check and approval evidence.
   Resume from GitHub after merge. Report milestone, started and remaining
   issues, paused work, escalation and follow-ups at each batch boundary.
   Close out only the requested batch. Suggest milestone closure only when
   every issue is closed and reconciliation is complete.
