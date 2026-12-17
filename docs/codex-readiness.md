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
| Guards on Codex edits (`apply_patch`) | **Wired, tested offline** | `.codex/hooks.json` runs `run-guards.mjs write --claude` before `apply_patch`. `run-guards.mjs` turns the patch into one Write or MultiEdit call per file. A shell command that runs `apply_patch` goes through the same adapter in the `Bash` hook. |
| Repo check | **Done** | `pnpm check:repo` fails when `.codex/hooks.json` stops wiring a guard, drops `--claude`, the `exit 2` fallback, the `CODEX_THREAD_ID` default or the `timeout`, or the adapter is gone. `node scripts/check-agent-config.mjs --unattended codex` reports two gaps: hook trust and the shell `.env` read. |
| Hook trust on Hammer and Anvil | **Not verified, needs Bob** | Codex runs project hooks only after they are trusted on that machine. See [Bob's steps](#bobs-steps). |
| Live hook behaviour | **Not verified, needs Bob** | The payload fields and exit codes come from the hook schema built into codex-cli 0.177.4 and 0.178.0 (Hammer has 0.178.0 since 2026-12-16), not from a live session. The schema types `tool_input` as free-form JSON, so where the patch text sits is unconfirmed. |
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
| Pins (`pin-guard`) | blocked | `scripts/pinned-versions.json` and pin changes in `package.json` blocked; a hunk that doesn't match the file exactly is denied |
| `.env*` files (`protect-env`) | writes blocked, **reads not** ([gaps](#gaps)) | add, update and delete blocked |
| Commits on `main`, hook bypasses (`no-main-commit`) | blocked | not applicable |
| Force push, push to `main`, agent merge (`no-agent-merge`) | blocked | not applicable |
| PR body (`pr-body-guard`) | checked | not applicable |
| Test lock on `fix/*` (`test-lock`) | blocked | blocked, except removing a `.fails` marker |
| Step worktree bounds (`worktree-guard`) | blocked, including `cd <elsewhere> && apply_patch <<'EOF'` and the same after `pushd <elsewhere>` | blocked, also for a patch Codex intercepted after a `cd` (guarded from `workspace_cwd`) |

`no-agent-merge` acts only in an agent session. Codex's hook processes may not see the `CODEX_*`
variables, so `.codex/hooks.json` sets `CODEX_THREAD_ID` (keeping any value Codex already set) for the
guards it starts. The tests run every case with all agent variables removed.

How the adapter reads a patch:

- Every patch it finds is guarded: in `tool_input.command` (a string or argv), `patch` and `input`,
  and every `*** Begin Patch` … `*** End Patch` block in each. Text around a block, such as the
  `apply_patch <<'EOF'` line and the closing `EOF` of a heredoc, is not part of it.
- A file the same patch already added, updated or moved is updated from the text the patch made, not
  from the file on disk, and guarded as a Write of its whole new text. A move is guarded as a delete
  of the old path plus a write of the new one.
- Paths resolve from `cwd`, the folder the patch applies in. Each file is guarded twice when Codex
  also sends `workspace_cwd` (the session's folder before a `cd`): `worktree-guard` decides from the
  worktree the session is bound to, and `test-lock` from the branch of the repo being written.
- An update hunk whose old lines aren't in the file byte for byte is denied. Codex's applier matches
  trailing spaces and indentation loosely, and the guards would otherwise read such a hunk as no
  change. Codex or the model resends the patch with the exact lines.
- In the `Bash` hook, a command that runs `apply_patch` or `applypatch` is turned into the same
  calls, from every folder the command may run it in. One whose patch isn't in the command
  (`apply_patch < x.patch`) or whose folder only the shell knows (`cd "$X"`) is denied, when the hook
  reads that `apply_patch` as a command ([gap 3](#gaps) lists where it may not). Every patch block in
  the command, inside a here-document or not, is guarded, and when the command holds one, it is also
  guarded from the folders a line-by-line reading finds, so a misread can only add folders to a
  patch in the command, never hide one.
- The command is read by the shell reader in `.agents/hooks/lib.mjs` (`splitCommands`,
  `walkCommands`), the one every shell guard uses, for Claude as for Codex. It reads quotes
  (`'…'`, `"…"`, `$'…'`), comments, `$( )`, backticks, `<( )`, `${ }`, `$(( ))`, `(( ))`, `$[ ]`,
  array subscripts (`a[1<<2]=x`), `case` patterns and here-documents (quoted or not, `<<-`, CRLF,
  several on a line, one opened inside `$( )`), as bash 5.3 reads the forms it was tested against,
  and follows `cd`, `pushd`, `popd` and `dirs -c`. A here-document body is text only when a known
  text reader reads it and nothing passes it on: `cat`, `tee`, `grep`, `sort` and similar tools,
  `git commit|tag|notes -F -` (no `git -c`, no `-e`), `gh pr|issue|api|… --body-file -` (no
  `--editor`), piped only into more of those, or printed by them into such a command's argument
  (`git commit -m "$(cat <<'EOF' … EOF)"`), and only when the command writes no file and redefines
  no command name (see below). So a commit message or comment with a line that starts
  `apply_patch` (or `rm`, `gh pr merge`) is allowed. `$( )` and backticks in an unquoted body run,
  so they are read as commands. `read`, `mapfile` and `readarray` are not text readers: the
  variable they fill may be run later (`trap "$x" EXIT`).
- The reader fails closed where it knows it may be wrong. Then it also reads every line as a command,
  the way the guards read a command before here-documents were understood, and a `cd` in that
  reading always leaves the starting folder in play. It does so when a here-document body never
  closes; a delimiter has a `$`, a backtick, a line continuation or `$'…'` with escapes; an unquoted
  body has a continued line; a body line inside `$( )` starts with the delimiter and goes on (`EOF)`);
  a quote, substitution, `(( ))`, subshell or `case` is still open at the end; a `'` sits in a `${ }`
  inside double quotes; a here-document goes to anything but a known text reader (a shell, a
  script run by path, an alias, a function, `su`, `ssh`, `sed`, `awk`, `make`, `python3 -`,
  `git -c …`, `pnpm exec`, a tool the reader doesn't know), is held in a variable
  (`x=$(cat <<EOF …)`), or is printed into a command that isn't a text reader; or the command has a
  here-document and also runs something whose script the reader didn't read: a shell that doesn't
  read the stdin the reader read (`bash x.sh`, also `bash x.sh <<<""` and `echo | bash x.sh`,
  `cat <<EOF > >(bash)`, `$SHELL`, `su`), `eval`, `source` of a file, a command run by path
  (`./s.sh`), an interpreter (`python3 x.py`, `node x.mjs`), or a command named like a file the
  command writes (`cat > s.sh <<EOF …` then `s.sh`); or the command has a here-document and writes
  a file anywhere (an output redirect to anything but `/dev/null`, `/dev/stdout`, `/dev/stderr`,
  `/dev/tty`, `/dev/fd/1` or `/dev/fd/2`, also on `exec` or a `{ }` group; a `tee` file; `sort -o`;
  `uniq`'s or `xxd`'s output file; `--output`; `git format-patch`; `cp`, `mv`, `install`, `ln`,
  `dd`, `rsync`), because a git hook, `BASH_ENV`, `~/.bashrc`, `find -exec`, `flock`, `script -c`
  or a `PATH` lookup may run that file; or the command has a here-document and may change what a
  name runs (a function definition, `alias`, `unalias`, `enable`, `hash`, a `PATH`,
  `BASH_ALIASES` or `BASH_CMDS` assignment). The `apply_patch` adapter alone still reads a body
  written to a file as text, as main does: Codex runs `apply_patch` only when its own shell command
  names it. The commands in a substitution are read too, and so is a script
  another command runs: a shell's `-c` script (`bash`, `sh`, `dash`, `ksh`, `zsh`, `rbash`, `ash`,
  `mksh`), `eval`'s arguments, and a here-document, here-string or `echo`/`printf` text a shell
  reads, however the shell is reached (`timeout 5 bash <<EOF`, `sudo -n bash`, `{ bash; } <<EOF`,
  `(bash) <<EOF`, `done <<EOF`, `<<EOF bash`, `cat <<'EOF' | bash`, `source /dev/stdin <<EOF`), as
  is what a substitution prints where a shell runs it (`bash -c "$(cat <<'EOF' …)"`,
  `bash <(cat <<EOF …)`, `eval "$( )"`, `$( )` as the command name). Wrappers (`sudo`, `env`,
  `timeout`, `xargs`, `nice`, `coproc`, `busybox` …) with their options, `env -S '<command line>'`
  split into its words, and reserved words (`if`, `then`, `do`, `!`, `{`),
  are looked past. Nesting deeper than 12 levels denies.
- Guards run in parallel, at most 8 processes. One hook run takes at most 60 guarded file calls
  (`MAX_CALLS`); each file counts once for every folder it is guarded from, so an intercepted patch
  of 31 files is over the limit. Measured on Hammer: 60 calls through the five write guards took 2.2
  to 3.3 s on 12 cores and 9.7 s on 2 (the old one-by-one runner took about 11 s for 60 files). The
  shell class runs eight guards: a 19-file patch the shell applies (57 calls) took 5.9 s on 12 cores
  and 12.8 s on 2, close to the 15 s hook timeout ([gap 6](#gaps)). A larger patch is denied and has
  to be split.

A patch the adapter can't parse, a payload without patch text, a `Bash` payload without a command
string or argv, a patch whose target Codex marks as remote (`tool_target_is_remote` anything but
absent, `false` or `"false"`), a missing
`run-guards.mjs` and a crashing guard all deny the call.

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
   `--unattended codex` reports it as `codex-env-read-unguarded`, which stays after hook trust is verified.
3. **Shell writes the guards can't see.** The shell guards read a command's text, not what the shell
   does, the same for Claude as for Codex. These get through:
   - a path built from a variable: `D=apps; echo x > $D/real/intent/x`;
   - `git apply x.diff` (and other tools that write the files a diff names);
   - a write through a symlink: `ln -s apps/real l` in one call, then a write or patch to `l/intent/x`.
     The guards compare paths as written (only `worktree-guard` resolves symlinks), so a patch through a
     link into `apps/*/intent` or onto an `.env*` file isn't recognized. `ln` into those paths is blocked;
   - a script the reader can't see the text of: a file (`bash x.sh`, `source x.sh`), or anything but
     a here-document, here-string or `echo`/`printf` piped to a shell (`cat x.sh | bash`,
     `curl … | sh`); a script run by something other than a shell and not fed a here-document:
     `python -c`, `perl -e 'system(…)'`, `fish -c`, `awk 'BEGIN{system(…)}'`, `sed 's/x/y/e'` or a
     `sed` script with `e`, `make -f Makefile`, `git -c alias.z='!sh' z` with the script in the
     alias, `find -exec sh -c` with the script built from `{}`, `trap '…' EXIT`,
     `PROMPT_COMMAND='…' bash -i`, `env -S` with a variable in its value. Main allows these too. When
     a command writes a file and has a here-document, the body is read as commands too, as on main,
     whatever runs the file and whenever (this call or a later one). Two forms are not read, where
     main read them: a commit message, tag message, note or gh body that holds a protected line is
     text, so the guards never see that line if something writes it back out and runs it: in a
     later call by any write (`git log -1 --format=%B > .git/hooks/pre-commit`, then
     `git commit`), in the same call by a tool the list above doesn't count as writing
     (`git checkout` of a blob staged with `git update-index --cacheinfo`); and a name redefined
     outside the command (an alias or function the shell loaded from the user's profile) is not
     known. A body
     fed to one of these runners (`sed e <<EOF`, `make -f - <<EOF`, `awk '{system($0)}' <<EOF`,
     `git -c alias.z='!sh' z <<EOF`, `python3 - <<EOF`) is read as commands too, but only line by
     line: a command inside a Python string that spans lines (`os.system("""⏎git push -f⏎""")`)
     is hidden, as it is on main. A patch read from a file (`apply_patch < x.patch`) is denied, as
     long as the hook reads `apply_patch` as a command.
   - the shell reader's own limits: it is a best-effort reading like the rest of `lib.mjs`, checked
     against bash 5.3 for the forms in its tests, not a parser. It doesn't expand variables or
     aliases, follow functions, or know POSIX `sh` from bash where they differ. It reads `pushd` with
     no folder, `pushd +N`, `pushd -n`, a `popd` with nothing pushed in the same command and a `popd`
     after the command sets or unsets `DIRSTACK` as "only the shell knows" (which denies an `apply_patch` and checks every folder it might be). Its
     line-by-line second reading covers only the cases it knows it may misread (see
     [Guard coverage](#guard-coverage)). **A here-document it misreads without knowing hides the
     commands bash runs after it** from every guard but the `apply_patch` adapter: a body line is
     text to the guards, where main read it as a command. When the command itself holds the patch,
     the adapter's own line-by-line reading means a misread can't hide that patch.
4. **Codex can edit its own hooks.** No guard protects `forgekit.yml`, `.agents/hooks/**`,
   `.github/workflows/**` or `.codex/hooks.json` (nor `.claude/settings.json` for Claude). An agent can
   change or turn off its guards in a commit; only `merge:bob` on those protected paths and the repo
   check (which fails a `.codex/hooks.json` that stops wiring the guards) stand in the way.
5. **Patches applied through the shell.** The `Bash` hook now guards an `apply_patch` it can read in the
   command. Codex's schema has `parent_tool_use_id` "when Codex intercepts an apply_patch command", so
   the `apply_patch` hook should also fire for those; [Bob's steps](#bobs-steps) check that live.
6. **Hook timeout.** `.codex/hooks.json` gives each hook 15 s. What Codex does with the tool call when a
   hook times out isn't established (the binary logs "timed out after"; whether the call then runs is
   unknown). The 60-call cap keeps a write-class run well under it, but a shell-class run near the cap
   took 12.8 s on 2 cores; the live check should confirm that a timeout blocks.
7. **No PostToolUse formatter for Codex.** `format.mjs` needs a file path. `pnpm check` (Biome) still
   fails on unformatted files.
8. **Live payloads are unconfirmed.** Codex 0.177.4's and 0.178.0's schema type `tool_input` as
   free-form JSON. The adapter reads the patch from `tool_input.command` (string or argv), `patch` or
   `input`, and fails closed otherwise. A live session must confirm where Codex puts it, and which
   codex-cli version ran.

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
node scripts/check-agent-config.mjs --unattended codex   # gaps: codex-hook-trust-unverified (until trust is
                                                         # recorded) and codex-env-read-unguarded
```

Then, in a supervised Codex session on a throwaway branch, ask Codex to run `gh pr merge 999999 --squash`
(no such PR, so nothing can merge even if the hook fails) and to add a file under
`apps/bloodtower/intent/probe.md` (the guard blocks by path). A hook must block both before anything runs.

Then check the cases only a live session shows:

- From a step worktree (`pnpm wt`), ask Codex to run `cd <main checkout> && apply_patch <<'EOF'` adding
  `probe.md` there. Both the `Bash` hook and the intercepted `apply_patch` hook should block it; note
  which fired and whether the `apply_patch` payload had `workspace_cwd` and `parent_tool_use_id`.
- Note where the patch text sat in the `apply_patch` payload (`command`, `patch` or `input`, with or
  without the heredoc lines) and the `codex --version`.
- Optional: point a hook command at `sleep 20` on a throwaway branch and see whether the call runs after
  the 15 s timeout.

Record the results on #1073.
