import assert from "node:assert/strict";
import test from "node:test";
import { compare } from "./hammer-regression.mjs";

const ids = ["phone", "ipad", "desktop", "webkit"].map(
  (project) => `[${project}] › one.spec.ts:1:2 › title`,
);
const list = [...ids.map((id) => `  ${id}`), "Total: 4 tests in 1 file"].join("\n");
const results = ids.map((id, i) => (i === 1 ? `  -  2 ${id}` : `  ✓  ${i + 1} ${id} @tag (2s)`));
const local = [
  "Running 4 tests using 2 workers",
  ...results,
  "  1 skipped",
  "  3 passed (4s)",
].join("\n");
const github = results
  .flatMap((result, i) =>
    [
      `Running 1 test using 1 worker, shard ${i + 1} of 4`,
      result,
      i === 1 ? "  1 skipped" : "  1 passed (2s)",
    ].map((line) => `e2e (${i + 1})\tstep\t2026-12-14T00:00:00Z ${line}`),
  )
  .join("\n");

test("matches tagged results by project, file and title across shards", () => {
  assert.deepEqual(compare(list, local, github).differences, []);
});

test("equal totals cannot mask a swap of skipped and passing tests", () => {
  const swapped = local
    .replace("[phone]", "[temp]")
    .replace("[ipad]", "[phone]")
    .replace("[temp]", "[ipad]");
  assert.equal(compare(list, swapped, github).differences.length, 2);
});

test("rejects duplicates, truncated logs and a missing shard", () => {
  assert.throws(() => compare(list, local.replace("[phone]", "[ipad]"), github));
  assert.throws(() => compare(list, local.split("  3 passed")[0], github));
  assert.throws(() => compare(list, local, github.split("e2e (4)")[0]));
});

test("reports a failed identity even when a matching failure occurs on both hosts", () => {
  const failed = local.replace("✓", "✘").replace("3 passed", "1 failed\n  2 passed");
  const report = compare(list, failed, github);
  assert.equal(report.hammer[0].failed, 1);
  assert.deepEqual(report.differences, [
    { key: "[phone] › one.spec.ts › title", hammer: "failed", github: "passed" },
  ]);
  const same = compare(list, failed, github.replace("✓", "✘").replace("1 passed", "1 failed"));
  assert.deepEqual(same.differences, []);
  assert.equal(same.github[0].failed, 1);
});
