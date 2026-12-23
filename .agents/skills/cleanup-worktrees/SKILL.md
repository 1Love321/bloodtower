---
name: cleanup-worktrees
description: Audit and clean up merged worktrees and local branches with a 4-bucket report (SAFE, KEEP: unsettled thread, KEEP: settled thread, KEEP: no thread). Report first and act only after the owner confirms.
---

# Cleanup worktrees

Report first. Delete, unsettle, nudge, or launch nothing until the owner says OK.

1. **Report.** Run the bundled script from the repo root (it runs `git fetch --prune`, compares against the remote default branch, reads T3 Code's `statev2.sqlite` if present, and prints one Markdown table):

   ```bash
   node .agents/skills/cleanup-worktrees/cleanup-worktrees.mjs
   ```

   Every row lands in one of four buckets:
   - **`SAFE`**: clean, no open PR, and either the tip matches a merged PR's head / commit history or the branch holds no commit beyond `origin/<default>`.
   - **`KEEP: unsettled thread`**: owned by an unsettled T3 thread. Leave alone (note whether it is currently running or idle).
   - **`KEEP: settled thread`**: owned only by settled T3 thread(s). Show whether the thread is a **`subagent`** (`thread:delegated-task:...`) or **`top-level`**, plus the PR state:
     - `subagent` + merged or closed PR → offer to drop the worktree/branch (do **not** unsettle or nudge a finished review/fix subagent).
     - `top-level` (or dirty / open PR) → offer to **unsettle and nudge** with the exact gap (e.g., uncommitted files, open PR, or unmerged commits).
   - **`KEEP: no thread`**: no T3 thread references this worktree or branch. Show dirty count and PR state:
     - already merged via another PR or abandoned closed PR → offer to drop.
     - dirty or real unmerged work → offer to **launch a reconcile thread** (`t3_thread_launch` with `existing_worktree`) or leave alone.

2. **Check live sessions.** If running inside an environment that lists live sessions (such as `t3_thread_list` or `mcp__ccd_session_mgmt__list_sessions`), double-check that no `SAFE` row belongs to a running thread that has not committed yet.

3. **Flag odd refs.** Call out branch names that look wrong, detached checkouts outside the standard worktree folder, or branches checked out under another branch's folder. Leave them alone unless named.

4. **After OK:**
   - Remove `SAFE` rows with:
     ```bash
     node .agents/skills/cleanup-worktrees/cleanup-worktrees.mjs --apply
     ```
     It runs `git worktree remove` (never `--force`), then `git branch -D`, then `git worktree prune`. Failures are reported as `FAIL` and keep their branch.
   - Only perform requested follow-ups on `KEEP: settled thread` (`t3_thread_organize` + `t3_thread_send`) or `KEEP: no thread` (`t3_thread_launch` with `existing_worktree` or explicit removal).

5. **Finish.** Show the final `git worktree list` and `git branch -vv`.

Never touch the default branch, the main checkout, the worktree this command runs in, or anything on the remote.
