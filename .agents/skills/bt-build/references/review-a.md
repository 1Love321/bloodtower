## Review A when the PR opens

Review A is a coding-agent review selected from the `review-a-standard` or
`review-a-complex` pool in [SKILL.md](../SKILL.md#reviewer-roster) via
`node scripts/bt-build.mjs reviewers`. Grok Bot / Wright and `ask-grok review`
are retired and never dispatched.

Start Review A on the current head as soon as the PR is open.
Do not wait for green CI, Advisor review, or evals. CI remains the merge gate. Verify the SHA,
absence of an existing request and available usage. Dispatch an independent
non-author coding session with `delegate_task` (`role: "review"`, read-only, no
worktree isolation) reading [docs/review-a.md](../../../../docs/review-a.md)
from the base branch. When Review A is the only full review (no Advisor gate),
the brief also includes the breakage passes in
[REVIEW.md](../../../../REVIEW.md). Check the posted head, session ID and
verdict. Do not relay secrets.

### The fix-round test

Compare the latest reviewed SHA and open findings to the current head.
A completed or pending request on this head prevents duplicate dispatch.
Use the reviewer's own verdict. Follow the [blocker bar](blocker-bar.md).

### When Review A can't be had

On confirmed unavailability, try the next roster target from
[reviewer selection](reviewers.md). If the roster pool is exhausted, park this
head with the missing `Review A` gate and SHA. Absence is never approval.
