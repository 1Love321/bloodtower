## Review A when the PR opens

When Wright is selected, start Review A on the current head as soon as the PR
is open. Do not wait for green CI, Review B, or evals. CI remains the merge
gate. Verify the SHA, absence of an existing request and available usage. Run
`ask-grok review --repo bpaksi/bloodtower --pr NUMBER --post` once on Hammer
through the review adapter. Record its attempt and task ID. Check the posted
head and verdict. Do not relay secrets or use the creative assistants.
If a single review must cover both passes, ensure the base brief includes both.

### The fix-round test

Compare the latest reviewed SHA and open findings to the current head.
A completed or pending request on this head prevents duplicate dispatch.
Use the reviewer's own verdict. Follow the [blocker bar](blocker-bar.md).

### When Review A can't be had

On confirmed unavailability follow [reviewer selection](reviewers.md).
