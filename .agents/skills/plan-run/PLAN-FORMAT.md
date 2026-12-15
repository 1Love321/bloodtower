# Plan format

Every plan is GitHub issues in one milestone. There is no other format. `plan.py` refuses anything that doesn't match, and `plan-run` won't start until it does.

## The plan

- A plan is an **open milestone whose title starts with `Plan:`**, for example `Plan: Guild hall v2`. Its description can link a longer plan doc.
- When **one** open `Plan:` milestone exists, `plan.py` picks it automatically. When **more than one** open `Plan:` milestone exists, pass `--milestone "<title>"` (otherwise `plan.py` exits non-zero and lists the open `Plan:` milestones rather than guessing). Pass `--all-open` for reconcile-only flows that inspect every open `Plan:` milestone.
- Close the milestone when the plan is done or abandoned.
- The description ends with an **Open owner rulings** section, filled during planning, before any issue is created:

  ```markdown
  ## Open owner rulings

  | Question | Recommended | Ruling |
  | --- | --- | --- |
  | <what only the owner can decide> | <your answer> | <the owner's words, date> or deferred: #<n> is plan:hitl |
  ```

  `None` if there are none.

## Each issue

Create plans with the `plan-write` skill. Every issue in the milestone, open or closed, needs:

1. **Exactly one kind label:**

   Use `kind:code` for product behavior, `kind:test` or `kind:docs` for tests or docs alone,
   `kind:art` for assets, `kind:story` for narrative, `kind:design` for design documents,
   or `kind:config` for tooling. Apply project author and review policy by kind.
   A kind alone never enables a specialist.

   `kind:config` is for changes to workflows, bundler or compiler settings, lint config and the like, with no change to product code. A dependency bump, or config that changes what the product does at runtime, is `kind:code`. A test or docs change that touches the config it needs stays `kind:test` or `kind:docs`.

2. **A `Depends on:` line** in the body: `Depends on: none`, or `Depends on: #12, #14`. Every number must be an issue in the same milestone. No cycles.

3. **A `## Done when` section** with at least one checkbox (`- [ ]`). This is the acceptance bar the child works to and the reviewers check.

Optional:

- One `where:<host>` pin: the issue must run on that machine. Omit for local work.
- `size:long`: expected to run a long time unattended.
- **A `Touches:` line**: the paths or globs the issue may change, comma-separated, for example `Touches: src/engine/session/**, src/protocols/v2/views.ts`. List the shared files you expect to edit, not only new ones. Ready issues whose `Touches` overlap follow the project's `concurrency.overlapPolicy`: `serialize` (the default) runs them one after the other; `group` builds them in one PR per area (`plan.py --overlap group` lists them in `groups`). Either way, `plan.py` won't dispatch an issue whose `Touches` overlaps an issue that's still running or awaiting merge; it reports it under `held_for_overlap` and starts it once that PR merges. Overlap is checked by the part before the first wildcard, so two globs in the same folder count as overlapping. An issue without `Touches` isn't checked (`plan.py` warns), so its PR can conflict with another plan PR.
- `plan:hitl`: needs the owner mid-way (a decision, a design review, a sign-in). `plan-run` never dispatches it; the owner works it, or removes the label once his part is done.

### Template

```markdown
Depends on: #12
Touches: src/feature/**, src/shared/state.ts

## What to build

One vertical slice, end to end.

## Done when

- [ ] …
- [ ] Tests cover …
```

## State labels

`plan-run` and its children set these. People can too.

| Label | Meaning |
| --- | --- |
| `plan:in-progress` | Claimed by a running child. Counts against the concurrency cap |
| `plan:ready` | PR is open, green and reviewed, and waits for the merge |
| `plan:blocked` | Waits on something only the owner can do. The issue's last comment says what |
| `plan:paused` | Retain unfinished scope until explicitly resumed. Keep in-progress on active claims. |
| `needs-owner` | Unresolved at the project review limit |

An issue is **done** when it's closed, normally by its PR's `Closes #n`. Dependents start only after that, so they build on merged code.
