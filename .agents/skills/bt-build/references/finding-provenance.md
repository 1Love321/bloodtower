## Finding provenance

The two-week reviewer verdict (#706) needs to know what each reviewer adds, so every PR's Round log records each finding with who found it and what became of it, and `pnpm review:score` counts them over merged PRs. The table is the one in [.github/pull_request_template.md](../../../../.github/pull_request_template.md):

```text
| Round | Head | Finding | Found by | Outcome | Tests added |
```

One row per finding. `Found by` names every source that raised it: `A`, `Advisor`, `Low`, `CI` or `Bob` (historical `B` and `verifier` remain supported), comma-separated (`A, Advisor` when both reviews raised it). `Outcome` is `fixed`, `dismissed: not a bug` or `follow-up` (`follow-up #<issue>` once filed). A round with no findings has one row with `—` in Finding, Found by and Outcome. In `pnpm review:score`, a finding counts toward its reviewer's "Found by nobody else" only when it is `fixed` or `follow-up`; a `dismissed: not a bug` finding shows in the Dismissed column instead (Bob, #751).

This adds to the fix-round message in plan-run's events.md ("to update the PR body's Test evidence and Round log").

**In every fix-round message**, send this with the findings:

```text
In the PR body's Round log, add one row per finding you were sent, in the
template's table: | Round | Head | Finding | Found by | Outcome | Tests added |.
Round and Head are the round and head the finding was raised on. Found by
names every source that raised it: A, Advisor, Low, CI or Bob,
comma-separated ("A, Advisor" when both reviews raised it). Outcome is fixed,
dismissed: not a bug (say why in Finding), or follow-up. One row for each
finding, even when one commit fixes several. If the PR body still has the old
"Findings fixed (reviewer)" table, replace it with the new one and carry its
rows across.
```

Tag each finding you paste with its source (`[A]`, `[Advisor]`, `[Low]`, `[CI]`, `[Bob]`), and a finding both reviews raised once, with both tags, so the author can fill `Found by` without guessing. A weak blocker ([the blocker bar](blocker-bar.md#the-blocker-bar)) isn't sent to the fix round; it goes back to its reviewer or to Bob, and if the reviewer drops it, the closeout lists it under `Not filed:`. Don't add a row for it.

**Before the next review.** When a fix round finishes with a new head, read the PR body (`gh pr view <pr> --json body`) before you dispatch any reviewer for that head. Check that the Round log has a row for every finding you sent that round, each with `Found by` and `Outcome` filled (`dismissed: not a bug` counts as filled). If any is missing, send the author one short message naming the missing findings and dispatch the reviewers once the body is filled; a body edit makes no new head and no new round. If it's still missing after that message, dispatch anyway and say so in your report.
