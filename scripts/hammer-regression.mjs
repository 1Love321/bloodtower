// Offline comparison of Playwright --list, Hammer list reporter and gh run view --log.
// Verify source SHAs and command exits separately (docs/hammer-regression.md).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRunLogs, stripAnsi } from "./ci-timing.mjs";

function outcomes(log, inventory, count) {
  const parsed = parseRunLogs(log);
  const shards = parsed.shards.filter((s) => s.suite === "bloodtower");
  assert.equal(shards.length, count, "unexpected number of jobs");
  const results = new Map();
  const jobs = shards.map(
    ({ jobName, listed, workers, passed, skipped, failed, playwrightWallSeconds }) => {
      const tests = parsed.playwrightTests.filter((t) => t.jobName === jobName);
      assert.ok(listed > 0 && workers > 0, `missing run header: ${jobName}`);
      assert.equal(tests.length, listed, jobName);
      for (const [status, total] of Object.entries({ passed, skipped, failed })) {
        assert.equal(
          tests.filter((t) => t.status === status).length,
          total,
          `${jobName} ${status}`,
        );
      }
      assert.equal(passed + skipped + failed, listed, jobName);
      for (const { project, spec, title, status } of tests) {
        const key = `[${project}] › ${spec.replace(/^tests\//, "")} › ${title.replace(/(?: @\S+)+$/, "")}`;
        assert.ok(inventory.has(key), `unexpected: ${key}`);
        assert.ok(!results.has(key), `duplicate: ${key}`);
        results.set(key, status);
      }
      return { jobName, workers, listed, passed, skipped, failed, playwrightWallSeconds };
    },
  );
  assert.equal(results.size, inventory.size, "incomplete inventory");
  return { results, jobs };
}

export function compare(list, local, github) {
  const inventory = new Set();
  for (const line of stripAnsi(list).split(/\r?\n/)) {
    if (!line.startsWith("  [")) continue;
    const key = line.trim().replace(/:\d+:\d+ › /, " › ");
    assert.ok(!inventory.has(key), `duplicate listing: ${key}`);
    inventory.add(key);
  }
  assert.ok(inventory.size > 0);
  assert.equal(inventory.size, Number(list.match(/Total: (\d+) tests? in /)?.[1]));
  // Adapt the local reporter to ci-timing's tab-separated job/step/message format.
  const hammer = outcomes(local.replace(/^/gm, "e2e (1)\tlocal\t"), inventory, 1);
  const actions = outcomes(github, inventory, 4);
  const differences = [];
  for (const key of inventory) {
    const a = hammer.results.get(key);
    const b = actions.results.get(key);
    if (a !== b) differences.push({ key, hammer: a, github: b });
  }
  return { hammer: hammer.jobs, github: actions.jobs, differences };
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  assert.equal(files.length, 3, "expected list, Hammer log and GitHub log");
  const report = compare(...files.map((file) => readFileSync(file, "utf8")));
  console.log(JSON.stringify(report, null, 2));
  if (report.differences.length || [...report.hammer, ...report.github].some((job) => job.failed)) {
    process.exitCode = 1;
  }
}
