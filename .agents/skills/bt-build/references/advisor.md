## Advisor gate

Use the Advisor gate for `bt-build --advisor`, or any issue/group that is
complex or critical by label (`risk:complex`, `risk:critical`) or classifier
rules. Check readiness before editing code by piping JSON on stdin to
`node scripts/bt-build.mjs advisor-gate` with `flag` (boolean `--advisor`),
`risk` (optional), `labels` (issue labels), `touches` (issue `Touches:` paths),
`title` (issue title), and `comments` (issue comments with `body` and
`authorAssociation`).

### 1. Plan on the issue before coding

Before writing code, post an implementation plan on the issue whose first line is:

```text
bt-build: advisor plan v<N> (builder: <provider/model>, thread <thread id>)
```

Include:

- Goal and the issue's "Done when" items
- Files to change (inside `Touches:`) and approach
- Risks, state/restore/concurrency invariants, error handling, and safety rules
- Test plan (unit tests, e2e specs, named eval tests)

### 2. Pick and dispatch an Advisor

Run `node scripts/bt-build.mjs reviewers` with `gate: "Advisor"`, the current
`risk`, `author` (driverKind/model), fresh `orchestrator_capabilities`
`providers`, and any `unavailable` targets. Use only targets returned from the
`advisor` pool in `../SKILL.md` (Claude Opus 5.6, Codex Astra).

- Skip the coding agent that wrote the PR. Prefer a different provider. Same
  provider, different session, only when usage limits leave no other choice.
- Codex Astra (`codex:gpt-6.3-astra`) is allowed as an Advisor even though
  Codex coding builds require explicit owner selection (review dispatch is not
  a builder switch).
- Dispatch with `delegate_task` (`role: "review"`, read-only, no worktree
  isolation). Pass the issue URL, milestone rulings, spec/brief paths, and the
  posted plan comment.
- The Advisor posts one issue comment whose first line is:

```text
Advisor plan (<provider> / <model> on <machine>, <session id>), plan v<N>, verdict <APPROVE|REQUEST_CHANGES>
```

### 3. Wait for approval; handle revisions and unavailability

- Start coding **only** after `node scripts/bt-build.mjs advisor-gate` reports
  `canCode: true` (`APPROVE` on the latest plan version `v<N>`).
- On `REQUEST_CHANGES`, revise the plan, post `bt-build: advisor plan v<N+1> …`,
  and re-request the same Advisor (at most 3 plan rounds, then `needs-owner`).
- If implementation requires a **material plan change** (new architecture,
  changed contracts, added risk/paths, or changed test strategy), stop coding,
  post `bt-build: advisor plan v<N+1> …`, and get a fresh `APPROVE` before
  continuing.
- If no roster Advisor is available, park the issue with a comment naming the
  missing Advisor gate. Absence is never approval.

### 4. PR review by the same Advisor

Record the Advisor's exact model/provider from the approved issue plan. When
the PR opens (and on each fix round):

- Dispatch **Review A** (from the `review-a-complex` or `review-a-standard`
  roster pool, preferring a provider distinct from both builder and Advisor)
  and **Advisor** (using the **same advisor** model/provider, in a fresh
  independent review session) immediately. Do not wait for CI.
- The Advisor PR review checks **both** plan adherence and every breakage pass
  in [REVIEW.md](../../../../REVIEW.md) (bugs, races, restore/Continue paths,
  decision 0003 error handling, tower safety, scope/Touches, repo rules, weak
  tests). It replaces the old Review B breakage review.
- Its PR comment starts with:

```text
Advisor (<provider> / <model> on <machine>, <session id>), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>
```

- If the original Advisor is unavailable for the PR head, park the PR with the
  missing `Advisor` gate and SHA. Absence is never approval.
