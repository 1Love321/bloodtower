---
name: doctor
description: Automatically check readiness before dispatch and sensitive actions, or diagnose a profile on demand.
---

Before first dispatch and each subsequent dispatch, run the gate on the
executing host from the consumer checkout root. Check the coordinator before
sending work and the worker in its own checkout before it starts. Repeat
immediately before sensitive actions such as pushing or posting a review.

The preflight cache wrapper is installed when
`<pinned-kit>/scripts/preflight/preflight.py` exists. It is then the way to run
the gate: where plan-run or a brief names `doctor.py PROFILE`, run this instead,
with the same profile and provider. Use the trusted Forgekit checkout matching
the installed release. In a handoff, name that checkout, profile and provider.

Create a private directory with `mktemp -d` outside the checkout once per
session on each host. Keep its absolute path as SESSION_DIR for this session
only.

```sh
python3 -I -B <pinned-kit>/scripts/preflight/preflight.py PROFILE --provider PROVIDER --session-dir "$SESSION_DIR"
```

Select `coordinator` for plan tooling, `developer` for an isolated linked
worktree with repository write access, or `reviewer` for read access.
Use the selected `codex` or `claude` provider. The JSON report lists reused
tool versions for up to five minutes. Remove the session directory at session
end.

A failed profile always blocks. On a nonzero exit, cache hit or not, stop the
affected work and have the operator resolve sign-in or permission failures.
Don't retry it another way, such as with a new session directory or direct
doctor, to get a pass. The cache never turns a failure into a pass: it holds
only tool version numbers, while provider and GitHub sign-in, repository
permission, worktree and skill checks always run live.

For a kit without the wrapper, or for readable diagnostics, run
`python3 -I <pinned-kit>/scripts/doctor/doctor.py PROFILE --provider PROVIDER`
(add `--json` for automation). Never print raw tool output or credentials.
Optional CLIs do not gate native preview. Check project commands, host
capabilities, review independence and action-specific permissions separately
before acting.
