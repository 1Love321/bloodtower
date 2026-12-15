# How Bloodtower applies the AI-Native SDLC Playbook

> **Note:** Active planning and parallel dispatch now follow forgekit — see [AGENTS.md](../AGENTS.md) and [`.agents/skills/plan-run/PLAN-FORMAT.md`](../.agents/skills/plan-run/PLAN-FORMAT.md). Who does what, the review matrix, review rounds and the merge rule are AGENTS.md's Agentic SDLC section; `plan-run` (or `bt-build`, for Bloodtower's defaults) runs them for `Plan:` milestones. Where this document and AGENTS.md differ, AGENTS.md wins. This document remains the reference for Bloodtower-specific guardrails, the lite CI allowlist, the verifier's eval table, plan gates, and brief/eval conventions.

Source: [The AI-Native SDLC Playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook). This repo uses a **lean solo loop**: Bob is originator, product owner and tech lead. Agents plan, build and self-verify, and every change reaches `main` through a squash-merged pull request on `bpaksi/bloodtower`. Bob merges `merge:bob` PRs; the merge-policy workflow merges `merge:auto` and `merge:trial` PRs. Agents still never merge (AGENTS.md's "Who does what" says which agent does what). Bob's sign-off is also required at the named gates (below).

The repo holds many apps. **Process, guardrails and Claude config are shared at the root; intent, spec and plans belong to each app.**

## The loop (per app)

```text
apps/<app>/intent/NNNN-*.md ──accept──► apps/<app>/spec.md ──approve──► apps/<app>/plans/Mx-*.md ──approve──► batches of steps
     ▲                                                                                                    │
     │                                                                   worktree + branch + PR per step
     │                                                                   CI + the reviews AGENTS.md's matrix requires (≤3 rounds)
     │                                                                                                    ▼
 new gap / finding ◄──── Bob gates (playtest, judgement, sign-off) ◄──── squash merge (Bob, or auto-merge for `merge:auto`)
```

| Playbook stage | What we do here | Artifact | Gate (Bob) |
|---|---|---|---|
| 1. Plan | New ideas and changes get an intent file in Bob's words | `apps/<app>/intent/NNNN-*.md` | Accept intent |
| 2. Design | Claude drafts or updates the app's spec and flags conflicts. Cross-app decisions also get a record in `design/decisions/`. | `apps/<app>/spec.md` (with decision log) | Approve spec |
| 3. Build | Plan mode first. One plan per milestone; each step is one branch in its own worktree and one PR. Steps carry `Depends on`, `Touches`, `Deps change` and `Runs`, and the plan groups them into batches (see Parallel work). Deviations update the plan **in the same commit**. | `apps/<app>/plans/Mx-*.md`, root `CLAUDE.md`, `.claude/` | Approve plan (gate G-plan) |
| 4. Test | The developer runs `pnpm check` in its worktree and puts the output in the PR body. GitHub Actions runs the `check` workflow on every PR. It reruns `pnpm check` unless every changed path is on the lite allowlist (game-design, docs, packs, story scripts, app icons; Bob / Warden, 2026-10-25/26). A lite change still runs Gitleaks, the card lint when it touches `design/game-design/` and the pack checks when it touches `packs/`. A PR that can reach the Bloodtower build also runs the Playwright suite (see Merging). The verifier, launched in a fresh context, posts the eval table on the PR. | Vitest, Playwright, screenshots, `.github/workflows/check.yml` | Only at a named gate (playtest, judgement) |
| 5. Deploy → **Merge** | Every change reaches `main` through a PR on `bpaksi/bloodtower`. Lefthook runs Gitleaks on every commit, and on a code commit the part of `pnpm check` the staged files can break (`scripts/pre-commit-check.mjs`); CI runs Gitleaks on every PR, `pnpm check` except on a lite docs/design/packs diff (which runs the card lint and the pack checks instead), and the e2e suite when the diff can reach the Bloodtower build; the reviews AGENTS.md's review matrix requires post their verdicts, the developer fixes the findings, and fix-check rounds confirm the fixes, for up to 3 rounds in all. Bob squash-merges `merge:bob` PRs, one at a time, and the merge-policy workflow auto-merges `merge:auto` and `merge:trial` PRs, once CI is green and every required review is APPROVE on the same head, and, for a feature PR, the eval table is all-pass on that head (see Merging). | `REVIEW.md`, `.claude/settings.json` hooks, PRs | The merge. Nobody commits to `main` directly. |
| 6. Maintain | Skipped during Explore. Findings become gap entries, research notes, or a new intent. | Gap register, `design/` | — |

## Tiers

Every app README states its tier. Explore-phase experiments shouldn't carry the full ceremony.

| | Experiment | Full |
|---|---|---|
| Use for | Throwaway prototypes, quick mechanic tests | Anything touching hardware, reused later, or shipping (`game`). Bob can place a hardware app on Experiment, as he did the now-archived `tower-poc` on 2026-10-21. It keeps its existing spec and milestone plans, and the tower safety rules hold on either tier |
| Intent | One short `intent/0001-*.md` | Yes, one per change |
| Spec | Optional; README is enough | Required, with decision log |
| Plans | Optional single `plans/plan.md` | One per milestone |
| Shared hooks + `pnpm check` | Yes | Yes |
| Reviews | AGENTS.md's review matrix (§4) | AGENTS.md's review matrix (§4) |
| Branch per step | Yes | Yes |

Promoting an Experiment to Full: write a spec from what was learned, then continue with milestone plans.

## Naming

| Thing | Convention |
|---|---|
| App folder | `apps/<kebab-name>/` |
| App package | `<app>` (single package) or `<app>-<part>` (e.g. `bloodtower-server`) |
| Shared package | `packages/<name>/`, package `@dark-tower/<name>` |
| Branches | `<type>/<app>-<slug>` (e.g. `feat/bloodtower-lights`); repo-wide work uses `chore/<slug>` |
| Commits | Conventional commits with the app as scope: `feat(bloodtower): …` |

## Where IDs live

Documents, commits and code comments cite IDs. Each kind has one home.

| ID looks like | What it is | Where to find it |
|---|---|---|
| `DEC-143`, `MEC-038`, `Q-401`, `SCR-007`, `UI-026`, `CUE-010`, `AREA-097`, `IDEA-`, `OPT-`, `ART-`, `SND-`, `AST-B08` and the other card prefixes | A game-design card | `design/game-design/cards/<ID>.md`, or `pnpm graph show <ID>`. The prefixes are listed in [cards/README.md](../design/game-design/cards/README.md) |
| `D36` | A row in an app's architecture decision log | That app's `spec.md`, §1. Bloodtower's run D1 to D48 |
| `0003` | A cross-app decision record | `design/decisions/NNNN-*.md` |
| `EV-19` | One check in a feature's evals. Numbers restart in each feature | `apps/bloodtower/plans/briefs/<plan>/<##-feature>/eval.md` |
| `C3-06`, `C2/05`, `A1-7` | A feature or step of a milestone plan | `apps/bloodtower/plans/<plan>-*.md` and its folder under `plans/briefs/` |
| `G-plan`, `G-C2`, `G-1.0`, `G0`, `G-A` | A gate Bob signs | "Human gates" below, and the plan that names the gate |
| `GC1-04` | A follow-up from the G-C1 playtest | `apps/bloodtower/docs/playtests/2026-10-31-G-C1.md` |
| `P-006` | A probe: a scripted game played from the cards | `design/game-design/probes/` |
| `RV-C1`, `RV-P3` | A row of the RtDT review check | `design/game-design/design-check-rtdt-review.md` |
| `R-ENG-7`, `R-SES-17`, `R3-UI-22` | An early requirement. History: a card wins where they differ (DEC-610) | `design/game-design/requirements.md` and the other pre-card documents |
| `PRD-12`, `AT-12b`, `SC-2` | The funeral POC's requirements, acceptance tests and success criteria | No file now: the funeral POC and its PRD were archived in #943 |

## Guardrails (skills are advisory, hooks and checks enforce)

Hooks see Claude's edit tools exactly and read shell commands on a best-effort basis: they catch the ordinary ways to change a file (`sed -i`, `rm`, `mv`, redirects, scripts) but cannot follow everything a shell can do. Where a rule can be checked on the result, `pnpm check` does that too. Its static checks (pins, cross-app imports, briefs) run on every code commit, and the whole of it runs in CI on the pull request.

Reading a shell command is a guess about where it runs. When a `cd` or `git -C` cannot be read for certain (a variable, a glob, a pipe, a folder that is not there), the hooks check the command against every folder it might run in, including the one the call started in, and block if any of them is hit. A variable or a command substitution may name a folder that is none of those, so a git command that discards work across a folder is refused outright when its target is one; give it a literal path. Known limits, where the hooks do not see the change of folder at all: `pushd`, a `cd` inside `{ … }` or after `then`, a here-document, and a command substitution used as a path, quoted or not. Pipelines are read the way zsh runs them. The limits matter most for git commands that discard uncommitted work, because nothing is left for the reviewer to see.

| Guardrail | Mechanism |
|---|---|
| No edits to `apps/*/intent/**` by Claude (Bob's words) | PreToolUse hook on edits and shell commands → exit 2. Backstop: the PR's reviewers check the diff. |
| No direct commits on `main` | PreToolUse hook on git commands that commit on `main` or move it → exit 2. `main` changes only by a squash-merged PR. |
| A developer agent writes only inside its own worktree | `worktree-guard` PreToolUse hook on edits and shell writes, active in any checkout with a `.wt.json` → exit 2. Temp folders stay writable; the main checkout and other worktrees do not, even when they sit in a temp folder. |
| A PR merges only on green CI | `check` workflow on every PR. Branch protection on `main` requires the `check` status and the branch to be up to date with `main` (issue #704); `e2e-main.yml` still runs on the merge commit. `check` is the workflow's last job: it passes only when the Gitleaks scan, the suite the diff needs and, where it ran, the e2e suite all passed. A PR also merges only when every review AGENTS.md's matrix requires is APPROVE on the same head, and, for a feature PR, when the eval table is all-pass on that head; the coordinator reports a PR ready only then. |
| The ordinary ways to skip the pre-commit check are blocked | The same hook blocks `--no-verify`, `-n`, `LEFTHOOK=0` and `core.hooksPath` on committing git commands, on every branch → exit 2. A code commit runs `scripts/pre-commit-check.mjs` (2026-11-11): Biome and the static repo checks always, then typecheck and tests for the app or shared package the staged files are in, plus the packages that depend on it. A root config file runs the full `pnpm check`. One slow suite, `bloodtower-assets` (about 20 s; 88 s before its render fixture was changed on 2026-11-12), runs only when a staged file is inside it or under `packs/`. The full `pnpm check` is the developer's before the PR and CI's on it. Docs-only commits skip the check by design (`lefthook.yml`). Gitleaks still scans the staged changes, and a commit that stages a file under `design/game-design/` runs the card lint (`pnpm check:cards`). CI skips the app suite the same way when a PR or a push to main stays inside the lite allowlist in `scripts/ci-scope.mjs` (Bob / Warden, 2026-10-25/26). It still runs Gitleaks, the card lint for a `design/game-design/` change and the pack checks (`pnpm check:packs`) for a `packs/` change. Those two were added on 2026-11-11, after lite PR #420 merged with a broken card link and a stale pack count and turned `main` red. |
| Pinned `ultimatedarktower` cannot be bumped silently | Pins live in `scripts/pinned-versions.json`. `scripts/check-pins.mjs` in `pnpm check` fails on any other version in a `package.json` or the lockfile. A PreToolUse hook warns earlier, on the edit or install command. |
| No raw-bytes message type in a tower protocol | Protocol unit test plus a reviewer check |
| Test-first bug fixes | `/bugfix` skill: commit the failing test first. A hook blocks edits and shell changes to test files on `fix/*` branches after the first commit. Removing a `.fails` marker, and nothing else, stays allowed so the fix can be proven. |
| Cross-app imports | Apps never import from another app's folder; shared code goes through `packages/`. `scripts/check-imports.mjs` in `pnpm check` fails on a cross-app import; reviewers check too. |
| Format/lint | PostToolUse hook runs `biome check --write` on edited files (`.agents/hooks/format.sh` and `.agents/hooks/format.mjs`) |
| A PR body follows the PR template | `pr-body-guard` (`.agents/hooks/pr-body-guard.mjs`, in both `.claude/settings.json` and `.agents/hooks.json`) blocks `gh pr create` when the body lacks the `## For Bob` section of `.github/pull_request_template.md`, leaves a field empty, or leaves a `<...>` placeholder in it. It reuses the rules of `scripts/check-for-bob.mjs`, as for a `merge:bob` PR. |
| Secrets | `.env*` denied in `.claude/settings.json` permissions and `.agents/hooks/protect-env.mjs` |

## Agent config (root, used by every app)

`AGENTS.md` is the single source of truth for SDLC rules, repo conventions, commands, safety rules, and hooks. `CLAUDE.md` imports `@AGENTS.md`; `GEMINI.md` points Antigravity (via T3 Code) to `AGENTS.md` and maps Claude tool/model names. `.agents/` is the vendor-neutral home of the shared hooks, skills and role playbooks, and `.claude/` only points into it (`.claude/settings.json` runs the hooks from `.agents/hooks/`; `.claude/skills` and `.claude/agents` are relative symlinks to `.agents/skills` and `.agents/roles`), so Claude Code and Antigravity run the same files with no duplicated logic.

```text
AGENTS.md                       # Agentic SDLC + repo map, commands, conventions, hooks, known mistakes
CLAUDE.md                       # thin Claude Code entry point importing @AGENTS.md
GEMINI.md                       # thin Antigravity (T3 Code) entry point referencing AGENTS.md + tool/model mapping
REVIEW.md                       # review passes: bugs, physical-action safety, spec/plan compliance; what blocks (as §4); nit cap 5
.agents/skills.json             # Antigravity's list of the shared skills in .agents/skills/
.agents/hooks.json              # Antigravity PreToolUse/PostToolUse hooks running the guards in .agents/hooks/
.agents/hooks/*.mjs, format.sh  # shared guards (incl. pr-body-guard), Antigravity adapters (run-guards, protect-env, format), and guards.test.mjs + hooks.test.mjs run by pnpm check
.claude/settings.json           # Claude Code hooks (run from .agents/hooks/) + permissions
.claude/skills, .claude/agents  # relative symlinks to .agents/skills and .agents/roles
.agents/roles/verifier.md      # fresh context: runs the feature's eval.md and posts the eval table (screenshot EVs side by side, no pixel threshold); no eval.md: checks + Playwright + screenshots; reports, never fixes code or evals (model: haiku)
.agents/roles/adversary-bugs.md  # optional instructions a Review B reviewer may follow: adversarial PR review, all REVIEW.md passes; fix-check in rounds 2-3 (model: sonnet)
.agents/roles/adversary-prd.md   # optional extra check when a step claims PRD/AT/SC ids: checks them against the diff (model: haiku)
.agents/roles/developer.md     # builds one plan step in its own worktree with tests, pushes, opens the PR (model: sonnet; Opus only when the step says `Model: opus`)
.agents/roles/coordinator.md   # runs one approved batch of an older app plan (not a `Plan:` milestone): worktrees, developers, the reviews AGENTS.md requires, PRs reported ready to merge, in order; stops at Bob's gates (model: sonnet)
.agents/roles/requirement-review.md  # reviews one step's requirements before build: conflicts, gaps, untestable criteria, open rulings, out-of-scope Touches (model: sonnet)
.agents/skills/new-app/SKILL.md            # scaffold apps/<name>/ with README, intent, tier
.agents/skills/bugfix/SKILL.md             # failing test first
.agents/skills/plan-write/SKILL.md         # forgekit: turn an idea or spec into a `Plan:` milestone of issues
.agents/skills/plan-run/SKILL.md           # forgekit: work the latest `Plan:` milestone in parallel through T3 (PLAN-FORMAT.md beside it)
.agents/skills/stitch/SKILL.md             # third-party: drives the `stitch` CLI (Stitch designs, DESIGN.md); project bound in .stitch.json
.agents/skills/scrollytelling/SKILL.md     # third-party: guidance for scroll-driven pages (layout patterns, accessibility, performance)
.agents/skills/bt-assets/SKILL.md             # Bloodtower: needs, render, pack, import and redo for a story's assets
.agents/skills/bt-build/SKILL.md              # Bloodtower: start a batch of plan issues with plan-run, Hammer only, cap 2
.agents/skills/bt-design-session/SKILL.md     # Bloodtower: a game-design session in its own worktree, one question at a time, one card commit per ruling
.agents/skills/cleanup-worktrees/SKILL.md     # run `pnpm cleanup:worktrees`, show the table, remove the SAFE rows after Bob's OK
.agents/skills/google-tts/SKILL.md            # text to speech with the Gemini API, for voice lines
```

## Commands

| From | Command | Runs |
|---|---|---|
| root | `pnpm check` | lint, repo checks (pins, cross-app imports, hook tests), typecheck and unit tests across every app and package |
| root | `pnpm build` | builds every app |
| root | `pnpm wt <branch>` / `pnpm wt:rm <branch>` | make / remove a step worktree at `../BloodTower-work/<branch>` with its own `.wt.json` (see Parallel work) |
| root | `pnpm cleanup:worktrees [--apply]` | report the local worktrees and branches whose work is on `origin/main`; with `--apply` remove them (see §8) |
| root | `pnpm land <branch>` | optional local recheck: rebase on `main`, rerun `pnpm check`, fast-forward the local `main`. Not the merge path; PRs are. Refuses inside a Claude or Antigravity session. |
| root | `pnpm -F <app> <script>` | one app's script (same as running it inside the app folder) |
| app | `pnpm dev` / `pnpm start` / `pnpm e2e` | defined per app in its README |

## App README template

```markdown
# <Title> (`<folder>`)

| | |
|---|---|
| Purpose | |
| Phase | Explore / Design / Build |
| SDLC tier | Experiment / Full |
| Status | |
| Disposable? | |
```

## Human gates (Bob)

Bob signs off only at named gates. Each gate is a step in the plan, owned by Bob, and the next batch depends on it. Nothing after a gate starts until Bob records the sign-off (a line in the plan's Results with the date, or his words in the gate's PR/issue).

| Gate | When | What Bob does |
|---|---|---|
| G-plan | Before batch 1 | Approves the plan: steps, batches, `Touches`, open questions |
| G-playtest | After the first end-to-end run is buildable | Plays the full scene once with the tower and once with "Play without tower" (SC-1 style), writes notes. A first-time-player pass runs only at this gate: a fresh agent with no context plays the build and notes confusion. Those notes are non-blocking input to Bob's playtest |
| G-judgement | Where a success criterion needs a human verdict | Records the verdict (e.g. SC-5 fight tension) in the playtest notes |
| G-signoff | End of the milestone | Final sign-off |

An app plan names which of these it uses. Batch evidence (below) is posted for Bob to look at whenever he likes; it is not a gate and does not block merging.

## Who runs the agents

AGENTS.md's "Who does what" is the source: coding agents are Claude Code in T3 threads on Anvil and Hammer, Wright (Grok Bot) writes Review A, a non-author coding agent writes Review B and Low reviews (in Bloodtower, Review B on Claude Sonnet 5.5 and Low reviews on Claude Haiku 5.5, as bt-build's Models table dispatches them; Grok Bot writes no Low reviews; see `.agents/skills/bt-build/references/reviewers.md`), and Gamewright, Loremaster and Illusionist return design, story and art as git bundles. Bloodtower adds:

- **The coordinator** for a `Plan:` milestone is the `plan-run` session (`bt-build` sets Bloodtower's defaults). It dispatches children, sends the reviews, and reports a PR ready to Bob. `.agents/roles/coordinator.md` is only for a batch of an older app plan in `apps/<app>/plans/`.
- **Tower and hardware work** needs the Bluetooth link, so it runs with Bob present on the machine the tower is paired with. Local step agents there use the `pnpm wt` worktree flow below; plan-run children use their own worktrees.
- **Worktrees.** `plan-run` children on the coordinator's machine get worktrees T3 makes for them; on a linked machine, plan-run makes `<home>/.plan-worktrees/<repo>/<name>` ("Work on a linked machine" in `.agents/skills/plan-run/SKILL.md`). Only `pnpm wt` makes `../BloodTower-work/<branch>` with the `.wt.json` that `worktree-guard` needs; the other worktrees have no `.wt.json` and no `worktree-guard`. A session that ends without a PR, or whose PR has merged, removes its worktree and branch (§8).

## Named roles

The plans, briefs and cards name these roles. This table records how the documents use each name (collected 2026-11-11, Wright and the developer rows updated 2026-11-30 to AGENTS.md); it sets no new rule. Older plans and briefs that call Wright the coordinator or name Cursor cloud developers describe the process before AGENTS.md's "Who does what".

| Name | What the documents have it do | Where that is said |
|---|---|---|
| Bob | Owns intent and the design rulings, approves plans, evals and mockups, signs the gates, and runs anything on the real tower | "Human gates" above; `CLAUDE.md` |
| Wright | Grok Bot. Writes Review A on product-behavior PRs (`ask-grok review`); not the coordinator | `AGENTS.md` "Who does what" |
| Gamewright | Game design and planning. Writes each feature's `plan.md` and `eval.md`, makes design proposals for Bob to accept, checks requirements before build, and reviews design-session PRs | `apps/bloodtower/plans/briefs/README.md`; "Requirement review before build" below; the `bt-design-session` skill |
| Warden | Review and the rules of the process. Reviews briefs for completeness, may record Bob's approval in `approval.md`, and set the lite CI rule with Bob | `apps/bloodtower/plans/briefs/README.md`; the lite CI rows in this file |
| Illusionist | The look, art, voices and sound. Draws each screen feature's `mockup.html` and owns the render pipeline | `apps/bloodtower/plans/briefs/README.md`; `design/game-design/asset-organization.md` |
| Loremaster | Story scripts and lines. Also the name of the in-game narrator in the packs, so read it in context | `apps/bloodtower/plans/A1-asset-adapter.md` |
| Claude Code | The coding agents, in T3 threads on Anvil and Hammer: build plan issues, write plans and feature folders, run design sessions, fix review findings, write Review B or Low reviews when it didn't write the PR, and do tower and hardware work with Bob. Opens PRs and never merges them | `AGENTS.md` "Who does what"; "Who runs the agents" above |

## Local mode (retired)

Archived hand-off prompts (for example `apps/bloodtower/plans/archive/B4-handoff.md`) name a "Local mode" for when Cursor cloud developers could not run. Coding agents are now Claude Code in T3 threads (AGENTS.md), so there is no separate mode: every change is a PR from a worktree on a branch off `origin/main`, reviewed as in §4. Never edit, stash, or switch branches in Bob's main checkout.

## Parallel work (several developer agents at once)

The loop runs plan steps in batches. Steps in a batch run at the same time, each in its own worktree; merging stays serial.

### 1. Plans declare dependencies and touch-sets

Every step in `apps/<app>/plans/Mx-*.md` carries four fields:

```markdown
### Step 3: <title>
- Depends on: 1            # step ids, gate ids, or "none"
- Touches: apps/game/src/combat/**, packages/dice/**
- Deps change: no          # yes if it edits any package.json or pnpm-lock.yaml
- Runs: cloud              # local or cloud, set by the plan author (see Step placement)
- Model: sonnet            # optional; "opus" only for a new workflow or script over 200 lines
- Done when:               # measurable, and the only things a reviewer may block on besides the standing rules (§4)
  - <observable result, with numbers where it has any>
  - Viewports: <at most 3, named>   # UI steps
  - Not required: <edge cases and polish deliberately left out>
```

**`Done when` is the contract.** It names what the step must do and how a test proves it. A reviewer may not add viewports, timings or edge cases to it; those are listed as follow-ups on the PR, not filed (AGENTS.md "Plans"). If a step has no eval.md: Gamewright writes one, Bob approves in chat.

**One PR per area.** `Plan:` milestone issues with overlapping `Touches` ship in one PR (plan-run, "One PR per area"); the step sizes below are for older app plans.

**Step size.** A step expected to exceed about 400 changed lines, or that mixes a visual change with new timing or interaction behaviour, is split into two steps (for example "layer and plain zoom", then "interruptible zoom").

A **batch** is a set of steps whose dependencies are already merged (or signed off, for gates), whose `Touches` globs do not overlap, and where at most one has `Deps change: yes`. The plan lists its batches and merge order:

```markdown
## Batches
- B1: 1
- B2: 2, 3, 4   (merge order: 3, 2, 4)
- G1: Bob's gate step
- B3: 5         (depends on G1)
```

Approving the plan (G-plan) approves its batches. A step may not start before its batch's dependencies are met. Deviations that change `Touches` or dependencies update the plan in the same commit, as now. The coordinator and the PR's reviewers check that a PR changes only files inside its step's `Touches`, and that only the step marked `Deps change: yes` changes a `package.json` or `pnpm-lock.yaml`.

**Step placement (`Runs`).** The plan author sets `Runs: local` (Claude Code with Bob present) when the step touches the core engine or session state, protocol contracts, security or tokens, the tower or other hardware, is a Bob gate, or an unattended attempt at it already ended in `needs-bob` or `needs-owner`. Everything else (UI, docs, tests, asset wiring) is `Runs: cloud` and runs unattended as a delegated step. The coordinator hands a `Runs: local` step to Bob instead of starting it unattended. `Plan:` milestone issues mark Bob-only work with `plan:hitl` instead (PLAN-FORMAT.md). Plans written before this rule are not retrofitted.

**Requirement review before build.** Requirements are checked before code, so building does not stall on a question that was answerable earlier.

- **Planning.** Before a step is scheduled, Gamewright reviews its requirements (for `Plan:` milestones, plan-run's Gamewright brief check) (PRD refs, acceptance criteria, rulings) and resolve conflicts or gaps between them. Only open items that need Bob's ruling go to Bob, as one multiple-choice question at a time.
- **Whole track, once.** Before the first batch of a plan or runbook, `requirement-review` reads every remaining step together and reports any later step that changes, hides or removes what an earlier step builds (visuals step 10 made step 8's still plate unreachable, after step 8 had spent its rounds tuning it). Fix the order or the scope before building; do not find it in review.
- **UI rulings up front.** Questions a UI step is bound to raise (what shows at small heights, what text gets cut, what is on top of what) are asked before code, not listed as "spec holes" in the PR.
- **`Runs: local` steps.** The session opens with a requirement review by Claude Code (the `requirement-review` agent) with Bob present: conflicts, missing or untestable acceptance criteria, open rulings, and `Touches` outside the step's scope. Bob's answers are recorded before building starts.
- **`Runs: cloud` steps.** The delegated agent's first action is a short requirement check against the PRD and the step. If it finds a genuine blocking question, it stops before writing code and reports the question; the coordinator relays it to Bob. Otherwise it proceeds without stopping. Escalation to Bob should be rare.
- **Record.** The findings and answers go in the PR body under `Requirement review`.

### 2. One worktree per step

- `pnpm wt <branch>` fetches `origin/main`, runs `git worktree add ../BloodTower-work/<branch> -b <branch> origin/main` (local `main` when there is no remote), `pnpm install --frozen-lockfile` there, and writes `.wt.json`: the step's offset, its ports and its SQLite folder. Up to 9 worktrees at once.
- Worktrees live in `~/Development/Personal/BloodTower-work/<branch>`, are removed with `pnpm wt:rm <branch>` after the PR merges, and the empty folder is removed too.
- `pnpm wt:rm <branch>` removes a clean worktree (node_modules, `.wt.json`, `.wt-data/` go with it) and deletes the branch once `main` holds it, including by squash-merged PR. It keeps a branch with unmerged work.
- A developer agent works only inside its own worktree. The `worktree-guard` hook blocks edits and shell writes outside it (exit 2).
- Hooks resolve the branch and repo root from the folder the command runs in, never from the main checkout. A hook test runs the main-commit guard from inside a worktree.

### 3. No shared runtime state

| Resource | Rule |
|---|---|
| Dev server / Playwright ports | `.wt.json` `ports`: dev 4747 + 10·n, e2e 4748 + 10·n, game workbench 4897 + 10·n. App configs read them from `.wt.json` when it is there, and fall back to 4747/4748 in the main checkout. |
| SQLite files | Every database file of a step lives under `.wt.json` `dataDir` (`<worktree>/.wt-data/`); never a shared absolute path. |
| `pnpm-lock.yaml` / any `package.json` | Only the one step per batch marked `Deps change: yes`. |
| Generated files / snapshots | Stay inside the worktree; never written to the main checkout. |

### 4. Merging: pull requests, serial

1. The developer commits in its worktree, pushes the branch and opens a PR with `gh pr create`. The body names the plan step id and carries the evidence (the `pnpm check` exit code and test counts, what was not verified).
2. CI (`.github/workflows/check.yml`) runs Gitleaks on the pull request's commits, then decides the rest from the changed paths (`scripts/ci-scope.mjs`, with its own tests):
   - **Full.** Any path outside the lite allowlist runs `pnpm check`. A push to main that touches such a path does too.
   - **Lite** (Bob / Warden, 2026-10-25/26). Every changed path is under `design/game-design/`, `docs/`, `packs/`, `assets/stories/`, or `assets/app-icon/`. It skips `pnpm check`. A `design/game-design/` change runs the card lint (`pnpm check:cards`); a `packs/` change runs the pack lint and the tests that read packs (`pnpm check:packs`).
   - **e2e.** A pull request that touches `apps/bloodtower/`, `packages/`, `packs/`, a root config file, `scripts/` or a workflow also runs the Playwright suite. Other apps, `design/`, `docs/`, `.claude/`, `.agents/`, root documents, and Bloodtower's own `plans/`, `docs/` and markdown files do not: nothing the build, the host or the e2e tests read is in them. Pushes to main run it from `e2e-main.yml`, which is not required.

   The required status is still the job named `check`. It is now the last job and fails if any job before it failed or was cancelled.
3. The verifier (`.agents/roles/verifier.md`) is launched in a fresh context, never in the implementer's session. For a feature PR with an `eval.md`, it posts the eval table on each head the reviews read, and after each code-changing fix round.
4. **Reviews, at most 3 rounds.** Which reviews a PR gets, who writes them, what a round is, and the comment header each review starts with are AGENTS.md's (Agentic SDLC, "Who does what" and "Rules"); `plan-run` runs them for `Plan:` milestone PRs, and `bt-build` puts Review B on Claude Sonnet 5.5 and Low reviews on Claude Haiku 5.5 (see `.agents/skills/bt-build/references/reviewers.md`). In short:
   - **Review matrix.** Product-behavior code gets Review A (Wright, Grok Bot) and Review B (a non-author coding agent). Build, CI and tooling config (`kind:config`) gets one Low review by a non-author coding agent (never Grok Bot, Bob 2026-12-15); art gets one by a coding agent. A mixed PR takes the highest gate. Test-only, docs-only, design and story PRs get no review and merge on green.
   - **Verdicts.** Each review is a PR comment whose first line is `Review A (Grok Bot), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>` (or `Review B (<who>)`, `Low review (<who>)`). GitHub does not let an account approve its own PR and every agent posts as Bob, so these lines, for the PR's current head, are what count.
   - **Round 1** reviews the whole PR. A reviewer may follow `adversary-bugs` (bugs, edge cases, races, security and privacy, tower safety, weak tests, every `REVIEW.md` pass) and, when the step claims PRD, AT or SC ids, `adversary-prd`.
   - **Rounds 2 and 3, fix-check.** The reviewer reads the earlier findings and `git diff <last reviewed sha>..HEAD`, and checks the change and the code it touches. It does not re-review the whole PR; a new finding is allowed only when the fix itself caused it.
   - **Trust CI.** Reviewers do not run `pnpm install`, `pnpm check` or the full e2e suite: on a change outside the lite allowlist, CI and the developer did, on the same head, and CI ran the e2e suite when the diff could reach the Bloodtower build. A lite docs/design/packs PR ran only the card lint and the pack checks. A reviewer may run single spec files or a throwaway probe to prove a suspicion.
   - **What earns `REQUEST_CHANGES`** (nothing else does): a regression against `main`; a `Done when` item that is not met, or not proven by a test that can fail; a broken standing rule (tower safety, privacy, D7-style message rules, unknown shown as zero, an error eaten, hidden or not shown to the person whose action caused it, in code the PR adds or changes); a change outside `Touches` or an unflagged dependency change. Everything else is non-blocking: a nit (cap 5), a spec hole for Bob, or a follow-up in the review's `Follow-ups:` list. Findings are fixed on the open branch; only post-merge bugs, security problems and placeholders become issues (AGENTS.md "Plans").
   - **Short reports.** At most about 1,500 characters: findings with file, line, what breaks and how to reproduce. No restated test counts or measurement tables unless they prove a finding. Later rounds and the developer read every report, so length costs every round after it.
   Reviewers never push fixes. The coding thread fixes the findings, pushes, and records them in the PR body's Round log (finding → commit).
5. **Merge** when CI is green and every review the matrix requires is APPROVE on the same head (AGENTS.md). A feature PR also needs the eval table all-pass on that head. Docs-only, design, art, and pack PRs have no eval table. Bob merges `merge:bob` PRs, one at a time, with a squash merge; the merge-policy workflow merges `merge:auto` and `merge:trial` PRs (below). Agents still never merge. A head that only merges `main` to resolve conflicts isn't a review round, but it needs green CI and the reviews again (plan-run's update rounds).
6. **Escalation.** If round 3 still has findings (or the same EV fails in 2 rounds in a row), the coordinator labels the PR: `needs-owner` for a `Plan:` milestone PR (AGENTS.md, plan-run), `needs-bob` for any other PR. It stops that step and reports it to Bob with the open findings. Steps that depend on it wait; the rest of the batch continues. Bob decides: fix himself, re-scope the step, override a finding, or drop it.
7. `pnpm wt:rm <branch>` after the merge of a coordinator batch PR. A `Plan:` milestone PR is cleaned up at `plan:ready` instead (§8).

Branch protection on `main` requires the `check` status and an up-to-date branch, so a red PR, or one behind `main`, cannot merge. The coordinator reports a PR ready only when the review condition holds; Bob merges `merge:bob` PRs. `pnpm land` stays as an optional local recheck.

**Auto-merge (`merge:auto` and `merge:trial`, issues #704, #705, #992).** `merge:trial` is a standing tier with no end date (Bob, 2026-12-11): `kind:code`, at most 300 changed lines, inside the issue's `Touches`, no gate step, code the full e2e suite runs for, and Review A and Review B both APPROVE on the head. The `label` job in `.github/workflows/merge-policy.yml` labels the PR, then, when the tier is `merge:auto` or `merge:trial`, the PR is open, not a draft and its branch is in this repo (not a fork), it turns on GitHub auto-merge with `gh pr merge <n> --auto --squash`. GitHub merges once `check` is green and the branch is up to date. For any other tier (and for a draft, a fork or a closed PR) the same step turns auto-merge off if it is on, so a PR that moves from auto or trial to bob (a new push, `needs-owner`, `plan:hitl`) stops merging by itself. If labelling fails, a last step turns auto-merge off and the job stays red. The merge uses the Actions secret `MERGE_TOKEN` (a fine-grained token), not `GITHUB_TOKEN`, because a merge made with `GITHUB_TOKEN` doesn't start `e2e-main.yml` on `main`. The workflow runs main's copy under `pull_request_target`, checks out main, and never checks out or runs PR code; the secret is only in the two auto-merge steps' environment. Auto-merge doesn't update a branch that is behind `main`: the coordinator updates it (or Bob does), and GitHub then merges it on green. The classifier keeps a PR off `merge:auto` and `merge:trial` until every review its kind labels require has posted APPROVE on the head, and while any review on the head says `REQUEST_CHANGES`. When a PR merges, the `after-merge` job writes the plan records on the PR and its issues (`scripts/after-merge.mjs`).

**`merge:trial` details** (issue #705, #706, #992). The classifier also keeps a PR off `merge:trial` when it touches a tower-safety, protocol, schema, migration or dependency file. Auto-merge is pinned to the head the classifier judged, and the `kind:code` check reads the linked issue's labels only. Every morning `.github/workflows/merge-digest.yml` comments on the "Auto-merge log" issue (#764) with each `merge:auto` and `merge:trial` PR merged the day before: tier, changed lines, reviews, link. It picks PRs by tier label, not by who merged.

**Revert first.** A problem found in a PR that merged without Bob (`merge:auto` or `merge:trial`) gets a revert PR first: a `git revert` of its squash commit, labelled `merge:bob`. The fix comes after, in its own PR. That kind of change then moves to `merge:bob`: the same or a later `merge:bob` PR adds its path glob to `BOB_AFTER_REVERT` in `scripts/merge-policy.mjs`, the list of kinds of change that always need Bob.

**Pack repos (issue #1002).** The three pack repos, `bpaksi/bloodtower-pack-base`, `bpaksi/bloodtower-pack-ruined-keep` and `bpaksi/bloodtower-pack-dracula`, follow a smaller version of this process:

- **What runs.** Each repo's `.github/workflows/check.yml` calls bloodtower's reusable `.github/workflows/pack-check.yml` with `uses:` on every pull request, pinned to a full bloodtower commit SHA that it also passes as `bloodtower-ref`. The two story repos also pass `base-repository: bpaksi/bloodtower-pack-base` and a full-SHA `base-ref`. The workflow runs Gitleaks 8.30.1 with bloodtower's `.gitleaks.toml`, then `pnpm pack:check` (the release compile plus the pack lint). The status is `check / pack-check`; once Bob agrees, branch protection on each repo's `main` requires it. Run it locally from a bloodtower checkout: `pnpm pack:check <pack folder> [--base <base pack folder>]`.
- **Who reviews** (Bob, 2026-12-11). Pictures and audio get one Low review by a non-author coding agent, never Grok, which makes the art. Text and story need no review. Config in a pack repo (its workflow or template) gets one Low review by a non-author coding agent, as here. The review is a PR comment headed with the `Low review` line from AGENTS.md; each repo's PR template carries it.
- **Who merges.** Bob, with a squash merge, once `check` is green and any review the PR needs is APPROVE on the same head. Pack repos have no merge-policy workflow, so nothing there auto-merges, and agents never merge.

### 5. Evidence per batch

When a batch has merged, the coordinator posts one summary (as a comment on the last PR of the batch, and in its report): per PR the link, CI result, verifier result, review rounds used and findings fixed, any `needs-bob` or `needs-owner` escalation, and the merge order used. For a `Plan:` milestone this is plan-run's final report. Bob may read it; nothing waits for him unless the next step is a gate.

### 6. Coordinator

For a `Plan:` milestone the coordinator is the `plan-run` session (`bt-build` for Bloodtower's defaults); this section describes `.agents/roles/coordinator.md`, which runs a batch of an older app plan in `apps/<app>/plans/`. It:

- reads the approved plan and the next batch whose dependencies are met,
- runs `pnpm wt` for each step and starts one developer agent per worktree,
- runs the verifier in a fresh context on feature PRs, gets each PR the reviews AGENTS.md's matrix requires for up to 3 rounds, reports PRs ready to merge, in order, as in §4, and escalates with `needs-bob`,
- writes the batch summary,
- stops at a gate step and asks for Bob's sign-off,
- never commits to `main`, never edits intent, never merges a PR (Bob merges `merge:bob` PRs; the merge-policy workflow merges `merge:auto` and `merge:trial` PRs), never reports a PR ready without green CI and every required review APPROVE on the current head, or a feature PR whose eval table is not all-pass on that head, and never starts a step outside the approved plan.

Start with two or three agents per batch. Raise the cap once first-pass CI success stays high.

### 7. Token budget

Token use and wall-clock time are the same problem here: on 2026-10-19 the visuals track hit the plan's session limit twice and sat idle for about 4 h 50 m (PRs #94 and #99).

- **One heavy track at a time.** Do not run two Opus-heavy tracks (a coordinator batch and a separate Opus build session) on the same plan limit at once.
- **Fresh coordinator per batch.** Start a new coordinator session (or `/compact`) for each batch or plan phase; do not keep one session running all day. The coordinator runs on Sonnet.
- **Link, do not paste.** Brief a developer with the PR number and the finding ids, not the text of every report.
- **Opus where it pays.** Planning, and new workflows or scripts over 200 lines. Builds, fix rounds, tests, docs and reviews run on Sonnet.

### 8. Cleaning up

Local worktrees and branches should mirror open work: one branch per open PR, plus anything still being built. Squash merges and `gh pr merge --delete-branch` remove only the remote branch, so the local side drifts unless something removes it.

- **A `Plan:` milestone PR, at `plan:ready`:** the coordinator removes the child's worktree under `.plan-worktrees` and its local branch when it marks the PR ready, before Bob merges, if the worktree is clean and fully pushed and the branch tip is the PR head ([bt-build, Closeout at `plan:ready`](../.agents/skills/bt-build/references/closeout.md#closeout-at-planready)). A later fix round recreates the worktree from the remote branch. The merge only re-checks.
- **After Bob merges a coordinator batch PR:** `pnpm wt:rm <branch>` (§4, step 7).
- **Everything else** (Desktop session worktrees, branches with no worktree, detached review worktrees, a PR merged by hand or by a cloud agent): `pnpm cleanup:worktrees`. It prints SAFE and KEEP rows and changes nothing; `--apply` removes the SAFE rows (`git worktree remove` without `--force`, then `git branch -D`, then `git worktree prune`). A row is SAFE only when it is clean, has no open PR, and its tip is a merged PR's head or inside it, or it holds no commit beyond `origin/main`. It never touches `main`, the main checkout, the worktree it runs in, or the remote.
- **When:** after each batch (the coordinator includes the report in its summary and does not apply it), and when Bob runs `/cleanup-worktrees`. Bob says OK before anything is removed. A KEEP row with unmerged commits or uncommitted files is Bob's to push, finish or drop.
- **A Desktop session** that ends with no PR removes its own worktree and branch, or leaves it for the next report.

## Metrics we'll actually glance at

- First-pass `pnpm check` success per step (leading)
- Steps whose plan had to be rewritten mid-way (leading)
- Hardware verification pass rate per capability (lagging, tower apps)
- Review findings (`REQUEST_CHANGES`) per merged PR, and rounds used (lagging). Recurring ones go into `AGENTS.md` as known mistakes.
- PRs escalated with `needs-bob` or `needs-owner` per batch (lagging). More than one per batch means steps are too big or the plan is unclear.
- Rebase or update-branch conflicts per merged PR (leading). Recurring ones mean the `Touches` sets are too coarse.
- First-pass CI success per PR (leading).
- Batch wall-clock time vs. the same steps run serially (lagging).
- Time a PR waits between green CI and merge (lagging). It shows whether serial merging is the bottleneck.
- Gate turnaround: time from a gate step becoming ready to Bob's sign-off (lagging).
- Tokens per merged PR, from the session transcripts (lagging). Baseline for visuals steps 6-10 (PRs #89-#99): about 88M for 5 PRs.
