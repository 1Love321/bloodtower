import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classify, formatTable, parseWorktrees } from "./cleanup-worktrees.mjs";

const base = {
  current: false,
  threads: [],
  dirtyCount: 0,
  ahead: 2,
  openPr: null,
  merged: [],
  defaultRef: "origin/main",
};

describe("classify (4 buckets)", () => {
  it("classifies clean merged or 0-ahead rows as SAFE", () => {
    assert.equal(classify({ ...base, merged: [{ number: 5, relation: "head" }] }).action, "SAFE");
    assert.equal(classify({ ...base, ahead: 0 }).action, "SAFE");
  });

  it("classifies rows with an unsettled thread as KEEP: unsettled thread even at 0 ahead", () => {
    const row = classify({
      ...base,
      ahead: 0,
      threads: [{ id: "1", title: "Active feature", settled: false, isSubagent: false }],
    });
    assert.equal(row.action, "KEEP: unsettled thread");
    assert.match(row.reason, /top-level: Active feature/);
  });

  it("classifies unmerged rows with only settled threads as KEEP: settled thread", () => {
    const row = classify({
      ...base,
      threads: [
        { id: "thread:delegated-task:abc", title: "Review A", settled: true, isSubagent: true },
      ],
    });
    assert.equal(row.action, "KEEP: settled thread");
    assert.match(row.reason, /subagent: Review A/);
  });

  it("classifies unmerged or dirty rows with no thread as KEEP: no thread", () => {
    const dirty = classify({ ...base, dirtyCount: 3 });
    assert.equal(dirty.action, "KEEP: no thread");
    assert.match(dirty.reason, /3 uncommitted/);
    assert.equal(classify(base).action, "KEEP: no thread");
  });

  it("prefers unsettled thread over settled thread when both match", () => {
    const row = classify({
      ...base,
      threads: [
        { id: "thread:delegated-task:1", title: "Sub", settled: true, isSubagent: true },
        { id: "parent", title: "Parent", settled: false, isSubagent: false },
      ],
    });
    assert.equal(row.action, "KEEP: unsettled thread");
  });

  it("prints all four bucket counts in formatTable", () => {
    const table = formatTable([
      { action: "SAFE", name: "a", path: null, reason: "merged" },
      { action: "KEEP: unsettled thread", name: "b", path: "/b", reason: "active" },
      { action: "KEEP: settled thread", name: "c", path: "/c", reason: "settled" },
      { action: "KEEP: no thread", name: "d", path: "/d", reason: "dirty" },
    ]);
    assert.match(
      table,
      /1 SAFE, 1 KEEP: unsettled thread, 1 KEEP: settled thread, 1 KEEP: no thread\./,
    );
  });
});

describe("parseWorktrees", () => {
  it("reads branch and detached worktrees", () => {
    const text = [
      "worktree /r/Main\nHEAD aaa\nbranch refs/heads/main",
      "worktree /r/rev\nHEAD ccc\ndetached",
    ].join("\n\n");
    assert.deepEqual(parseWorktrees(text), [
      { path: "/r/Main", head: "aaa", branch: "main" },
      { path: "/r/rev", head: "ccc", branch: null },
    ]);
  });
});
