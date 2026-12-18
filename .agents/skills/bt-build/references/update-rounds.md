## Update rounds for behind PRs

Read the PR with pull_request_read on wake. For an otherwise ready automatic
PR behind main, use the native branch update if offered, otherwise gh pr
update-branch. Resolve conflicts in the original builder's worktree and retest.
Never force push. Leave owner-only updates to Bob unless requested. Re-read
the SHA and gates. Only a verified clean merge can carry approvals forward.
Do not count a main-only conflict resolution as a fix round.
