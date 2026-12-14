// Replay successful two-worker CI logs against Playwright's actual list order.
// See docs/ci-timing.md for inputs and the distinction between wall and worker time.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseRunLogs } from "./ci-timing.mjs";

function list(weights, shard) {
  const args = ["--dir", "apps/bloodtower/src/e2e", "exec", "playwright", "test", "--list"];
  if (shard) args.push(`--shard=${shard}/4`);
  const output = execFileSync("pnpm", args, {
    encoding: "utf8",
    env: { ...process.env, CI: "1", PWTEST_SHARD_WEIGHTS: weights },
  });
  const keys = output
    .split("\n")
    .filter((line) => line.startsWith("  ["))
    .map((line) => line.trim().replace(/:\d+:\d+ › /, " › "));
  assert.equal(keys.length, Number(output.match(/Total: (\d+) tests/)?.[1]));
  return keys;
}

const files = process.argv.slice(2);
assert(files.length, "Pass successful gh run view --log files");
const inventory = list();
assert.equal(new Set(inventory).size, inventory.length);
const runs = files.map((file) => {
  const { shards, playwrightTests } = parseRunLogs(readFileSync(file, "utf8"));
  const jobs = shards.filter((s) => s.suite === "bloodtower");
  assert.equal(jobs.length, 4);
  assert(
    jobs.every(
      (s) => s.workers === 2 && s.playwrightWallSeconds > 0 && s.passed + s.skipped === s.listed,
    ),
  );
  const tests = playwrightTests.filter((t) => t.suite === "bloodtower");
  assert.equal(tests.length, inventory.length);
  const byKey = new Map(
    tests.map((t) => {
      const title = t.title.replace(/(?: @\S+)+$/, "");
      const key = `[${t.project}] › ${t.spec.replace(/^tests\//, "")} › ${title}`;
      assert(t.status === "skipped" || (t.status === "passed" && t.durationSeconds !== null), key);
      return [key, t];
    }),
  );
  assert.deepEqual([...byKey.keys()].sort(), [...inventory].sort());
  return { file, byKey, wall: jobs.map((s) => s.playwrightWallSeconds) };
});

const cumulative = [0];
for (const key of inventory) {
  const seconds = runs.reduce((sum, r) => sum + (r.byKey.get(key).durationSeconds ?? 0), 0);
  cumulative.push(cumulative.at(-1) + seconds);
}
const cuts = [1, 2, 3].map((n) => cumulative.findIndex((s) => s >= (n * cumulative.at(-1)) / 4));
const sizes = [...cuts, inventory.length].map((end, i) => end - (cuts[i - 1] ?? 0));
assert(sizes.every((n) => n > 0));
const metrics = (times) =>
  [Math.max(...times), Math.max(...times) - Math.min(...times)].map(Math.round);
for (const weights of ["97:57:89:100", sizes.join(":")]) {
  const groups = [1, 2, 3, 4].map((n) => list(weights, n));
  assert.deepEqual(groups.flat(), inventory);
  console.log(
    weights,
    groups.map((g) => g.length),
  );
  for (const { file, byKey, wall } of runs) {
    const replay = groups.map((group, i) =>
      group.reduce((sum, key) => {
        const test = byKey.get(key);
        if (weights === "97:57:89:100") assert.equal(test.shard, i + 1, key);
        return sum + (test.durationSeconds ?? 0) / 2;
      }, 0),
    );
    console.log(file, {
      baselineWallMaxSpread: metrics(wall),
      estimatedMaxSpread: metrics(replay),
    });
  }
}
