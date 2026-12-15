# Run checkpoint

plan-run keeps one JSON file per repository outside the checkout, so a lost
context or session resumes from what was recorded instead of repeating work.
Write it atomically (a temporary file, then rename), keep it private, and never
put secrets in it.

Path: `${XDG_STATE_HOME:-~/.local/state}/forgekit/<owner>__<name>.json`

```json
{
  "schemaVersion": 1,
  "repo": "owner/name",
  "issues": {
    "39": {
      "branch": "plan/39-status-recovery",
      "worktree": "/abs/path/to/worktree",
      "scope": ["scripts/recovery/**", "test/recovery/**"],
      "findings": ["review 1: the retry path loses the head"],
      "worker": {"id": "<thread or task id>", "provider": "claude", "machine": "hammer"},
      "gate": {
        "project": {"review": {}, "specialists": {}, "extensions": {}},
        "kinds": ["code"],
        "provider": "claude",
        "approvedProviders": [],
        "authors": [{"type": "session", "id": "<author thread>"}],
        "updateHeads": [],
        "dispatched": [
          {"gate": "review", "head": "<40-char sha>", "verdict": null, "task": "<reviewer task id>",
           "reviewer": {"type": "session", "id": "<reviewer thread>", "provider": "claude"}},
          {"gate": "review-a", "head": "<40-char sha>", "verdict": null, "task": "<Review A task id>",
           "reviewer": {"type": "specialist", "id": "wright", "adapter": "grok"}}
        ]
      }
    }
  }
}
```

- `branch`, `worktree`, `worker`: set when you claim and dispatch. A `worker.machine`
  other than this one is never started from here.
- `scope`: the `Touches` the owner approved at dispatch. A change outside it is a
  finding.
- `findings`: every open finding from the current round, written before the fix
  round starts and cleared only when a later head's review shows it fixed.
- `gate`: the request [`review/gate.py`](../../review/SKILL.md) reads, without
  `head` and `comments`, which come from the PR. `dispatched` is append-only and
  oldest first, and it is what orders the heads and counts the rounds. Add a
  record before you wait for a reviewer, with its `task` id, and set `verdict`
  from the reviewer's own final message. Never delete one to retry; a reviewer
  that ended silent is dropped only by the rule in [review](../../review/SKILL.md).
  A Review A (specialist) record has no provider: its `reviewer` is
  `{"type": "specialist", "id": <the specialist's assistant>, "adapter": <its adapter>}`,
  copied from `project.specialists`, and `gate.py` rejects any other identity
  ("not the configured specialist"), so the gate would stay at `dispatch`.
  `approvedProviders` holds the owner's approvals of provider switches.

Every other fact (the head SHA, the PR, checks, comments) is read fresh from
GitHub, so the checkpoint cannot make a stale one look current. A file that is
missing keeps recorded verdicts out of reach: a PR with no `gate` record pauses
until the owner decides, rather than being reviewed again blindly.
