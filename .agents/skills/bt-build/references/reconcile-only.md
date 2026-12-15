## Reconcile only

`bt-build --reconcile-only` is a safety net for merges and closes that no coordinator saw: a PR Bob merged while no session was watching it, or an after-merge job that failed or left the PR to a coordinator. A daily Haiku task on Hammer runs it ([below](#the-daily-task)). Bob or a coordinator can also run it by hand.

It runs plan-run's "Reconcile first" with this file's reconcile additions on [every open plan](#every-open-plan), then stops. It skips [Intake](../SKILL.md#intake) (nothing to ask), "Read the plan" beyond reconcile's own `plan.py --full` calls, and everything after: **no dispatch** (no issues, fix or update rounds, reviewers or cleanup tasks), **no claim comments**, no `watch_pull_request` or `unwatch_pull_request`, and no questions to Bob. Everything it changes, it changes itself, in this thread.

### Every open plan

A reconcile-only run covers every open `Plan:` milestone, not only the newest, since an older plan's merges need their records too.

1. List the milestone titles that start with `Plan:`, from every issue, closed ones included, so a plan whose last issue just merged is still found:

   ```bash
   gh issue list --repo <owner/repo> --state all --limit 5000 --json milestone --jq '[.[].milestone.title // empty | select(startswith("Plan:"))] | unique'
   ```

   The list holds closed milestones too; step 2 drops them.
2. Take the titles **one after another**. For each, run `python3 .agents/skills/plan-run/plan.py --full --milestone "<title>"`, which is also "Reconcile first"'s step 1 for that plan:
   - `ok: true`: the plan is open. Reconcile it, as [What it does](#what-it-does) says, with its own issues and the PRs that close them, and file its follow-ups in its milestone. Finish it before the next title.
   - The only error is `no open milestone titled …`: it's closed. Leave it out of the run and the report.
   - Any other failure: change nothing in that plan, name it in the report's `plans` and put its error under `for Bob`, then go on to the next title.
3. After the last plan, run "Reconcile first"'s item 5, the asset check, **once**. An open `kind:art` or `kind:story` issue in any milestone covers a group. File uncovered groups in the highest-numbered open plan that has a `kind:art` or `kind:story` issue, open or closed, or in the highest-numbered open plan if none has.

The `gh pr list` reads below cover the whole repo, so run each once and use it for every plan. A PR that closes issues in two plans is handled and reported once.

### Ownership

A reconcile-only run has its own thread id and never owns an issue: it doesn't claim one, and it never posts a `plan-run: claimed by` comment. It acts for the issue's owner (the coordinator named in the newest claim), only where that owner has visibly left the PR alone:

- **Leave a fresh one to its owner.** Read the current time once with `date -u +%Y-%m-%dT%H:%M:%SZ` and skip a PR that merged or closed less than 6 hours before it (`mergedAt`, or `closedAt` for a closed one, which the between-sessions list already has). If any of an issue's closed-unmerged PRs closed less than 6 hours ago, leave the whole issue for its owner. Its owner's wake-up normally finishes within minutes. Report it under `left for owner`, as the issue with its PRs and `owner <owner id>`.
- **Leave one whose owner is still live.** If the newest claim names a coordinator, find its thread. The claim's `for <machine>` names the build machine, not the coordinator's, so look everywhere: `t3_thread_read` with that id on this machine, then, if it isn't found, `t3_environment_links` and `t3_thread_read` with each linked machine's `environmentId`. The owner is **live** if its thread exists on any machine and isn't settled or archived, whatever it's doing: running, idle, or waiting on a PR watch. Skip the PR and report it under `left for owner`, as the issue with its PRs and `owner <owner id>`, the same as the 6-hour rule above.
  - Go on only if the thread is settled or archived, or every linked machine answered the read and none has it.
  - A linked machine that's offline or refuses the read counts as **unknown**, not as not having the thread. Leave the PR for its owner: report it under `left for owner`, and name that machine in the report's `for Bob`. A later run picks it up once that machine answers.
  - No claim at all: go on, and write `no claim` as the owner.
- **The duplicate-comment guard still applies**, and the run reads the PR's and the issue's comments again right before its first change for that PR: if a comment starting `plan-run: after merge` is there by then, change nothing for it and report `already handled`.
- There is no "claimed by another coordinator" stop here, since every claim is another coordinator's. That stop is for a live coordinator meeting a rival one; this run has already checked that the owner isn't live.

Its comments name it, so the owner can tell: the after-merge comment is `plan-run: after merge (reconcile-only <this thread id>, for <owner id | no claim>): follow-ups …, cleaned …`. It still starts with `plan-run: after merge`, so the guard and "Reconcile first" see it as handled.

### What it does

For each open plan in turn ([Every open plan](#every-open-plan)), and for each **recently merged** PR in it (merged within the last 7 days, using `--search "merged:>=<YYYY-MM-DD>"` on `gh pr list --state merged`, rather than scanning all 100+ historical merged PRs) that has no `plan-run: after merge` comment and passes the ownership checks, do the after-merge work in-line ([After the merge](after-the-merge.md#after-the-merge)), never as an async task. Each write below happens once, in the step that names it:

1. **Follow-ups and ticks.** Compare the last `bt-build: closeout ready` comment's head with the PR's `headRefOid`, as [At the merge](closeout.md#at-the-merge) says.
   - Same head: file only follow-ups posted since that comment.
   - Different head or no closeout comment: from plan-run's "After a merge" item 1, only tick the "Done when" boxes. Then run item 2 in full (follow-ups), and close any `pending merge` follow-up the final head no longer needs. Item 1's other parts (the still-open comment, the labels, the `plan-run: done` comment) are step 2's, and its `unwatch_pull_request` doesn't apply: this run watches nothing.
2. **The issue**, in every case: if it's still open, comment "PR #<pr> merged." and report that it needs closing; remove each `plan:*` label it still has; comment `plan-run: done in PR #<pr>, merged head <sha>`.
3. **Cleanup on this machine**, with [After the merge](after-the-merge.md#after-the-merge) step 3's tests. Worktrees and branches on another machine are left alone: this run starts no task there. Name them in the after-merge comment for Bob or the next coordinator.
4. **The after-merge comment** on the PR, in the form above.

It settles no threads: T3 settles finished child threads itself.

Then the rest of reconcile: "Reconcile first"'s item 4 (stray `plan:*` labels on closed issues, except an issue whose PR this run left for its owner, skipped for a refused command or put under `for Bob`: leave its labels as they are), the [between-sessions](closeout.md#closed-without-merging) check for `plan:ready` PRs closed without merging (with the same ownership checks, skipping any issue an open PR still closes, adding `plan:blocked` and its comment so the issue waits for Bob). Then the next plan; after the last one, [the asset check](#every-open-plan), once.

**Commands.** A scheduled run has no one to approve a command, so use only these, one per call, with `--repo <owner/repo>` on every `gh` command: `date -u +%Y-%m-%dT%H:%M:%SZ`, `python3 .agents/skills/plan-run/plan.py --full --milestone "<title>"`, `gh pr list`, `gh pr view`, `gh issue view`, `gh issue list`, `gh issue edit`, `gh issue comment`, `gh issue close`, `gh issue create`, `gh pr comment`, `git worktree list`, `git -C <W> status --porcelain`, `git -C <W> log @{u}..`, `git rev-parse <branch>`, `git worktree remove <W>`, `git branch -D <branch>`. No `gh api`, no pipes, `&&`, `;`, `cat` or heredocs (the `|` inside the quoted `--jq` filter of [Every open plan](#every-open-plan)'s `gh issue list` is jq's, not a shell pipe; run that command as written). Write comment and issue bodies with the Write tool to files outside the checkout and pass them with `--body-file`. If a command is refused or stops for approval, don't work around it: skip that PR's remaining steps and name the command in the report.

**When it stops.** If anything would need a decision (a `needs-owner` PR, an issue that contradicts itself, a claim comment with no coordinator id it can make out), change nothing for that PR and put it in the report under `for Bob`. Never dispatch to get past it.

### The report

End with exactly one line:

```text
bt-build reconcile-only <YYYY-MM-DD>: plans <"Plan: x", "Plan: y" | none | unknown>; reconciled <PR #a, #b | none>; issues filed <#c, #d | none>; closed unmerged <PR #e | none>; left for owner <issue #g (PR #f, #h, owner <owner id>) | none>; for Bob <short note | none>
```

`plans` names every open `Plan:` milestone the run took, each title in quotes, including one with nothing to do or that failed. `none` means no open plan; `unknown` means the list of titles couldn't be had, with the command and its error under `for Bob`. The other fields cover all the plans together.

`left for owner` names each issue left to its owner with every PR of it this run skipped, since the 6-hour rule leaves the whole issue, not one PR. Inside the parentheses the PRs and `owner <owner id>` are separated by `, `; two issues are separated by `, ` too (`issue #g (…), issue #i (…)`). Only the fields themselves are separated by `;`.

When every list after `plans` is empty, end with `bt-build reconcile-only <YYYY-MM-DD>: plans <"Plan: x", "Plan: y" | none>; nothing to do` instead.

### The daily task

Bob or a coordinator creates it once (this file doesn't create it). Its prompt names no milestone, since each run covers [every open plan](#every-open-plan): a new or closed plan needs no change to the task. `schedule_task` has no model or thread field, so the model comes from the thread the call is made in, which `bindToCurrentThread` binds the task to. Make the call only from a top-level thread running **on Hammer, in the bloodtower project**, never from Anvil or another machine:

1. Open that thread on Hammer, and in it set Haiku: `t3_thread_configure` with `modelSelection: {"model": "claude-haiku-5-5"}` (the Claude provider; take the exact `instanceId` from `orchestrator_capabilities`).
2. From the same thread, call:

```json
schedule_task({
  "title": "Daily reconcile (bt-build --reconcile-only)",
  "prompt": "/bt-build --reconcile-only",
  "schedule": { "type": "fixed_time", "timeOfDay": "06:00" },
  "bindToCurrentThread": true,
  "freshSession": true,
  "enabled": true
})
```

`fixed_time` with no `weekdays` runs every day; 06:00 is Hammer's local time, before Bob's day starts. `bindToCurrentThread` keeps every run in that Haiku thread, so the reports collect in one place, and `freshSession` starts each run with an empty context. Don't add `projectId` or `environmentId`: the bound thread already fixes the machine and project. Check with `t3_thread_configure` (no `modelSelection`) that the thread still reads `claude-haiku-5-5`, and report the next run time the tool returns.

**A webhook instead of the clock** (#928): when you set it up from a `full-access` thread on Hammer, prefer a per-merge `schedule_task` to the daily scan: `schedule: { type: "webhook" }`, `filters` on `pull_request` with `action: "closed"`, `dedupe: { coalesceKey: "{{body.pull_request.number}}", coalesceWindowSeconds: 120 }` and `freshSession: true`.
