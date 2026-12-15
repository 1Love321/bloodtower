# Plan status and recovery

A read-only view of one plan: for each issue that is not finished, what exists
(PR, branches, worktrees, worker, reviews, checks) and the one next safe step.
From the trusted Forgekit checkout matching the installed release, run:

`python3 -I -B <pinned-kit>/scripts/recovery/status.py --consumer <checkout> --provider <claude|codex> [--repo OWNER/NAME] [--milestone TITLE] [--machine NAME] [--workers FILE] [--confirmed-stopped N]`

It reads GitHub, local Git, the run checkpoint and an optional worker snapshot.
It never writes, fetches, dispatches or labels, and reports one issue per line
as `plan.py` does. Exit 2 with `"github": "offline"` (or another fixed label)
means GitHub could not be read: nothing is known, so start nothing.

## Inputs

| Input | What it is |
| --- | --- |
| Checkpoint | `${XDG_STATE_HOME:-~/.local/state}/forgekit/<owner>__<name>.json` or `--checkpoint`. Kept by plan-run outside the checkout; see [the checkpoint](../../resume-work/references/checkpoint.md). Missing means nothing was recorded. A file that is unreadable or for another repository proves nothing and pauses every claimed issue. |
| `--workers` | A JSON object of worker or reviewer id to T3 `workState` or run state (`working`, `waiting_for_children`, `result_available`, `completed`, `failed`, `cancelled`, `interrupted`, `limited`). Omit it without T3. Any id missing from it, or any other value, is `unknown`. |
| `--confirmed-stopped N` | The owner said the workers of issue N are stopped. It settles an `unknown` or `limited` worker, never one reported running. |
| `--provider` | The resuming coordinator's provider. A different provider from the recorded one needs the owner's approval (`approvedProviders` in the issue's gate record). |

## Output per issue

`action` and `reason` name the next step. Also shown: labels, `pr`, `head`,
`branches` (remote branch to SHA), `worktrees` (path, head, `dirty` file count,
`published`), `unpublished` (`true`, `false` or `null` when it cannot be told),
`abandoned` (a claim whose worker stopped, `null` when the worker is unknown),
`worker`, recorded `scope` and `findings`, `touches`, `checks`, and `review`
(the review gate's status, round, gates and the gates still to dispatch).
`findingComments` lists the PR comments with open findings.

## Actions

| Action | Reasons | Meaning |
| --- | --- | --- |
| `wait` | `worker-running`, `reviewer-running`, `checks-running` | Something is still working. Start nothing. |
| `resume` | `unpublished-work`, `uncommitted-work`, `unpushed-work`, `no-pr` | The worker stopped with work to keep. Continue in the recorded worktree. |
| `release` | `stale-claim` | A claim with a stopped worker and no work. |
| `review` | `gate-without-verdict` | Send a reviewer for each gate under `review.dispatch`, and no other. |
| `collect` | `reviewer-finished`, `verdict-comment-missing` | A review finished or was recorded, but its verdict is not complete. Collect it; do not review again. |
| `fix` | `review-findings`, `merge-conflict`, `checks-failed` | One fix round on the open branch. |
| `escalate` | `round-limit` | Findings at the round limit: `needs-owner`. |
| `ready` | `approved` | Every gate approved this head and checks are green and mergeable. |
| `closeout` | `merged`, `closed-with-claim` | Run the after-merge closeout once. |
| `none` | `unstarted`, `awaiting-owner-merge`, an owner label | Nothing to do. |
| `pause` | below | Something is unknown or needs the owner. Dispatch nothing for the issue. |

Pause reasons: `quota` (a worker or reviewer hit its limit), `worker-unknown`,
`reviewer-unknown`, `provider-approval` (a different provider than the one
recorded), `other-machine` (work recorded on another machine), `checkpoint-unreadable`,
`review-records-missing` (a PR exists but no review request was recorded),
`remote-unknown`, `github-unknown`, `publish-state-unknown`, `worktree-unknown`,
`worktree-not-visible`, `multiple-prs`, `pr-closed`, `specialist-unavailable`,
`checks-unknown`, `mergeable-unknown`, `review-request-invalid` and
`review-unresolved`. None of them is success or "nothing to do".
