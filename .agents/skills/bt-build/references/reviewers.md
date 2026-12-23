## Reviewers

Use the base branch's `node scripts/merge-policy.mjs --reviews NUMBER` for the
head, risk and required headers. Recheck after every push. Critical work needs
Bob. A single Review A covers design and correctness. Two reviews split design
and breakage per REVIEW.md. Low review covers both at smaller scope.
For a player-facing scene, Review A also asks whether the played TV and iPad
result is clear and worth continuing. A brief mismatch can block. A weak
experience that still matches the brief is a note for Bob, not a rewrite.
Escalate architectural changes, races and persistence to risk:complex and
security, Tower safety, protocols, migrations and gates to risk:critical even
when filenames hide the risk. Apply the higher risk label on the linked issue
before opening the PR (use gh issue edit when T3 lacks labels). Confirm the
classifier sees it. Never lower risk or proceed on missing evidence.

Feed fresh orchestrator_capabilities providers to `node scripts/bt-build.mjs reviewers`
as JSON on stdin with risk, gate, author (driverKind), art (any art),
wright (mailbox usable), used (other reviewer instance IDs) and unavailable
(exhausted or incompatible instance IDs, including wright). Use only returned
targets. Check runtime compatibility, permission and usage before dispatch.
No escalation. Catalog availability alone says nothing about quota.
Use a fresh independent session per gate and head. Prefer distinct providers.
If only one remains for two reviews, use separate non-author sessions with
distinct session IDs in the headers. Skip authors and anyone who fixed this PR.

Use delegate_task for cross-provider/model reviews with the exact target,
role review, read-only brief, PR URL, SHA, issue criteria, REVIEW.md, review
label and prior findings. Require a posted verdict with provider and session
ID. Start every required review on the new head as soon as the PR is open.
Do not wait for CI, and do not launch a verifier. Feature evals are the
named tests in eval.md. Report reviewer links. Use [Wright](review-a.md)
only for its supported header.
Try the next approved option on confirmed unavailability. Check for a posted
review first. Never duplicate pending requests. When exhausted, park this head.

Use bt-build-state.mjs to deduplicate records. A REQUEST_CHANGES blocks.
At most three reviewed heads, then needs-owner. Fix checks cover the delta
and affected behavior. A clean main update follows the classifier's verified
carry-forward rules. Keep the builder on the next eligible issue while checks
and reviews run. When no eligible work remains, re-read every open owned PR
and watch each still-pending PR. Stop watching at handback.
