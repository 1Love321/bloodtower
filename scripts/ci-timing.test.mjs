import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  aggregateSpecs,
  analyzeRun,
  classifyStep,
  compareReports,
  formatMarkdownComparison,
  formatMarkdownReport,
  parseArgs,
  parseDurationToken,
  parseRunLogs,
  stripAnsi,
} from "./ci-timing.mjs";

const SAMPLE_RUN = {
  databaseId: 48995870672,
  workflowName: "check",
  event: "pull_request",
  headBranch: "plan/1055-outcome-vote-caption-split",
  headSha: "4273e621b9acf7a44dc19a36c542c8c6ba0d1af4",
  status: "completed",
  conclusion: "success",
  createdAt: "2026-12-12T16:10:26Z",
  updatedAt: "2026-12-12T16:26:57Z",
  url: "https://github.com/bpaksi/bloodtower/actions/runs/48995870672",
};

const SAMPLE_JOBS = [
  {
    id: 1,
    name: "scope",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:10:27Z",
    started_at: "2026-12-12T16:10:29Z",
    completed_at: "2026-12-12T16:10:51Z",
    steps: [
      {
        name: "Set up job",
        conclusion: "success",
        started_at: "2026-12-12T16:10:30Z",
        completed_at: "2026-12-12T16:10:32Z",
      },
      {
        name: "Run actions/checkout@v4",
        conclusion: "success",
        started_at: "2026-12-12T16:10:32Z",
        completed_at: "2026-12-12T16:10:43Z",
      },
      {
        name: "classify changes",
        conclusion: "success",
        started_at: "2026-12-12T16:10:43Z",
        completed_at: "2026-12-12T16:10:45Z",
      },
      {
        name: "gitleaks",
        conclusion: "success",
        started_at: "2026-12-12T16:10:45Z",
        completed_at: "2026-12-12T16:10:49Z",
      },
    ],
  },
  {
    id: 2,
    name: "suite",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:10:51Z",
    started_at: "2026-12-12T16:10:53Z",
    completed_at: "2026-12-12T16:14:32Z",
    steps: [
      {
        name: "Run actions/checkout@v4",
        conclusion: "success",
        started_at: "2026-12-12T16:10:54Z",
        completed_at: "2026-12-12T16:11:01Z",
      },
      {
        name: "pnpm install",
        conclusion: "success",
        started_at: "2026-12-12T16:11:15Z",
        completed_at: "2026-12-12T16:11:17Z",
      },
      {
        name: "pnpm check",
        conclusion: "success",
        started_at: "2026-12-12T16:11:17Z",
        completed_at: "2026-12-12T16:14:30Z",
      },
      {
        name: "card lint",
        conclusion: "skipped",
        started_at: "2026-12-12T16:14:30Z",
        completed_at: "2026-12-12T16:14:30Z",
      },
    ],
  },
  {
    id: 3,
    name: "e2e-build",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:10:51Z",
    started_at: "2026-12-12T16:10:53Z",
    completed_at: "2026-12-12T16:11:24Z",
    steps: [
      {
        name: "pnpm install",
        conclusion: "success",
        started_at: "2026-12-12T16:11:05Z",
        completed_at: "2026-12-12T16:11:07Z",
      },
      {
        name: "build",
        conclusion: "success",
        started_at: "2026-12-12T16:11:07Z",
        completed_at: "2026-12-12T16:11:18Z",
      },
      {
        name: "upload web build",
        conclusion: "success",
        started_at: "2026-12-12T16:11:18Z",
        completed_at: "2026-12-12T16:11:21Z",
      },
    ],
  },
  {
    id: 4,
    name: "e2e (1)",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:11:24Z",
    started_at: "2026-12-12T16:11:26Z",
    completed_at: "2026-12-12T16:24:59Z",
    steps: [
      {
        name: "Initialize containers",
        conclusion: "success",
        started_at: "2026-12-12T16:11:28Z",
        completed_at: "2026-12-12T16:11:56Z",
      },
      {
        name: "download web build",
        conclusion: "success",
        started_at: "2026-12-12T16:12:14Z",
        completed_at: "2026-12-12T16:12:18Z",
      },
      {
        name: "playwright e2e (shard 1/4)",
        conclusion: "success",
        started_at: "2026-12-12T16:12:18Z",
        completed_at: "2026-12-12T16:24:55Z",
      },
    ],
  },
  {
    id: 5,
    name: "e2e (2)",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:11:24Z",
    started_at: "2026-12-12T16:11:26Z",
    completed_at: "2026-12-12T16:22:18Z",
    steps: [
      {
        name: "Initialize containers",
        conclusion: "success",
        started_at: "2026-12-12T16:11:28Z",
        completed_at: "2026-12-12T16:11:55Z",
      },
      {
        name: "playwright e2e (shard 2/4)",
        conclusion: "success",
        started_at: "2026-12-12T16:12:04Z",
        completed_at: "2026-12-12T16:22:14Z",
      },
    ],
  },
  {
    id: 6,
    name: "artdesign-e2e",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:10:51Z",
    started_at: "2026-12-12T16:10:53Z",
    completed_at: "2026-12-12T16:12:06Z",
    steps: [
      {
        name: "Initialize containers",
        conclusion: "success",
        started_at: "2026-12-12T16:10:55Z",
        completed_at: "2026-12-12T16:11:23Z",
      },
      {
        name: "artdesign e2e",
        conclusion: "success",
        started_at: "2026-12-12T16:11:35Z",
        completed_at: "2026-12-12T16:12:03Z",
      },
    ],
  },
  {
    id: 7,
    name: "check",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-12T16:24:59Z",
    started_at: "2026-12-12T16:25:01Z",
    completed_at: "2026-12-12T16:25:04Z",
    steps: [
      {
        name: "gate",
        conclusion: "success",
        started_at: "2026-12-12T16:25:02Z",
        completed_at: "2026-12-12T16:25:03Z",
      },
    ],
  },
];

const SAMPLE_LOGS = [
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:18.200Z > bloodtower@0.0.0 check /repo",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:21.400Z > bloodtower@0.0.0 check:repo /repo",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:56.200Z ℹ tests 990",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:56.200Z ℹ pass 990",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:56.200Z ℹ fail 0",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:56.200Z ℹ skipped 0",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:56.200Z ℹ duration_ms 33450",
  "suite\tUNKNOWN STEP\t2026-12-12T16:11:56.500Z packages/rng typecheck$ tsc --noEmit",
  "suite\tUNKNOWN STEP\t2026-12-12T16:12:36.800Z apps/bloodtower/src/web typecheck: Done",
  "suite\tUNKNOWN STEP\t2026-12-12T16:12:37.100Z > bloodtower-engine@0.0.0 test /repo/apps/bloodtower/src/engine",
  "suite\tUNKNOWN STEP\t2026-12-12T16:13:27.900Z ^[[2m Test Files ^[[22m ^[[1m^[[32m79 passed^[[39m^[[22m^[[90m (79)^[[39m",
  "suite\tUNKNOWN STEP\t2026-12-12T16:13:27.900Z ^[[2m      Tests ^[[22m ^[[1m^[[32m990 passed^[[39m^[[22m^[[90m (990)^[[39m",
  "suite\tUNKNOWN STEP\t2026-12-12T16:13:27.900Z ^[[2m   Duration ^[[22m 13.98s^[[2m (tests 39%)^[[22m",
  "suite\tUNKNOWN STEP\t2026-12-12T16:13:30.000Z > bloodtower-web@0.0.0 test /repo/apps/bloodtower/src/web",
  "suite\tUNKNOWN STEP\t2026-12-12T16:14:28.200Z \x1b[2m Test Files \x1b[22m 57 passed (57)",
  "suite\tUNKNOWN STEP\t2026-12-12T16:14:28.200Z \x1b[2m      Tests \x1b[22m 405 passed | 5 skipped | 1 expected fail (411)",
  "suite\tUNKNOWN STEP\t2026-12-12T16:14:28.200Z \x1b[2m   Duration \x1b[22m 7.48s",
  "suite\tUNKNOWN STEP\t2026-12-12T16:14:28.600Z > bloodtower@0.0.0 pack:lint:all /repo",
  "suite\tUNKNOWN STEP\t2026-12-12T16:14:30.100Z All packs valid",
  "artdesign-e2e\tUNKNOWN STEP\t2026-12-12T16:11:48.500Z Running 2 tests using 1 worker",
  "artdesign-e2e\tUNKNOWN STEP\t2026-12-12T16:11:49.500Z   ✓   1 [desktop] › e2e/beats.spec.ts:12:1 › beats list (534ms)",
  "artdesign-e2e\tUNKNOWN STEP\t2026-12-12T16:11:51.000Z   ✓   2 [desktop] › e2e/editors.spec.ts:12:3 › save mood (1.4s)",
  "artdesign-e2e\tUNKNOWN STEP\t2026-12-12T16:12:03.400Z   2 passed (26.8s)",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:12:19.000Z ci-timing: job=e2e-1 shard=1/4 weights=97:57:89:100",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:12:27.300Z Running 3 tests using 2 workers, shard 1 of 4",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:12:40.000Z   ✓   1 [ipad] › tests/c3-building.spec.ts:10:1 › build menu (22.5s)",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:13:10.000Z   ✓   2 [ipad] › tests/c3-building.spec.ts:50:1 › build damage (18.0s)",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:13:11.000Z   -   3 [ipad] › tests/c3-day.spec.ts:932:8 › skipped case",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:24:55.200Z   1 skipped",
  "e2e (1)\tUNKNOWN STEP\t2026-12-12T16:24:55.200Z   2 passed (12.6m)",
  "e2e (2)\tUNKNOWN STEP\t2026-12-12T16:12:05.000Z ci-timing: job=e2e-2 shard=2/4 weights=97:57:89:100",
  "e2e (2)\tUNKNOWN STEP\t2026-12-12T16:12:14.700Z Running 2 tests using 2 workers, shard 2 of 4",
  "e2e (2)\tUNKNOWN STEP\t2026-12-12T16:12:30.000Z   ✓   1 [ipad] › tests/c4-battle.spec.ts:20:3 › fight flow (30.2s)",
  "e2e (2)\tUNKNOWN STEP\t2026-12-12T16:12:45.000Z   ✓   2 [phone] › tests/area-077.spec.ts:15:1 › phone layout (8.5s)",
  "e2e (2)\tUNKNOWN STEP\t2026-12-12T16:22:14.800Z   2 passed (10.1m)",
].join("\n");

describe("ci-timing helpers", () => {
  it("strips both ESC and GitHub sanitized ^[ ANSI sequences", () => {
    assert.equal(stripAnsi("^[[2m Tests ^[[22m ^[[1m^[[32m391 passed^[[39m"), " Tests  391 passed");
    assert.equal(stripAnsi("\x1b[32m✓\x1b[39m ok"), "✓ ok");
  });

  it("parses Playwright and Vitest duration tokens into seconds", () => {
    assert.equal(parseDurationToken("534ms"), 0.534);
    assert.equal(parseDurationToken("10.1s"), 10.1);
    assert.equal(parseDurationToken("12.6m"), 756);
    assert.equal(parseDurationToken("1m 2.5s"), 62.5);
    assert.equal(parseDurationToken("invalid"), null);
    assert.equal(parseDurationToken(""), null);
  });

  it("classifies workflow steps into setup, build, test and other", () => {
    assert.equal(classifyStep("Initialize containers"), "setup");
    assert.equal(classifyStep("pnpm install"), "setup");
    assert.equal(classifyStep("download web build"), "setup");
    assert.equal(classifyStep("build"), "build");
    assert.equal(classifyStep("pnpm check"), "test");
    assert.equal(classifyStep("playwright e2e (shard 3/4)"), "test");
    assert.equal(classifyStep("artdesign e2e"), "test");
    assert.equal(classifyStep("gitleaks"), "other");
    assert.equal(classifyStep("gate"), "other");
  });
});

describe("parseRunLogs and aggregateSpecs", () => {
  it("extracts suite sub-phases, node/vitest counts, playwright shards, and markers", () => {
    const parsed = parseRunLogs(SAMPLE_LOGS);
    assert.equal(parsed.suite.nodeTests.tests, 990);
    assert.equal(parsed.suite.nodeTests.pass, 990);
    assert.equal(parsed.suite.nodeTests.durationSeconds, 33.45);
    assert.equal(parsed.suite.vitestPackages.length, 2);
    assert.equal(parsed.suite.vitestPackages[0].name, "bloodtower-engine");
    assert.equal(parsed.suite.vitestPackages[0].total, 990);
    assert.equal(parsed.suite.vitestPackages[1].skipped, 5);
    assert.equal(parsed.suite.vitestPackages[1].expectedFail, 1);

    assert.equal(parsed.suite.logPhases.biomeSeconds, 3.2);
    assert.equal(parsed.suite.logPhases.checkRepoSeconds, 34.8);
    assert.equal(parsed.suite.logPhases.typecheckSeconds, 40.3);
    assert.equal(parsed.suite.logPhases.unitTestsSeconds, 111.5);
    assert.equal(parsed.suite.logPhases.packLintSeconds, 1.5);

    assert.equal(parsed.playwrightTests.length, 7);
    const e2e1 = parsed.shards.find((s) => s.jobName === "e2e (1)");
    assert.equal(e2e1.listed, 3);
    assert.equal(e2e1.passed, 2);
    assert.equal(e2e1.skipped, 1);
    assert.equal(e2e1.playwrightWallSeconds, 756);
    assert.equal(e2e1.shardWeights, "97:57:89:100");

    const specs = aggregateSpecs(parsed.playwrightTests);
    assert.equal(specs[0].spec, "tests/c3-building.spec.ts");
    assert.equal(specs[0].totalTestSeconds, 40.5);
    assert.equal(specs[0].testCount, 2);
    assert.equal(specs[1].spec, "tests/c4-battle.spec.ts");
  });
});

describe("analyzeRun", () => {
  it("withholds totals and parity when an executed shard log is missing", () => {
    const run = (logText) => analyzeRun({ run: SAMPLE_RUN, jobs: SAMPLE_JOBS, logText });
    const complete = run(SAMPLE_LOGS);
    const partial = run(
      SAMPLE_LOGS.split("\n")
        .filter((line) => !line.startsWith("e2e (2)"))
        .join("\n"),
    );
    assert.ok(partial.missingData.some((item) => item.includes("e2e (2)")));
    assert.equal(partial.observed.testCounts.bloodtowerE2e, null);
    assert.equal(partial.observed.testCounts.grandTotal, null);
    assert.equal(partial.observed.testCounts.artdesignE2e.listed, 2);
    const comparison = compareReports([complete], [partial]);
    assert.deepEqual(comparison.testCountParity.drops, []);
    assert.equal(comparison.testCountParity.ok, null);
  });

  it("separates observed durations, estimates, and missing data cleanly", () => {
    const report = analyzeRun({
      run: SAMPLE_RUN,
      jobs: SAMPLE_JOBS,
      timing: { billable: { UBUNTU: { total_ms: 0 } } },
      logText: SAMPLE_LOGS,
      pr: { number: 1064, title: "test pr", state: "MERGED", url: "https://example.test/pr/1064" },
      capturedAt: "2026-12-13T14:00:00Z",
    });

    // Observed elapsed: 16:10:26Z -> 16:25:04Z = 878s
    assert.equal(report.observed.elapsedSeconds, 878);
    assert.equal(report.observed.totalQueueSeconds, 14);
    assert.equal(report.observed.phases.buildSeconds, 11);
    assert.equal(report.observed.shardSpread.spreadSeconds, 150);
    assert.equal(report.observed.shardSpread.slowestShard, "e2e (1)");
    assert.equal(report.observed.shardSpread.fastestShard, "e2e (2)");

    // Test counts rolled up across all suites
    assert.equal(report.observed.testCounts.nodeTests.total, 990);
    assert.equal(report.observed.testCounts.vitest.total, 1401);
    assert.equal(report.observed.testCounts.bloodtowerE2e.listed, 5);
    assert.equal(report.observed.testCounts.artdesignE2e.listed, 2);
    assert.equal(report.observed.testCounts.grandTotal, 2398);

    // Estimates are separated from observed metrics
    assert.equal(report.estimates.queueSecondsFromDependencies, null);
    assert.ok(report.estimates.billedRunnerMinutes.value > report.observed.aggregateRunnerMinutes);
    assert.equal(report.estimates.artdesignPreTestBuildAndStartupSeconds.value, 13.5);
    assert.equal(report.estimates.e2eShardStartupSeconds.length, 2);

    // Missing data identifies public-repo billable=0 and bundled steps, but not shard weights
    assert.ok(report.missingData.some((m) => m.includes("billable.UBUNTU.total_ms=0")));
    assert.ok(report.missingData.some((m) => m.includes("artdesign-e2e")));
    assert.ok(!report.missingData.some((m) => m.includes("PWTEST_SHARD_WEIGHTS")));

    const md = formatMarkdownReport([report]);
    assert.match(md, /## Observed Run Summary/);
    assert.match(md, /### Estimates \(Separated from Observed Durations\)/);
    assert.match(md, /### Missing Data/);
    assert.match(md, /`tests\/c3-building\.spec\.ts`/);
  });

  it("falls back to estimated queue times and reports missing data when job.created_at is absent", () => {
    const jobsWithoutCreatedAt = SAMPLE_JOBS.map(({ created_at: _unused, ...rest }) => rest);
    const report = analyzeRun({
      run: SAMPLE_RUN,
      jobs: jobsWithoutCreatedAt,
      timing: null,
      logText: null,
    });

    assert.equal(report.source.hasJobCreatedAt, false);
    assert.equal(report.source.hasLogs, false);
    assert.equal(report.observed.totalQueueSeconds, null);
    assert.equal(report.observed.testCounts, null);
    assert.deepEqual(report.observed.slowestSpecs, []);
    assert.ok(report.estimates.queueSecondsFromDependencies !== null);
    assert.ok(report.estimates.queueSecondsFromDependencies.totalSeconds >= 0);
    assert.ok(report.missingData.some((m) => m.includes("job.created_at")));
    assert.ok(report.missingData.some((m) => m.includes("Workflow run logs were not available")));
  });

  it("ignores skipped jobs in runner minutes and elapsed span", () => {
    const liteJobs = [
      SAMPLE_JOBS[0],
      {
        id: 2,
        name: "e2e-build",
        status: "completed",
        conclusion: "skipped",
        created_at: "2026-12-12T16:10:51Z",
        started_at: "2026-12-12T16:10:51Z",
        completed_at: "2026-12-12T16:10:51Z",
        steps: [],
      },
    ];
    const report = analyzeRun({
      run: SAMPLE_RUN,
      jobs: liteJobs,
      timing: { billable: { UBUNTU: { total_ms: 0 } } },
      logText: "",
    });
    assert.equal(report.observed.aggregateRunnerSeconds, 22);
    assert.equal(report.observed.elapsedSeconds, 25);
  });
});

describe("compareReports and CLI args", () => {
  it("computes before/after deltas and detects test count drops", () => {
    const before = analyzeRun({
      run: SAMPLE_RUN,
      jobs: SAMPLE_JOBS,
      timing: { billable: { UBUNTU: { total_ms: 0 } } },
      logText: SAMPLE_LOGS,
    });

    const fasterJobs = SAMPLE_JOBS.map((j) => {
      if (j.name === "e2e (1)") return { ...j, completed_at: "2026-12-12T16:22:59Z" };
      if (j.name === "check") {
        return {
          ...j,
          created_at: "2026-12-12T16:22:59Z",
          started_at: "2026-12-12T16:23:01Z",
          completed_at: "2026-12-12T16:23:04Z",
        };
      }
      return j;
    });
    const smallerLogs = SAMPLE_LOGS.replace("Running 3 tests", "Running 2 tests").replace(
      "2 passed (12.6m)",
      "2 passed (10.6m)",
    );
    const after = analyzeRun({
      run: { ...SAMPLE_RUN, databaseId: 49000000000 },
      jobs: fasterJobs,
      timing: { billable: { UBUNTU: { total_ms: 0 } } },
      logText: smallerLogs,
    });

    const cmp = compareReports([before], [after]);
    assert.equal(cmp.deltas.elapsedSeconds, -120);
    assert.equal(cmp.deltas.shardSpreadSeconds, -120);
    assert.equal(cmp.testCountParity.ok, false);
    assert.match(cmp.testCountParity.drops[0], /Bloodtower e2e dropped from 5 to 4/);

    const md = formatMarkdownComparison(cmp);
    assert.match(md, /# CI Timing Comparison \(Before vs After\)/);
    assert.match(md, /Parity check: \*\*WARNING\*\*/);
    assert.match(md, /## Slowest Specs Comparison/);

    const sameParity = compareReports([before], [before]);
    assert.equal(sameParity.testCountParity.ok, true);
    assert.deepEqual(sameParity.testCountParity.drops, []);
    assert.match(formatMarkdownComparison(sameParity), /Parity check: \*\*PASS\*\*/);
  });

  it("parses report and compare CLI arguments", () => {
    const r = parseArgs([
      "report",
      "--pr",
      "1064",
      "--pr",
      "1065",
      "--format",
      "json",
      "--no-logs",
    ]);
    assert.equal(r.command, "report");
    assert.deepEqual(r.prs, [1064, 1065]);
    assert.equal(r.format, "json");
    assert.equal(r.includeLogs, false);

    const c = parseArgs(["compare", "--before", "base.json", "--after", "run:12345"]);
    assert.equal(c.command, "compare");
    assert.deepEqual(c.before, ["base.json"]);
    assert.deepEqual(c.after, ["run:12345"]);
  });
});
