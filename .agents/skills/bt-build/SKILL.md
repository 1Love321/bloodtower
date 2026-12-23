---
name: bt-build
description: Build Bloodtower issues in this T3 thread. Use for bt-build, start a build, build the next batch, build N issues or build #123.
argument-hint: "[N | #id …] [--milestone TITLE] [--max N] [--advisor] [--until-done] | --reconcile-only"
---

# Build issues

The current thread owns the work through fixes and closeout. Delegate only
independent reviews (Review A, Advisor, Low review). Do not launch a verifier.
Follow the local AGENTS.md block and [tool choices](../../../docs/build-tools.md).
Use plan-run's [format](../plan-run/PLAN-FORMAT.md) and scheduler directly. Its
coordinator, worker dispatch, default model and plan-wide lock do not apply to
this entry point.

## Reviewer roster

This table is the only reviewer model list (`scripts/bt-build.mjs reviewers`
reads it directly). Grok Bot / Wright is never a reviewer. Grok 4.8 is out of
scope until T3 lists it.

| Pool | Gate and risk | Models (in order) |
| --- | --- | --- |
| `low` | Low review | Claude Sonnet 5.6 (`claudeAgent:claude-sonnet-5-6`), Gemini Neon (`antigravity:gemini-4-neon`), Gemini Helium (`antigravity:gemini-helium`), Grok 4.7 (`cursor:grok-4.7`) |
| `review-a-standard` | Small and standard Review A | Claude Sonnet 5.6 (`claudeAgent:claude-sonnet-5-6`), Gemini Neon (`antigravity:gemini-4-neon`), Gemini Helium (`antigravity:gemini-helium`), Grok 4.7 (`cursor:grok-4.7`) |
| `review-a-complex` | Complex and critical Review A | Claude Opus 5.6 (`claudeAgent:claude-opus-5-6`), Gemini Neon (`antigravity:gemini-4-neon`), Claude Sonnet 5.6 (`claudeAgent:claude-sonnet-5-6`), Grok 4.7 (`cursor:grok-4.7`) |
| `advisor` | Advisor (plan gate and PR review) | Claude Opus 5.6 (`claudeAgent:claude-opus-5-6`), Codex Astra (`codex:gpt-6.3-astra`) |

Skip the coding agent that wrote the PR. Prefer a different provider. Same
provider, different session, only when usage limits leave no other choice.
Codex Astra is allowed as an Advisor reviewer even though Codex coding builds
still require explicit owner selection (review dispatch is not a builder switch).
Critical work still needs Bob.

## Intake

Kickoff is the only time to ask Bob anything. Collect the milestone, the
named issues, whether `--advisor` is requested, and every blocking owner ruling
before the first claim. After that, do not ask for approval or more information.

1. Keep the active machine, provider and model. Check [selection and readiness](../../../docs/build-tools.md#selection-and-readiness)
   before claiming. No provider switches, creative work or asset scans.
   Standalone `--reconcile-only` runs [maintenance](references/reconcile-only.md) and stops.
2. Run `python3 .agents/skills/plan-run/plan.py --overlap group --max-running 2`.
   Pass the selected `--milestone "Plan: …"` on every pass. If the milestone
   is ambiguous, ask once, before any claim. After kickoff, park the issue
   and continue.
   A smaller positive `--max` lowers the cap. Repeat `--only NUMBER` for each
   requested issue. For owner-held creative work, machine mismatches, missing
   Touches and other unavailable issues, pass repeated `--paused NUMBER` and recompute.
   Stop on invalid plan data. Never silently change plans or expand a named list.
3. With no count freeze the initial eligible groups. A positive count starts
   at most N issues, restricting the final group with --only. With --until-done
   repeat until complete or blocked. Respect dependencies, cap and open PRs.
   Report scope and skips briefly. A missing owner decision parks that issue.
   Do not stop the build to ask. On resume read GitHub state and continue owned work first.

## One issue or area at a time

1. [Claim](references/ownership.md) one eligible group. Link issues with link_issue.
   Prepare an isolated worktree and branch from origin/main using the tool choices.
2. Read the issue, rulings, spec and brief. Resolve requirements from those
   files. If a ruling is missing, swap `plan:in-progress` for `plan:blocked`,
   comment the missing ruling, report it, and take the next eligible group.
3. **Advisor plan gate** ([advisor](references/advisor.md)): if `--advisor` was
   passed, or the issue/group is complex or critical by label or classifier
   (`node scripts/bt-build.mjs advisor-gate`), do **not** start coding yet:
   - Write the implementation plan on the issue (`bt-build: advisor plan v<N> …`).
   - Dispatch an independent Advisor from the `advisor` roster pool to review
     the plan and post `Advisor plan (<who>), plan v<N>, verdict <APPROVE|REQUEST_CHANGES>`.
   - Start coding only after `node scripts/bt-build.mjs advisor-gate` reports
     `canCode: true` (`APPROVE` on the latest plan version).
   - A material plan change during coding requires a new plan comment (`v<N+1>`)
     and fresh Advisor `APPROVE` before continuing.
   - If no advisor is available, park the issue with the missing gate. Absence
     is never approval.
4. Implement, test and fix in this thread, within Touches.
   For a player-facing scene, follow [playable experience](#playable-experience).
   Use [local testing](references/local-testing.md) when relevant. Run targeted
   checks and pnpm check. Respect hooks and safety rules.
5. Commit and push with the repository guards. Create a PR with pull_request_create,
   using every template section and closing reference. Link after each push.
   Record SHA and evidence. Start every required [review](references/reviewers.md)
   on that head at once (`Review A`, plus the **same advisor** for `--advisor`,
   complex, or critical work, or `Low review` for config/art). Do not wait for
   CI to start a review.
6. Read comments and checks that are already posted. Use ci_logs and ci_rerun
   for diagnosed transient failures. If this head is red or a required review
   says REQUEST_CHANGES, fix on the same branch and refresh evidence. Never
   merge or enable auto-merge.
   Handle [updates](references/update-rounds.md), [blockers](references/blocker-bar.md)
   and [finding provenance](references/finding-provenance.md).
   If CI or a review is still pending and another eligible group remains
   inside the cap, leave this PR linked and build the next group. Do not end
   the turn to wait.
   Before ending the turn, re-read every open PR this thread owns. Act on
   any red check, REQUEST_CHANGES, or ready closeout. Watch every still-pending
   owned PR, then end the turn. On wake read the current head, ownership,
   reviews, CI and merge state again. Wake work is a red check, REQUEST_CHANGES,
   or a ready closeout. A still-pending owned PR with no other work may be
   watched again.
7. If a required reviewer or advisor is unavailable, park the PR with the missing
   gate and SHA. Keep its ownership and overlap reservation. Continue other
   eligible work within the cap. Report parked PRs for resume. Never treat
   absence as approval.
8. On green checks, required approvals, and named eval tests passing on that
   head, perform [closeout](references/closeout.md). A feature eval is the
   named test in `eval.md`, not a verifier table from a fresh session. Leave
   owner merges to Bob. Do not watch an automatic PR through merge while
   eligible work remains. On merge or close follow [after-merge](references/after-the-merge.md).
   Recompute the queue from GitHub before the next group. Report PRs, evidence,
   unresolved gates and remaining eligible issues. Keep the thread for later fixes.

## Playable experience

A faithful build can still be a weak game. Spec match, tests and reviews prove
the brief. They do not prove the table wants to keep playing.

When an issue changes a playable scene, TV composition, iPad prompt, travel,
battle, dungeon or ending:

1. Play the changed sequence on the running TV and iPad, not only the unit
   tests. Watch arrival, attention, reading, timing and whether the next action
   is obvious from the couch.
2. Judge the assembled moment: painting, type, motion, sound, narration and
   the iPad choice together. A correct asset in the wrong place still fails.
3. Keep mockups and approved copy as the brief. Challenge them only when Bob
   already gave creative authority for that scene. Otherwise record the
   experience problem for Bob and do not silently redesign it.
4. Do not expand the issue into a new feature, a new tool or a new approval
   gate. Finish the named sequence.
5. Put the play notes in the PR under For Bob: what you played, what felt
   weak, and what you left unchanged because it needs a ruling.

Review A still asks whether the change matches the design. For a player-facing
scene it also asks whether the played result is clear and worth continuing.
A mismatch with the brief is still a blocker. A weak experience that matches
the brief is a note for Bob, not a silent rewrite.
