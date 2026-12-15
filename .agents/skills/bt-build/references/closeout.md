## Closeout at `plan:ready`

Bob can merge days after a PR is ready, and plan-run does its closeout only after the merge, so follow-ups and stale worktrees waited on the next coordinator session (8 PRs merged 2026-11-24/25, #621–#636, were only reconciled on 2026-11-30). In Bloodtower the closeout runs when the PR becomes ready instead.

This overrides these parts of plan-run's [events.md](../../plan-run/events.md#5-when-a-watched-pr-changes) ("When a watched PR changes"):
- **"After a merge" item 1, the "Done when" ticks**, and **item 2, "Follow-ups"**: done at `plan:ready`.
- **"After a merge" item 3, "Clean up"**: done at `plan:ready`; at the merge it only re-checks.
- **The "Green, mergeable … approved" bullet**: it gains the closeout below.
- **The "Closed without merging" bullet**: it also removes `plan:ready`, closes the follow-ups filed from the PR, and adds `plan:blocked` so the issue isn't dispatched again until Bob says so.
- **The fix-round and update-round messages**: they also say the worktree may have been removed (step 3 below).
- **"Reconcile first"**: it also catches a `plan:ready` PR that closed without merging between sessions ([below](#closed-without-merging)).

The rest happens at the merge ([After the merge](after-the-merge.md#after-the-merge)): the after-merge job writes the issue's labels and done comment and the PR's record; `unwatch_pull_request` and the remote-branch note are yours.

### When you swap `plan:in-progress` for `plan:ready`

Swap only once every required review has approved the current head ([Never ready before its review](reviewers.md#reviewers)). Do this without asking, right after the swap and before you tell Bob the PR is ready:

1. **Follow-ups**, as plan-run's [Follow-ups](../../plan-run/SKILL.md#follow-ups) says: file only placeholder and security issues (nothing has merged, so there's no post-merge bug yet), and keep the rest for the closeout comment's `Not filed:` list. An issue filed before the merge has two extra lines:
   - Its What to build starts with the line `From PR #<pr>, pending merge.` That line is how the later steps find the issues filed from a PR.
   - Its `Depends on:` line includes the plan issue (`#<n>`, one the PR closes), so plan.py holds it as waiting until the PR merges and closes `#<n>`.
2. **Tick the "Done when" boxes** the PR meets on this head (its Test evidence, the approved reviews), as "After a merge" item 1 says. Leave a box unticked if the PR doesn't show it, or if only the merge can show it, and list it under `Not filed:`.
3. **Clean up** on the machine that built the PR, with "After a merge" item 3's tests unchanged: remove the child's worktree under `<home>/.plan-worktrees/<repo>/<name>` only if it's clean and fully pushed, then delete the local `plan/<n>-…` branch (and the `t3/*` branch the child started on) only if no worktree has it checked out and its tip equals the PR's `headRefOid`. Leave anything that fails a test and name it in the comment. On a linked machine, use a short `delegate_task` there (no isolation, the repo's project). Leave T3's own worktrees and the remote branch alone. Removing these is safe while the PR is open: the worktree path comes from the branch name, so a later fix or update round recreates it from the remote branch (plan-run's "Fix round" row, `git worktree add <W> -B <pr-branch> origin/<pr-branch>`).
4. **Comment on the PR:** `bt-build: closeout ready: head <full headRefOid>, follow-ups <#a, #b | none>, cleaned <what was removed | nothing>`, plus anything left for Bob. Keep that first line in exactly this shape, with `Not filed:` and its bullets on the lines below: "At the merge" and the after-merge job compare the head, and the job copies the line.
5. **PR Guide for large `merge:bob` PRs:** If the PR is `merge:bob` and has more than 300 changed lines, call `write_pull_request_guides` for it so Bob has a guided tour ready in T3's PR Guide tab.

Run it again each time the PR comes back to `plan:ready` on a new head (step 1 then files only what's new; see below).

### A fix or update round after the closeout

A fix round (from Bob's review or a late finding) or an update round can follow the closeout. plan-run starts it as a fresh `delegate_task`, or continues the author's live thread with `t3_thread_send`, and that thread last saw its worktree in place. So whenever the closeout's step 3 removed the worktree or branch, add to the fix-round or update-round message:

```text
The coordinator removed your worktree <W> and local branch <pr-branch> when
the PR was marked ready. Before anything else run `git fetch origin`. If <W>
doesn't exist, recreate it with `git worktree add <W> -B <pr-branch>
origin/<pr-branch>`, cd into it and work there. If it exists, cd into it, stop
and report if `git status --porcelain --untracked-files=no` isn't empty, and
otherwise run `git switch <pr-branch>`, then `git merge --ff-only
origin/<pr-branch>`.
```

`<W>` is the literal path from step 3. This is the "Fix round" row of plan-run's [dispatch.md](../../plan-run/dispatch.md#work-on-a-linked-machine) written out, so a fresh `delegate_task` round that already follows that row needs nothing extra. On a T3-isolated round (worktree isolation on this machine), say instead: "Your local branch may be gone; `gh pr checkout <pr>` restores it from the remote."

### A new head after `plan:ready`

The new head sends the PR back to `plan:in-progress` as plan-run says, except a no-review PR you only [updated](update-rounds.md#update-rounds-for-behind-prs). When the new head is pushed, apply step 1 again, including to reviews of the new head. Compare them with the open issues whose body says `From PR #<pr>, pending merge`:
- an item with no issue: file one as in step 1;
- an issue whose item the new head dropped or did: close it with `gh issue close <n> --comment "PR #<pr> head <sha> no longer needs this."`.

Leave the ticks on the original issue as they are until the next closeout re-checks them. When the head is green and approved again, run the closeout again; its comment names the new head.

### At the merge

Run plan-run's "After a merge" with the parts above already done. Before item 2, read the PR's last `bt-build: closeout ready` comment and compare its `head` with the PR's final `headRefOid`:
- **Same head:** items 1 and 2 are done. Look only at reviews posted since the comment, and file only what [Follow-ups](../../plan-run/SKILL.md#follow-ups) allows.
- **Different head** (a later head was pushed and merged without a new closeout), **or no closeout comment** (it was ready before this override, or the coordinator lost track): run items 1 and 2 in full as plan-run says, on the final head. Drop what the earlier closeout already filed, and close any of its `pending merge` issues the final head no longer needs, as in "A new head after `plan:ready`".

Item 3 runs when a later round recreated the worktree. The `plan-run: after merge` comment, which "Reconcile first" needs, comes from the after-merge job or from [After the merge](after-the-merge.md#after-the-merge).

### Closed without merging

As well as plan-run's "Closed without merging" bullet:
- Remove `plan:ready` from the plan issue too (plan-run only removes `plan:in-progress`). Otherwise plan.py keeps it as awaiting merge and holds every overlapping issue.
- Close every open issue whose body says `From PR #<pr>, pending merge`, each with `gh issue close <n> --comment "PR #<pr> closed without merging, so this follow-up is dropped. Reopen it if the work comes back."`.
- Untick the "Done when" boxes the closeout ticked on the plan issue, since nothing merged.
- **Keep it out of dispatch until Bob says so.** plan-run's bullet says not to dispatch the issue again unless Bob says so. But once `plan:in-progress` and `plan:ready` are off, the issue is plain open with no `plan:*` label, and plan.py's `status_of` reports that as `ready`, so the next pass would put it in `dispatch`. A comment alone doesn't change that. So add `plan:blocked` to the plan issue (plan.py reports it as `blocked-on-owner` and never dispatches it) and comment: `PR #<pr> closed without merging. plan:blocked until Bob says whether to build this again: remove plan:blocked to let plan-run dispatch it, or close the issue to drop it.` Only Bob removes that label, as plan-run's cleanup.md ("Only Bob … resolves `plan:blocked`") says.
- Name the closed issues, and the plan issue now `plan:blocked`, in your report.

**Between sessions.** In plan-run's "Reconcile first", after its step 4, also check every open plan issue that still has `plan:ready`:
1. Run `gh pr list --state closed --limit 50 --json number,state,closedAt,closingIssuesReferences` once, and keep each PR with `state` `CLOSED` (not `MERGED`) that closes one of those issues. `closedAt` is there for [reconcile-only](reconcile-only.md#ownership)'s 6-hour check, so it needs no `gh pr view` per PR.
2. Run `gh pr list --state open --limit 100 --json number,closingIssuesReferences` once. An issue can have an earlier closed PR and a newer open one. **Skip any issue that an open PR still closes**: it's that open PR's issue now, and the closed one changes nothing (leave its labels, ticks and follow-ups as they are).
3. For each issue left, run the steps above, including `plan:blocked` and its comment. An issue can have more than one closed-unmerged PR in the list. Close the `From PR #<pr>, pending merge` follow-ups of **each** of them, using that PR's number in the close comment. Do the issue-level steps (remove `plan:ready`, untick the boxes, `plan:blocked`) once, and write the `plan:blocked` comment once naming only the closed PRs this pass handled (`PR #<a> and #<b> closed without merging. …`): the newest closed PR, plus any older one that still had an open `pending merge` follow-up. Leave out an older closed PR from an earlier pass (Bob unblocked the issue, a rebuilt PR closed again) whose follow-ups were already closed, even though it is still in the 50-PR list. Report each PR and the issue in reconcile's list.
