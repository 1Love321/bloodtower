# Foundry reference for opted-in projects

Use only the applicable procedure. Current project gates, host restrictions, owner approvals and the selected provider take precedence over historical examples.

**Coordinator context & compaction.** On T3 Code v0.1.16+, enable **Background compaction (beta)** under Labs for Claude Code so long coordinator runs compact without stalling. Without it, start each plan phase in a fresh or compacted context.

**Your own commands.** Every command you run must be one the machine pre-approves, or the unattended run stops for an approval. On Hammer that means:
- Run one command per tool call (no `&&` or `;`), the same rule children follow.
- No pipes (`| head`, `| tail`, `| grep`), and no `command -v`, `find`, `cat`, `git grep` or `python3 -c`. None of them is on Hammer's allowlist, so each asks for approval even when the rest of the line is fine.
- Read files with the Read tool and search with Grep or Glob, not the shell.
- Change files with the Edit or Write tool only, never the shell: no `cat >`, `>>`, heredocs (`<<'EOF'`), `tee`, `sed -i` or `echo >`.
- Read plan.py's JSON as printed. Don't save it and re-parse it with Python.
- To check for a tool, use `ls /usr/local/bin/<tool>`.

Escalate to the user only for: a `needs-owner` PR, a `plan:blocked` issue, a machine, token or quota failure with no fallback, or an issue that contradicts itself or another in a way the answers don't settle. Everything else has a default in this skill.
