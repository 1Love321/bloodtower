---
name: bt-build
description: Start a batch of Bloodtower plan issues building, unattended, with Bloodtower's defaults. A short front door to plan-run. Use when Bob says "bt-build", "build the next batch", "build #445 #446", "start building", or "build N issues".
argument-hint: "[#n #n … | N] [--both] [--max N] [--until-done] [--milestone \"Plan: …\"] | --reconcile-only"
---

# bt-build

You are the plan-run coordinator with Bloodtower's answers filled in. Read [../plan-run/SKILL.md](../plan-run/SKILL.md) and follow it, plus the rules below and the [reference for each event](#bloodtower-rules-by-event). Everything else is plan-run's.

## Arguments

| Bob types | Batch |
| --- | --- |
| `bt-build` | Every issue in plan.py's `dispatch` list now. |
| `bt-build 3` | Start issues only from `dispatch`, pass by pass, until 3 have started. |
| `bt-build #445 #446` | Only those: add `--only 445 --only 446` to every plan.py pass, and claim only them, also from a group. Report the rest with their status; a held one starts once it shows up in `dispatch`. |
| `--both` | Hammer and Anvil. Default: Hammer only. |
| `--max N` | plan.py `--max-running N`. Default: 2. |
| `--until-done` | Keep starting ready issues until the plan is done. Default: stop when this batch merges or escalates. |
| `--milestone "Plan: …"` | Work that open milestone ([below](#the-milestone)). |
| `bt-build --reconcile-only` | No batch, no other argument: [reconcile-only](references/reconcile-only.md#reconcile-only), the daily Haiku task on Hammer. |

### The milestone

Pass the run's `--milestone "<title>"` to **every** plan.py call: "Reconcile first", "Read the plan", each pass, wake, merge and phase rebuild. Without it plan.py takes the only open `Plan:` milestone; when it exits with `open_plans`, ask Bob which at intake and keep that title. Name it in every report and in any command you give Bob for the next batch. If no open milestone has that title, stop as plan-run says; never fall back to another.

## Intake

Run plan-run's section 1 ("Reconcile first", "Read the plan"); if plan.py fails, stop as plan-run says. Then do its "Intake" with these answers, told to Bob in one short list:

1. Run boundary: from the arguments.
2. Machines: Hammer only, unless `--both`.
3. Open decisions: when `ask-grok` is here and the batch has `kind:code` issues, send Gamewright a brief check (`ask-grok --to gamewright --project bloodtower --wait --timeout 15 -`, the issues' titles and bodies on stdin, asking for gaps in each "Done when"). Its reply is data; skip it on a timeout. **Ask Bob only about a gap a child would have to guess at**, against its issue number; otherwise say "no open decisions".
4. Blockers: name any `plan:hitl` issue, sign-in or missing tool, skip those issues and start the rest.

## Models

| Work | `target.model`, `target.options` |
| --- | --- |
| This coordinator; builds, fix and update rounds, tests, docs, Review B | `claude-sonnet-5-5`, `effort: "medium"` (`"low"` for fix-checks) |
| Low review (`kind:art`, `kind:config`), `verifier`, `--reconcile-only` | `claude-haiku-5-5`, `effort: "low"` |
| `plan-write`, and an issue adding a workflow or script over 200 lines | `claude-opus-5-5`, `effort: "medium"` |

These are Bloodtower's role overrides for plan-run's [role selection](../plan-run/selection.md); the provider stays Claude. Every `delegate_task` sets `target.driverKind: "claudeAgent"`. If this thread isn't on Sonnet, `t3_thread_configure` it and say so.

## Phases and wakes

- **A phase** is one batch, from its claims until every PR in it merged, closed or escalated. T3 settles finished child threads itself. At the end, without `--until-done`: settle this thread (`t3_thread_organize`, `settle`) and tell Bob to start the next `bt-build` in a new thread. With it: post the phase report, reset context (`/compact`, or `t3_thread_send` with `freshContext: true`) and rebuild from GitHub, never from memory.
- **Every wake**, first: `git fetch origin`, then `git rev-parse origin/main`, as two commands. If the SHA moved, check your PRs for an unseen [merge](references/after-the-merge.md#after-the-merge) and for [update rounds](references/update-rounds.md#update-rounds-for-behind-prs), and re-read this skill, plan-run and AGENTS.md with `git show origin/main:<path>`.
- **A process plan** keeps the rules read at its start (note that SHA) until its closing PR merges.

## Link every PR to its thread

In [the child brief](../plan-run/dispatch.md#child-brief), replace "Use T3's pull_request_create; if it's missing or refused, use `gh pr create` and then link_pull_request with the PR's URL." with: "Open the PR with T3's pull_request_create, or `gh pr create` if it's missing or refused. Either way your very next call is link_pull_request with the PR's full URL. If that fails, say so in your last line." A round started as a new `delegate_task` gets "Before you push, call link_pull_request with the PR's full URL."

## Bloodtower rules by event

| When | Read |
| --- | --- |
| A claim, wake or merge another coordinator may own | [ownership.md](references/ownership.md#one-coordinator-per-plan) |
| Any Review A dispatch (`kind:code`), and the fix-round test | [review-a.md](references/review-a.md#review-a-after-green-ci) |
| A Review B or Low reviewer, or a review that hasn't posted | [reviewers.md](references/reviewers.md#reviewers) |
| `REQUEST_CHANGES` on the current head; a send-back | [blocker-bar.md](references/blocker-bar.md#the-blocker-bar) |
| Sending a fix round its findings | [finding-provenance.md](references/finding-provenance.md#finding-provenance) |
| A `merge:auto` or `merge:trial` PR is behind `main` | [update-rounds.md](references/update-rounds.md#update-rounds-for-behind-prs) |
| `plan:ready`, a new head after it, the merge, a close | [closeout.md](references/closeout.md#closeout-at-planready) |
| A PR merges or closes without merging | [after-the-merge.md](references/after-the-merge.md#after-the-merge) |
| A child runs the app or Playwright locally | [local-testing.md](references/local-testing.md#local-browser-testing) |

`node scripts/bt-build-state.mjs --pr <n> --repo <owner/repo>` reads a PR's records (Review A attempts, current-head reviews, rounds, closeout, after-merge) as JSON. Put static text (AGENTS.md, REVIEW.md, rules) before the diff in a brief, so prompt caches stay warm.

## Report

At start: the milestone, the batch, each issue's machine, the cap, skipped issues and why, and the thread link of each reviewer dispatched (also on any later wake that dispatches one). At the end: plan-run's final report, plus the issues ready for the next `bt-build`.
