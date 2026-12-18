# Review guide

These are the passes a Bloodtower reviewer runs: Full and Low reviews by a non-author coding agent (AGENTS.md, "Who does what"), and the `adversary-bugs` instructions a reviewer may follow. A reviewer reads and reports. It never edits or pushes.

The reviews have different jobs:

| Review | Question | Covers |
| --- | --- | --- |
| **Review A** (full) | Does it match the design? | The brief, the eval rows, the DEC, card and PRD ids the issue cites. Its guide is [docs/review-a.md](docs/review-a.md), plus the passes below when there is no Review B. |
| **Review B** (`kind:code`) | Can it break? | The passes below. Review A checks the design match and CI runs the build and tests, so Review B doesn't spend itself on "Done when" conformance or on re-running checks. |
| **Low review** (`kind:config`, `kind:art`) | Can it break? | The passes below, plus the issue's "Done when" list, since no Review A runs on these kinds. |

Which PRs get which review, what a round is, and the merge rule are AGENTS.md's (Agentic SDLC, "Rules"); `plan-run` (or `bt-build`, [Reviewers](.agents/skills/bt-build/references/reviewers.md#reviewers)) runs them for `Plan:` milestone PRs, and [docs/sdlc.md](docs/sdlc.md) §4 has the Bloodtower detail.

## Passes, in order

1. **Bugs.** Wrong logic, races and ordering (two devices, a late or repeated message, a reconnect), the restore and Continue paths (a saved session reloaded mid-step, a page refresh, a server restart), leaked resources (sockets, timers, processes), and tests that cannot fail.
2. **Error handling** under [decision 0003](design/decisions/0003-error-logging.md): no error eaten, hidden, or kept from the person whose action caused it.
3. **Physical-action safety** (tower apps, AGENTS.md "Tower safety"). Each of these is a broken standing rule:
   - a path from the UI to the tower that bypasses the command executor
   - a message type or parameter that can carry raw bytes to the tower
   - a physical action that runs automatically: on connect, on reconnect, on restore, or as a retry
   - mechanics available before calibration
   - an unknown or stale value shown as current, or as zero
4. **Scope.** The diff stays inside the issue's `Touches`, and any dependency change is flagged. A Low review also checks each "Done when" item is met and proven by a test that can fail; a Review B leaves design and "Done when" conformance to Review A.
5. **Repo rules.** No imports across app folders. Dependencies are exact pins. `ultimatedarktower` and `scripts/pinned-versions.json` are unchanged. No edits under `apps/*/intent/`: check the diff itself, because the hook that guards intent reads shell commands only on a best-effort basis. No secrets. Placeholder art, voice or dialogue the PR doesn't list under Follow-ups.

## The blocker bar

A finding blocks the merge (`REQUEST_CHANGES`) only if it gives all three:

1. **One reason** from [docs/sdlc.md](docs/sdlc.md) §4, "What earns `REQUEST_CHANGES`": a regression against `main`; a `Done when` item that is not met, or not proven by a test that can fail; a broken standing rule (tower safety, privacy, D7-style message rules, unknown shown as zero, an edit to intent, an error eaten, hidden or not shown to the person whose action caused it, in code the PR adds or changes); a change outside `Touches` or an unflagged dependency change. Where an older habit and that section differ, the section wins.
2. **A file and line** at the PR head.
3. **A concrete failure case**: the input, state or step, and what goes wrong.

A finding from the passes above that misses any of the three is not a blocker: write it under Non-blocking or Follow-ups. If something is only a suspicion, say so and label it a question, not a finding.

**The send-back.** Your verdict line is final: the coordinator never reads `REQUEST_CHANGES` as `APPROVE`. A `REQUEST_CHANGES` Review B or Low review whose blockers all miss the bar, when the head has no other findings (no bar-meeting blocker from another review, no failing check), goes back **once**, to its own reviewer, for the same head. With other findings, the weak blockers go in the reviewer's next-head request instead. The reviewer restates each blocker with a reason, a file and line and a failure case, or drops it, and posts a new review whose verdict is its own. The newest review for the head replaces the older one. If that review still has no blocker that meets the bar, or no review posts, the PR goes to `needs-owner` for Bob. [bt-build, The send-back](.agents/skills/bt-build/references/blocker-bar.md#the-send-back) has the steps, including how a new session resumes one. Review A is never sent back for the same head: when it says `REQUEST_CHANGES` and no finding on the head meets the bar, the PR goes straight to `needs-owner`.

## The report

One PR comment whose first line is AGENTS.md's header for the review level, for example `Review B (Claude on Hammer), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>`. Then:

```text
Blockers:
- [<reason from §4>] <file>:<line>: <failure case>

Non-blocking:
- <file>:<line>: <finding>

Follow-ups:
- <work worth doing that needn't hold the merge>
```

- Write `Blockers: none` when there are none. `REQUEST_CHANGES` only when the Blockers list isn't empty.
- Nits go under Non-blocking, at most 5, most useful first; none in a Low review. Spec holes for Bob or Gamewright go there too.
- Keep it to about 1,500 characters, and say what was not reviewed, and why. [.agents/roles/adversary-bugs.md](.agents/roles/adversary-bugs.md), "Post on the PR", has the rest of the format.

Older PRs end their reviews with `Blocking: none` or `Blocking: <count>`. That line is retired: a PR merges when CI is green and every review the matrix requires is APPROVE on the same head, for plan PRs and for any other PR. Bob merges `merge:bob` PRs; the merge-policy workflow merges `merge:auto` and `merge:trial` PRs.
