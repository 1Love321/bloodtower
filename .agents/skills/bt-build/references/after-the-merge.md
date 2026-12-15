## After the merge

The closeout ran at `plan:ready`, and the `after-merge` job in `.github/workflows/merge-policy.yml` writes the merge's records (`scripts/after-merge.mjs`). Dispatch no after-merge or cleanup task for them.

T3 settles a finished child thread itself (T3 Code v0.1.16), so keep no list of a PR's threads and settle none of them by hand. The only thread you settle is your own, at the end of a phase ([bt-build](../SKILL.md#phases-and-wakes)).

### When a PR merges

1. `unwatch_pull_request` (the watch is this thread's), then the [owner check](ownership.md#one-coordinator-per-plan). If it stops you, do nothing more for this PR.
2. Read the PR's comments and take the first that holds:
   - **`plan-run: after merge`**: the records are written. Go to step 5.
   - **`merge-record:`**: the workflow closed out the issues but left the rest to you, and says why. Do steps 3 and 4.
   - **Neither, merged under 10 minutes ago:** the job may still be running. Skip steps 3 and 4 and go to step 5 now: nothing may wake you again, so never wait for the job. Look for its record on any later wake; "Reconcile first" catches a PR it never handled.
   - **Neither, older:** the job failed or never ran. Say so in your report, and do steps 3 and 4.
3. [At the merge](closeout.md#at-the-merge): follow-ups, then **the issue** (each one the PR closes): if it's still open, comment "PR #<pr> merged." and report that it needs closing; remove each `plan:*` label it still has; comment `plan-run: done in PR #<pr>, merged head <sha>` unless that comment is there. Then **cleanup** on the build machine: remove worktree `<W>` only if `git -C <W> status --porcelain` and `git -C <W> log @{u}..` both print nothing; `git branch -D <branch>` only for a branch no worktree has checked out whose `git rev-parse` equals the PR's final head. On a linked machine use a short Sonnet `delegate_task`, only if there is something to remove.
4. Comment on the PR: `plan-run: after merge: follow-ups <issues filed | none>, cleaned <what was removed | nothing>`, with `Not filed:` and anything for Bob below it.
5. plan-run's "Merged" bullet ([events.md](../../plan-run/events.md#5-when-a-watched-pr-changes)): the update-round check, then "Read the plan" again.

**Reconcile first** does the same for each merged PR with no `plan-run: after merge` comment, before "Read the plan".

**Closed without merging.** Do the owner check before the steps in [Closed without merging](closeout.md#closed-without-merging).
