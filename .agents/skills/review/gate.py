"""Decide a PR's review state from project policy and recorded verdicts.

Offline and read-only: the request is JSON (a file argument or stdin), the
decision is JSON on stdout. Exit 0 only when every required gate approved the
current head, 2 for any other decision, 1 for an invalid request.
"""
import json
import re
import sys

KINDS = ("code", "config", "test", "docs", "art", "story", "design")
SHA = re.compile(r"[0-9a-f]{40}")
HEADER = re.compile(r"([^()]+) \(.+\), head ([0-9a-f]{40}), verdict (APPROVE|REQUEST_CHANGES)")
FINDINGS = "REQUEST_CHANGES"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def label(gate_id):
    """review-a -> Review A, low-review -> Low review, review -> Review."""
    words = [w.upper() if len(w) == 1 else w for w in gate_id.split("-")]
    return " ".join([words[0][:1].upper() + words[0][1:], *words[1:]])


def required_gates(project, kinds):
    review = project.get("review", {})
    require(review.get("allowSelfReview", False) is False, "self-review cannot be allowed")
    require(review.get("requireCurrentHead", True) is True, "current head cannot be optional")
    default = review.get("defaultReviewer", "non-author-session")
    require(default in ("non-author-session", "human"), "unknown default reviewer")
    require(kinds and set(kinds) <= set(KINDS), "missing or unknown kind")

    merged, sole = {}, {}  # sole: kind -> it lists exactly one gate
    for kind in kinds:
        fallback = []
        if kind == "code":
            fallback = [dict(id="review", reviewer=default, level="full")]
        elif kind in ("config", "art"):
            fallback = [dict(id="low-review", reviewer=default, level="low")]
        listed = review.get("byKind", {}).get(kind, fallback)
        require(kind not in ("config", "art") or listed, f"{kind} requires a review gate")
        require(kind != "code" or any(g.get("level", "full") == "full" for g in listed),
                "code requires a full review gate")
        require(len({g["id"] for g in listed}) == len(listed), f"duplicate gate id in {kind}")
        sole[kind] = len(listed) == 1
        for entry in listed:
            require(entry["reviewer"] in ("non-author-session", "human", "specialist"),
                    "unknown reviewer type")
            require(entry.get("excludeAuthor", True) is True, "the author cannot review")
            new = dict(id=entry["id"], label=label(entry["id"]), reviewer=entry["reviewer"],
                       specialist=entry.get("specialist"), level=entry.get("level", "full"),
                       kinds={kind}, excluded=set())
            if entry.get("excludeAuthorAdapter"):
                new["excluded"].add(entry["excludeAuthorAdapter"])
            old = merged.setdefault(new["id"], new)
            if old is new:
                continue
            # One id in two kinds keeps the stricter reading of both.
            if (old["reviewer"], old["specialist"]) != (new["reviewer"], new["specialist"]):
                require("specialist" not in (old["reviewer"], new["reviewer"]),
                        f"gate {new['id']} differs between kinds; use distinct ids")
                old["reviewer"] = "human"
            if new["level"] == "full":
                old["level"] = "full"
            old["kinds"] |= new["kinds"]
            old["excluded"] |= new["excluded"]

    # A mixed PR takes the highest gate: where a low non-author gate is all its
    # kinds ask for, a full coding or human review covers it and inherits the
    # adapters it excluded. A gate listed beside another is always required.
    full = [g for g in merged.values() if g["level"] == "full" and g["reviewer"] != "specialist"]
    result = []
    for gate in merged.values():
        if (full and gate["level"] == "low" and gate["reviewer"] == "non-author-session"
                and all(sole[kind] for kind in gate["kinds"])):
            for other in full:
                other["excluded"] |= gate["excluded"]
        else:
            result.append(gate)
    return result


def unavailable(project, gate, authors):
    """Why a specialist gate cannot run. It is never replaced by another reviewer."""
    if gate["reviewer"] != "specialist":
        return None
    spec = project.get("specialists", {}).get(gate["specialist"])
    if not spec:
        return "specialist is not declared"
    if not gate["kinds"] <= set(spec["kinds"]):
        return "specialist does not cover this kind"
    if spec.get("readOnly", True) is not True:
        return "an authoring specialist cannot review"
    if project.get("extensions", {}).get(spec["adapter"], {}).get("enabled") is not True:
        return "specialist adapter is not enabled"
    if spec["adapter"] in gate["excluded"]:
        return "specialist adapter is excluded"
    if spec["assistant"].casefold() in authors:
        return "specialist authored this PR"
    return None


def rejection(project, gate, reviewer, authors, providers):
    """Why a dispatched reviewer's verdict cannot approve this gate."""
    name, kind = reviewer.get("id"), reviewer.get("type")
    if not name:
        return "reviewer has no identity"
    if name.casefold() in authors:
        return "self-review"
    if reviewer.get("adapter") in gate["excluded"]:
        return "excluded adapter"
    if gate["reviewer"] == "specialist":
        spec = project["specialists"][gate["specialist"]]
        if (kind, name, reviewer.get("adapter")) != ("specialist", spec["assistant"], spec["adapter"]):
            return "not the configured specialist"
    elif gate["reviewer"] == "human":
        if kind != "human":
            return "a human is required"
    elif kind != "human":
        if kind != "session":
            return "a coding session or human is required"
        if reviewer.get("provider") not in providers:
            return "provider switch not approved by the owner"
    return None


def decide(request):
    project, head = request["project"], request["head"]
    updates = set(request.get("updateHeads", []))
    require(all(SHA.fullmatch(s) for s in [head, *updates]), "heads must be full commit SHAs")
    limit = project.get("review", {}).get("maxRounds", 3)
    require(type(limit) is int and 1 <= limit <= 5, "maxRounds must be 1 to 5")
    require(request["authors"], "record every author before reading verdicts")
    authors = {a["id"].casefold() for a in request["authors"]}
    providers = {request["provider"], *request.get("approvedProviders", [])}
    gates = required_gates(project, request["kinds"])
    blocked = {g["id"]: unavailable(project, g, authors) for g in gates}
    by_id = {g["id"]: g for g in gates}
    by_label = {g["label"]: g["id"] for g in gates}

    lines, commented = [], []  # (gate, head, verdict), heads with a verdict comment
    found_on = set()  # heads with findings from any source
    for comment in request.get("comments", []):
        match = HEADER.fullmatch((comment.get("body") or "").split("\n", 1)[0].rstrip())
        if match and match[1] in by_label:
            lines.append((by_label[match[1]], match[2], match[3]))
            commented.append(match[2])
            if match[3] == FINDINGS:
                found_on.add(match[2])

    records, rejected = [], []
    recorded, voted = [], set(commented)  # recorded: every dispatched head, oldest first
    seats = {}  # (session, head) -> the gate it reviews
    for record in request.get("dispatched", []):
        sha, verdict = record["head"], record.get("verdict")
        require(SHA.fullmatch(sha), "heads must be full commit SHAs")
        require(verdict in (None, "APPROVE", FINDINGS), "unknown verdict")
        recorded.append(sha)
        if verdict:
            voted.add(sha)
        if verdict == FINDINGS:
            found_on.add(sha)
        gate = by_id.get(record["gate"])
        if not gate or blocked[gate["id"]]:
            continue
        reviewer = record["reviewer"]
        reason = rejection(project, gate, reviewer, authors, providers)
        if not reason and reviewer["type"] == "session":
            seat = (reviewer["id"].casefold(), sha)
            if seats.setdefault(seat, gate["id"]) != gate["id"]:
                reason = "already reviewing another gate"
        if reason:
            if sha == head:
                rejected.append(dict(gate=gate["id"], reviewer=reviewer.get("id"), reason=reason))
            # Findings block even from an ineligible reviewer; approval never counts.
            if verdict != FINDINGS:
                continue
        records.append((gate["id"], sha, verdict, not reason))

    def findings(gate_id, sha):
        return (gate_id, sha, FINDINGS) in lines or any(
            r[:3] == (gate_id, sha, FINDINGS) for r in records)

    # Only the dispatch records order heads: which verdicts got posted says
    # nothing about it. A head known from a comment alone (lost records) has no
    # known place; it is listed first and its findings are never settled.
    placed = [s for s in dict.fromkeys(recorded) if s in voted and s != head]
    unplaced = [s for s in dict.fromkeys(commented) if s not in recorded and s != head]
    previous = unplaced + placed
    counted = [sha for sha in previous if sha not in updates]
    round_number = len(counted) + (head not in updates)
    since = previous[-1] if previous else None
    # Findings stay open from the last counted head on; a later update head cannot settle them.
    last = max((i for i, sha in enumerate(placed) if sha not in updates), default=0)
    open_before = any(sha in found_on and sha not in placed[:last] for sha in previous)

    states, unfinished = [], False  # unfinished: a gate still lacks its recorded verdict
    for gate in gates:
        gate_id = gate["id"]
        here = [r for r in records if r[:2] == (gate_id, head)]
        if blocked[gate_id]:
            state = "blocked"
        elif findings(gate_id, head):
            state = "findings"
        elif (gate_id, head, "APPROVE") in lines and any(r[2] == "APPROVE" and r[3] for r in here):
            state = "approved"
        elif any(r[3] for r in here):
            state = "awaiting"  # dispatched, but record and comment do not both approve yet
        else:
            state = "dispatch"
        unfinished |= state == "dispatch" or (state == "awaiting" and not any(r[2] for r in here))
        entry = dict(id=gate_id, label=gate["label"], reviewer=gate["reviewer"],
                     level=gate["level"], state=state)
        if gate["specialist"]:
            entry["specialist"] = gate["specialist"]
        if gate["excluded"]:
            entry["excludeAdapters"] = sorted(gate["excluded"])
        if blocked[gate_id]:
            entry["reason"] = blocked[gate_id]
        states.append(entry)

    found = {entry["state"] for entry in states}
    exhausted = len(counted) >= limit and (head not in updates or open_before)
    # Findings at the limit escalate once every verdict is in, posted or not.
    spent = head in found_on and round_number >= limit and not unfinished
    if gates and (exhausted or spent):
        status = "needs-owner"
    elif "blocked" in found:
        status = "blocked"
    elif found & {"dispatch", "awaiting"}:
        status = "pending"
    elif gates and head in found_on:
        status = "changes-requested"
    else:
        status = "approved"
    dispatch = [] if status == "needs-owner" else [
        dict(entry, state="dispatch", since=since) for entry in states if entry["state"] == "dispatch"]
    return dict(status=status, head=head, round=round_number, maxRounds=limit,
                gates=states, dispatch=dispatch, rejected=rejected)


if __name__ == "__main__":
    try:
        if len(sys.argv) > 1:
            with open(sys.argv[1], encoding="utf-8") as source:
                payload = json.load(source)
        else:
            payload = json.load(sys.stdin)
        result = decide(payload)
    except (ValueError, KeyError, TypeError, AttributeError, OSError) as error:
        print(json.dumps(dict(status="invalid", error=f"{type(error).__name__}: {error}")))
        sys.exit(1)
    print(json.dumps(result))
    sys.exit(0 if result["status"] == "approved" else 2)
