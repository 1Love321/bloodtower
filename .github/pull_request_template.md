Closes #<n>

## Feature
<plan-name>/<##-feature> — apps/bloodtower/plans/briefs/<plan-name>/<##-feature>/plan.md (or "none" for a PR outside a brief)

## Summary
<!-- What changed and why, in 3–6 bullets. Spec or DEC ids where they exist. -->

## Issues
<!-- One checklist item per issue this PR closes, ticked when built, plus a "Closes #<n>" line for each. -->
- [ ] #<n> <title>

## Touches
<!-- Paths this PR changes, from the issue's Touches line. Name any file outside it and why. -->
<!-- Overlap with other open plan PRs: none | #<pr> (<files>) -->

## Review level
<!-- Pick one: product-behavior (Grok Bot + non-author agent) | test-only | docs-only | config (one Low review: non-author agent) | art (one Low review, not Grok) | design/story (none) -->

## For Bob
<!-- Required on merge:bob PRs: CI (merge-policy / for-bob) fails while this section is missing, a field is empty, or a template placeholder (<...>, "actual | mockup") is left in. -->
<!-- merge:auto PRs may delete it. merge:trial PRs may delete it; if they keep it, it must be filled. Nothing to try or no UI: say so, e.g. "Try it: n/a (CI only)", "Screenshots: none (no UI)". -->
Decision asked: merge | ruling on <x> | visual sign-off on <EV-xx>
Time needed: ~<n> min
Already proven by CI (skip these): <EVs and specs>
Try it: `pnpm wt <branch>` → `pnpm dev` (port from .wt.json) → <URL>, <viewport/device>
  1. <step> → expect <result>
Look closely at: <risky file or behaviour, and why>
Screenshots: actual | mockup

## Requirement review
<findings / "none">

## Test evidence (head `<sha>`)
<!-- Update on every push. -->
- `pnpm check`: <exit code, test counts>
- CI: <run link> — green | pending | red
- Local, targeted: <unit packages>, <e2e specs added or changed> — <counts>
- Left to CI: the full e2e suite

## Eval table  (feature PRs only; verifier only, fresh context; implementer does not fill)
Head SHA: <sha> · Verifier run: <link> · Round: <1-3>

| EV | Result | Proof (test name / CI link / screenshot pair) |
|----|--------|-----------------------------------------------|
| EV-01 | pass / FAIL | `…spec.ts › <test name>` · <CI job link> |
| EV-02 | pass / FAIL | actual: <img link> · mockup: <img link> · note |

Done = every row pass on the current head. Any code change → verifier reruns.

## Risks
<!-- What could break that the tests might not show: state, restart and restore paths, protocol or schema changes, migrations, tower hardware. -->

## Assumptions
<!-- Decisions made without asking. Each is one a reviewer could reject. "None" only if true. -->

## Not verified
<!-- Be specific, for example "real tower: mock only". "None" only if true. -->

## Follow-ups

<!-- Work this PR leaves for later, one bullet each with the files. Only placeholders, security problems and post-merge bugs become issues. -->
<!-- Include every placeholder the feature shows in place of real art, voice or dialogue, and the asset it needs. "None" only if true. -->

## Round log
<!-- One row per finding, from any source: review blockers, failing CI jobs, failing eval rows, Bob's notes. A round with no findings gets one row with Finding "—". -->
<!-- Head: the reviewed head the finding was raised on. Found by: every source that raised it, comma-separated: A, B, Low, CI, verifier, Bob ("A, B" when both reviews raised it). -->
<!-- Outcome: fixed | dismissed: not a bug (say why in Finding) | follow-up (#<issue> once filed). Tests added: count or "—". `pnpm review:score` reads this table. -->
| Round | Head | Finding | Found by | Outcome | Tests added |
| --- | --- | --- | --- | --- | --- |
| 1 | `<sha>` | — | — | — | — |
