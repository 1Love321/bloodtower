# Antigravity (T3 Code) conventions

See [AGENTS.md](AGENTS.md) for all SDLC rules, repo conventions, commands, safety rules, and guards.

## Tool and model mapping

When skills or docs under `.agents/` use Claude Code tool or model names, map them as follows:

| Doc / skill reference | Antigravity (T3 Code) equivalent |
| --- | --- |
| `Bash` | `run_command` |
| `Read` | `read_file` |
| `Edit` / `Write` | `edit_file` / `write_file` |
| `Grep` / `Glob` | `grep_search` / `find_by_name` |
| `Skill` / `AskUserQuestion` | `invoke_skill` / `ask_question` |
| `Agent` | `invoke_subagent` / `define_subagent` (or T3 `delegate_task` for cross-provider/worktree work) |
| `model: opus` / `sonnet` / `haiku` | `pro` / `inherit` / `flash` |

Limits: Antigravity preloads rules/skills up to 24,000 bytes and reads at most 800 lines / 45 KiB per `read_file` call (read longer files in parts).
