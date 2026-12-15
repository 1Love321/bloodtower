# Forgekit Drift Inventory and Local Override Classification

Inventory for [`bpaksi/bloodtower#1071`](https://github.com/bpaksi/bloodtower/issues/1071) (B2) in milestone **Plan: Forgekit adoption, Codex integration and CI optimization**.

This document compares Bloodtower's `plan-run`, `plan-write`, agent instructions, roles, hooks, templates, CI, and orchestration files against upstream `bpaksi/forgekit`, classifies every difference as **`shared`**, **`local`**, or **`obsolete`**, maps each difference to its reconciliation destination, captures the original [`#1062`](https://github.com/bpaksi/bloodtower/issues/1062) (B3) requirements, records the startup byte baseline, documents active worktree preservation, and defines deterministic rollback steps for managed upgrades.

---

## 1. Source Revisions and Digests

| Repository | Role | Branch / Ref | Commit SHA | Date (UTC) | Notes |
| --- | --- | --- | --- | --- | --- |
| `bpaksi/bloodtower` | Consumer baseline | `plan/1071-forgekit-drift-inventory` (at `origin/main`) | `98343ed69460a013e4d39dc02862e570fe3691ed` | 2026-12-13 | `.forgekit` reads `0.2.0` (written at `ef0db331`, PR #621) |
| `bpaksi/forgekit` | Upstream HEAD | `main` (`origin/main`) | `475f67a538447578eb52641df40e035d10a60a8b` | 2026-12-12 | `VERSION` reads `0.2.0`; tag `v1` at `33fce9f7`; includes PR #27 (`e471affb`, closing `#23`, `#24`, `#25`, `#26`) |
| `bpaksi/forgekit` | Last commit synced into Bloodtower | `e09b4aea` | `e09b4aea` (PR #22) | 2026-11-25 | Synced via Bloodtower `f1ddb6a1` (PR #639) |

### Key Bloodtower Drift Commits Since Last Forgekit Sync (`f1ddb6a1`)

| Bloodtower Commit | Summary | Managed / Adjacent Files Affected |
| --- | --- | --- |
| `6e846921` + `585945d8` | Milestone 2 retrospective SDLC fixes and Round 1 review fixes | `plan-run/plan.py`, `plan-run/SKILL.md`, `plan-run/PLAN-FORMAT.md`, `plan-write/SKILL.md`, `AGENTS.md`, `REVIEW.md`, `bt-build/SKILL.md`, `.github/pull_request_template.md`, `scripts/plan-py.test.mjs`, `scripts/after-merge.mjs` |
| `0ab19b76` (#959) | Made `.agents/` canonical shared home for hooks, skills, and roles; added symlinks `.claude/skills -> ../.agents/skills` and `.claude/agents -> ../.agents/roles`; added `pr-body-guard` | `.agents/**`, `.claude/**`, `AGENTS.md`, `GEMINI.md`, `REVIEW.md`, `docs/review-a.md`, `docs/sdlc.md` |
| `4249570d` (#992) | Made `merge:trial` a standing auto-merge tier | `AGENTS.md`, `scripts/merge-policy.mjs`, `docs/sdlc.md` |
| `b2189282` (#980) | Added Process card, Local overrides block, matching hooks table, pack-repo asset check | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` |
| `cea0ce0a` (#1024) | Moved `apps/gamefoundry` to `apps/artdesign` | `AGENTS.md` (left two stale "Gamefoundry" references) |

### SHA-256 Digests of Compared Template Pairs

| Forgekit Path (`475f67a5`) | Forgekit SHA-256 (prefix) | Bloodtower Path (`98343ed6`) | Bloodtower SHA-256 (prefix) | Match |
| --- | --- | --- | --- | --- |
| `VERSION` | `1f930dd1f133` | `.forgekit` | `1f930dd1f133` | Identical (`0.2.0`) |
| `templates/.claude/skills/plan-run/engineering/deep-modules.md` | `f2123700bf95` | `.agents/skills/plan-run/engineering/deep-modules.md` | `f2123700bf95` | Identical |
| `templates/.claude/skills/plan-run/engineering/interface-design.md` | `f01cd160c889` | `.agents/skills/plan-run/engineering/interface-design.md` | `f01cd160c889` | Identical |
| `templates/.claude/skills/plan-run/engineering/mocking.md` | `724213b37744` | `.agents/skills/plan-run/engineering/mocking.md` | `724213b37744` | Identical |
| `templates/.claude/skills/plan-run/engineering/refactoring.md` | `54fced22dd19` | `.agents/skills/plan-run/engineering/refactoring.md` | `54fced22dd19` | Identical |
| `templates/.claude/skills/plan-run/engineering/tests.md` | `08342cf858c3` | `.agents/skills/plan-run/engineering/tests.md` | `08342cf858c3` | Identical |
| `templates/.claude/skills/plan-run/SKILL.md` | `e4e3d864ce1e` | `.agents/skills/plan-run/SKILL.md` | `acb2fb67507b` | Differs |
| `templates/.claude/skills/plan-run/PLAN-FORMAT.md` | `07788518e9e9` | `.agents/skills/plan-run/PLAN-FORMAT.md` | `c3377b929311` | Differs |
| `templates/.claude/skills/plan-run/plan.py` | `e1b4307f1bba` | `.agents/skills/plan-run/plan.py` | `19aa7f7794db` | Differs |
| `templates/.claude/skills/plan-write/SKILL.md` | `26f25a72d6ed` | `.agents/skills/plan-write/SKILL.md` | `0af90b3034ad` | Differs |
| `templates/AGENTS.md` | `1b76fdf2e52f` | `AGENTS.md` | `cb9dffd0bdd6` | Differs (both shared & local) |
| `templates/CLAUDE.md` | `57af15dc2ac0` | `CLAUDE.md` | `b6224ceb604e` | Differs (local block `@AGENTS.md`) |
| `templates/.github/pull_request_template.md` | `242c645a0d46` | `.github/pull_request_template.md` | `c067d24b63b3` | Differs |
| `templates/.gitleaks.toml` | `4ce161bdc430` | `.gitleaks.toml` | `b4e73d57f766` | Differs |
| `templates/consumer-ci.yml` | `37ae5248e4b9` | `.github/workflows/check.yml` | `3b78fb84e15d` | Differs (different filename & jobs) |

Additional Bloodtower-only digests recorded for `#1062` / B3 baseline:
- `GEMINI.md`: `5021799ac39b`
- `REVIEW.md`: `1256249e8085`
- `.agents/skills/bt-build/SKILL.md`: `b62099040b97`
- `.agents/skills/bt-build/references/after-the-merge.md`: `6beda409493e`

---

## 2. Scope and Classification Rules

### In Scope
1. `plan-run` skill (`.agents/skills/plan-run/*` vs `bpaksi/forgekit/templates/.claude/skills/plan-run/*`).
2. `plan-write` skill (`.agents/skills/plan-write/SKILL.md` vs `bpaksi/forgekit/templates/.claude/skills/plan-write/SKILL.md`).
3. Agent instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `REVIEW.md`, `docs/review-a.md`, `docs/sdlc.md`).
4. Roles (`.agents/roles/*.md` and `.claude/agents` symlink).
5. Orchestration, hooks, templates, CI, and sync mechanics (`.agents/skills/bt-build/**`, `.agents/hooks/**`, `.claude/*`, `.agents/*.json`, `lefthook.yml`, `.github/pull_request_template.md`, `.gitleaks.toml`, `.github/workflows/*`, `scripts/` orchestration helpers, and `forgekit/scripts/sync.sh`).

### Explicitly Out of Scope (Keep Untouched in Managed Upgrades)
Unrelated Bloodtower skills under `.agents/skills/`: `bt-assets`, `bt-design-session`, `bugfix`, `cleanup-worktrees`, `google-tts`, `new-app`, `scrollytelling`, and `stitch`. Per `#1062` rollout constraints, managed Forgekit syncs must leave these untouched.

### Classification Legend
- **`shared`**: Reusable SDLC workflow, tooling, or safeguard that belongs in `bpaksi/forgekit` (or should be parameterized by Forgekit's project config schema `K1`), rather than maintained as a fork inside Bloodtower.
- **`local`**: Bloodtower-specific domain rule, safety constraint, merge tier, asset workflow, or host policy that must be preserved across Forgekit upgrades (via `.forgekit.yml`, `<!-- forgekit:local:start -->`, or thin local wrapper/docs).
- **`obsolete`**: Superseded rule, internal contradiction, legacy migration shim, or behavior already replaced by T3 Code v0.1.16 / upstream Forgekit / Bob's owner rulings. Remove during reconciliation.

---

## 3. Drift Inventory and Classification

### 3.1 `plan-run` Skill (`.agents/skills/plan-run/`)

| ID | File | Difference (Bloodtower vs Forgekit `475f67a5`) | Class | Reconciliation Destination |
| --- | --- | --- | --- | --- |
| PR-01 | `plan.py` | **Missing upstream `#23`**: Bloodtower `pick_milestone()` silently selects the highest-numbered open `Plan:` milestone when `--milestone` is omitted and lacks `--all-open` and `issues_by_milestone` fixture support. Upstream requires `--milestone` when >1 open `Plan:` milestone exists (exiting 1 with `open_plans`) and adds `--all-open`. | `shared` | Adopt upstream in **B3 (`#1062`)**; update `bt-build` default-milestone prose in **B4 (`#1072`)**. |
| PR-02 | `plan.py` | **Local addition — overlapping `Touches` grouping**: Bloodtower adds `components()`, `can_share_pr()`, `plan_dispatch()`, `route_of()`, and JSON fields `groups` and `routes` (counting running areas as 1 PR slot and grouping ready overlapping issues into one PR). Covered by `scripts/plan-py.test.mjs` (8 unit tests). Upstream `plan.py` still holds overlapping ready issues one after the other (`held_for_overlap`). **Sync conflict:** blind overwrite in `#1062` breaks `scripts/plan-py.test.mjs` and `pnpm check`. | `shared` | Upstream into Forgekit **K7 (`#37`)** ("preserve ... overlap grouping") before **K11**, then sync cleanly in **B3 (`#1062`)**. Keep `scripts/plan-py.test.mjs` green. |
| PR-03 | `PLAN-FORMAT.md` | **Missing upstream `#23`**: Bloodtower still says "The latest plan is the open `Plan:` milestone with the highest number" instead of requiring `--milestone` when >1 exists and documenting `--all-open`. | `shared` | Adopt upstream in **B3 (`#1062`)**. |
| PR-04 | `PLAN-FORMAT.md` | **Local addition — `## Open owner rulings` table**: Bloodtower requires an `Open owner rulings` markdown table at the end of every plan milestone description (filled before any issue is created). Forgekit itself already uses this table in milestones #1 and #2, but `templates/.../PLAN-FORMAT.md` omits it. | `shared` | Upstream into Forgekit **K7 (`#37`)**; sync in **B3 (`#1062`)**. |
| PR-05 | `PLAN-FORMAT.md` | **Local addition — `groups` overlap wording**: Documents that ready overlapping issues are built in one PR (`groups`). | `shared` | Upstream with PR-02 into Forgekit **K7 (`#37`)**; sync in **B3 (`#1062`)**. |
| PR-06 | `PLAN-FORMAT.md` | **Local edit — `kind:config` review row**: Bloodtower allows Grok Bot for config/skill-text Low reviews (via `bt-build`) or a non-author coding agent; Forgekit says non-author coding agent only (no Grok). | `local` | Make review matrix configurable per consumer in **K1 (`#29`)** + **K8 (`#38`)**; preserve Bloodtower's optional Grok config Low review in `.forgekit.yml` / **B4 (`#1072`)**. **Superseded (Bob, 2026-12-15, #1072):** Grok config Low reviews are off; a non-author coding agent writes every Low review. |
| PR-07 | `SKILL.md` | **Missing upstream `#23`**: Bloodtower omits Intake question #1 (milestone choice when >1 exists), `--milestone` / `--all-open` in step 1, and `open_plans` handling on exit 1/2. | `shared` | Adopt upstream in **B3 (`#1062`)**. |
| PR-08 | `SKILL.md` | **Missing upstream `#24`**: Bloodtower still passes `isolation: "worktree"` for read-only local reviewers, creating empty `.t3/worktrees/` folders (contributing to 112 T3 worktrees on Hammer). Upstream omits `isolation: "worktree"` on both local and linked read-only reviewers. | `obsolete` (local) / `shared` (upstream) | Adopt upstream `#24` in **B3 (`#1062`)**. |
| PR-09 | `SKILL.md` | **Missing upstream `#25`**: Bloodtower (a) calls `task_status` unconditionally on every child/reviewer finish, (b) omits preference for native T3 `pull_request_*`, `ci_logs`, and `ci_rerun`, (c) defaults fix rounds to `t3_thread_send` rather than fresh `delegate_task`, and (d) omits T3 v0.1.16 Background compaction (beta) guidance. | `obsolete` (local) / `shared` (upstream) | Adopt upstream `#25` in **B3 (`#1062`)** and isolate optional T3 adapter guidance in **K15 (`#36`)**. |
| PR-10 | `SKILL.md` | **Local addition — `### One PR per area` + `groups`/`routes`**: Documents claiming every issue in a group, `## Issues` checklist, mixed-kind highest-gate rule, and routing groups. | `shared` | Upstream with PR-02 into Forgekit **K7 (`#37`)**; sync in **B3 (`#1062`)**. |
| PR-11 | `SKILL.md` | **Local addition — `## Follow-ups` + depth cap 1**: Restricts filed follow-up issues to post-merge bugs, security problems, and art/voice/dialogue placeholders (`Follow-up depth: 1`), recording non-blocking nits under `Not filed:` instead of filing every PR follow-up bullet. | `shared` | Upstream into Forgekit **K7 (`#37`)** (preventing follow-up issue storms); sync in **B3 (`#1062`)**. |
| PR-12 | `SKILL.md` | **Local edit — direct `ask-grok` on coordinator machine**: Runs `ask-grok review` directly as a background command when `ask-grok` is installed locally, using a Hammer courier task only when absent. | `shared` | Upstream into Forgekit **K7 (`#37`)** / **K8 (`#38`)** as optional specialist reviewer behavior. |
| PR-13 | `SKILL.md` | **Local edit — `After a merge` delegation**: Defers to repo merge workflow (`bt-build`, `scripts/after-merge.mjs`) when present. | `shared` | Parameterize after-merge automation vs coordinator closeout in **K1 (`#29`)** + **K7 (`#37`)**; preserve Bloodtower workflow in **B4 (`#1072`)**. |
| PR-14 | `SKILL.md` | **Local edit — hardcoded Claude model/context paragraph**: `"The coordinator runs on Sonnet, and so do builds, fix rounds, tests and docs; Opus is for planning..."` (line 36). Conflicts with Bob's 2026-12-13 provider-inheritance ruling (inherit interactive coordinator provider, optimize models by role). | `obsolete` | Replace with provider-neutral role resolution in **K5 (`#33`)** + **K7 (`#37`)** + **B4 (`#1072`)**. |
| PR-15 | `SKILL.md` | **Stale path reference**: Both Bloodtower (line 45) and Forgekit reference `.claude/skills/plan-run/plan.py` even though `.agents/skills/` is canonical in Bloodtower (`#959`) and planned canonical in Forgekit (`K2`). | `obsolete` | Canonicalize to `.agents/skills/plan-run/` in **K2 (`#30`)**; sync in **B3 (`#1062`)**. |
| PR-16 | `SKILL.md` | **Size over budget & Antigravity cap**: `38,743 B` (Bloodtower) / `37,187 B` (Forgekit) — both exceed Antigravity's `24,000 B` `MAX_SKILL_BYTES` cap (waived in `scripts/check-agent-config.mjs` `KNOWN_EXCEPTIONS`) and K13's `10–15 KB` target. | `shared` | Split task-specific procedures into `references/` in **K13 (`#35`)**; remove `KNOWN_EXCEPTIONS` waiver once under cap. |
| PR-17 | `engineering/*.md` (5 files) | `deep-modules.md`, `interface-design.md`, `mocking.md`, `refactoring.md`, `tests.md` are byte-for-byte identical to Forgekit (`5,618 B` total). | `shared` | Keep managed by Forgekit **K3 (`#31`)**; no conflict. |

### 3.2 `plan-write` Skill (`.agents/skills/plan-write/SKILL.md`)

| ID | Difference (Bloodtower vs Forgekit `475f67a5`) | Class | Reconciliation Destination |
| --- | --- | --- | --- |
| PW-01 | **Hardcoded Claude model note**: Line 11 adds `"Planning runs on Opus. Building runs on Sonnet (bt-build, 'Models')."` Hardcodes Claude models and references Bloodtower's `bt-build` inside a shared skill. | `obsolete` | Remove hardcoded model/wrapper reference; delegate role model selection to **K5 (`#33`)** + **K7 (`#37`)**. |
| PW-02 | **`Open owner rulings` workflow**: Lines 18, 44–46, 52 add running list of open owner rulings, ruling table review before GitHub creation, deferral marking issues `plan:hitl`, and embedding `## Open owner rulings` in the milestone description. | `shared` | Upstream into Forgekit **K7 (`#37`)** (already used by Forgekit's own milestones); sync in **B3 (`#1062`)**. |
| PW-03 | **Overlap grouping wording**: Line 28 changes "runs slices with overlapping `Touches` one after the other" to "builds ready slices with overlapping `Touches` in one PR per area, as checklist items, and holds back any that overlap an open PR." | `shared` | Upstream with PR-02 into Forgekit **K7 (`#37`)**; sync in **B3 (`#1062`)**. |

### 3.3 Agent Instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `REVIEW.md`, `docs/review-a.md`, `docs/sdlc.md`)

#### A. `AGENTS.md` Shared Section (Lines 1–58, above `<!-- forgekit:local:start -->`)

Bloodtower modified the Forgekit-owned section above `<!-- forgekit:local:start -->` (`6,610 B` vs Forgekit's `5,309 B`), so any naive `scripts/sync.sh` run overwrites these edits silently:

| ID | Line / Section | Difference vs `forgekit/templates/AGENTS.md` | Class | Reconciliation Destination |
| --- | --- | --- | --- | --- |
| AG-01 | Who does what — Code | Both repos still say `"Anvil and Hammer / Claude Code in T3 threads"`. Conflicts with portable single-machine/Codex-or-Claude ruling (Bob 2026-12-13). | `shared` | Rewrite to provider/host-neutral contract in **K1 (`#29`)** + **K2 (`#30`)** + **K5 (`#33`)**; keep Hammer/Anvil topology in Bloodtower config. |
| AG-02 | Who does what — Review A | Bloodtower edits the row so the coordinator runs `ask-grok review` directly (courier only when absent). | `shared` | Move specialist-reviewer invocation rule to **K8 (`#38`)** / Bloodtower `.forgekit.yml`. |
| AG-03 | Who does what — Review B & Low | Bloodtower edits the row to allow Grok config/skill-text Low reviews and adds *"In Bloodtower it runs on Claude Sonnet 5.5 (`bt-build`, Bob 2026-12-01) until Hammer has an Antigravity allowlist."* That Antigravity allowlist clause is already contradicted by R1 & R3 in the Local overrides block 40 lines later! | `obsolete` (Antigravity allowlist text) / `local` (Bloodtower dual-review + optional Grok config Low) | Delete obsolete clause; express Bloodtower review policy via **K8 (`#38`)** + **B4 (`#1072`)**. **Superseded (Bob, 2026-12-15, #1072):** Grok config Low reviews are off; a non-author coding agent writes every Low review. |
| AG-04 | Plans — format path | Bloodtower updated `.claude/skills/plan-run/PLAN-FORMAT.md` to `.agents/skills/plan-run/PLAN-FORMAT.md`. Upstream still cites `.claude/skills/`. | `shared` | Canonicalize to `.agents/skills/` in **K2 (`#30`)**. |
| AG-05 | Plans — overlap grouping, follow-up cap, workflow records, process activation, owner rulings | Bloodtower added 5 bullets inside the shared block (`One PR per area`, follow-up depth cap 1, merge-policy workflow records + closeout at `plan:ready`, process-plan activation rule, open owner rulings). | `shared` (overlap grouping, follow-up cap, process activation, owner rulings) / `local` (`merge-policy` workflow + `plan:ready` closeout) | Upstream the 4 generic rules in **K7 (`#37`)**; keep Bloodtower's workflow/closeout note in local config (**B4 `#1072`**). |
| AG-06 | Plans — Models bullet | Bloodtower added hardcoded Claude Sonnet/Opus model bullet in shared block. | `obsolete` | Replace with configurable role model defaults (**K5 `#33`** + **B4 `#1072`**). |
| AG-07 | Rules — Review matrix & mixed PRs | Bloodtower allows Grok Low review for `kind:config` and adds mixed-PR highest-gate + merge-policy auto-merge guard. | `shared` (mixed-PR highest-gate) / `local` (Grok Low + `merge-policy`) | Upstream mixed-PR rule in **K8 (`#38`)**; keep Bloodtower policy in `.forgekit.yml` / **B4 (`#1072`)**. **Superseded (Bob, 2026-12-15, #1072):** Grok config Low reviews are off; a non-author coding agent writes every Low review. |
| AG-08 | Rules — Overlapping `Touches` | Shared block still says *"Issues whose `Touches` overlap run one after the other"*, directly contradicted by Local overrides below. | `obsolete` | Resolve via **K7 (`#37`)** + **B4 (`#1072`)** (single source of truth). |
| AG-09 | Rules — Merge authority | Bloodtower splits Bob (`merge:bob`) vs `merge-policy` workflow (`merge:auto`, `merge:trial`); upstream says Bob merges all. | `local` | Keep Bloodtower tiered auto-merge rule in **B4 (`#1072`)** / `.forgekit.yml` (**K1 `#29`**). Agents still never merge (`shared`). |

#### B. `AGENTS.md` Local Section (Lines 59–196, `19,658 B`) & Sibling Instruction Docs

| ID | File / Section | Content & Drift Summary | Class | Reconciliation Destination |
| --- | --- | --- | --- | --- |
| AG-10 | `AGENTS.md` — Process card (11 steps) | Compact end-to-end change checklist linking owning files. | `local` (Bloodtower paths) / `shared` (pattern) | Retain concise local card in **B4 (`#1072`)** (fits 8–12 KB `AGENTS.md` budget). |
| AG-11 | `AGENTS.md` — Local overrides & Review B override note | Defensive workarounds for `sync.sh` reverting shared-block edits (R3 Antigravity interactive-only, R1 Sonnet/Haiku reviewers, R7 worktree layout, overlap grouping, Grok review guides). Repeats Review B override twice (lines 75 and 82). | `obsolete` (sync-revert duplication) / `local` (R3, R1, Grok guides) | Deduplicate once Forgekit **K1/K2/K4/K8** supports typed local overrides; trim in **B4 (`#1072`)**. |
| AG-12 | `AGENTS.md` — Closeout at `plan:ready`, `merge:trial`, Revert first | Bloodtower-specific merge-policy governance (standing `merge:trial`, daily `merge-digest.yml` to #764, `BOB_AFTER_REVERT`). | `local` | Keep summary in `AGENTS.md` or move detailed prose to `docs/sdlc.md` in **B4 (`#1072`)** to hit 8–12 KB target. |
| AG-13 | `AGENTS.md` — Asset check | Read-only `gh` inspection of `bloodtower-pack-base`, `bloodtower-pack-ruined-keep`, `bloodtower-pack-dracula` (`apps/artdesign/lib/rows.ts`, DEC-812, DEC-384). Contains stale `"Gamefoundry's Approve"` phrasing (also at line 194). | `local` (asset check) / `obsolete` ("Gamefoundry" naming after #1024) | Keep Bloodtower asset check; update `"Gamefoundry"` → `"Artdesign"` in **B4 (`#1072`)**. |
| AG-14 | `AGENTS.md` — Repo map, Commands, How work flows, Conventions, Tower safety, Errors, Hooks table, Known mistakes | Core Bloodtower engineering contract (`ultimatedarktower@7.1.2`, TS `6.0.3`, Biome, tower safety, DEC-0003 error logging, hooks table, known mistakes). `How work flows` (19 lines) partially duplicates `docs/sdlc.md` and `Process card`. | `local` | Preserve safety, error, pin, and hook rules verbatim; move verbose command/workflow detail to references in **B4 (`#1072`)** to reach 8–12 KB `AGENTS.md`. |
| AG-15 | `CLAUDE.md` (`178 B`) | Matches Forgekit header (`Read AGENTS.md...`), local block contains `@AGENTS.md` (1 line vs Forgekit's placeholder comment). | `local` (minimal shim) | Keep compatible via **K2 (`#30`)** + **B3 (`#1062`)**. |
| AG-16 | `GEMINI.md` (`2,337 B`) | Antigravity tool/model mapping table, 24 KB skill / 800-line read limits, `.agents/` shared config pointer. No Forgekit counterpart yet. | `shared` (provider adapter concept) / `local` (Bloodtower Antigravity interactive-only note) | Keep thin Bloodtower shim in **B4 (`#1072`)**; keep `.agents/` canonical in **K2 (`#30`)**. |
| AG-17 | `REVIEW.md` (`5,975 B`) | Bloodtower reviewer guide: Bugs, DEC-0003 error handling, Tower safety, Scope, Repo rules, 3-part Blocker bar, send-back, report format. Line 59 has retired `Blocking: none` historical note. | `local` (domain passes) / `shared` (3-part blocker bar + verdict format) / `obsolete` (line 59 legacy note) | Upstream generic blocker bar/verdict contract to **K8 (`#38`)**; keep Bloodtower passes in `REVIEW.md`; trim line 59 in **B4 (`#1072`)**. |
| AG-18 | `docs/review-a.md` (`5,584 B`) | Wright (Grok Bot) design-match Review A brief (briefs, evals, DEC/MEC/UI/SCR cards, blocker bar, report format). Line 19 notes archived funeral POC PRD (`#943`). | `local` | Keep in Bloodtower (read by `ask-grok review` from base branch); remove stale `#943` PRD mention when convenient. |
| AG-19 | `docs/sdlc.md` (`44,664 B`) | Full Bloodtower SDLC playbook. Still contains two dead path references (`.agents/hooks/format.sh`, `assets/stories/`) waived in `scripts/check-agent-config.mjs` `KNOWN_EXCEPTIONS`, plus `"Local mode (retired)"` and pre-milestone `apps/<app>/plans/Mx-*.md` batch workflow prose. | `local` (tiers, lite CI, §4 blocker reasons, eval/brief rules) / `obsolete` (stale paths, retired local mode) | Fix stale references and remove `KNOWN_EXCEPTIONS` entries; align with Forgekit + Codex in **B4 (`#1072`)**. |

### 3.4 Roles (`.agents/roles/*.md` and `.claude/agents`)

Forgekit currently ships **no** `templates/.agents/roles/` directory (`K8` `#38` adds `templates/.agents/roles/**`). All 6 role files live only in Bloodtower (`30,213 B` total):

| ID | File | Bytes | Current Purpose & Drift Findings | Class | Reconciliation Destination |
| --- | --- | --- | --- | --- | --- |
| RL-01 | `.claude/agents` symlink | — | Relative symlink `../.agents/roles` so Claude discovers role files under `.agents/roles/`. | `shared` | Standardize `.agents/` canonical layout + compatibility symlinks in **K2 (`#30`)**. |
| RL-02 | `.agents/roles/coordinator.md` | `8,216` | Explicitly marked **"Not for `Plan:` milestones"** (legacy `apps/<app>/plans/Mx-*.md`, `pnpm wt`, `needs-bob`, hardcoded `model: sonnet` & Claude tool names). | `obsolete` (for `Plan:` milestones) / `local` (only if legacy app plans remain) | Archive or narrow to legacy app plans once no `Mx-*.md` tracks remain; do not conflate with Forgekit `K7` coordinator. |
| RL-03 | `.agents/roles/developer.md` | `5,452` | Implementation role playbook. Hardcodes `model: sonnet`, Claude tool names, `pnpm wt` / `.wt.json`, and legacy PR format (`Plan step: <app> <step id>`, diverging from `.github/pull_request_template.md` and `plan-run`). Contains Bloodtower tower-safety and pin rules. | `shared` (generic developer loop) / `local` (tower safety, pins, `.wt.json`) / `obsolete` (legacy PR body format, hardcoded `model: sonnet`) | Split generic developer role into **K8 (`#38`)** / **K7 (`#37`)**; keep Bloodtower safety rules in `AGENTS.md` / local profile. |
| RL-04 | `.agents/roles/adversary-bugs.md` | `5,112` | Round-1 adversarial bug review + Round 2–3 fix-check for Review B / Low review. Hardcodes `model: sonnet` & Claude tool names; mixes generic review mechanics (fix-check, trust CI, plain comment header, no `gh pr review --approve`) with Bloodtower passes (tower safety, `.private.*` hunter privacy, DEC-0003). | `shared` (review mechanics, fix-check, verdict header) / `local` (Bloodtower security/privacy/tower checks) | Extract generic independent reviewer role in **K8 (`#38`)**; keep Bloodtower attack checklist in `REVIEW.md`. |
| RL-05 | `.agents/roles/adversary-prd.md` | `3,828` | Round-1 product/PRD attack check (`PRD-n`, `AT-12b`, `SC-1..SC-5`, hardcoded `model: haiku`). References funeral POC PRD archived in `#943` and Bloodtower hunter/Dashboard rules. | `local` / partially `obsolete` (archived `#943` PRD refs) | Keep Bloodtower-only or retire once no active feature uses `PRD-n`/`AT-n`/`SC-n` IDs. |
| RL-06 | `.agents/roles/requirement-review.md` | `2,762` | Pre-build requirement check (conflicts, measurable `Done when`, `eval.md` no-1%-pixel-threshold check, `Touches` sanity, hardcoded `model: sonnet`). | `shared` (pre-build requirement check) / `local` (Bloodtower `eval.md` pixel-diff rule) | Keep local or generalize into Forgekit planning/intake check later; strip hardcoded model in **B4 (`#1072`)**. |
| RL-07 | `.agents/roles/verifier.md` | `4,843` | Fresh-context `eval.md` + side-by-side `mockup.html` verifier posting `## Eval table` (with Round > 1 EV carry-forward). Hardcodes `model: haiku` & `.wt.json` ports. | `local` (Bloodtower `eval.md` / `mockup.html` visual eval workflow) | Retain in Bloodtower; resolve model via **K5 (`#33`)** / **B4 (`#1072`)** instead of hardcoded frontmatter `haiku`. |

### 3.5 Orchestration (`bt-build`, Hooks, Templates, CI, Scripts, and `sync.sh`)

#### A. `.agents/skills/bt-build/` (`100,264 B` total across `SKILL.md` + 8 references)

| ID | File | Bytes | Behavior & Drift Analysis | Class | Reconciliation Destination |
| --- | --- | --- | --- | --- | --- |
| OR-01 | `bt-build/SKILL.md` | `14,450` | Front door to `plan-run`: CLI shorthand (`bt-build [N|#n] [--both] [--max N] [--until-done] [--milestone] [--reconcile-only]`), Intake defaults, hardcoded Claude `Models` table (`claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-opus-5-5`, `driverKind: "claudeAgent"`), Fresh coordinator per phase, Every wake (`git fetch origin` + `origin/main` reload + process-plan hold), One coordinator per plan (owner check + duplicate-comment guard), Link every PR to its thread, State CLI/Webhook/Prompt-caching notes. Still defaults `--milestone` to "newest open `Plan:` milestone" (conflicts with upstream `#23`) and mentions Neon in Report (line 133). | `shared` (shorthand batch front door, phase reset, every-wake reload, single-coordinator owner lock, PR linking) / `local` (Bloodtower defaults, `bt-build-state.mjs`, Hammer/Anvil routing) / `obsolete` (hardcoded Claude-only driver/models, default-newest milestone, Neon mention) | Move reusable coordination into **K7 (`#37`)** + **K9 (`#39`)** + **K15 (`#36`)**; slim `bt-build/SKILL.md` to **3–5 KB** thin Bloodtower shortcut in **B4 (`#1072`)**. |
| OR-02 | `references/after-the-merge.md` | `3,936` | Delegates merge records to `.github/workflows/merge-policy.yml` (`scripts/after-merge.mjs`), AND manually records every `childThreadId` / scrapes `t3_thread_list` solely to run `t3_thread_organize` (`settle`) on finished child threads. | `obsolete` (manual child-thread settle tracking/scraping — superseded by T3 v0.1.16 auto-settle) / `local` (`after-merge.mjs` workflow handoff & fallback) | **Original `#1062` (B3) requirement**: remove redundant manual child-thread settle scraping while keeping coordinator closeout and `merge-policy` fallback intact. |
| OR-03 | `references/review-a.md` | `21,559` | Review A after green CI + Review B APPROVE + verifier all-pass; direct `ask-grok review` command; PR comment state machine (`attempt`, `unavailable`, `retry by Bob`); `fix round` / `update round` comment records and thread-list liveness test; pre-#796 legacy PR fallback (line 88). | `shared` (head-specific attempt/unavailable state machine, crash-safe recovery, fix-round liveness record) / `local` (Grok Wright Review A after CI+B+verifier, `ask-grok` command) / `obsolete` (pre-#796 legacy fallback) | Move recovery state machine to **K8 (`#38`)** + **K9 (`#39`)**; keep Grok Review A specialist gate in Bloodtower (**B4 `#1072`**); drop pre-#796 shim. |
| OR-04 | `references/reviewers.md` | `14,820` | Review B (Sonnet) and Low (Haiku) dispatch, linked-machine fallback, `watch_pull_request` `until` mode + `outputSchema` guidance, "can it break?" brief, 3-part blocker bar, missing-review `unavailable` state machine, "Never ready before its review", optional Grok config/skill-text Low review. Contains obsolete Neon fallback clauses (lines 5, 10, 11) and hardcoded Claude model IDs. | `shared` (missing-review state machine, never-ready-before-review invariant, T3 `watch_pull_request`/`outputSchema` adapter) / `local` (Bloodtower "can it break?" scope, optional Grok config Low review) / `obsolete` (Neon fallback remnants, hardcoded Claude-only IDs) | Move generic reviewer dispatch & recovery to **K5 (`#33`)** + **K8 (`#38`)** + **K9 (`#39`)** + **K15 (`#36`)**; keep Bloodtower specifics in **B4 (`#1072`)**. **Superseded (Bob, 2026-12-15, #1072):** Grok config Low reviews are off; a non-author coding agent writes every Low review. `#1072` deleted the Grok section. |
| OR-05 | `references/blocker-bar.md` | `16,692` | 3-part blocker bar enforcement, weak-blocker PR comments, one-time send-back for Review B / Low review, crash-safe send-back resume, straight-to-`needs-owner` for Grok weak blockers. | `shared` (blocker bar + send-back state machine) / `local` (docs/sdlc.md §4 reasons + no-send-back for Grok) | Extract configurable blocker-bar/send-back protocol into **K8 (`#38`)** + **K9 (`#39`)**; reference Bloodtower §4 reasons in **B4 (`#1072`)**. |
| OR-06 | `references/closeout.md` | `9,886` | Closeout at `plan:ready` (file placeholder/security follow-ups with `From PR #<pr>, pending merge`, tick `Done when`, clean `.plan-worktrees/`, post `bt-build: closeout ready`, call `write_pull_request_guides` for `merge:bob` > 300 lines), handle new head / closed-unmerged PRs (`plan:blocked`, close pending follow-ups). | `shared` (closeout-at-ready & closed-unmerged recovery pattern) / `local` (`merge:bob` PR guide threshold, `after-merge.mjs` comment contract) | Move reusable closeout lifecycle into **K7 (`#37`)** + **K9 (`#39`)**; preserve Bloodtower `merge:bob` guide & `after-merge.mjs` contract in **B4 (`#1072`)**. |
| OR-07 | `references/finding-provenance.md` | `2,798` | Enforces PR Round log schema (`Round \| Head \| Finding \| Found by \| Outcome \| Tests added`) for `pnpm review:score` (#706/#751). Includes legacy migration text for old `"Findings fixed (reviewer)"` table (lines 22–24). | `local` (`review:score` audit format) / `obsolete` (legacy table migration lines) | Keep concise provenance instruction in **B4 (`#1072`)**; drop legacy migration note. |
| OR-08 | `references/reconcile-only.md` | `11,790` | Unattended `--reconcile-only` across all open `Plan:` milestones, 6-hour owner grace + live-thread ownership check, 7-day merged PR window, allowlisted single-command list, one-line report, and daily 06:00 Haiku cron setup. Step 5 still manually scrapes `t3_thread_list` to settle child threads; cron vs webhook (`SKILL.md` line 138) overlap. | `shared` (multi-milestone reconcile, owner-liveness guard, `--all-open` integration) / `local` (Hammer scheduled task bound to Claude Haiku until cutover, Bloodtower asset check) / `obsolete` (step 5 manual child-thread settle scraping) | Replace manual milestone discovery with `plan.py --all-open` (**B3 `#1062`**); trim step 5 child-thread settle scraping (**B3 `#1062`**); move generic recovery to **K9 (`#39`)**; keep scheduled jobs on Claude per Bob 2026-12-13 ruling (**B4/B5**). |
| OR-09 | `references/update-rounds.md` | `4,333` | Serial `gh pr update-branch` for `BEHIND` `merge:auto` / `merge:trial` PRs and automatic review re-dispatch when head-pinned approvals drop. | `shared` (behind-branch update handling for auto-merge PRs) / `local` (`merge:auto`/`merge:trial` tier transitions) | Keep Bloodtower tier rules local; generalize optional behind-PR update step in **K7 (`#37`)**. |

#### B. Hooks, Provider Safeguards, Templates, CI, Scripts, and `sync.sh`

| ID | File(s) | Difference / Finding | Class | Reconciliation Destination |
| --- | --- | --- | --- | --- |
| HK-01 | `.agents/hooks/guards.json`, `run-guards.mjs`, `.claude/settings.json`, `.agents/hooks.json`, `.agents/skills.json` | Unified 8-guard list (`protect-env`, `worktree-guard`, `no-main-commit`, `protect-intent`, `pin-guard`, `test-lock`, `pr-body-guard`, `no-agent-merge`) shared by Claude Code and Antigravity. Forgekit currently ships **no** hooks. | `shared` (generic guards: `protect-env`, `no-main-commit`, `no-agent-merge`, `pr-body-guard` pattern, unified runner) / `local` (`protect-intent`, `pin-guard`, `test-lock`, `worktree-guard` `.wt.json` rules, Biome `format.mjs`) | Standardize shared guard harness & adapters in **K6 (`#34`)**; preserve Bloodtower-specific guards locally. |
| HK-02 | `scripts/pre-push-guard.mjs`, `scripts/land.mjs`, `.agents/hooks/no-agent-merge.mjs`, `lefthook.yml` | All three hardcode `AGENT_ENV_VARS = ["CLAUDECODE", "ANTIGRAVITY_AGENT", "ANTIGRAVITY_CONVERSATION_ID"]` — **Codex sessions are not detected**! Pre-push/land/merge guards fail open under Codex. | `shared` (critical gap) | Fix immediately in **B1 (`#1070`)** (`scripts/agent-session.mjs`) and feed verified provider recognition back to Forgekit **K6 (`#34`)**. |
| HK-03 | `scripts/check-agent-config.mjs` | Validates links, heading anchors, symlinks, `MAX_SKILL_BYTES = 24_000`, `MAX_SKILL_LINES = 800`, tracked `packs/*/assets/index.json` (R2), `.gitignore` app paths; holds 7 `KNOWN_EXCEPTIONS` (including `plan-run/SKILL.md` over byte cap and 2 stale `docs/sdlc.md` paths). | `shared` (link/symlink/budget check pattern) / `local` (R2 pack index, Bloodtower doc list) | Feed context-budget check design into **K13 (`#35`)**; clean stale `KNOWN_EXCEPTIONS` in **B3/B4**. |
| HK-04 | `.github/pull_request_template.md` (`3,670 B` vs Forgekit `1,499 B`) | Adds `## Feature`, `## Issues` checklist, `## For Bob` (enforced by `pr-body-guard` and `scripts/check-for-bob.mjs`), `## Requirement review`, `pnpm check` evidence line, `## Eval table`, `Found by`/`Outcome` Round log columns, tower-hardware wording, and Grok config Low review option. `sync.sh` already preserves customized PR templates. | `local` (`For Bob`, `Feature`, `Eval table`, `Requirement review`, tower wording) / `shared` (`## Issues` checklist for grouped PRs, follow-up policy wording) | Preserve Bloodtower PR template across syncs; optionally upstream `## Issues` checklist to Forgekit **K7 (`#37`)**. |
| HK-05 | `.gitleaks.toml` (`459 B` vs Forgekit `188 B`) | Sets `title = "bloodtower"` and adds RFC 6455 sample WebSocket nonce allowlist (`dGhlIHNhbXBsZSBub25jZQ==`) tested by `scripts/gitleaks-protect.test.mjs`. `sync.sh` leaves existing `.gitleaks.toml` in place. | `local` | Preserve in Bloodtower (or move nonce allowlist to `.gitleaksignore` if Forgekit later manages `.gitleaks.toml`). |
| HK-06 | `.github/workflows/check.yml`, `e2e-main.yml`, `merge-policy.yml`, `merge-digest.yml`, `pack-check.yml` vs `templates/consumer-ci.yml` | Bloodtower does **not** use `.github/workflows/ci.yml` or Forgekit's reusable `ci.yml@v1`; it runs bespoke `check.yml` (lite CI allowlist + 4-shard Playwright e2e + Gitleaks), `merge-policy.yml` (`merge:bob`/`auto`/`trial`, `for-bob`, `after-merge`), `merge-digest.yml`, `e2e-main.yml`, and `pack-check.yml`. **Sync hazard:** unmodified `forgekit/scripts/sync.sh` (lines 177–180) creates an unwanted `.github/workflows/ci.yml` whenever absent! | `local` (Bloodtower workflows) / `shared` (sync opt-in bug) | Fix `sync.sh` in **K4 (`#32`)** so workflows are opt-in via manifest/config, never silently seeded when consumer uses `check.yml`. |
| HK-07 | `scripts/bt-build-state.mjs`, `scripts/after-merge.mjs`, `scripts/merge-policy.mjs`, `scripts/check-for-bob.mjs`, `scripts/review-score.mjs`, `scripts/setup-machine.mjs`, `scripts/t3-worktree-create.mjs`, `scripts/t3-worktree-settle.mjs`, `scripts/wt.mjs`, `scripts/cleanup-worktrees.mjs` | Bloodtower orchestration & workflow scripts. `bt-build-state.mjs` parses PR comment records deterministically; `setup-machine.mjs` is Bloodtower machine preflight; `t3-worktree-*.mjs` manages `.wt.json` ports; `merge-policy.mjs` / `after-merge.mjs` / `check-for-bob.mjs` implement Bloodtower merge tiers. | `shared` (state parser & doctor/preflight concepts → **K9/K10/K14**) / `local` (Bloodtower merge tiers, `.wt.json` port allocation, pack/artdesign setup) | Keep Bloodtower scripts local; let Forgekit **K9/K10/K14** provide portable equivalents where useful. |
| HK-08 | `forgekit/scripts/sync.sh` + `.forgekit` (`6 B`) | Four blockers prevent running Forgekit's current `sync.sh` on Bloodtower: (1) writes to `.claude/skills/<name>` without checking if `.claude/skills` is a symlink (`../.agents/skills`), (2) `rm -rf` overwrites local skill edits with no diff/drift refusal, (3) silently seeds `.github/workflows/ci.yml`, (4) `.forgekit` stores only `0.2.0` with no commit SHA, file manifest, or content hashes. | `shared` / `obsolete` (legacy 6-byte `.forgekit` format) | Replaced by **K2 (`#30`)** (`.agents/skills` canonical + symlink safety), **K3 (`#31`)** (version + integrity manifest), and **K4 (`#32`)** (reviewed upgrade PRs + drift refusal) before **K11** / **B3 (`#1062`)**. |

---

## 4. Original `#1062` (B3) Requirements and Reconciliation Map

Issue [`#1062`](https://github.com/bpaksi/bloodtower/issues/1062) (*B3 — First managed Forgekit upgrade, plan-run sync and T3 auto-settle*) tracks upstream `bpaksi/forgekit` milestone **Plan: Align plan-run with T3 Code v0.1.16** (`#23`, `#24`, `#25`, `#26` — all merged in `bpaksi/forgekit` PR `#27` at `475f67a5`) plus local T3 auto-settle cleanup and managed-upgrade rollout controls. Every `#1062` requirement maps as follows:

| #1062 Requirement | Upstream / Local Source | Exact Reconciliation Action Needed in B3 (`#1062`) | Conflicts / Risks to Resolve |
| --- | --- | --- | --- |
| **1. Sync `plan.py` from Forgekit** (`#23`: require `--milestone` when >1 open `Plan:` milestone exists, add `--all-open` and `issues_by_milestone`) | `bpaksi/forgekit@475f67a5` (`templates/.claude/skills/plan-run/plan.py`) | Install qualified Forgekit release's `plan.py` into `.agents/skills/plan-run/plan.py`. | **Blocking conflict (PR-02):** Bloodtower's `plan.py` adds `groups`/`routes` overlap grouping tested by `scripts/plan-py.test.mjs`. Upstream `K7` must include overlap grouping before `K11` qualification, OR B3 must reconcile `groups`/`routes` with `--milestone`/`--all-open` so `scripts/plan-py.test.mjs` and `pnpm check` pass. |
| **2. Sync `plan-run/SKILL.md` from Forgekit** (`#23`, `#24` drop `isolation: "worktree"` for local read-only reviewers, `#25` prefer T3 PR/CI tools, read wakeup message instead of polling `task_status`, fresh `delegate_task` for fix rounds, Background compaction beta; `#26` spike recommendation to keep `.plan-worktrees/` on linked machines and run `scripts/t3-worktree-create.mjs` if present) | `bpaksi/forgekit@475f67a5` (`templates/.claude/skills/plan-run/SKILL.md`, `docs/t3-linked-worktrees-spike.md`) | Sync qualified release's `SKILL.md` into `.agents/skills/plan-run/SKILL.md`. | **Local drift to reconcile (PR-10..PR-15):** preserve `One PR per area`, `Follow-ups` depth cap 1, direct `ask-grok`, `after-merge` delegation (via K7/K8/K1), canonical `.agents/skills/` paths (K2), and trimmed size under `24,000 B` (K13, allowing removal of `check-agent-config.mjs` waiver). |
| **3. Sync `plan-run/PLAN-FORMAT.md` from Forgekit** (`#23` milestone requirement + `--all-open`) | `bpaksi/forgekit@475f67a5` (`templates/.claude/skills/plan-run/PLAN-FORMAT.md`) | Sync qualified release's `PLAN-FORMAT.md` into `.agents/skills/plan-run/PLAN-FORMAT.md`. | **Local drift to reconcile (PR-04..PR-06):** preserve `Open owner rulings` table (K7), `groups` overlap wording (K7), and configurable `kind:config` Grok Low review (K1/K8). |
| **4. Simplify `.agents/skills/bt-build/references/after-the-merge.md` for T3 auto-settle** | Bloodtower `.agents/skills/bt-build/references/after-the-merge.md` (lines 5–14, 25–29) and `references/reconcile-only.md` (step 5) | Remove redundant manual `childThreadId` tracking and `t3_thread_list` scraping used solely to call `t3_thread_organize` (`settle`) on finished child threads, relying on T3 Code v0.1.16 auto-settle instead. Keep coordinator closeout (`after-merge.mjs` handoff, fallback steps 3–4, `unwatch_pull_request`, owner check, `Closed without merging`) intact. | **Watch out for cross-references:** `references/review-a.md` line 25 & line 86 and `references/reconcile-only.md` line 50 link to `after-the-merge.md#record-the-threads-as-you-dispatch`! Updating `after-the-merge.md` must keep or update those anchors so `scripts/check-agent-config.mjs` (which checks `#anchor` links in `SKILL.md` and docs) and liveness checks stay valid. |
| **5. `pnpm check` passes** | Repo root (`package.json`) | Run full `pnpm check` (Biome, `check-agent-config.mjs`, `plan-py.test.mjs`, hook tests, typecheck, unit tests). | Verifies no broken `#anchor` links, no stale `KNOWN_EXCEPTIONS`, no broken `plan.py` tests, and green hooks. |
| **6. Managed upgrade governance** | `#1062` Done when & Rollout constraints | (a) Start **only** between batches after Forgekit `K11` (`#43`) qualification and Bloodtower `B1` (`#1070`) safeguard evidence; (b) record exact Forgekit release version, commit SHA, and integrity manifest/digest (`.forgekit` / `.forgekit.yml` / `.forgekit/`); (c) reconcile every drift item through review; (d) verify rollback procedure (§8); (e) prove existing worktrees remain pinned (§7); (f) preserve local safety and approval rules (tower safety, DEC-0003, hooks, `merge:bob`, Bob approves breaking changes and merges first upgrade); (g) keep unrelated skills untouched; (h) ignore historical milestone-rename note (does not apply to this milestone). | First managed upgrade is `plan:hitl` and `merge:bob`: Bob reviews and merges after green CI and required reviews. |

---

## 5. Reconciliation Destination Roll-Up

| Destination | Items Mapped |
| --- | --- |
| **Forgekit K1 (`#29`)** — Portable config & ownership contract | PR-06, PR-13, AG-01, AG-09, AG-11, HK-06 (`.forgekit.yml` schema for review gates, merge tiers, workflow opt-in, local overrides) |
| **Forgekit K2 (`#30`)** — `.agents/skills` canonical & symlink safety | PR-15, AG-04, AG-15, AG-16, RL-01, HK-08 (`sync.sh` symlink safety, canonical `.agents/skills/` paths) |
| **Forgekit K3 (`#31`)** — Version & integrity manifest | PR-17, HK-08 (replace 6-byte `.forgekit` with deterministic per-checkout manifest + content hashes) |
| **Forgekit K4 (`#32`)** — Reviewed upgrade PRs & drift protection | AG-11, HK-06, HK-08 (preview diffs, refuse silent overwrites, protect unmanaged files & workflows) |
| **Forgekit K5 (`#33`)** — Provider & role model resolution | PR-14, PW-01, AG-01, AG-06, RL-03, RL-07, OR-01, OR-04 (inherit coordinator provider, optimize role models, ask Bob before switching) |
| **Forgekit K6 (`#34`)** — Shared Claude & Codex safety checks | HK-01, HK-02 (centralized provider detection from B1 `#1070`, shared guard harness & adapters) |
| **Forgekit K7 (`#37`)** — Portable planning & build workflows | PR-02, PR-04, PR-05, PR-10, PR-11, PR-12, PR-13, PW-02, PW-03, AG-05, AG-08, OR-01, OR-06, OR-09, HK-04 |
| **Forgekit K8 (`#38`)** — Configurable independent reviews | PR-06, PR-12, AG-02, AG-03, AG-07, AG-17, RL-03, RL-04, OR-03, OR-04, OR-05 |
| **Forgekit K9 (`#39`)** — Status & crash-safe recovery | OR-01, OR-03, OR-04, OR-05, OR-06, OR-08, HK-07 |
| **Forgekit K10 / K14 (`#40`, `#41`)** — Doctor & preflight caching | HK-07 (`setup-machine.mjs` preflight patterns) |
| **Forgekit K13 (`#35`)** — Startup instruction budget & on-demand refs | PR-16, HK-03 (`plan-run` 10–15 KB, `AGENTS.md` 8–12 KB, combined 25–35 KB) |
| **Forgekit K15 (`#36`)** — Optional T3 adapters | PR-09, OR-01, OR-04 (`pull_request_*`, `ci_logs`, `ci_rerun`, `watch_pull_request`, `outputSchema`) |
| **Bloodtower B1 (`#1070`)** — Codex detection & repo safeguards | HK-02 (`scripts/agent-session.mjs`, `pre-push-guard.mjs`, `land.mjs`, `no-agent-merge.mjs`) |
| **Bloodtower B3 (`#1062`)** — First managed Forgekit upgrade | PR-01..PR-16, PW-02, PW-03, OR-02, OR-08 (`plan-run` sync, `after-the-merge.md` auto-settle, manifest + digest + rollback proof) |
| **Bloodtower B4 (`#1072`)** — Thin `/bt-build` shortcut & slim `AGENTS.md` | AG-03..AG-19, RL-02..RL-07, OR-01..OR-09 (hit 3–5 KB wrapper & 8–12 KB `AGENTS.md`, remove conflicting model overrides, fix stale `docs/sdlc.md` & "Gamefoundry" refs) |
| **Retain Local (Bloodtower-owned)** | AG-10, AG-12, AG-13, AG-14, AG-17, AG-18, AG-19, RL-07, HK-01 (local guards), HK-04, HK-05, HK-06, HK-07, unrelated skills (`§2`) |
| **Delete / Obsolete** | PR-08, PR-09, PR-14, PR-15, PW-01, AG-03 (Antigravity allowlist clause), AG-06, AG-08, AG-11 (duplicate override prose), AG-13 ("Gamefoundry" wording), AG-17 (line 59 `Blocking:` note), AG-19 (dead paths + retired local mode), RL-02 (for `Plan:` milestones), OR-02 (manual child settle scraping), OR-03 (pre-#796 fallback), OR-04 (Neon remnants), OR-07 (old Round log migration note), OR-08 (step 5 manual child settle scraping) |

---

## 6. Startup Byte Baseline

Measured in `/home/t3/.t3/worktrees/bloodtower/t3-788dbae8-8c867cc72a52a3ed` at `98343ed6` (and `bpaksi/forgekit` at `475f67a5`). Per Forgekit `K13`, **raw UTF-8 bytes are reported separately from tokens** (no token estimates are mixed into byte counts).

### 6.1 Per-File Baseline

| Category | File | Bloodtower Bytes | Lines | Forgekit Bytes (`475f67a5`) |
| --- | --- | ---: | ---: | ---: |
| **Root instructions** | `AGENTS.md` (total) | **26,268** | 196 | 5,462 |
| | ↳ `AGENTS.md` shared block (before `forgekit:local:start`) | 6,610 | 58 | 5,309 |
| | ↳ `AGENTS.md` local block (from `forgekit:local:start`) | 19,658 | 138 | 153 |
| | `CLAUDE.md` | 178 | 7 | 274 |
| | `GEMINI.md` | 2,337 | 30 | — |
| | `REVIEW.md` | 5,975 | 59 | — |
| **Hook & skill configs** | `.claude/settings.json` | 1,373 | 47 | — |
| | `.agents/hooks.json` | 1,309 | 50 | — |
| | `.agents/hooks/guards.json` | 627 | 13 | — |
| | `.agents/skills.json` | 66 | 7 | — |
| **`plan-run` skill** | `.agents/skills/plan-run/SKILL.md` | **38,743** | 397 | 37,187 |
| | `.agents/skills/plan-run/PLAN-FORMAT.md` | 4,354 | 78 | 4,082 |
| | `.agents/skills/plan-run/plan.py` (executed, not prompt-loaded) | 13,350 | 337 | 13,429 |
| | `.agents/skills/plan-run/engineering/*.md` (5 files, on-demand) | 5,618 | 198 | 5,618 |
| **`plan-write` skill** | `.agents/skills/plan-write/SKILL.md` | 5,124 | 77 | 4,751 |
| **`bt-build` wrapper** | `.agents/skills/bt-build/SKILL.md` | **14,450** | 139 | — |
| | `.agents/skills/bt-build/references/after-the-merge.md` | 3,936 | 29 | — |
| | `.agents/skills/bt-build/references/blocker-bar.md` | 16,692 | 68 | — |
| | `.agents/skills/bt-build/references/closeout.md` | 9,886 | 73 | — |
| | `.agents/skills/bt-build/references/finding-provenance.md` | 2,798 | 29 | — |
| | `.agents/skills/bt-build/references/reconcile-only.md` | 11,790 | 90 | — |
| | `.agents/skills/bt-build/references/review-a.md` | 21,559 | 98 | — |
| | `.agents/skills/bt-build/references/reviewers.md` | 14,820 | 79 | — |
| | `.agents/skills/bt-build/references/update-rounds.md` | 4,333 | 19 | — |
| | ↳ Subtotal: `bt-build/references/*.md` (8 files) | **85,814** | 485 | — |
| | ↳ Subtotal: `bt-build` total (`SKILL.md` + 8 refs) | **100,264** | 624 | — |
| **Roles (`.agents/roles/`)** | `coordinator.md` | 8,216 | 77 | — |
| | `developer.md` | 5,452 | 50 | — |
| | `adversary-bugs.md` | 5,112 | 50 | — |
| | `verifier.md` | 4,843 | 80 | — |
| | `adversary-prd.md` | 3,828 | 35 | — |
| | `requirement-review.md` | 2,762 | 41 | — |
| | ↳ Subtotal: all 6 role files | **30,213** | 333 | — |
| **Reference SDLC docs** | `docs/review-a.md` | 5,584 | 71 | — |
| | `docs/sdlc.md` | 44,664 | 340 | — |
| | `.github/pull_request_template.md` | 3,670 | 71 | 1,499 |

### 6.2 Mandatory Startup & Coordinator Read Paths vs Target Budgets

| Read Path | Measured Baseline (Bytes) | Target Budget (K13 / B4 / Guard) | Delta vs Target |
| --- | ---: | --- | --- |
| **Codex session startup** (`AGENTS.md`) | **26,268 B** (25.7 KiB) | `8–12 KB` (`AGENTS.md`, K13 / B4) | **+14.3 to +18.3 KB over** (2.2x–3.3x) |
| **Claude session startup** (`CLAUDE.md` + `AGENTS.md`) | **26,446 B** (25.8 KiB) | `8–12 KB` (`AGENTS.md` + thin `CLAUDE.md`) | **+14.4 to +18.4 KB over** |
| **Antigravity session startup** (`GEMINI.md` + `AGENTS.md`) | **28,605 B** (27.9 KiB) | `8–12 KB` + thin adapter | **+16.6 to +20.6 KB over** |
| **`bt-build` wrapper (`SKILL.md` only)** | **14,450 B** (14.1 KiB) | `3–5 KB` (B4 `#1072`) | **+9.5 to +11.5 KB over** (2.9x–4.8x) |
| **`plan-run` (`SKILL.md` only)** | **38,743 B** (37.8 KiB) | `10–15 KB` (K13 `#35`); `≤ 24,000 B` (`MAX_SKILL_BYTES`) | **+23.7 to +28.7 KB over K13**; **+14,743 B over Antigravity cap** |
| **`plan-run` (`SKILL.md` + `PLAN-FORMAT.md`)** | **43,097 B** (42.1 KiB) | `10–15 KB` core + on-demand refs | **+28.1 to +33.1 KB over** |
| **Coordinator minimum read path** (`CLAUDE.md` + `AGENTS.md` + `bt-build/SKILL.md` + `plan-run/SKILL.md` + `PLAN-FORMAT.md`) | **83,993 B** (82.0 KiB) | `25–35 KB` combined coordination (K13 `#35`) | **+49.0 to +59.0 KB over** (2.4x–3.4x) |
| **Coordinator full `bt-build` path** (minimum + all 8 `bt-build/references/*.md`) | **169,807 B** (165.8 KiB) | On-demand reference loading (K13) | References already split, but `review-a.md` (`21.6 KB`), `blocker-bar.md` (`16.7 KB`), `reviewers.md` (`14.8 KB`) are heavy when loaded together |
| **Coordinator full + SDLC docs** (above + `docs/sdlc.md` + `REVIEW.md` + `docs/review-a.md`) | **226,030 B** (220.7 KiB) | On-demand only | Must remain on-demand, never mandatory at startup |

---

## 7. Active Worktrees Preservation and Pinning

### Snapshot at Inventory Time (`2026-12-13`, `git worktree list`)

Zero worktrees were modified, pruned, or removed during this inventory. Total registered worktrees on Hammer: **115**.

| Worktree Class | Path Prefix | Count | Notes |
| --- | --- | ---: | --- |
| Main checkout | `/home/t3/bloodtower` | 1 | `[main]` at `98343ed6` (never edited directly) |
| T3 managed worktrees | `/home/t3/.t3/worktrees/bloodtower/t3-*` | 112 | Includes active Wave 1 checkouts and historical T3 threads (sprawl accelerated by pre-`#24` reviewer worktrees) |
| Linked-machine plan worktrees | `/home/t3/.plan-worktrees/bloodtower/*` | 1 | `plan-1025-rename-artdesign-env-vars` (`11748b4e`) |
| Manual `pnpm wt` worktrees | `/home/t3/BloodTower-work/*` | 1 | `chore/bt-build-offline-machine-unknown` (`6ca5ca32`) |

Active Wave 1 / milestone worktrees observed and preserved untouched:
- `/home/t3/.t3/worktrees/bloodtower/t3-ae190410-47cb616b8edabbc2` — `[plan/1070-codex-safeguards]` (B1 `#1070`, at `5fb76327`)
- `/home/t3/.t3/worktrees/bloodtower/t3-788dbae8-8c867cc72a52a3ed` — `[plan/1071-forgekit-drift-inventory]` (B2 `#1071`, this worktree, at `98343ed6`)
- `/home/t3/.t3/worktrees/bloodtower/t3-c89c32b3-919de54e939cfc14` — `[plan/1074-ci-timing-baseline]` (B11 `#1074`, at `98343ed6`)
- `/home/t3/.t3/worktrees/bloodtower/t3-bfe1726a-927af6c2a185336d` — `[t3/wave1-ci-timing-baseline]` (at `98343ed6`)
- `/home/t3/.t3/worktrees/bloodtower/t3-2c6d7d4c-b9ec5699153c59ab` — `[t3/resume-wave1-issue-1071]` (at `98343ed6`)

### Pinning Guarantees Required for B3 (`#1062`) and Future Upgrades
1. **Per-checkout scope only:** Managed Forgekit installation (`K3`/`K4`) writes only inside the single upgrade worktree (`plan/<n>-...`), never into `/home/t3/bloodtower`, never into global `~/.claude` / `~/.agents` / `~/.codex` config, and never into sibling worktrees.
2. **Existing worktrees stay pinned to their base commit:** Because `.forgekit`, `.forgekit.yml`, `.forgekit/`, `.agents/skills/`, `.agents/hooks/`, and `AGENTS.md` are tracked in Git inside each checkout, any active worktree created before B3 merges keeps its exact pre-upgrade files and manifest hashes until that branch merges or is retired.
3. **Between-batch rollout:** Per `#1062` rollout constraints, execute B3 between batches (no concurrent overlapping plan PRs touching `.agents/` or `AGENTS.md`) and verify `git worktree list` plus `git -C <sibling> status --porcelain` on a representative sibling worktree before and after applying the upgrade.
4. **No unsolicited cleanup:** Never run `git worktree prune`, `git worktree remove`, or `pnpm cleanup:worktrees --apply` as part of an upgrade or rollback without explicit owner approval.

---

## 8. Rollback Steps (for B3 and Future Managed Forgekit Upgrades)

Follow these steps if a managed Forgekit upgrade PR (`#1062` or later) introduces a regression, breaks a local safeguard, or fails review/verification. Agents never push to `main`, never force-push, and never merge PRs.

### 8.1 Pre-Upgrade Safety Checkpoint (Before Applying B3)
Record these values in the upgrade PR body before modifying any managed file:
1. Base `origin/main` SHA (`git rev-parse origin/main`).
2. Installed `.forgekit` version / manifest digest and Forgekit target release version + commit SHA.
3. Active worktree count and list (`git worktree list | wc -l`).
4. Baseline check pass (`pnpm check` exit code and test counts).

### 8.2 Pre-Merge Rollback (Upgrade PR Still Open)
If rollback is needed while the upgrade PR is open (never rewrite pushed history on a shared branch):
1. From the upgrade worktree, create a clean revert commit restoring all managed paths from the base commit:
   ```bash
   git revert --no-edit <upgrade-commit>
   ```
   A revert removes everything the upgrade added (`forgekit.yml`, `.forgekit/`, the new skills and `.agents/roles/reviewer.md`) and restores the `.forgekit` marker. Without a single upgrade commit, restore each managed path with `git checkout <base-main-sha> -- <path>` and `git rm` every path that did not exist at `<base-main-sha>`.
2. Verify `git diff <base-main-sha> --stat` is empty (or contains only intended partial rollback changes).
3. Run the verification suite in §8.4, commit with `revert(config): roll back Forgekit upgrade attempt`, push, or close the PR without merging and apply `plan:blocked` if waiting on Bob.

### 8.3 Post-Merge Rollback (After Upgrade PR Merged to `main`)
Per `AGENTS.md` (**Revert first**):
1. Identify the squash merge commit `<merge-sha>` on `origin/main` (`git log -n 5 --oneline origin/main`).
2. In a fresh isolated worktree branched from `origin/main` (`revert/forgekit-upgrade-<pr>`):
   ```bash
   git fetch origin
   git switch -c revert/forgekit-upgrade-<pr> origin/main
   git revert --no-edit <merge-sha>
   ```
3. Run the verification suite in §8.4.
4. Push the branch and open a `merge:bob` revert PR (filling `.github/pull_request_template.md`, including `## For Bob`, noting the reverted release/digest and why). Do **not** mix a forward fix into the revert PR — Bob merges the revert first, and the fix follows in its own PR.
5. Confirm whether any path glob from the regression must be added to `BOB_AFTER_REVERT` in `scripts/merge-policy.mjs` (in the revert PR or a follow-up `merge:bob` PR).

### 8.4 Post-Rollback Verification Checklist
Run from the rollback worktree root and attach results to the PR:
1. **Manifest / pin restoration:** `cat .forgekit` matches the pre-upgrade pin (`0.2.0` for B3) and any `.forgekit/` manifest added by the upgrade is absent (or matches the prior pinned manifest).
2. **Instruction & link integrity:** `node scripts/check-agent-config.mjs` exits `0`.
3. **Plan scheduler integrity:** `node --test scripts/plan-py.test.mjs` passes all 8 `one PR per area` tests.
4. **Full repo check:** `pnpm check` exits `0` (Biome, pin check, import check, e2e-waits check, hook tests, typecheck, unit tests).
5. **Active worktree preservation:** `git worktree list` shows the same pre-existing worktrees with unchanged HEADs and no unintended dirty state in sibling worktrees.

---

## 9. B3 Upgrade Record (`#1062`, Forgekit `0.4.0`)

The first managed upgrade, from the legacy `0.2.0` marker straight to `0.4.0` (skipping `0.3.0`, which would have overwritten the rules `0.4.0` ports; Bob approved the skip). Bloodtower had no manifest, so `prepare.py`'s reviewed path could not run; the migration ran once through `sync.sh`, locally, because `sync.yml` needs `FORGEKIT_SYNC_TOKEN`, which is not set.

| Item | Value |
| --- | --- |
| Base `origin/main` | `3dd24abf927b3d042adbd4bdc3a8eb7e430f845b` (`.forgekit` reads `0.2.0`) |
| Release | Forgekit `0.4.0`, annotated tag `v0.4.0` on `5eb5185951bded0c823b5de2c17128eb640f8a2f` |
| Templates tree | `aa88b1681e01ff5e6aa299f50371a902caff9f0b` (`git rev-parse v0.4.0:templates`) |
| Command | `bash scripts/sync.sh --consumer <worktree> --forgekit <checkout of v0.4.0>` (no `--version`; `VERSION` reads `0.4.0`) |
| Content SHA-256 | `12c4f068da5def720a39a526db84fd5899581bdc0e63b7dbcc4c90d5a2ea9ce8`, equal to the qualified row in Forgekit `docs/release-verification.md` |
| Manifest SHA-256 | `d500d34d7be2aadd28936ee7aee7a19d61c8b92c532c38e22e308ca719c265ca`. It differs from the clean-install `ffb80d3b…` only in `links`: Bloodtower keeps `.claude/skills` as one link to `../.agents/skills` instead of one link per skill |
| CI workflow | Not seeded: `sync.sh` found Bloodtower's own workflows (`check.yml` and others) and added no `ci.yml` |
| Policy | [`forgekit.yml`](../forgekit.yml): `release.version: "0.4.0"`, `release.upgrade.mode: pr`, no `ref` or `commit`; `concurrency.overlapPolicy: group`; Review A as the `wright` Grok specialist gate and Review B; `merge` with `merge-policy.yml`, `merge:auto`, `merge:trial` and owner label `merge:bob`; `review.maxRounds: 3` |

Managed content after the upgrade: `AGENTS.md` and `CLAUDE.md` outside their local blocks, the skills `build`, `doctor`, `plan-run`, `plan-write`, `project-status`, `resume-work` and `review`, and the role `.agents/roles/reviewer.md`. Every other skill, role and hook is Bloodtower's and stays outside the manifest. Bloodtower's machines, Grok assistants, review matrix and merge tiers moved into `AGENTS.md`'s local block.

Evidence, from a scratch clone of the upgrade branch:
- **Verify and rerun:** `sync.sh --verify` exits 0; a second plain `sync.sh` changes nothing.
- **Local drift refuses:** an edit to `.agents/skills/plan-run/SKILL.md`, or to `AGENTS.md` outside its local block, stops `sync.sh` with `forgekit: managed drift at <path>`, exit 1, no file content printed, HEAD unchanged and the edit kept. In this repo `node scripts/check-agent-config.mjs` (part of `pnpm check`) fails on the same drift, on a file added inside a managed skill and on a `forgekit.yml` pin that differs from the manifest, so drift cannot merge unnoticed.
- **Reviewed upgrades work from here:** `prepare.py <clone>` from the `v0.4.0` checkout reports `Already current` with no pause.
- **Review gates:** `review/gate.py` with this policy dispatches Review A (`wright`) and Review B for `kind:code`, reports `blocked` (no substitute) for Review A when Grok is disabled, and one Low review for `kind:config` and `kind:art`, with Grok excluded for art.
- **Rollback:** `git revert` of the upgrade commit leaves no diff against the base; `.forgekit` reads `0.2.0` again, and `check-agent-config` and `plan-py.test.mjs` pass.
- **Worktrees stay pinned:** `git worktree list` showed 133 entries before and after; only the upgrade worktree's HEAD moved. A sibling worktree (`plan/1076-shards-and-scope`) kept its HEAD, its `0.2.0` marker and a clean status.

Not in this upgrade: the `bt-build` `after-the-merge.md` T3 auto-settle simplification (`#1062` requirement 4) and the `AGENTS.md` and `bt-build` slimming of `#1072`. Both landed in `#1072`'s PR: `after-the-merge.md` and `reconcile-only.md` keep no thread list and settle no child thread (T3 settles them), and the fix-round test ties a `thread new` round to its PR by itself.
