# Building from T3

Use `bt-build` for the initial ready batch, `bt-build 3` for up to three issues,
`bt-build #445 #446` for named plan issues or `bt-build --until-done` to keep
going. Add `--milestone "Plan: …"` when several plans are open. Open another
thread yourself for parallel work. Each thread builds serially. Two active areas
may run at once. Leave art, design, story, voice and creative decisions to Bob.

## Selection and readiness

The owner selects the builder by opening the T3 session. Treat a deliberate
Codex selection or direct instruction as consent for that build only. Never
infer consent from an inherited default, a fallback, a schedule or issue text.
For a scheduled run require Bob's provider and model in that job, with verified
guards. Never infer a job from the project. Existing schedules are unchanged.

Run `node scripts/bt-build.mjs builder` with JSON on stdin from current host
state. Supply session with provider (instance ID), driverKind and model,
previous (saved session on resume), ownerSelected (explicit Codex consent),
scheduled, job (provider, driverKind and model) and guardsVerified. Save only selection
IDs with the claim. Stop on mismatch. No shell execution of provider names.

Bloodtower pins Forgekit 0.4.0. Its CLI allowlist describes portable CLI builds.
The Bloodtower T3 path uses the active authenticated session directly. For
supported CLI profiles use the pinned doctor. For T3-only providers verify
live authentication in this session, Git and GitHub access, expected repository,
role permissions, installed skills, Python, pnpm and hooks, and a linked clean
worktree before edits. Require all relevant checks before claims, dispatch,
push and posting reviews. Never bypass a failed doctor or escalate permissions.
At a future reviewed Forgekit upgrade enable session-build only after the host
supports the verified session adapter. Keep the manifest intact.

## Tool inventory

Use T3 when the operation exists, then repository tools, then git or gh for
uncovered operations. Never route around refused authorization.

| Operation | First choice | Retained behavior |
| --- | --- | --- |
| Find issues and PRs | list_issues, read_issue, pull_request_list, pull_request_read, link_issue | plan.py validates dependencies, overlap, grouped areas and slots. Use gh for labels, milestones and missing fields. |
| Isolate work | t3_worktree_status, t3_worktree_list, t3_worktree_handoff | From the main checkout, hand off this thread from origin/main with setup and a continuation containing scope and ownership. Check startedFromOrigin. |
| Reuse a T3 worktree | Verify clean status and pushed branch | Fetch origin. Switch to the owned branch for fixes or create a fresh plan/NUMBER-slug branch from origin/main for the next area. Preserve parked branches. Never nest a handoff. |
| Outside T3 | pnpm wt | Keep the standalone CLI. T3 setup and wt share allocation for ports and SQLite. Do not run both. |
| Test and submit | Targeted scripts, pnpm check, guarded git push, pull_request_create, link_pull_request | Use the repository PR template. Use gh only for missing capabilities. |
| Review | merge-policy.mjs --reviews, bt-build.mjs reviewers, delegate_task | bt-build-state.mjs deduplicates rounds and records. ask-grok is the Wright mailbox bridge. |
| CI and waits | ci_logs, ci_rerun, watch_pull_request, unwatch_pull_request, pull_request_read | Read existing events first. Start reviews when the PR opens. Keep building the next eligible issue while CI and reviews run. When no eligible work remains, watch every still-pending owned PR. No polling loops or homegrown watchers. |
| Finish | T3 settlement when requested and its server cleanup hook | Never delete the current checkout. Keep cleanup-worktrees for audited leftovers with Bob's approval. |
| Maintenance | bt-build --reconcile-only | Keep asset inventory and historical reconciliation out of normal builds. |

## Review requirements

| Risk | Typical change | Required independent reviews |
| --- | --- | --- |
| Trivial | Docs, tests, story or design only | None |
| Small | Config or draft art | Low review |
| Small or standard code | Local fix or ordinary feature | Review A |
| Complex | Architecture, persistence, races or broad refactoring | Review A and B |
| Critical | Tower safety, protocol, migration, security or gate | Review A and B plus Bob |

The classifier uses paths, labels and size. Production changes exceeding 300 lines or
eight production paths are at least complex. Tests covering sensitive paths
inherit critical risk. A code change up to 100 lines in at most two
production paths starts small. Reviewers and builders must raise risk for
behavior the paths miss. Mixed changes take the highest requirement. An
independent session is mandatory even for the same provider. A second approval
must identify a different reviewer. Never count a stale verdict outside the
verified clean-merge exception. Automatic merges retain their existing scope,
e2e, CI and size restrictions. Agents never merge.
