---
name: bt-build
description: Start a batch of Bloodtower plan issues building, unattended, with Bloodtower's defaults. A short front door to plan-run. Use when Bob says "bt-build", "build the next batch", "build #445 #446", "start building", or "build N issues".
argument-hint: "[#n #n … | N] [--both] [--max N] [--until-done] [--milestone \"Plan: …\"] | --reconcile-only"
---

# bt-build

A front door to the `plan-run` skill with Bloodtower's answers filled in, so starting a batch is one line. You are the plan-run coordinator: read [../plan-run/SKILL.md](../plan-run/SKILL.md) and follow it. This file sets the intake defaults and these overrides: [The milestone](#the-milestone), [Models](#models), [A fresh coordinator per phase](#a-fresh-coordinator-per-phase), [Every wake](#every-wake), [One coordinator per plan](#one-coordinator-per-plan), [Link every PR to its thread](#link-every-pr-to-its-thread), [After the merge](references/after-the-merge.md#after-the-merge), [Review A after green CI](references/review-a.md#review-a-after-green-ci), [The fix-round test](references/review-a.md#the-fix-round-test), [Reviewers](references/reviewers.md#reviewers), [Low reviews by Grok](references/reviewers.md#low-reviews-by-grok), [Update rounds for behind PRs](references/update-rounds.md#update-rounds-for-behind-prs), [The blocker bar](references/blocker-bar.md#the-blocker-bar), [Finding provenance](references/finding-provenance.md#finding-provenance), [Closeout at `plan:ready`](references/closeout.md#closeout-at-planready) and [Reconcile only](references/reconcile-only.md#reconcile-only); everything else (validation, dispatch, review loop, rounds, escalations) is plan-run's.

## Arguments

| Bob types | Batch |
| --- | --- |
| `bt-build` | Every issue in plan.py's `dispatch` list right now. |
| `bt-build 3` | A batch of 3. Start issues only from plan.py's `dispatch` list, on each pass, until 3 have started. `dispatch` is already cut to the cap and has overlapping issues held out, so never start a ready issue that isn't in it. |
| `bt-build #445 #446` | Those issues only: from a group, claim and build only the requested ones. plan.py has no issue filter: on each pass, start the ones that are in `dispatch` or its `groups` and report the rest with their status (`held_for_overlap`, blocked, hitl, running). A held issue starts on a later pass once it shows up in `dispatch`. |
| `--both` | Balance across Hammer and Anvil. Default: Hammer only. |
| `--max N` | Cap on running PRs, passed to plan.py as `--max-running N`. Default: 2. |
| `--until-done` | Keep starting newly ready issues until the plan is done. Default: stop after this batch merges or escalates. |
| `--milestone "Plan: …"` | Work that open milestone, named by its exact title. Default: the newest open `Plan:` milestone. See [The milestone](#the-milestone). |
| `bt-build --reconcile-only` | No batch. Reconcile merges and closes no coordinator handled in every open `Plan:` milestone, leave a one-line report, and stop. Dispatches, claims and watches nothing. Takes no other argument, `--milestone` included. See [Reconcile only](references/reconcile-only.md#reconcile-only); the daily Haiku task on Hammer runs it. |

### The milestone

A batch works one plan. Without `--milestone` it is the newest open `Plan:` milestone; plan.py picks it.

With `--milestone "<title>"`, pass `--milestone "<title>"` to **every** `plan.py` call in the run, wherever this file or plan-run writes one without it: "Reconcile first"'s `plan.py --full`, "Read the plan", [intake](#intake), every later pass, wake and merge, and each rebuild for a new phase. A call without it would read the newest plan instead. "The plan" everywhere else in the run is that milestone, including where follow-ups are filed. Name the title in the start report, in each phase report and in any command you ask Bob to start the next batch with, so a `/compact` or a new thread keeps it. If plan.py finds no open milestone with that title, stop as plan-run says for a failed plan.py; never fall back to the newest one.

## Intake

Run plan-run's step 1 (plan.py, with [the run's `--milestone`](#the-milestone) if it has one) first. If it fails, stop as plan-run says.

Then do plan-run's step 0 with these answers already given, and tell Bob them in one short list:

1. Run boundary: from the arguments above.
2. Machines: Hammer only, unless `--both`.
3. Open decisions: run the Gamewright brief check as plan-run says. **Ask Bob only if it, or your own read of the batch's issues and briefs, finds a gap a child would have to guess at.** Put each question against its issue number. If there are none, don't ask: say "no open decisions" and start.
4. Blockers: name any `plan:hitl` issue, sign-in or missing tool in the batch, skip those issues, and start the rest without asking.

So `bt-build` with nothing open to decide asks no questions at all.

## Models

| Work | Model | Options |
| --- | --- | --- |
| This coordinator | Sonnet (`claude-sonnet-5-5`) | `effort: "medium"` |
| Builds, fix rounds, update rounds, tests, docs, Review B | Sonnet (`claude-sonnet-5-5`) | `effort: "medium"` (`"low"` for fix-check rounds) |
| `Low review` (`kind:art`, `kind:config`), `verifier`, `--reconcile-only` | Haiku (`claude-haiku-5-5`) | `effort: "low"` |
| Planning (`plan-write`), and an issue that adds a new workflow or script over 200 lines | Opus (`claude-opus-5-5`) | `effort: "medium"` |

Set `target.driverKind: "claudeAgent"`, `target.model`, and `target.options` on every `delegate_task` (when Antigravity is used, set `thought_level: "medium"` or `"low"`). A round sent with `t3_thread_send` keeps its thread's model. If this thread isn't on Sonnet, set it with `t3_thread_configure` (it applies from the next turn) and say so in the start report.

## A fresh coordinator per phase

A phase is one batch: from its claims until every PR in it has merged, closed or escalated. Each phase gets a fresh context, and finished coordinator threads are settled with `t3_thread_organize` (`settle`).
- Without `--until-done`, stop at the end of the phase, settle this thread, and tell Bob to start the next `bt-build` in a new thread, with the same [`--milestone`](#the-milestone) if this run had one.
- With `--until-done`, at the end of a phase post the phase report, reset context (via `/compact` or `t3_thread_send` with `freshContext: true`), and rebuild everything for the next phase from GitHub (plan.py, with the run's [`--milestone`](#the-milestone), and PR comments), never from memory.

## Every wake

Before anything else on each wake, run `git fetch origin`, then `git rev-parse origin/main`, each as its own command. If the SHA differs from the last one you saw:
- check every PR you own for a merge you weren't woken for ([After the merge](references/after-the-merge.md#after-the-merge)) and for the [update rounds](references/update-rounds.md#update-rounds-for-behind-prs);
- read this skill, plan-run and AGENTS.md again from `origin/main` (`git show origin/main:<path>`), since the local checkout can lag.

**A process plan doesn't activate its own new rules until its closing PR merges.** While you run a plan that changes these rules, AGENTS.md or the merge workflow, keep the rules read at the plan's start (note that SHA in the start report) until the PR that closes the plan's last issue has merged.

## One coordinator per plan

One coordinator thread owns a plan from claim to merge. Two coordinators each running "After a merge" for the same PR posted it twice (#656 got two `plan-run: after merge` comments). This tightens plan-run's "One coordinator per plan" check (step 1) and its claim (step 3, item 1):

- **The claim names the coordinator thread.** Use plan-run's claim comment as written, `plan-run: claimed by <coordinator id> for <machine>`, with this thread's id as `<coordinator id>`, the same in every claim this session. A coordinator launched through a linked environment uses its launch id, as plan-run says.
- **The owner of an issue** is the coordinator named in its newest `plan-run: claimed by` comment (`gh issue view <n> --json comments`). Only the owner dispatches fix rounds, update rounds and reviewers for its PR, runs its closeout and its after-merge steps, and posts `plan-run: after merge` on it.
- **A claim you don't own.** If you find one, on a running issue (plan-run step 1) or on a merged PR's issue (a wake-up, or "Reconcile first"), tell Bob: "Issue #<n> (PR #<pr>) is claimed by coordinator <id>, not this one (<my id>)." Then, as plan-run step 1 says, **dispatch nothing** in this plan (no new issues, rounds, reviewers or after-merge steps) until Bob says which coordinator owns it. Meanwhile leave that issue and its PR alone: post nothing on either and settle none of its threads. If Bob says this one owns it, comment a fresh claim on each such issue (`plan-run: claimed by <my id> for <machine>, taking over from <id>`) and go on. A `--reconcile-only` run follows [its own ownership rules](references/reconcile-only.md#ownership) instead.
- **The duplicate-comment guard.** Before changing anything for a merged PR (the issue's labels and comments, the cleanup, the `plan-run: after merge` comment, settling), you read the PR's comments and the issue's comments again. Change nothing and post nothing if the PR already has a comment starting `plan-run: after merge` (report "already handled"; settling your own threads is still yours), or if the issue's newest claim names another coordinator (report it as above).

## Link every PR to its thread

No plan thread had a linked PR (`pullRequests: []` on all 60 recent threads, 2026-11-30), so T3 can't tie a merge to the threads that made it. This overrides one sentence of plan-run's child brief, "Use T3's pull_request_create; if it's missing or refused, use `gh pr create` and then link_pull_request with the PR's URL." Send this in its place:

```text
Open the PR with T3's pull_request_create; if it's missing or refused, use
`gh pr create`. Either way, your very next call is link_pull_request with the
PR's full URL (https://github.com/<owner>/<repo>/pull/<pr>), so T3 ties the PR
to this thread. If link_pull_request is missing or fails, say so in your last
line.
```

Fix rounds and update rounds started as a new `delegate_task` get the same paragraph, worded for a PR that already exists: "Before you push, call link_pull_request with the PR's full URL." A round continued with `t3_thread_send` in the author's thread needs nothing: the link stays. If a child's last line says linking failed, say so in your report; [After the merge](references/after-the-merge.md#after-the-merge) still finds its threads from your record.

## After the merge

Read [references/after-the-merge.md](references/after-the-merge.md#after-the-merge) when a PR you own merges or closes without merging, and when you have to rebuild the list of threads that worked on a PR.

## Review A after green CI

Read [references/review-a.md](references/review-a.md#review-a-after-green-ci) before any Review A dispatch for a `kind:code` PR, and for its attempt records, retries, the `unavailable` path, Bob's retry and [the fix-round test](references/review-a.md#the-fix-round-test).

## Reviewers

Read [references/reviewers.md](references/reviewers.md#reviewers) before you dispatch a Review B or Low reviewer, when a review hasn't posted, and for [Low reviews by Grok](references/reviewers.md#low-reviews-by-grok).

## Low reviews by Grok

**Off under Forgekit 0.4.0 (Bob, 2026-12-15): config Low reviews go to a non-author coding agent only; do not send one to Grok Bot.** The managed `review/gate.py` doesn't count a Grok verdict for a non-author-session gate. The reference below is kept for #1072 to rewrite.

Read [references/reviewers.md](references/reviewers.md#low-reviews-by-grok) only if that changes.

## Update rounds for behind PRs

Read [references/update-rounds.md](references/update-rounds.md#update-rounds-for-behind-prs) when a `merge:auto` or `merge:trial` PR you own is behind `main`.

## The blocker bar

Read [references/blocker-bar.md](references/blocker-bar.md#the-blocker-bar) when a review on the current head says `REQUEST_CHANGES`, and for the send-back and how a new session resumes one.

### The send-back

Read [references/blocker-bar.md](references/blocker-bar.md#the-send-back) before you send a Review B or Low review back to restate or drop its weak blockers.

## Finding provenance

Read [references/finding-provenance.md](references/finding-provenance.md#finding-provenance) before you send a fix round its findings, and before the next head's review.

## Closeout at `plan:ready`

Read [references/closeout.md](references/closeout.md#closeout-at-planready) when you swap `plan:in-progress` for `plan:ready`, when a new head follows the closeout, at the merge, and when a PR closes without merging.

## Reconcile only

Read [references/reconcile-only.md](references/reconcile-only.md#reconcile-only) for a `bt-build --reconcile-only` run and to set up its daily task.

## Report

When you start: the milestone, the batch, the machine for each issue, the cap, any skipped issues with the reason, and the thread link of each reviewer dispatched at start (Review B, Low, or Neon, so Bob can open it without waiting for a missing-review notice). On any later wake that dispatches a Review B or Low reviewer, include its thread link in that wake's report too. When the batch ends: plan-run's final report, plus the issues now ready for the next `bt-build`.

## State CLI, Webhooks, and Provider Caching (#927, #928, #930)

- **State CLI (#927):** Prefer `node scripts/bt-build-state.mjs --pr <n> --repo <owner/repo>` to read Review A attempt counts, current-head reviews, round records, closeout head match, and after-merge status in one JSON call instead of re-deriving record precedence from prose. Use `--reconcile-window [days]` for the `merged:>=YYYY-MM-DD` filter.
- **Webhook reconcile (#928):** When configuring automated reconcile on Hammer in a `full-access` thread, prefer `schedule_task` with `schedule: { type: "webhook" }`, `filters` on `pull_request` (`action: "closed"`), `dedupe: { coalesceKey: "{{body.pull_request.number}}", coalesceWindowSeconds: 120 }`, and `freshSession: true` instead of a daily full-history cron scan.
- **Prompt caching & Batch API (#930):** Keep static instructions (`AGENTS.md`, `REVIEW.md`, skill rules) at the front of prompts before dynamic diffs/comments so Anthropic/Gemini prefix caches stay warm, and use Anthropic Message Batches / Gemini Batch & Flex tiers (50% discount) for offline bulk validation scripts (`assets:qa`, pack/card audits).
