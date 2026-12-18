## Issue ownership

A builder owns its issues and overlapping area. Other builders may work on
disjoint areas in the same milestone. Inspect open PR paths across milestones,
active claims and plan.py's held_for_overlap before claiming. Respect machine pins.
Skip conflicts and unknown scope. Never take over a live claim without Bob.

Re-read the selected group immediately before claiming. Claim in ascending issue
order with `plan-run: claimed by <thread id> for <machine>` and plan:in-progress.
Re-read all claims and active areas after posting. Earliest GitHub comment ID
in a concurrent claim wins. If a group loses any race, yield the group, record
release of only your own uncontested claims and recompute. Never remove the
winner's labels. Hold no partial group. Resolve uncertain ownership before writes.
For each wake, check that this thread still owns the group before changing its
PR, labels or records. A Bob-authorized takeover explicitly names the old owner.
A closed claim ends on release or merge. Check for existing closeout records
before posting any. Ignore other owners' work, including during reconciliation.
