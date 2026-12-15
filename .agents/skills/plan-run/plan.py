#!/usr/bin/env python3
"""Read a forgekit plan (GitHub issues in a `Plan:` milestone), validate it, and
report what is ready to dispatch. See PLAN-FORMAT.md.

Overlapping ready issues follow the project's overlap policy (`--overlap`):
`serialize` starts one and holds the rest behind it; `group` builds them in one
PR per area, so `dispatch` lists each group's lowest issue and `groups` all of
its issues.

Prints one JSON object. Exits 0 when the plan is valid, 1 when it is not (the
JSON then has `errors` and an empty `dispatch`), 2 on usage or `gh` failure.
"""
import argparse
import json
import re
import subprocess
import sys

KINDS = {"kind:code", "kind:test", "kind:docs", "kind:art", "kind:story", "kind:design", "kind:config"}
GROK_KINDS = {"kind:art", "kind:story"}
DEPENDS_RE = re.compile(r"^[ \t]*Depends on:[ \t]*(.*?)[ \t]*$", re.IGNORECASE | re.MULTILINE)
DONE_RE = re.compile(r"^##[ \t]+Done when[ \t]*$", re.IGNORECASE | re.MULTILINE)
CHECKBOX_RE = re.compile(r"^[ \t]*[-*][ \t]+\[[ xX]\]", re.MULTILINE)
REF_RE = re.compile(r"^#(\d+)$")
TOUCHES_RE = re.compile(r"^[ \t]*Touches:[ \t]*(.*?)[ \t]*$", re.IGNORECASE | re.MULTILINE)
GLOB_CHARS = "*?["


def gh_json(args):
    try:
        out = subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout
    except FileNotFoundError:
        sys.exit(_fatal("gh is not installed"))
    except subprocess.CalledProcessError as e:
        sys.exit(_fatal(f"gh {' '.join(args[:2])} failed: {e.stderr.strip()}"))
    return json.loads(out)


def _fatal(msg):
    print(json.dumps({"ok": False, "errors": [msg], "dispatch": []}))
    return 2


def fetch_issues(repo, milestone_title):
    return gh_json([
        "issue", "list", "-R", repo, "--milestone", milestone_title, "--state", "all",
        "--limit", "500", "--json", "number,title,state,labels,body,url",
    ])


def open_plan_milestones(milestones):
    return sorted(
        (m for m in milestones if m["title"].lower().startswith("plan:")),
        key=lambda m: m["number"],
    )


def pick_milestone(milestones, title):
    plans = open_plan_milestones(milestones)
    if title is not None:
        matched = [m for m in plans if m["title"] == title]
        if matched:
            return matched[0], None, plans
        avail = ", ".join(f"#{m['number']} {m['title']!r}" for m in plans) or "none"
        return None, f"no open milestone titled {title!r} (open 'Plan:' milestones: {avail})", plans
    if not plans:
        return None, "no open milestone titled 'Plan: …' (see PLAN-FORMAT.md)", plans
    if len(plans) > 1:
        avail = ", ".join(f"#{m['number']} {m['title']!r}" for m in plans)
        return (
            None,
            f"multiple open 'Plan:' milestones exist ({avail}); pass --milestone \"<title>\" or --all-open",
            plans,
        )
    return plans[0], None, plans


def labels_of(issue):
    return {(l["name"] if isinstance(l, dict) else l) for l in issue.get("labels", [])}


def parse_issue(issue, errors):
    n = issue["number"]
    body = issue.get("body") or ""
    labels = labels_of(issue)

    kinds = labels & KINDS
    if len(kinds) != 1:
        errors.append(f"#{n}: needs exactly one kind label ({', '.join(sorted(KINDS))}), has {sorted(kinds) or 'none'}")
    pins = sorted(l for l in labels if l.startswith("where:"))
    if len(pins) > 1:
        errors.append(f"#{n}: has conflicting machine pins {pins}")

    deps = []
    lines = DEPENDS_RE.findall(body)
    if len(lines) != 1:
        errors.append(f"#{n}: needs exactly one 'Depends on:' line, found {len(lines)}")
    else:
        value = lines[0]
        if value.lower() != "none":
            for part in (p.strip() for p in value.split(",")):
                m = REF_RE.match(part)
                if not m:
                    errors.append(f"#{n}: bad 'Depends on' entry {part!r} (use '#12, #14' or 'none')")
                else:
                    deps.append(int(m.group(1)))

    touches = None
    tlines = TOUCHES_RE.findall(body)
    if len(tlines) > 1:
        errors.append(f"#{n}: has {len(tlines)} 'Touches:' lines; use one, comma-separated")
    elif tlines:
        touches = [t.strip().strip("`") for t in tlines[0].split(",") if t.strip().strip("`")]
        if not touches:
            errors.append(f"#{n}: 'Touches:' is empty (list paths or globs, comma-separated)")

    done = DONE_RE.search(body)
    if not done or not CHECKBOX_RE.search(body[done.end():]):
        errors.append(f"#{n}: needs a '## Done when' section with at least one '- [ ]' item")

    return {
        "number": n,
        "title": issue["title"],
        "url": issue.get("url"),
        "closed": issue["state"].upper() == "CLOSED",
        "kind": next(iter(kinds)) if len(kinds) == 1 else None,
        "where": pins[0] if pins else None,
        "long": "size:long" in labels,
        "labels": sorted(labels),
        "depends_on": deps,
        "touches": touches,
    }


def touch_prefix(entry):
    """The fixed part of a path or glob: everything before the first wildcard, without a
    trailing '/'. 'src/a/**' -> 'src/a', 'src/a/*.ts' -> 'src/a', 'src/a.ts' -> 'src/a.ts'."""
    cut = min([entry.index(c) for c in GLOB_CHARS if c in entry] or [len(entry)])
    fixed = entry[:cut]
    if cut < len(entry) and "/" in fixed:
        fixed = fixed[:fixed.rindex("/")]
    elif cut < len(entry):
        fixed = ""
    return fixed.strip("/")


def overlaps(a, b):
    """True when two Touches lists could name the same file. Conservative: two globs that
    share a directory count as overlapping, so overlapping work runs one after the other."""
    for x in a:
        for y in b:
            px, py = touch_prefix(x), touch_prefix(y)
            if not px or not py or px == py:
                return True
            if px.startswith(py + "/") or py.startswith(px + "/"):
                return True
    return False


def components(issues):
    """Issues joined into areas: two share an area when their Touches overlap, directly or
    through others. An issue with no Touches line is an area of its own. One area is one PR."""
    areas = []
    for i in issues:
        joined = [a for a in areas
                  if i["touches"] and any(b["touches"] and overlaps(i["touches"], b["touches"]) for b in a)]
        merged = [i]
        for a in joined:
            merged += a
            areas.remove(a)
        areas.append(merged)
    return areas


def can_share_pr(a, b):
    """Specialist work has another author, and two different where: pins need two machines."""
    if a["needs_grok"] or b["needs_grok"]:
        return False
    return not (a["where"] and b["where"] and a["where"] != b["where"])


def serial_dispatch(ready, busy, slots):
    """overlap: serialize. One ready issue per area starts; a ready issue that overlaps only
    that leader is listed in its group and held behind it."""
    busy = list(busy)
    dispatch, held, groups = [], [], {}
    for i in ready:
        if i["touches"]:
            clash = [b["number"] for b in busy if overlaps(i["touches"], b["touches"])]
            if clash:
                if len(clash) == 1 and clash[0] in groups:
                    groups[clash[0]].append(i)
                held.append({"number": i["number"], "overlaps": clash})
                continue
        if len(dispatch) >= slots:
            continue
        if i["touches"]:
            busy.append(i)
        groups[i["number"]] = [i]
        dispatch.append(i["number"])
    # Only the leader starts, so only the leader routes the PR.
    return list(groups.values()), held, [route_of(g[:1]) for g in groups.values()]


def group_dispatch(ready, busy, slots):
    """overlap: group. Ready issues of one area form one PR, at most `slots` PRs. A ready
    issue that overlaps one PR being formed joins it. One that overlaps unmerged work, two
    forming PRs, or one it can't share a PR with is held."""
    groups, held = [], []
    for i in ready:
        clash, hits = [], []
        if i["touches"]:
            clash = [b["number"] for b in busy if overlaps(i["touches"], b["touches"])]
            hits = [g for g in groups
                    if any(m["touches"] and overlaps(i["touches"], m["touches"]) for m in g)]
        if clash or len(hits) > 1 or (hits and not all(can_share_pr(i, m) for m in hits[0])):
            numbers = clash + [m["number"] for g in hits for m in g]
            held.append({"number": i["number"], "overlaps": sorted(numbers)})
        elif hits:
            hits[0].append(i)
        elif len(groups) < slots:
            groups.append([i])
    return groups, held, [route_of(g) for g in groups]


def route_of(group):
    """Where a PR must run: any member's where: pin or size:long binds the whole PR."""
    return {"where": next((i["where"] for i in group if i["where"]), None),
            "long": any(i["long"] for i in group)}


def find_cycle(items):
    graph = {i["number"]: [d for d in i["depends_on"] if d in items] for i in items.values()}
    state = {}

    def visit(n, path):
        state[n] = 1
        for d in graph[n]:
            if state.get(d) == 1:
                return path[path.index(d):] + [d] if d in path else [n, d]
            if d not in state:
                found = visit(d, path + [d])
                if found:
                    return found
        state[n] = 2
        return None

    for n in sorted(graph):
        if n not in state:
            found = visit(n, [n])
            if found:
                return found
    return None


def status_of(item, items):
    if item["closed"]:
        return "done"
    labels = set(item["labels"])
    if "needs-owner" in labels:
        return "needs-owner"
    if "plan:blocked" in labels:
        return "blocked-on-owner"
    if "plan:hitl" in labels:
        return "needs-human"
    if "plan:ready" in labels:
        return "awaiting-merge"
    if "plan:in-progress" in labels:
        return "running"
    if any(not items[d]["closed"] for d in item["depends_on"]):
        return "waiting"
    return "ready"


def evaluate(plan, raw_issues, max_running, *, only=(), paused=(), grok_kinds=(), overlap="serialize"):
    if plan is None:
        return {"ok": False, "errors": ["no open milestone titled 'Plan: …' (see PLAN-FORMAT.md)"], "dispatch": []}
    errors = []
    items = {}
    for raw in raw_issues:
        item = parse_issue(raw, errors)
        items[item["number"]] = item
    for n in sorted(set(only) - items.keys()):
        errors.append(f"#{n} is outside the selected milestone")
    if not items:
        errors.append(f"milestone {plan['title']!r} has no issues")
    for item in items.values():
        for d in item["depends_on"]:
            if d == item["number"]:
                errors.append(f"#{d}: depends on itself")
            elif d not in items:
                errors.append(f"#{item['number']}: depends on #{d}, which isn't in this plan")
    if not errors:
        cycle = find_cycle(items)
        if cycle:
            errors.append("dependency cycle: " + " -> ".join(f"#{n}" for n in cycle))

    result = {"ok": not errors, "plan": {"title": plan["title"], "number": plan["number"]}, "errors": errors}
    if errors:
        result["dispatch"] = []
        return result

    for item in items.values():
        item["status"] = status_of(item, items)
        item["needs_grok"] = item["kind"] in grok_kinds
    ordered = [items[n] for n in sorted(items)]
    # A pause may mask an active claim. Keep its slot and scope until released.
    running = [i["number"] for i in ordered if not i["closed"] and "plan:in-progress" in i["labels"]]
    for i in ordered:
        if not i["closed"] and (i["number"] in paused or "plan:paused" in i["labels"]):
            i["status"] = "paused"
    ready = [i for i in ordered if i["status"] == "ready" and (not only or i["number"] in only)]
    # Unmerged work (running, awaiting merge or a paused claim) holds back any ready issue
    # whose Touches overlap it, under either policy, so plan PRs don't conflict.
    busy = [i for i in ordered if not i["closed"] and i["touches"]
            and {"plan:in-progress", "plan:ready", "plan:paused"}.intersection(i["labels"])]
    if overlap == "group":
        # The cap counts PRs, and claimed issues that share an area share a PR.
        claimed = [i for i in ordered if i["number"] in running]
        slots = max(0, max_running - len(components(claimed)))
        groups, held, routes = group_dispatch(ready, busy, slots)
    else:
        slots = max(0, max_running - len(running))
        groups, held, routes = serial_dispatch(ready, busy, slots)
    groups = [[i["number"] for i in g] for g in groups]
    dispatch = [g[0] for g in groups]
    warnings = [f"#{i['number']}: no 'Touches:' line, so it isn't checked for overlap"
                for i in ordered if i["touches"] is None and i["status"] in ("ready", "running")]
    result.update({
        "issues": ordered,
        "counts": {s: sum(1 for i in ordered if i["status"] == s)
                   for s in ("done", "running", "awaiting-merge", "ready", "waiting",
                             "blocked-on-owner", "needs-human", "needs-owner", "paused")},
        "running": running,
        "max_running": max_running,
        "dispatch": dispatch,
        "overlap": overlap,
        "groups": groups,
        "routes": routes,
        "held_for_overlap": held,
        "warnings": warnings,
        "complete": all(i["status"] == "done" for i in ordered),
    })
    return result


def compact(result):
    """The default output: small enough that an agent's shell tool shows it in full instead of
    saving it to a file. Done issues are left out of `issues` (their count stays in `counts`),
    each issue drops `url` and `closed`, and the JSON has no indentation, one issue per line."""
    slim = dict(result)
    issues = [{k: v for k, v in i.items() if k not in ("url", "closed")}
              for i in result.get("issues", []) if i.get("status") != "done"]
    slim.pop("issues", None)
    head = json.dumps(slim, separators=(",", ":"))
    if "issues" not in result:
        return head
    rows = ",\n".join(json.dumps(i, separators=(",", ":")) for i in issues)
    return head[:-1] + (',"issues":[\n' + rows + "\n]}" if issues else ',"issues":[]}')


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--repo", help="owner/name (default: the current repo)")
    ap.add_argument("--milestone", help="exact milestone title (required when >1 open 'Plan:' milestone exists)")
    ap.add_argument("--all-open", action="store_true",
                    help="evaluate every open 'Plan:' milestone (for unattended reconcile flows)")
    ap.add_argument("--max-running", type=int, default=2, help="concurrency cap across all machines (default 2)")
    ap.add_argument("--only", action="append", type=int, default=[], help="restrict starts to this issue (repeatable)")
    ap.add_argument("--paused", action="append", type=int, default=[], help="skip this issue this pass (repeatable)")
    ap.add_argument("--grok-kind", action="append", choices=sorted(GROK_KINDS), default=[],
                    help="enabled specialist assignment (repeatable)")
    ap.add_argument("--overlap", choices=("serialize", "group"), default="serialize",
                    help="project concurrency.overlapPolicy for overlapping ready issues (default serialize)")
    ap.add_argument("--from-json", help="read {milestones, issues} from a file instead of gh (for tests)")
    ap.add_argument("--full", action="store_true",
                    help="print every issue (closed ones too) with its url, indented; the default is compact")
    args = ap.parse_args()
    if args.max_running < 1:
        return _fatal("--max-running must be at least 1")
    if args.all_open and (args.only or args.paused or args.grok_kind):
        return _fatal("--all-open is reconcile-only")
    if args.all_open and args.milestone is not None:
        return _fatal("--all-open and --milestone cannot be combined")

    if args.from_json:
        with open(args.from_json) as f:
            data = json.load(f)
        milestones = data["milestones"]
        issues_for = lambda ms: (
            data["issues_by_milestone"].get(ms["title"], [])
            if "issues_by_milestone" in data
            else data.get("issues", [])
        )
    else:
        repo = args.repo or gh_json(["repo", "view", "--json", "nameWithOwner"])["nameWithOwner"]
        milestones = gh_json(["api", f"repos/{repo}/milestones?state=open&per_page=100"])
        issues_for = lambda ms: fetch_issues(repo, ms["title"])

    if args.all_open:
        plans = open_plan_milestones(milestones)
        if not plans:
            result = {
                "ok": False,
                "errors": ["no open milestone titled 'Plan: …' (see PLAN-FORMAT.md)"],
                "plans": [],
                "dispatch": [],
            }
        else:
            evaluated = [evaluate(ms, issues_for(ms), args.max_running) for ms in plans]
            for entry in evaluated:
                entry.update(dispatch=[], groups=[], routes=[])
            result = {
                "ok": all(r["ok"] for r in evaluated),
                "plans": evaluated,
                "errors": [e for r in evaluated for e in r.get("errors", [])],
            }
        print(json.dumps(result, indent=2 if args.full else None, separators=None if args.full else (",", ":")))
        return 0 if result["ok"] else 1

    plan, pick_err, all_plans = pick_milestone(milestones, args.milestone)
    if pick_err is not None:
        result = {
            "ok": False,
            "errors": [pick_err],
            "open_plans": [{"number": m["number"], "title": m["title"]} for m in all_plans],
            "dispatch": [],
        }
    else:
        result = evaluate(plan, issues_for(plan), args.max_running, only=args.only,
                          paused=args.paused, grok_kinds=args.grok_kind, overlap=args.overlap)

    if args.full:
        print(json.dumps(result, indent=2))
    else:
        print(compact(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
