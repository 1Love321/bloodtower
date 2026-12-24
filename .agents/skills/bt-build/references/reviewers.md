## Reviewers

Use the base branch's `node scripts/merge-policy.mjs --reviews NUMBER` for the
head, risk and required headers. Recheck after every push. Critical work needs
Bob.

- **Review A** (coding agent): checks design match ([docs/review-a.md](../../../../docs/review-a.md)).
  When it is the only full review, it also runs the breakage passes in
  [REVIEW.md](../../../../REVIEW.md). Grok Bot / Wright is never a reviewer.
- **Advisor** (`--advisor`, complex, or critical work): the same roster Advisor
  that approved the plan on the issue ([advisor](advisor.md#advisor-gate))
  reviews the PR code. It runs the full breakage passes in
  [REVIEW.md](../../../../REVIEW.md) (replacing the old Review B), not only plan
  match.
- **Low review** (`kind:config`, `kind:art`): covers breakage and "Done when"
  at smaller scope. Bloodtower coding builds no longer special-case Grok art
  reviews; pack and Artdesign Low reviews stay as they are.

For a player-facing scene, Review A also asks whether the played TV and iPad
result is clear and worth continuing. A brief mismatch can block. A weak
experience that still matches the brief is a note for Bob, not a rewrite.

Escalate architectural changes, races and persistence to `risk:complex` and
security, Tower safety, protocols, migrations and gates to `risk:critical` even
when filenames hide the risk. Apply the higher risk label on the linked issue
before opening the PR (use `gh issue edit` when T3 lacks labels). Confirm the
classifier sees it. Never lower risk or proceed on missing evidence.

### Selecting from the roster

The roster table in [SKILL.md](../SKILL.md#reviewer-roster) is the only reviewer
model list. Feed fresh `orchestrator_capabilities` `providers` to
`node scripts/bt-build.mjs reviewers` as JSON on stdin with `risk`, `gate`
(`"Review A"`, `"Advisor"`, or `"Low review"`), `author` (`driverKind` or
`{driverKind, model}`), `used` (other reviewer instance IDs on this PR) and
`unavailable` (exhausted or incompatible instance IDs or `provider:model`
keys). Use only returned targets. Check runtime compatibility, permission and
usage before dispatch. No escalation. Catalog availability alone says nothing
about quota.

- Skip the coding agent that wrote the PR.
- Prefer a different provider. Same provider, different session, only when
  usage limits leave no other choice.
- Codex Astra (`codex:gpt-6.3-astra`) is allowed in the Advisor pool even
  though Codex builds require explicit selection (review dispatch is not a
  builder switch).
- Use a fresh independent session per gate and head. If only one provider
  remains for two reviews, use separate non-author sessions with distinct
  session IDs in the headers. Skip authors and anyone who fixed this PR.

### Dispatching reviews

Use `delegate_task` for cross-provider/model reviews with the exact target,
`role: "review"`, read-only brief, PR URL, SHA, issue criteria, `REVIEW.md`,
`docs/review-a.md` (for Review A), the approved plan link (for Advisor), review
label and prior findings. Require a posted verdict with provider, model and
session ID:

- `Review A (<who>), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>`
- `Advisor (<who>), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>`
- `Low review (<who>), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>`

Start every required review on the new head as soon as the PR is open. Do not
wait for CI, and do not launch a verifier. Feature evals are the named tests in
`eval.md`. Report reviewer links. Try the next approved roster option on
confirmed unavailability (for Review A or Low review; an unavailable Advisor
parks the PR because the same Advisor must review). Check for a posted review
first. Never duplicate pending requests. When exhausted, park this head.

Use `bt-build-state.mjs` and `merge-policy.mjs --reviews` to deduplicate
records. A `REQUEST_CHANGES` blocks. At most three reviewed heads, then
`needs-owner`. Fix checks cover the delta and affected behavior. A clean main
update follows the classifier's verified carry-forward rules. Keep the builder
on the next eligible issue while checks and reviews run. When no eligible work
remains, re-read every open owned PR and watch each still-pending PR. Stop
watching at handback.
