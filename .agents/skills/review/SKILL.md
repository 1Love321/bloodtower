---
name: review
description: Decide which independent reviews a PR needs, dispatch them and check their verdicts against the current head.
argument-hint: "<PR number>"
---

# Review gates

By default the reviewer is a fresh session on the run's coding provider that
never wrote or fixed the PR, or a human. A project may require more in
`forgekit.yml` and AGENTS.md. Apply the stricter rule. Never weaken these:

- An author never reviews or approves its own PR, and a specialist never
  reviews its own work.
- A verdict counts only for the head it names. Anything older is stale.
- Reviewers never push fixes. Only the owner merges.

## Configuration

`review` in `forgekit.yml`:

| Key | Meaning | Default |
| --- | --- | --- |
| `defaultReviewer` | `non-author-session` or `human` | `non-author-session` |
| `byKind.<kind>` | Gates: `id`, `reviewer`, `level`, `specialist`, `excludeAuthorAdapter` | `code`: `review`. `config`, `art`: `low-review`. Others: none |
| `maxRounds` | Reviewed heads before the owner decides (1 to 5) | 3 |

Two gates on a kind make a dual review. A `specialist` reviewer names an entry
under `specialists` whose adapter is enabled. If it is unavailable the gate
blocks: tell the owner, and never substitute another reviewer. Every gate
listed for a kind is required, each with its own reviewer session. A PR with
several kinds needs all their gates, with one exception: where a kind's only
gate is a low non-author one, another kind's full coding or human review covers
it.

The gate id names the comment: `review` is `Review`, `review-a` is `Review A`,
`review-b` is `Review B`, `low-review` is `Low review`. Each verdict is a PR
comment whose first line is exactly:

```text
<Label> (<who>), head <full 40-character sha>, verdict <APPROVE|REQUEST_CHANGES>
```

## Check the gates

Read the PR with `gh pr view <pr> --json headRefOid,comments,reviews`. Write
this request to a file outside the checkout, then run
`python3 -I -B .agents/skills/review/gate.py <file>`.

```json
{
  "project": {"review": {}, "specialists": {}, "extensions": {}},
  "kinds": ["code"],
  "head": "<headRefOid>",
  "updateHeads": [],
  "provider": "claude",
  "approvedProviders": [],
  "authors": [{"type": "session", "id": "<author thread>"}],
  "dispatched": [{"gate": "review", "head": "<sha>", "verdict": null,
    "reviewer": {"type": "session", "id": "<reviewer thread>", "provider": "claude"}}],
  "comments": [{"body": "<PR comment>"}]
}
```

- `project`: those three sections of the validated `forgekit.yml`, as JSON.
- `kinds`: the kinds of every issue the PR closes.
- `authors`: every session, human or specialist that wrote or fixed the PR,
  including earlier rounds. Keep it with the run's checkpoint.
- `dispatched`: only reviews you sent or received yourself, oldest first. This
  list is what orders the heads, so append to it, never reorder it, and keep
  earlier heads. Fill `verdict` from the reviewer's own final message, not from
  the comment. A session needs its `provider`; a specialist needs `type:
  specialist`, its assistant as `id` and its `adapter`. Record a human only when
  their decision reached you directly or came from an account no agent posts
  with.
- `updateHeads`: heads that only merge the default branch to resolve conflicts.
  The gate cannot check this and trusts you. List a head only if its one new
  commit is that merge and `git show --remerge-diff <sha>` changes nothing but
  the conflicts. If unsure, leave it out.
- `approvedProviders`: provider switches the owner approved.
- `comments`: PR comments and review bodies, oldest first.

An approval needs both the recorded verdict and the matching comment. All
agents may post with one account, so a comment alone proves nothing. After a
lost session, dispatch a fresh reviewer instead of trusting an old comment.

| Status | Action |
| --- | --- |
| `approved` (exit 0) | Every gate approved this head. Checks are verified separately. |
| `pending` | Send one reviewer per `dispatch` entry. Wait for `awaiting` gates. |
| `changes-requested` | Send all findings for this head to the author in one fix round. |
| `needs-owner` | Label the PR and issue `needs-owner`, list the open findings, stop. |
| `blocked` | A required specialist cannot review. Tell the owner and wait. |
| `invalid` (exit 1) | Fix the request. Approve nothing. |

`rejected` lists verdicts that cannot approve (self-review, wrong reviewer,
unapproved provider). Report them. If a reviewer ends without a verdict, drop
its record and send one replacement. If that also ends without one, tell the
owner.

## Rounds

A round is one reviewed head. Fix rounds are fix-checks: pass the reviewer the
`since` head and the earlier findings, and it checks that change and the code it
touches. A conflict-only merge of the default branch needs fresh approvals but
uses no round and settles no findings. Findings at the limit, or a further head
after it, mean `needs-owner`. Only the owner clears it.

## Dispatch

Use a new session for every head and gate, never the author's thread or a
continued author turn. Without delegation, hand off to a separate session or ask
a human.
Send [reviewer.md](reviewer.md) with the blanks filled. Run the doctor
`reviewer` gate as [plan-run](../plan-run/SKILL.md) requires.
