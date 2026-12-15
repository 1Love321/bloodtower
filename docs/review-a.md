# Review A brief: does it match the design?

Review A is Wright (Grok Bot). It runs on `kind:code` plan PRs, beside Review B (a non-author coding agent). The two reviews have different jobs, so two providers give two views instead of doing one check twice:

| Review | Question | Covers |
| --- | --- | --- |
| **Review A** (this file) | Does the change match the design? | The brief, the eval rows, the DEC and card ids, the PRD ids |
| **Review B / Low review** | Can it break? | Bugs, races, restore and Continue paths, error handling, tower safety (bt-build, [Reviewers](../.agents/skills/bt-build/references/reviewers.md#reviewers)) |

CI covers the build, types, tests and e2e. Review A doesn't redo them. `ask-grok review` (foundry) includes this file in the request it sends Grok (bpaksi/foundry#71). bt-build sends Review A only for a head whose `check` is green ([Review A after green CI](../.agents/skills/bt-build/references/review-a.md#review-a-after-green-ci)).

## What Review A reads

1. **The plan issue** the PR closes: What to build, "Done when", `Touches`, and every id it cites.
2. **The brief and eval**, when the issue or PR names one: `apps/<app>/plans/briefs/<area>/<step>/plan.md` (or `brief.md`), its `eval.md`, and `approval.md` or a mockup if there is one.
3. **The design ids** the issue, brief or eval cites:
   - DEC, MEC, UI, SCR and other card ids: `design/game-design/cards/<ID>.md`.
   - Rulings files the brief names (for example `design/game-design/gap-check-rulings-2026-11-27.md`).
   - PRD, AT and SC ids (`PRD-12`, `AT-12b`, `SC-2`): no file holds them now; the funeral POC's PRD was archived in #943.
   - Early requirement ids (`R-ENG-7`, `R3-UI-22`): `design/game-design/requirements.md`; a card wins where they differ (DEC-610).
   - Architecture decision rows (`D36`): the app's `spec.md`, §1.
   - Eval checks (`EV-19`): the feature's `eval.md`. [docs/sdlc.md, "Where IDs live"](sdlc.md#where-ids-live) lists every kind.
4. **The diff** at the PR head, and the code it changes.

## What Review A checks

- **Each cited design id.** Does the diff do what the card, ruling or requirement says, for every case the card names (solo and group, first play and Continue, each mode it lists)? A ruling the diff skips or contradicts is a finding.
- **Each eval row** the PR claims. Does the code or a test make that row pass, or would the verifier find it failing?
- **The brief's scope.** Does the diff do what the brief says and no more? A design change the brief didn't ask for (new copy, a changed flow, a different rule) is a finding unless the PR records it in the brief or spec.
- **Tests for the design.** Does a test that can fail pin each design behavior the PR adds or changes?

Review A doesn't hunt for races, error handling or tower-safety bugs; Review B does. If it sees one anyway, it reports it as non-blocking unless it meets the blocker bar below.

## The blocker bar

A finding blocks the merge (`REQUEST_CHANGES`) only if it gives all three:

1. **One reason** from [docs/sdlc.md](sdlc.md) §4, "What earns `REQUEST_CHANGES`", as it reads there: a regression against `main`; a `Done when` item that is not met, or not proven by a test that can fail; a broken standing rule (tower safety, privacy, D7-style message rules, unknown shown as zero, an error eaten, hidden or not shown to the person whose action caused it, in code the PR adds or changes); a change outside `Touches` or an unflagged dependency change.
2. **A file and line** at the PR head.
3. **A concrete failure case**: the input, state or step, and what goes wrong.

A design id the diff misses is a blocker when the issue's "Done when" (or the eval row it claims) depends on it. Otherwise it's a spec hole for Bob, or a follow-up.

The verdict line is Review A's own: the coordinator never counts a `REQUEST_CHANGES` review as APPROVE. Review A is never sent back for the same head. If it says `REQUEST_CHANGES` and no finding on the head meets the bar, the PR goes straight to Bob (`needs-owner`). If the head has other findings that meet the bar, the weak blockers go in the next head's request, to restate with a §4 reason, a file and line, and a failure case, or drop. See bt-build, [The blocker bar](../.agents/skills/bt-build/references/blocker-bar.md#the-blocker-bar).

## How Review A reports

One PR comment, posted by `ask-grok review --post`, at most about 1,500 characters:

```text
Review A (Grok Bot), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>

Design ids checked: <DEC-928, UI-041, PRD-12, EV-3, … | none cited>

Blockers:
- [<reason from §4>] <file>:<line>: <what fails, and the case that shows it>

Non-blocking:
- <file>:<line>: <finding>

Follow-ups:
- <file>:<line>: <work worth doing that needn't hold the merge>
```

- **Design ids checked** names every id Review A checked, so a reader can tell a missed id from one that passed.
- `REQUEST_CHANGES` only when the Blockers list isn't empty. Write `Blockers: none` otherwise.
- Nits go under Non-blocking, at most 5.

## Rounds 2 and 3

A fix-round review checks the change since the last reviewed head and the code it touches, not the whole PR (AGENTS.md, "Rules"). The exception is a first Review A in round 2 or 3: when no earlier head of this PR has a Review A (those heads were red, so bt-build sent none, or their Review A was unavailable), there is no head Review A reviewed, and it reviews the whole PR as in round 1. The request carries the earlier findings from both reviews. Review A confirms its own earlier blockers are fixed, and doesn't repeat Review B's open findings: those are Review B's to re-check.
