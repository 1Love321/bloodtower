import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const PLAN_PY = fileURLToPath(new URL("../.agents/skills/plan-run/plan.py", import.meta.url));

// The flags plan-run passes under forgekit.yml: concurrency.overlapPolicy group, and the
// Grok specialists Loremaster (kind:story) and Illusionist (kind:art).
const POLICY_FLAGS = ["--overlap", "group", "--grok-kind", "kind:art", "--grok-kind", "kind:story"];

const issue = (number, touches, { labels = [], kind = "kind:code" } = {}) => ({
  number,
  title: `issue ${number}`,
  state: "OPEN",
  labels: [kind, ...labels].map((name) => ({ name })),
  body: `Depends on: none\nTouches: ${touches}\n\n## Done when\n\n- [ ] done\n`,
});

const plan = (issues, cap = 2) => {
  const dir = mkdtempSync(join(tmpdir(), "bt-plan-"));
  try {
    const file = join(dir, "plan.json");
    writeFileSync(file, JSON.stringify({ milestones: [{ number: 1, title: "Plan: x" }], issues }));
    const out = execFileSync("python3", [
      PLAN_PY,
      ...POLICY_FLAGS,
      "--from-json",
      file,
      "--max-running",
      `${cap}`,
    ]);
    return JSON.parse(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("plan.py: one PR per area", () => {
  it("groups ready issues whose Touches overlap, across kinds", () => {
    const result = plan([
      issue(1, "src/a/**"),
      issue(2, "src/b/**"),
      issue(3, "src/a/x.ts", { kind: "kind:docs" }),
    ]);
    assert.deepEqual(result.groups, [[1, 3], [2]]);
    assert.deepEqual(result.dispatch, [1, 2]);
    assert.deepEqual(result.held_for_overlap, []);
  });

  it("routes a group by any member's where: and size:long", () => {
    const result = plan([
      issue(1, "src/a/**"),
      issue(2, "src/a/x.ts", { labels: ["where:anvil", "size:long"] }),
      issue(3, "src/b/**"),
    ]);
    assert.deepEqual(result.routes, [
      { where: "where:anvil", long: true },
      { where: null, long: false },
    ]);
  });

  it("holds an issue pinned to another machine than its area's", () => {
    const result = plan([
      issue(1, "src/a/**"),
      issue(2, "src/a/x.ts", { labels: ["where:anvil"] }),
      issue(3, "src/a/y.ts", { labels: ["where:hammer"] }),
    ]);
    assert.deepEqual(result.groups, [[1, 2]]);
    assert.deepEqual(result.held_for_overlap, [{ number: 3, overlaps: [1, 2] }]);
  });

  it("lets a later issue join a group once the cap is full", () => {
    const result = plan([issue(1, "src/a/**"), issue(2, "src/b/**"), issue(3, "src/a/x.ts")], 1);
    assert.deepEqual(result.groups, [[1, 3]]);
  });

  it("counts running issues of one area as one PR", () => {
    const running = { labels: ["plan:in-progress"] };
    const result = plan([
      issue(1, "src/a/**", running),
      issue(2, "src/a/x.ts", running),
      issue(3, "src/b/**"),
    ]);
    assert.deepEqual(result.dispatch, [3]);
  });

  it("holds an issue that overlaps an open PR", () => {
    const result = plan([issue(1, "src/a/**", { labels: ["plan:ready"] }), issue(2, "src/a/x.ts")]);
    assert.deepEqual(result.dispatch, []);
    assert.deepEqual(result.held_for_overlap, [{ number: 2, overlaps: [1] }]);
  });

  it("holds a Grok kind that overlaps instead of grouping it", () => {
    const result = plan([issue(1, "packs/a/**"), issue(2, "packs/a/x.png", { kind: "kind:art" })]);
    assert.deepEqual(result.groups, [[1]]);
    assert.deepEqual(result.held_for_overlap, [{ number: 2, overlaps: [1] }]);
  });

  it("holds an issue that overlaps two forming PRs", () => {
    const result = plan([issue(1, "src/a/**"), issue(2, "src/b/**"), issue(3, "src/**")]);
    assert.deepEqual(result.groups, [[1], [2]]);
    assert.deepEqual(result.held_for_overlap, [{ number: 3, overlaps: [1, 2] }]);
  });
});
