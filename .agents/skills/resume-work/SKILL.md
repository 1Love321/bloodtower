---
name: resume-work
description: Recover a plan after context compaction, quota loss or a crash. Read status first, then take only each issue's next safe step, without duplicate dispatch or repeated reviews.
argument-hint: "[--milestone TITLE]"
---

# Resume work

Run this before any claim or dispatch after compaction, a crash, quota loss or
a new session. It starts nothing itself. Run the [plan status](../project-status/references/recovery.md)
with this coordinator's provider and machine:

`python3 -I -B <pinned-kit>/scripts/recovery/status.py --consumer . --provider <provider> --machine <name> [--workers FILE] [--milestone TITLE]`

With T3, first write a JSON object of every worker and reviewer id the
checkpoint names to its T3 state (`task_status` or the thread list) in a file
outside the checkout, and pass it as `--workers`. Without T3 or for an id T3
does not know, leave it out: that worker's state is unknown.

Then handle each issue by its `action`, one issue at a time:

| Action | Do |
| --- | --- |
| `wait`, `none` | Nothing. A running worker or reviewer reports back by itself. |
| `pause` | Report the reason and what the owner must decide. Dispatch nothing for that issue. Another provider, an unknown worker, a worker on another machine or an unreadable checkpoint all wait for the owner. |
| `resume` | Continue the recorded branch in the recorded worktree: resume that thread, or start one fresh worker there. Never create a second worktree or branch. Tell it what is uncommitted or unpushed and to push. |
| `release` | Take `plan:in-progress` off, say why in a comment, and let the next pass dispatch it. |
| `review` | Send one reviewer for each gate in `review.dispatch` and none for any other. Append each to the checkpoint's `gate.dispatched` first. |
| `collect` | Do not review again. Read the finished reviewer's final message, set its `verdict` in the checkpoint, and re-read the PR comments. If it posted nothing, drop its record and send one replacement; a second silent one goes to the owner. |
| `fix` | One fix round on the open branch with the findings from `findingComments`, as [events](../plan-run/events.md) describes. |
| `escalate` | Apply `needs-owner` as the review gate's `needs-owner` status requires. |
| `ready` | Run `review/gate.py` once more, then mark `plan:ready`. |
| `closeout` | Run the after-merge closeout. |

Rules:

- A worker whose state is unknown is never assumed stopped. Ask the owner, and
  rerun with `--confirmed-stopped N` only on their word. Never override a worker
  that is running.
- A provider change needs the owner's approval. Record it as `approvedProviders`
  in the issue's gate record, then rerun the status.
- Rerun the status after each step and before the next dispatch. Never work from
  an earlier output.
- Keep the [checkpoint](references/checkpoint.md) current as you go, so the next
  resume starts from it.
