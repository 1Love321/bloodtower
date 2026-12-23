## The blocker bar

Every review holds every blocker to the same bar ([docs/review-a.md](../../../../docs/review-a.md#the-blocker-bar) for Review A, [the brief](reviewers.md#reviewers) for Advisor and Low): one reason from [docs/sdlc.md](../../../../docs/sdlc.md) §4, "What earns `REQUEST_CHANGES`", a file and line, and a concrete failure case. This applies to `Review A`, `Advisor` and `Low review` verdicts (`REQUEST_CHANGES` is findings).

**The verdict line is the reviewer's** (Bob, 2026-12-01, #735). A review counts as approved only when its own first line says `verdict APPROVE` for the current head, as AGENTS.md says and `scripts/merge-policy.mjs` reads. The coordinator never counts a `REQUEST_CHANGES` review as APPROVE, whatever its blockers look like. A weak blocker is handled by the cases below instead. Review A is never sent back for the same head (Bob, 2026-12-02, #815); Advisor and Low reviews are, once.

When a review on the current head says `REQUEST_CHANGES`, check each of its blockers before you gather the head's findings:
- **Meets the bar** (all three): a finding for the fix round.
- **Misses any of the three** (a weak blocker): not a finding for the fix round. Post one PR comment per review listing them: `bt-build: blocker bar: <Review A | Advisor | Low review> head <full sha>: weak blocker: <short finding> (no <reason | file:line | failure case>)`, one line per finding, and handle them by the case below. The comment's first line is a record like the others: if one for that review and head is already on the PR, post none (a new session re-checks a review it already checked).

Then, once every review the head needs has posted (or its retry has finished), take the first case that holds:
- **Some blockers meet the bar, or the head has other findings** (another review's bar-meeting blockers, failing checks): start the fix round with the bar-meeting findings only. Send no send-back for this head, since a fix round replaces it anyway. In the next head's request to the same reviewer (its fix-check, or Review A's round 2 or 3 task), paste the weak blockers under "Earlier blockers that missed the bar: restate each with a docs/sdlc.md §4 reason, a file:line at this head and a failure case, or drop it." For an Advisor or Low review that is its one send-back **for the old head**, and the request is where it is made: the coordinator posts no `sent back` line for it, since the old head is gone. A new session finds the weak blockers in the previous head's `bt-build: blocker bar: <review> head <old sha>: weak blocker:` comments, so paste them from there. A weak blocker the reviewer drops or doesn't restate goes in the closeout's `Not filed:` list. The new head's own review is held to the bar fresh, see [A next head's send-back](#a-next-heads-send-back). If this head is round 3, plan-run's `needs-owner` applies as usual; list the weak blockers in the comment for Bob.
- **Review A says `REQUEST_CHANGES`, and no finding on the head meets the bar:** no second Review A request for this head, no fix round, no `plan:ready`, and no send-back for another review on it. Add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: blocker bar: Review A head <full sha>: needs-owner: REQUEST_CHANGES with no blocker that meets the bar. Bob decides whether to merge over it or fix it.`, with every weak blocker on the head listed below that first line, `unwatch_pull_request`, and tell Bob with the review's link. That first line is the record that the choice was made: a later wake or session does none of this again if the PR or the issue has `needs-owner`, such a comment is newer than the head's newest Review A, or a fix round for the PR is running ([the fix-round test](review-a.md#the-fix-round-test)). If Advisor is unavailable for the head too, post its `needs-owner` comment as well ([Reviewers](reviewers.md#reviewers)); each is the record for its own review.
- **None of an Advisor or Low review's blockers meets the bar, and the head has no other findings:** send that review back **once** to the same reviewer for the same head, as [The send-back](#the-send-back) says. Don't mark the PR `plan:ready` and don't start a fix round while it runs.

In rounds 2 and 3, each reviewer's request carries the other reviewer's open findings on the last reviewed head, so neither repeats them: Advisor's in the Review A task ([above](review-a.md#review-a-when-the-pr-opens)), Review A's in the Advisor brief ([Reviewers](reviewers.md#reviewers)). A finding both reviews raise goes into the fix round once. A weak blocker isn't an open finding for this purpose; it goes only to the reviewer that wrote it, or to Bob.

### The send-back

A send-back is a new reviewer task for the **same head**, for the same reviewer: a new Advisor or Low reviewer session using the original reviewer selection ([Reviewers](reviewers.md#reviewers)). Review A never gets one. It isn't a round (the head doesn't change), and it's separate from the head's reviewer retry: the retry is for a reviewer that finished **without** posting, the send-back for one that posted weak blockers. Each review gets at most one send-back per head. If the send-back's `delegate_task` call itself fails, try it once more; if that fails too, take the `needs-owner` path in step 3.

1. Post `bt-build: blocker bar: <Advisor | Low review> head <full sha>: sent back to restate or drop, task pending` **before** you call `delegate_task`, so a session that ends mid-dispatch still leaves the record. When the call returns, post the same line again with `task <task id>` in place of `task pending`, before you end your turn (the newest `sent back` line wins). A new session reads these lines to know the send-back was used. If the dispatch fails twice, the `needs-owner` path below takes it from here.
2. The task is the reviewer's normal one ([Reviewers](reviewers.md#reviewers)) for the same head, with this paragraph added:

   ```text
   This is a send-back for head <full sha>. Your review of this head
   (<comment URL>) said REQUEST_CHANGES, but none of its blockers gave all
   three parts of the blocker bar. Its blockers were:
   <paste each weak blocker, with what it lacked: reason, file:line or failure case>
   Restate each one with a docs/sdlc.md §4 reason, a file and line at this head,
   and a concrete failure case, or drop it (move it to Non-blocking or
   Follow-ups). Then post a new review of this head with the usual header line,
   naming the same reviewer as the earlier review: <the who of that review>.
   Its verdict is yours: APPROVE if no blocker is left, REQUEST_CHANGES if one is.
   ```

   `<the who of that review>` is the `<who>` from the header of the review being sent back, R1 in [Resuming a send-back](#resuming-a-send-back) (for example `Claude Opus 5.6 on Hammer, adv-1`), copied as it is, even when the send-back runs on another machine. [Resuming a send-back](#resuming-a-send-back) finds the send-back's review by that name.
3. When the new review posts, it replaces the earlier one for that head (the newest review of that kind under R1's `<who>` for the head counts, as in [Resuming a send-back](#resuming-a-send-back)):
   - **`APPROVE`:** that review is approved for this head. List the dropped blockers in the closeout's `Not filed:` list ([Follow-ups](../../plan-run/SKILL.md#follow-ups)).
   - **`REQUEST_CHANGES` with at least one blocker that meets the bar:** start the fix round with the bar-meeting ones, as above.
   - **`REQUEST_CHANGES` with still no blocker that meets the bar**, or the send-back task **finished without posting:** don't send it back again. Add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: blocker bar: <review> head <full sha>: needs-owner: REQUEST_CHANGES with no blocker that meets the bar after one send-back. Bob decides whether to merge over it, fix it, or ask for another review.`, `unwatch_pull_request`, and tell Bob with the review's link.

### Resuming a send-back

A send-back is dispatched and then waited for, so a session can end with the task running, or with a task that died without posting, and the PR would stay `plan:in-progress` with nothing to wake it. The record is the `sent back` comment of step 1, for Advisor and Low reviews, read by its first line only.

At the start of each session and on each wake for an open PR, for the PR's current head and each review kind (`Advisor`, `Low review`) whose newest `bt-build: blocker bar: <review> head <that sha>: sent back` comment exists, take the first case that holds. R1 is the review the send-back is for: the earliest review of that kind for that head written by a reviewer the coordinator dispatched (a `<who>` that names a coding agent, never Bob). Count only comments whose `authorAssociation` is `OWNER`, `MEMBER` or `COLLABORATOR`, as `scripts/merge-policy.mjs` does, so a stranger's look-alike header is never read. The send-back's reviewer is "the reviewer" below, and R1 names it: the `<who>` in R1's header. The reviewer's review comments are the ones whose first line starts with its full header for that head: `Advisor (<R1's who>), head <that sha>` or `Low review (<R1's who>), head <that sha>`. A review of the same kind that names someone else, such as Bob's own `Low review (Bob), head …`, isn't the reviewer's and none of the cases below reads it. **Every case below compares against R1** (the weak review that caused the send-back), never against a `sent back` comment's own time.
1. **Already decided:** the PR or the issue has `needs-owner` or `plan:ready`, a comment whose first line starts with `bt-build: blocker bar: <review> head <that sha>: needs-owner:` is newer than R1, or a fix round for the PR is running ([the fix-round test](review-a.md#the-fix-round-test)). Nothing more to do.
2. **It posted:** the reviewer has a review comment for that head newer than R1. Take step 3 of [the send-back](#the-send-back) on the **newest** one (approved, a fix round, or `needs-owner`). Never send it back again.
3. **It's running:** a subagent thread for the reviewer (`Advisor PR #<pr>` or `Review Low PR #<pr>`, with or without ` (round N)`) that isn't settled, is still running, and whose `createdAt` is after R1. Dispatch nothing, and don't start the fix round.
4. **It didn't post:** none of the above. Read `task_status` on the task id in the `sent back` comment for the error, and take step 3's `needs-owner` path with it. Don't send it back again and don't dispatch a retry. Bias to Bob over a second request.

**A send-back with no `sent back` comment** (a session that ended before step 1's first line). When R1 is `REQUEST_CHANGES` with no blocker that meets the bar, and no `sent back` comment is on the head:
- **The reviewer has a later review** (two or more of its reviews for the head, counted by R1's `<who>`): the send-back already happened. Post `bt-build: blocker bar: <review> head <that sha>: sent back to restate or drop, task unknown`, then take the cases above.
- **No later review, and the listing shows a reviewer thread for that review created after R1:** it was dispatched and not yet recorded. Post the same line with that thread's id as the task, and the cases above decide.
- **Neither:** the send-back was never dispatched, so [the blocker bar](#the-blocker-bar) dispatches it as usual.

A `sent back` comment for an older head is history, not a record for the current head.

### A next head's send-back

When a head's weak blockers were carried into the next head's request ([the blocker bar](#the-blocker-bar), first case), that was the old head's one send-back. The new head is a new head: its reviews get the bar fresh, and **each Advisor or Low review can get its own send-back for it**, under the same rules as any head. A Review A with only weak blockers on it goes to `needs-owner` as on any head ([the blocker bar](#the-blocker-bar)). If an Advisor or Low reviewer posts weak blockers again on the new head, and no other review has findings, send that review back once for that head. A second weak `REQUEST_CHANGES` on the same head goes to `needs-owner`, as step 3 says.

### A send-back when the head is replaced

A send-back task is a reviewer for one head. If a new head arrives while it runs (a fix or update round, or a push by Bob), cancel it with `task_cancel` and dispatch the new head's review as usual. If its review posts anyway, the weak blockers it restates are carried into the next fix round only if they meet the bar and still apply (or to `needs-owner` if the new head is already round 3); everything else counts toward nothing. The old head's `sent back` comment stays as history.
