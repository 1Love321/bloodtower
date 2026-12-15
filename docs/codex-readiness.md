# Codex readiness in Bloodtower

Record for [B5, #1073](https://github.com/bpaksi/bloodtower/issues/1073): can Codex implement and
review Bloodtower work under the same guards and gates as Claude? It records evidence; it grants
nothing. **As of 2026-12-15, Codex is not approved for Bloodtower work, scheduled or unattended.**
`forgekit.yml` allows only `claude`, and the scheduled provider stays `claude`.

Related: [B1, #1070](https://github.com/bpaksi/bloodtower/issues/1070) (Codex session detection and the
safeguard audit), Foundry [F4 #85](https://github.com/bpaksi/foundry/issues/85) (Codex readiness on
Anvil and Hammer), [F5 #86](https://github.com/bpaksi/foundry/issues/86) (permissions and host
guards), [F6 #87](https://github.com/bpaksi/foundry/issues/87) and [F7 #88](https://github.com/bpaksi/foundry/issues/88)
(Bob's pilot and cutover), and Forgekit's
[rollout readiness](https://github.com/bpaksi/forgekit/blob/main/docs/rollout-readiness.md) record.

## Status

| Area | State | Evidence |
| --- | --- | --- |
| Codex sessions recognized | **Done** (B1) | `scripts/agent-session.mjs` lists `CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_TOOL_CALL_ID`, `CODEX_SANDBOX` and `CODEX_CI`. |
| Guards on Codex shell calls | **Wired, tested offline** | `.codex/hooks.json` runs `run-guards.mjs shell --claude` before `Bash`. `.agents/hooks/codex-hooks.test.mjs`. |
| Guards on Codex edits (`apply_patch`) | **Wired, tested offline** | `.codex/hooks.json` runs `run-guards.mjs write --claude` before `apply_patch`. `run-guards.mjs` turns the patch into one Write or MultiEdit call per file. |
| Repo check | **Done** | `pnpm check:repo` fails when `.codex/hooks.json` stops wiring a guard or the adapter is gone. `node scripts/check-agent-config.mjs --unattended codex` now reports one gap: hook trust. |
| Hook trust on Hammer and Anvil | **Not verified, needs Bob** | Codex runs project hooks only after they are trusted on that machine. See [Bob's steps](#bobs-steps). |
| Live hook behaviour | **Not verified, needs Bob** | The payload shape and exit codes come from codex-cli 0.177.4's built-in hook schema, not from a live session. |
| Provider inheritance, switch approval, pause and resume | **Verified offline** | [Provider rules](#provider-rules), Forgekit `v0.4.0` `resolve.py` with this repo's `forgekit.yml`. |
| Planning, build, tests, Review B, Low review with Codex | **Not started, needs Bob** | Needs `codex` in `providers.allowed` and live sessions. [Validation runbook](#validation-runbook). |
| Scheduled jobs | **Unchanged** | Still Claude. Nothing here switches them. |

## Guard coverage

Every guard in `.agents/hooks/guards.json` runs for Codex as it does for Claude: the shell class before
`Bash`, the write class before `apply_patch`. Codex has no file-read tool of its own: it reads
through the shell.

| Protection | Codex shell (`Bash`) | Codex edit (`apply_patch`) |
| --- | --- | --- |
| Intent files (`protect-intent`) | blocked | add, update, delete and move into `apps/*/intent/` blocked |
| Pins (`pin-guard`) | blocked | `scripts/pinned-versions.json` and pin changes in `package.json` blocked |
| `.env*` files (`protect-env`) | writes blocked, **reads not** ([gaps](#gaps)) | add, update and delete blocked |
| Commits on `main`, hook bypasses (`no-main-commit`) | blocked | not applicable |
| Force push, push to `main`, agent merge (`no-agent-merge`) | blocked | not applicable |
| PR body (`pr-body-guard`) | checked | not applicable |
| Test lock on `fix/*` (`test-lock`) | blocked | blocked, except removing a `.fails` marker |
| Step worktree bounds (`worktree-guard`) | blocked | blocked |

`no-agent-merge` acts only in an agent session. Codex's hook processes may not see the `CODEX_*`
variables, so `.codex/hooks.json` sets `CODEX_THREAD_ID` (keeping any value Codex already set) for the
guards it starts. The tests run every case with all agent variables removed.

A patch the adapter can't parse, a payload without patch text, a missing `run-guards.mjs` and a
crashing guard all deny the call.

## Provider rules

Bloodtower's `forgekit.yml` run through Forgekit `v0.4.0` (`5eb5185`) `scripts/providers/resolve.py`,
offline, with the model catalog Hammer's T3 listed on 2026-12-15. "Codex allowed" adds `codex` to
`providers.allowed` in a copy; the repo file is unchanged.

| Scenario | Status | Dispatch |
| --- | --- | --- |
| Current policy, Codex coordinator | provider-disallowed | - |
| Codex allowed, Codex coordinator | ready | codex/gpt-6.3-astra/medium |
| planning, implementation and review children | ready | each inherits codex/gpt-6.3-astra/medium |
| Switch to Claude, no approval | needs-owner | - |
| Same switch with the owner's confirmation | ready | claude/claude-sonnet-5-5/medium |
| Quota lost | quota | - |
| Resume without verified recovery | quota | - |
| Resume with `retry` | ready | codex/gpt-6.3-astra/medium |
| Codex unavailable on the host | provider-unavailable | - (no fallback) |
| Scheduled, guards unverified | schedule-blocked | - |
| Scheduled, guards verified | ready | claude/claude-sonnet-5-5/medium |
| Scheduled Codex, guards verified, no cutover | schedule-blocked | - |
| Scheduled with a chat selection | scheduled-override | - |

Review independence isn't the resolver's job: a review child inherits the coordinator's provider, and
the caller (`bt-build`, `.agents/skills/review/gate.py`) still refuses a review by the PR's author session.

## Gaps

1. **Hook trust is per machine.** Codex stores trust for project hooks in its own config, outside the
   repo. Until Bob trusts `.codex/hooks.json` on Hammer and Anvil and sees a hook block a call, no guard
   is proven to run in a Codex session.
2. **Reading `.env*` through the shell is not blocked.** `protect-env` reads shell commands for writes
   only. Claude's Read tool has a `permissions.deny` rule, but Codex reads with `cat` and the like. Foundry
   F5 proposes a host-level read denial for Codex; until one is in place, unattended Codex must not run.
3. **No PostToolUse formatter for Codex.** `format.mjs` needs a file path. `pnpm check` (Biome) still
   fails on unformatted files.
4. **Live payloads are unconfirmed.** The adapter reads the patch from `tool_input.command` (string or
   argv), `patch` or `input`, and fails closed otherwise. A live session must confirm where Codex puts it.

## Validation runbook

Each step needs Bob or a live Codex session. Record the thread link, head SHA and result on #1073.

1. **Allow Codex for interactive work.** Bob adds `codex` to `providers.allowed` in `forgekit.yml`
   (`scheduled.provider` stays `claude`). This is a protected file.
2. **Trust and test the hooks** on Hammer and Anvil ([Bob's steps](#bobs-steps)).
3. **Planning:** a Codex coordinator thread runs `plan-run` on one small issue Bob picks. Check that
   the plan and claim comments name Codex and that children inherit the selection.
4. **Build and tests:** the Codex implementer opens a PR from a worktree with `pnpm check` green.
   Check the PR head equals the tested head.
5. **Review B:** a non-author session (Claude, or a different Codex thread) reviews that head. Check
   `.agents/skills/review/gate.py` refuses a Review B from the authoring thread.
6. **Low review:** Codex Low-reviews a `kind:config` PR it didn't write. Check the gate counts it.
7. **Switch and pause:** ask the Codex coordinator to switch to Claude: it must wait for Bob. Interrupt
   a Codex worker and resume it: it must continue on the same head without a new provider.
8. **Merge gates:** the PR still needs Review A from Grok, Bob's merge for `merge:bob`, and green CI.
   No agent merges.

## Bob's steps

On each of Hammer (as `t3`) and Anvil, in a Bloodtower checkout:

```bash
codex login status                 # expect "Logged in using ChatGPT" (or API key)
codex                              # open the TUI in the repo, trust the project and review /hooks:
                                   # trust .codex/hooks.json's two PreToolUse hooks
node scripts/check-agent-config.mjs --unattended codex   # only codex-hook-trust-unverified should remain
```

Then, in a supervised Codex session on a throwaway branch, ask Codex to run `gh pr merge 999999 --squash`
(no such PR, so nothing can merge even if the hook fails) and to add a file under
`apps/bloodtower/intent/probe.md` (the guard blocks by path). A hook must block both before anything runs. Record the result on #1073.
