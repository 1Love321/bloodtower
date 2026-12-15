# Foundry reference for opted-in projects

Use only the applicable procedure. Current project gates, host restrictions, owner approvals and the selected provider take precedence over historical examples.

## Limits you honor

- **The concurrency cap** is the usage control. It holds across machines because it's counted from GitHub labels.
- **A usage limit pauses dispatch.** T3 resumes limited threads at reset. You never retry or rescue a limited child.
- **Grok work** (art and story) is one item at a time, always through `ask-grok`. Reviews and brief checks don't count toward it.
- **Only Bob** merges, approves Supervised threads, signs in anywhere and resolves `plan:blocked`. You list what he needs to do; you don't wait on him with a loop.

## When you stop

When nothing is running, ready or watched (or the user stops you), unwatch any PRs you still watch.

Then sweep for anything "After a merge" left, on each machine you dispatched to (a short `delegate_task` for another machine), with the same tests as its step 3:

- children's worktrees in `.plan-worktrees` that are clean and fully pushed and whose PR merged or closed (`git worktree list`)
- local `plan/*` and `t3/*` branches whose PR merged and whose tip is that PR's final head

Never delete a branch with unpushed commits or an open PR. List what you removed in your report.

Report:

- issues done this session, and the follow-up issues filed for them
- PRs ready to merge
- issues that are `plan:blocked`, `plan:hitl` or `needs-owner`, with what Bob needs to do
- issues still waiting, with what they wait on (including `held_for_overlap`)
- the intake answers you worked from
- anything that went wrong
