// Repeatable CI timing baseline and before/after comparison tool (issue #1074).
//
// Captures comparable job queue, setup, build and test times, slowest Playwright specs,
// wall-clock elapsed time, aggregate runner minutes, and test counts across Bloodtower CI runs.
// Observed durations, derived estimates, and missing data are always reported separately.
//
// Usage:
//   node scripts/ci-timing.mjs report --pr 1064 --pr 1065 --pr 1067 [--format markdown|json] [--out <file>]
//   node scripts/ci-timing.mjs report --run 48995870672 [--workflow check.yml] [--no-logs] [--top 15]
//   node scripts/ci-timing.mjs report --input baseline.json [--format markdown|json]
//   node scripts/ci-timing.mjs compare --before <file|run:id|pr:n> --after <file|run:id|pr:n> [--format markdown|json]
//
// Reads GitHub Actions data via `gh` CLI (read-only; never mutates GitHub or git state).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_VERSION = 1;
export const DEFAULT_REPO = "bpaksi/bloodtower";
export const DEFAULT_WORKFLOW = "check.yml";
export const DEFAULT_TOP_SPECS = 15;
export const DEFAULT_TOP_TESTS = 10;

const SETUP_STEP_PATTERNS = [
  /^set up job$/i,
  /^initialize containers$/i,
  /^run actions\/checkout/i,
  /^git safe directory$/i,
  /^pnpm setup$/i,
  /^node setup$/i,
  /^bluetooth and udev headers$/i,
  /^pnpm install$/i,
  /^download web build$/i,
];

const BUILD_STEP_PATTERNS = [/^build$/i];

const TEST_STEP_PATTERNS = [
  /^pnpm check$/i,
  /^card lint$/i,
  /^pack checks$/i,
  /^playwright e2e\b/i,
  /^artdesign e2e$/i,
];

const ESC = String.fromCharCode(27);
const ANSI_RE = new RegExp(`(?:${ESC}|\\^\\[)\\[[0-9;]*[A-Za-z]`, "g");

/** Strip both real ANSI escapes and GitHub Actions' sanitized `^[` escapes. */
export const stripAnsi = (text) => String(text ?? "").replace(ANSI_RE, "");

/** Parse an ISO timestamp into epoch ms, or null if absent/invalid. */
export const parseIsoMs = (value) => {
  if (!value || typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

/** Non-negative whole/fractional seconds between two ISO timestamps, or null. */
export const diffSeconds = (startIso, endIso) => {
  const start = parseIsoMs(startIso);
  const end = parseIsoMs(endIso);
  if (start === null || end === null) return null;
  return Math.max(0, round3((end - start) / 1000));
};

export const round1 = (n) => Math.round(n * 10) / 10;
export const round2 = (n) => Math.round(n * 100) / 100;
export const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Parse a Playwright or Vitest duration token into seconds (`534ms`, `10.1s`, `12.6m`, `1m 2.5s`,
 * `1h 2m`). Returns null if unrecognized.
 */
export const parseDurationToken = (raw) => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const compound =
    /^(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m(?!s))?\s*(?:(\d+(?:\.\d+)?)s)?\s*(?:(\d+(?:\.\d+)?)ms)?$/i.exec(
      trimmed,
    );
  if (compound && (compound[1] || compound[2] || compound[3] || compound[4])) {
    const hours = Number(compound[1] ?? 0);
    const mins = Number(compound[2] ?? 0);
    const secs = Number(compound[3] ?? 0);
    const ms = Number(compound[4] ?? 0);
    return round3(hours * 3600 + mins * 60 + secs + ms / 1000);
  }
  return null;
};

/** Classify a GitHub Actions step name into setup | build | test | other. */
export const classifyStep = (stepName) => {
  const name = String(stepName ?? "").trim();
  if (SETUP_STEP_PATTERNS.some((re) => re.test(name))) return "setup";
  if (BUILD_STEP_PATTERNS.some((re) => re.test(name))) return "build";
  if (TEST_STEP_PATTERNS.some((re) => re.test(name))) return "test";
  return "other";
};

/** Format seconds into a compact human string (`45.2s`, `14m 36s`, `—`). */
export const formatSeconds = (seconds) => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  if (seconds < 60) {
    return Number.isInteger(seconds) ? `${seconds}s` : `${round1(seconds)}s`;
  }
  const totalRounded = Math.round(seconds);
  const mins = Math.floor(totalRounded / 60);
  const secs = totalRounded % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
};

export const formatMinutes = (minutes) => {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return "—";
  return `${round1(minutes).toFixed(1)} min`;
};

export const formatDelta = (before, after, unit = "s") => {
  if (
    before === null ||
    before === undefined ||
    after === null ||
    after === undefined ||
    !Number.isFinite(before) ||
    !Number.isFinite(after)
  ) {
    return "—";
  }
  const diff = round2(after - before);
  const sign = diff > 0 ? "+" : "";
  const pct = before !== 0 ? ` (${sign}${round1((diff / before) * 100)}%)` : "";
  if (unit === "min") return `${sign}${round1(diff).toFixed(1)} min${pct}`;
  if (unit === "count") return `${sign}${Math.round(diff)}`;
  return `${sign}${round1(diff)}s${pct}`;
};

/**
 * Parse a `gh run view --log` line into `{ jobName, stepName, timestamp, message }`.
 * Handles both tab-delimited `gh run view --log` output and raw timestamped lines.
 */
const parseLogLine = (rawLine) => {
  const clean = stripAnsi(rawLine).replace(/\r$/, "");
  const firstTab = clean.indexOf("\t");
  if (firstTab === -1) return null;
  const secondTab = clean.indexOf("\t", firstTab + 1);
  if (secondTab === -1) return null;
  const jobName = clean.slice(0, firstTab).trim();
  const stepName = clean.slice(firstTab + 1, secondTab).trim();
  const rest = clean.slice(secondTab + 1).replace(/^\uFEFF/, "");
  const tsMatch = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s?(.*)$/.exec(rest);
  if (!tsMatch) {
    return { jobName, stepName, timestamp: null, message: rest };
  }
  return { jobName, stepName, timestamp: tsMatch[1], message: tsMatch[2] };
};

const STATUS_BY_SYMBOL = new Map([
  ["✓", "passed"],
  ["✘", "failed"],
  ["×", "failed"],
  ["-", "skipped"],
  ["°", "flaky"],
  ["±", "flaky"],
]);

/**
 * Parse Playwright `list` reporter lines, shard summaries, `ci-timing:` markers, and `suite`
 * (`node --test` + Vitest + sub-phase boundaries) from a workflow run's combined logs.
 */
export const parseRunLogs = (logText) => {
  const shards = new Map();
  const playwrightTests = [];
  const timingMarkers = [];

  // Suite parsing state
  let currentVitestPkg = null;
  let currentVitestFiles = null;
  const vitestPackages = [];
  const nodeTests = {
    tests: null,
    pass: null,
    fail: null,
    skipped: null,
    cancelled: null,
    todo: null,
    durationSeconds: null,
  };
  const suiteMarks = {
    checkStart: null,
    checkRepoStart: null,
    nodeTestEnd: null,
    typecheckStart: null,
    typecheckEnd: null,
    unitTestStart: null,
    packLintStart: null,
    suiteLastLine: null,
  };

  const ensureShard = (jobName) => {
    let entry = shards.get(jobName);
    if (!entry) {
      entry = {
        jobName,
        suite: jobName === "artdesign-e2e" ? "artdesign" : "bloodtower",
        shard: null,
        shardTotal: null,
        workers: null,
        listed: null,
        passed: 0,
        failed: 0,
        skipped: 0,
        flaky: 0,
        didNotRun: 0,
        playwrightWallSeconds: null,
        sumTestSeconds: 0,
        runningLineTimestamp: null,
        summaryLineTimestamp: null,
        shardWeights: null,
      };
      shards.set(jobName, entry);
    }
    return entry;
  };

  const lines = String(logText ?? "").split("\n");
  for (const rawLine of lines) {
    const parsed = parseLogLine(rawLine);
    if (!parsed) continue;
    const { jobName, timestamp, message } = parsed;
    const trimmed = message.trim();

    // Structured `ci-timing:` markers added by check.yml (issue #1074).
    const markerMatch = /^ci-timing:\s+(.+)$/.exec(trimmed);
    if (markerMatch) {
      const fields = {};
      for (const pair of markerMatch[1].matchAll(/([a-z_]+)=([^\s]+)/g)) {
        fields[pair[1]] = pair[2];
      }
      timingMarkers.push({ jobName, timestamp, ...fields });
      if (fields.weights && (jobName.startsWith("e2e (") || jobName === "artdesign-e2e")) {
        ensureShard(jobName).shardWeights = fields.weights;
      }
      continue;
    }

    // Playwright jobs: e2e (1..N) and artdesign-e2e.
    if (/^e2e \(\d+\)$/.test(jobName) || jobName === "artdesign-e2e") {
      const shard = ensureShard(jobName);
      const runMatch =
        /^Running (\d+) tests? using (\d+) workers?(?:, shard (\d+) of (\d+))?$/.exec(trimmed);
      if (runMatch) {
        shard.listed = Number(runMatch[1]);
        shard.workers = Number(runMatch[2]);
        if (runMatch[3]) shard.shard = Number(runMatch[3]);
        if (runMatch[4]) shard.shardTotal = Number(runMatch[4]);
        shard.runningLineTimestamp ??= timestamp;
        continue;
      }

      // Individual Playwright list line:
      // `  ✓   2 [ipad] › tests/c3-event.spec.ts:464:3 › suite › test title (10.1s)`
      // `  -  133 [ipad] › tests/c3-day.spec.ts:932:8 › suite › test title`
      const testMatch =
        /^\s*([✓✘×\-°±])\s+(\d+)\s+\[([^\]]+)\]\s+›\s+([^\s:]+):(\d+):\d+\s+›\s+(.+)$/.exec(
          message,
        );
      if (testMatch) {
        const status = STATUS_BY_SYMBOL.get(testMatch[1]) ?? "unknown";
        const project = testMatch[3];
        const spec = testMatch[4];
        const line = Number(testMatch[5]);
        let title = testMatch[6].trim();
        let durationSeconds = null;
        const durMatch = /\s+\(([^()]+)\)$/.exec(title);
        if (durMatch) {
          const parsedDur = parseDurationToken(durMatch[1]);
          if (parsedDur !== null) {
            durationSeconds = parsedDur;
            title = title.slice(0, durMatch.index).trim();
          }
        }
        if (durationSeconds !== null) {
          shard.sumTestSeconds = round3(shard.sumTestSeconds + durationSeconds);
        }
        playwrightTests.push({
          suite: shard.suite,
          jobName,
          shard: shard.shard,
          project,
          spec,
          line,
          title,
          status,
          durationSeconds,
        });
        continue;
      }

      // Playwright footer counts:
      // `  1 skipped`
      // `  139 passed (12.6m)`
      const summaryMatch =
        /^\s{2}(\d+)\s+(passed|failed|skipped|flaky|did not run)(?:\s+\(([^()]+)\))?$/.exec(
          message,
        );
      if (summaryMatch) {
        const count = Number(summaryMatch[1]);
        const kind = summaryMatch[2];
        if (kind === "passed") shard.passed = count;
        else if (kind === "failed") shard.failed = count;
        else if (kind === "skipped") shard.skipped = count;
        else if (kind === "flaky") shard.flaky = count;
        else if (kind === "did not run") shard.didNotRun = count;
        if (summaryMatch[3]) {
          const wall = parseDurationToken(summaryMatch[3]);
          if (wall !== null) shard.playwrightWallSeconds = wall;
          shard.summaryLineTimestamp = timestamp;
        }
        continue;
      }
    }

    // Suite (`pnpm check`) job logs.
    if (jobName === "suite") {
      if (timestamp) suiteMarks.suiteLastLine = timestamp;
      if (/^> bloodtower@\S+ check(?:\s|$)/.test(trimmed)) {
        suiteMarks.checkStart ??= timestamp;
      } else if (/^> bloodtower@\S+ check:repo(?:\s|$)/.test(trimmed)) {
        suiteMarks.checkRepoStart ??= timestamp;
      } else if (/typecheck\$\s/.test(trimmed)) {
        suiteMarks.typecheckStart ??= timestamp;
      } else if (/typecheck:\s+Done$/.test(trimmed)) {
        suiteMarks.typecheckEnd = timestamp;
      } else if (/^> bloodtower@\S+ pack:lint:all(?:\s|$)/.test(trimmed)) {
        suiteMarks.packLintStart ??= timestamp;
      }

      const nodeMetric = /^ℹ (tests|pass|fail|cancelled|skipped|todo|duration_ms) ([0-9.]+)$/.exec(
        trimmed,
      );
      if (nodeMetric) {
        const [, key, rawVal] = nodeMetric;
        const val = Number(rawVal);
        if (key === "duration_ms") {
          nodeTests.durationSeconds = round3(val / 1000);
          suiteMarks.nodeTestEnd = timestamp;
        } else {
          nodeTests[key] = val;
        }
        continue;
      }

      const pkgMatch = /^> (\S+)@\S+ test\b/.exec(trimmed);
      if (pkgMatch) {
        currentVitestPkg = pkgMatch[1];
        currentVitestFiles = null;
        suiteMarks.unitTestStart ??= timestamp;
        continue;
      }

      const filesMatch = /^Test Files\s+.*\((\d+)\)$/.exec(trimmed);
      if (filesMatch && currentVitestPkg) {
        currentVitestFiles = Number(filesMatch[1]);
        continue;
      }

      const testsMatch = /^Tests\s+(.+)\((\d+)\)$/.exec(trimmed);
      if (testsMatch && currentVitestPkg) {
        const detail = testsMatch[1];
        const total = Number(testsMatch[2]);
        const extract = (re) => {
          const m = re.exec(detail);
          return m ? Number(m[1]) : 0;
        };
        vitestPackages.push({
          name: currentVitestPkg,
          files: currentVitestFiles,
          total,
          passed: extract(/(\d+)\s+passed/),
          failed: extract(/(\d+)\s+failed/),
          skipped: extract(/(\d+)\s+skipped/),
          expectedFail: extract(/(\d+)\s+expected fail/),
          durationSeconds: null,
        });
        continue;
      }

      const vitestDurMatch = /^Duration\s+([0-9.]+(?:ms|s|m))\b/.exec(trimmed);
      if (vitestDurMatch && vitestPackages.length > 0) {
        const last = vitestPackages[vitestPackages.length - 1];
        if (last.durationSeconds === null && last.name === currentVitestPkg) {
          last.durationSeconds = parseDurationToken(vitestDurMatch[1]);
        }
      }
    }
  }

  // Backfill shard numbers from job name `e2e (N)` if not present in log line.
  for (const shard of shards.values()) {
    if (shard.shard === null) {
      const m = /^e2e \((\d+)\)$/.exec(shard.jobName);
      if (m) shard.shard = Number(m[1]);
    }
  }

  const logPhases = {
    biomeSeconds: diffSeconds(suiteMarks.checkStart, suiteMarks.checkRepoStart),
    checkRepoSeconds: diffSeconds(suiteMarks.checkRepoStart, suiteMarks.nodeTestEnd),
    typecheckSeconds: diffSeconds(suiteMarks.typecheckStart, suiteMarks.typecheckEnd),
    unitTestsSeconds: diffSeconds(suiteMarks.unitTestStart, suiteMarks.packLintStart),
    packLintSeconds: diffSeconds(suiteMarks.packLintStart, suiteMarks.suiteLastLine),
  };

  return {
    shards: [...shards.values()],
    playwrightTests,
    timingMarkers,
    suite: {
      nodeTests: nodeTests.tests === null ? null : nodeTests,
      vitestPackages,
      logPhases,
    },
  };
};

/** Aggregate individual Playwright test observations by spec file and sort slowest-first. */
export const aggregateSpecs = (playwrightTests) => {
  const bySpec = new Map();
  for (const t of playwrightTests) {
    const key = `${t.suite}:${t.spec}`;
    let entry = bySpec.get(key);
    if (!entry) {
      entry = {
        suite: t.suite,
        spec: t.spec,
        testCount: 0,
        passedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        flakyCount: 0,
        totalTestSeconds: 0,
        maxTestSeconds: 0,
        projects: new Set(),
        shards: new Set(),
      };
      bySpec.set(key, entry);
    }
    entry.testCount += 1;
    if (t.status === "passed") entry.passedCount += 1;
    else if (t.status === "skipped") entry.skippedCount += 1;
    else if (t.status === "failed") entry.failedCount += 1;
    else if (t.status === "flaky") entry.flakyCount += 1;
    if (t.durationSeconds !== null) {
      entry.totalTestSeconds = round3(entry.totalTestSeconds + t.durationSeconds);
      if (t.durationSeconds > entry.maxTestSeconds) entry.maxTestSeconds = t.durationSeconds;
    }
    entry.projects.add(t.project);
    if (t.shard !== null && t.shard !== undefined) entry.shards.add(t.shard);
  }

  return [...bySpec.values()]
    .map((entry) => {
      const timed = entry.testCount - entry.skippedCount;
      return {
        suite: entry.suite,
        spec: entry.spec,
        testCount: entry.testCount,
        passedCount: entry.passedCount,
        skippedCount: entry.skippedCount,
        failedCount: entry.failedCount,
        flakyCount: entry.flakyCount,
        totalTestSeconds: round2(entry.totalTestSeconds),
        maxTestSeconds: round2(entry.maxTestSeconds),
        avgTestSeconds: timed > 0 ? round2(entry.totalTestSeconds / timed) : 0,
        projects: [...entry.projects].sort(),
        shards: [...entry.shards].sort((a, b) => a - b),
      };
    })
    .sort((a, b) => b.totalTestSeconds - a.totalTestSeconds || a.spec.localeCompare(b.spec));
};

/** Normalize a GitHub job object from either REST API (`snake_case`) or `gh run view --json` (`camelCase`). */
const normalizeJob = (rawJob) => {
  const createdAt = rawJob.created_at ?? rawJob.createdAt ?? null;
  const startedAt = rawJob.started_at ?? rawJob.startedAt ?? null;
  const completedAt = rawJob.completed_at ?? rawJob.completedAt ?? null;
  const rawSteps = Array.isArray(rawJob.steps) ? rawJob.steps : [];

  const phases = { setupSeconds: 0, buildSeconds: 0, testSeconds: 0, otherSeconds: 0 };
  const steps = rawSteps.map((step) => {
    const sStart = step.started_at ?? step.startedAt ?? null;
    const sEnd = step.completed_at ?? step.completedAt ?? null;
    const conclusion = step.conclusion ?? null;
    const category = classifyStep(step.name);
    const durationSeconds = conclusion === "skipped" ? 0 : (diffSeconds(sStart, sEnd) ?? 0);
    if (conclusion !== "skipped") {
      phases[`${category}Seconds`] = round3(phases[`${category}Seconds`] + durationSeconds);
    }
    return {
      name: step.name,
      category,
      conclusion,
      startedAt: sStart,
      completedAt: sEnd,
      durationSeconds,
    };
  });

  const durationSeconds = rawJob.conclusion === "skipped" ? 0 : diffSeconds(startedAt, completedAt);
  const queueSeconds = rawJob.conclusion === "skipped" ? 0 : diffSeconds(createdAt, startedAt);

  return {
    id: rawJob.id ?? rawJob.databaseId ?? null,
    name: rawJob.name,
    status: rawJob.status ?? null,
    conclusion: rawJob.conclusion ?? null,
    url: rawJob.html_url ?? rawJob.url ?? null,
    createdAt,
    startedAt,
    completedAt,
    queueSeconds,
    durationSeconds,
    phases: {
      setupSeconds: round2(phases.setupSeconds),
      buildSeconds: round2(phases.buildSeconds),
      testSeconds: round2(phases.testSeconds),
      otherSeconds: round2(phases.otherSeconds),
    },
    steps,
  };
};

/**
 * Estimate queue time from upstream job dependencies when GitHub's `job.created_at` is absent.
 * Never mixed into `observed`; stored strictly under `estimates`.
 */
const estimateQueueFromDependencies = (jobs, runCreatedAt) => {
  const byName = new Map(jobs.map((j) => [j.name, j]));
  const upstreamCompleted = (jobName) => {
    if (jobName === "scope") return runCreatedAt;
    if (jobName === "suite" || jobName === "e2e-build" || jobName === "artdesign-e2e") {
      return byName.get("scope")?.completedAt ?? runCreatedAt;
    }
    if (/^e2e \(\d+\)$/.test(jobName)) {
      return byName.get("e2e-build")?.completedAt ?? runCreatedAt;
    }
    if (jobName === "check") {
      const doneTimes = jobs
        .filter((j) => j.name !== "check" && j.conclusion !== "skipped")
        .map((j) => parseIsoMs(j.completedAt))
        .filter((ms) => ms !== null);
      return doneTimes.length > 0 ? new Date(Math.max(...doneTimes)).toISOString() : null;
    }
    return runCreatedAt;
  };

  const estimatedJobs = [];
  let totalSeconds = 0;
  for (const job of jobs) {
    if (job.conclusion === "skipped") continue;
    const readyAt = upstreamCompleted(job.name);
    const est = diffSeconds(readyAt, job.startedAt);
    estimatedJobs.push({
      name: job.name,
      readyAt,
      startedAt: job.startedAt,
      estimatedQueueSeconds: est,
    });
    if (est !== null) totalSeconds = round2(totalSeconds + est);
  }
  return {
    totalSeconds,
    jobs: estimatedJobs,
    basis:
      "inferred from upstream workflow job completedAt (or run createdAt) to job startedAt because job.created_at was unavailable",
  };
};

/**
 * Build a complete, structured timing report from raw run metadata, jobs, optional timing API
 * response, and optional raw run logs. Pure and deterministic — ideal for unit testing and offline
 * replay.
 */
export const analyzeRun = ({
  run,
  jobs: rawJobs,
  timing = null,
  logText = null,
  pr = null,
  repo = DEFAULT_REPO,
  topSpecs = DEFAULT_TOP_SPECS,
  topTests = DEFAULT_TOP_TESTS,
  capturedAt = new Date().toISOString(),
}) => {
  const jobs = (rawJobs ?? []).map(normalizeJob);
  const activeJobs = jobs.filter((j) => j.conclusion !== "skipped");
  const missingData = [];

  // Observed timestamps & elapsed calculations.
  const runCreatedMs = parseIsoMs(run.createdAt ?? run.created_at);
  const startMsList = activeJobs.map((j) => parseIsoMs(j.startedAt)).filter((v) => v !== null);
  const endMsList = activeJobs.map((j) => parseIsoMs(j.completedAt)).filter((v) => v !== null);
  const earliestStartMs = startMsList.length > 0 ? Math.min(...startMsList) : null;
  const latestEndMs = endMsList.length > 0 ? Math.max(...endMsList) : null;

  const elapsedSeconds =
    runCreatedMs !== null && latestEndMs !== null
      ? Math.max(0, round2((latestEndMs - runCreatedMs) / 1000))
      : diffSeconds(run.createdAt ?? run.created_at, run.updatedAt ?? run.updated_at);
  const executionSpanSeconds =
    earliestStartMs !== null && latestEndMs !== null
      ? Math.max(0, round2((latestEndMs - earliestStartMs) / 1000))
      : null;

  let aggregateRunnerSeconds = 0;
  let observedQueueSum = 0;
  const jobsMissingCreatedAt = [];
  const totalPhases = { setupSeconds: 0, buildSeconds: 0, testSeconds: 0, otherSeconds: 0 };

  for (const job of activeJobs) {
    if (job.durationSeconds !== null) {
      aggregateRunnerSeconds = round2(aggregateRunnerSeconds + job.durationSeconds);
    }
    if (job.queueSeconds !== null) {
      observedQueueSum = round2(observedQueueSum + job.queueSeconds);
    } else {
      jobsMissingCreatedAt.push(job.name);
    }
    totalPhases.setupSeconds = round2(totalPhases.setupSeconds + job.phases.setupSeconds);
    totalPhases.buildSeconds = round2(totalPhases.buildSeconds + job.phases.buildSeconds);
    totalPhases.testSeconds = round2(totalPhases.testSeconds + job.phases.testSeconds);
    totalPhases.otherSeconds = round2(totalPhases.otherSeconds + job.phases.otherSeconds);
  }

  const hasJobCreatedAt = activeJobs.length > 0 && jobsMissingCreatedAt.length === 0;
  if (jobsMissingCreatedAt.length > 0) {
    missingData.push(
      `Observed job queue time unavailable for ${jobsMissingCreatedAt.length} job(s) (${jobsMissingCreatedAt.join(", ")}): job.created_at was not returned by the data source.`,
    );
  }

  // GitHub Actions billable minutes check.
  const billableUbuntuMs = timing?.billable?.UBUNTU?.total_ms ?? null;
  if (timing === null) {
    missingData.push(
      "GitHub Actions /timing API response was not fetched; billed runner minutes are estimated from job durations.",
    );
  } else if (billableUbuntuMs === 0) {
    missingData.push(
      "GitHub Actions /timing API returned billable.UBUNTU.total_ms=0 (standard for public repositories); GitHub-billed runner minutes cannot be observed directly and are reported as an estimate.",
    );
  }

  const billedMinutesEstimate = activeJobs.reduce(
    (sum, job) => sum + (job.durationSeconds ? Math.ceil(job.durationSeconds / 60) : 0),
    0,
  );

  // Parse logs if available.
  const hasLogs = typeof logText === "string" && logText.length > 0;
  const parsedLogs = hasLogs ? parseRunLogs(logText) : null;
  if (!hasLogs) {
    missingData.push(
      "Workflow run logs were not available; slowest Playwright specs, per-shard test counts, Vitest/node test counts, and suite sub-phase durations are missing.",
    );
  }

  // Build shard and artdesign summaries by merging job steps + log data.
  const jobByName = new Map(jobs.map((j) => [j.name, j]));
  const e2eShards = [];
  let artdesignE2e = null;
  const e2eShardStartupEstimates = [];
  let artdesignStartupEstimate = null;

  if (parsedLogs) {
    for (const shard of parsedLogs.shards) {
      const job = jobByName.get(shard.jobName);
      const testStep = job?.steps.find((s) => s.category === "test") ?? null;
      const stepSeconds = testStep?.durationSeconds ?? null;
      const preTestSeconds =
        testStep?.startedAt && shard.runningLineTimestamp
          ? diffSeconds(testStep.startedAt, shard.runningLineTimestamp)
          : null;

      if (shard.suite === "artdesign") {
        artdesignE2e = {
          jobName: shard.jobName,
          workers: shard.workers,
          listed: shard.listed,
          passed: shard.passed,
          failed: shard.failed,
          skipped: shard.skipped,
          flaky: shard.flaky,
          playwrightWallSeconds: shard.playwrightWallSeconds,
          sumTestSeconds: round2(shard.sumTestSeconds),
          stepSeconds,
        };
        if (preTestSeconds !== null) {
          artdesignStartupEstimate = {
            value: round2(preTestSeconds),
            basis:
              "log timestamp delta from `artdesign e2e` step start to `Running N tests` (bundles temp pack copy, `next build`, and `next start`)",
          };
        }
      } else {
        e2eShards.push({
          jobName: shard.jobName,
          shard: shard.shard,
          shardTotal: shard.shardTotal,
          workers: shard.workers,
          listed: shard.listed,
          passed: shard.passed,
          failed: shard.failed,
          skipped: shard.skipped,
          flaky: shard.flaky,
          didNotRun: shard.didNotRun,
          playwrightWallSeconds: shard.playwrightWallSeconds,
          sumTestSeconds: round2(shard.sumTestSeconds),
          stepSeconds,
          jobDurationSeconds: job?.durationSeconds ?? null,
          shardWeights: shard.shardWeights,
        });
        if (preTestSeconds !== null) {
          e2eShardStartupEstimates.push({
            jobName: shard.jobName,
            value: round2(preTestSeconds),
            basis:
              "log timestamp delta from shard step start to `Running N tests` (fixture:compile + mock server boot)",
          });
        }
      }
    }
    e2eShards.sort((a, b) => (a.shard ?? 999) - (b.shard ?? 999));
    e2eShardStartupEstimates.sort((a, b) => a.jobName.localeCompare(b.jobName));
  }

  // Missing-data notes for known structural observability gaps in check.yml.
  if (activeJobs.some((j) => j.name === "artdesign-e2e")) {
    missingData.push(
      "`artdesign-e2e` runs `next build && next start` inside Playwright's `webServer` within the single `artdesign e2e` step; build duration is not separately observable from GitHub step timestamps.",
    );
  }
  if (activeJobs.some((j) => j.name === "suite")) {
    missingData.push(
      "`suite` runs Biome, `check:repo`, `typecheck`, workspace unit tests, and `pack:lint:all` inside one `pnpm check` step; sub-phase durations come from log line timestamps rather than GitHub step API.",
    );
  }
  if (hasLogs && e2eShards.length > 0 && e2eShards.every((s) => s.shardWeights === null)) {
    missingData.push(
      "`PWTEST_SHARD_WEIGHTS` was not emitted in this run's logs (pre-instrumentation historical run); weights must be read from `.github/workflows/check.yml` at `headSha`.",
    );
  }
  if (hasLogs && (e2eShards.length > 0 || artdesignE2e !== null)) {
    missingData.push(
      "Passing Playwright runs do not upload JSON timing artifacts; per-test durations are parsed from `list` reporter text logs (100ms display precision above 1s, subject to GitHub log retention).",
    );
  }

  // Shard spread summary.
  let shardSpread = null;
  if (e2eShards.length >= 2) {
    const withWall = e2eShards.filter((s) => s.playwrightWallSeconds !== null);
    if (withWall.length >= 2) {
      const sortedWall = [...withWall].sort(
        (a, b) => a.playwrightWallSeconds - b.playwrightWallSeconds,
      );
      const fastest = sortedWall[0];
      const slowest = sortedWall[sortedWall.length - 1];
      const jobDurs = e2eShards.map((s) => s.jobDurationSeconds).filter((v) => v !== null);
      shardSpread = {
        minWallSeconds: fastest.playwrightWallSeconds,
        maxWallSeconds: slowest.playwrightWallSeconds,
        spreadSeconds: round2(slowest.playwrightWallSeconds - fastest.playwrightWallSeconds),
        minJobSeconds: jobDurs.length > 0 ? Math.min(...jobDurs) : null,
        maxJobSeconds: jobDurs.length > 0 ? Math.max(...jobDurs) : null,
        jobSpreadSeconds:
          jobDurs.length > 0 ? round2(Math.max(...jobDurs) - Math.min(...jobDurs)) : null,
        fastestShard: fastest.jobName,
        slowestShard: slowest.jobName,
      };
    }
  }

  // Test counts rollup.
  let testCounts = null;
  if (parsedLogs) {
    const nt = parsedLogs.suite.nodeTests;
    const nodeSummary = nt
      ? { total: nt.tests, passed: nt.pass, failed: nt.fail, skipped: nt.skipped }
      : null;

    const vPkgs = parsedLogs.suite.vitestPackages;
    const vitestSummary =
      vPkgs.length > 0
        ? vPkgs.reduce(
            (acc, p) => ({
              packages: acc.packages + 1,
              files: acc.files + (p.files ?? 0),
              total: acc.total + p.total,
              passed: acc.passed + p.passed,
              failed: acc.failed + p.failed,
              skipped: acc.skipped + p.skipped,
              expectedFail: acc.expectedFail + p.expectedFail,
            }),
            { packages: 0, files: 0, total: 0, passed: 0, failed: 0, skipped: 0, expectedFail: 0 },
          )
        : null;

    // Job metadata survives even when gh returns only part of the log.
    const missingCounts = [];
    for (const { name } of activeJobs) {
      if (name === "suite") {
        if (!nodeSummary) missingCounts.push("suite (node --test)");
        if (!vitestSummary) missingCounts.push("suite (Vitest)");
      } else if (/^e2e \(\d+\)$/.test(name) || name === "artdesign-e2e") {
        if (!parsedLogs.shards.some((s) => s.jobName === name && s.listed != null))
          missingCounts.push(name);
      }
    }
    for (const name of missingCounts) missingData.push(`Missing test counts for ${name}.`);

    const btE2e =
      e2eShards.length > 0 && !missingCounts.some((name) => name.startsWith("e2e ("))
        ? e2eShards.reduce(
            (acc, s) => ({
              listed: acc.listed + (s.listed ?? 0),
              passed: acc.passed + s.passed,
              failed: acc.failed + s.failed,
              skipped: acc.skipped + s.skipped,
              flaky: acc.flaky + s.flaky,
            }),
            { listed: 0, passed: 0, failed: 0, skipped: 0, flaky: 0 },
          )
        : null;

    const adE2e =
      artdesignE2e?.listed != null
        ? {
            listed: artdesignE2e.listed ?? 0,
            passed: artdesignE2e.passed,
            failed: artdesignE2e.failed,
            skipped: artdesignE2e.skipped,
            flaky: artdesignE2e.flaky,
          }
        : null;

    const grandTotal = missingCounts.length
      ? null
      : (nodeSummary?.total ?? 0) +
        (vitestSummary?.total ?? 0) +
        (btE2e?.listed ?? 0) +
        (adE2e?.listed ?? 0);

    testCounts = {
      nodeTests: nodeSummary,
      vitest: vitestSummary,
      bloodtowerE2e: btE2e,
      artdesignE2e: adE2e,
      grandTotal,
    };
  }

  // Slowest specs and slowest individual tests.
  const allSpecs = parsedLogs ? aggregateSpecs(parsedLogs.playwrightTests) : [];
  const slowestSpecs = allSpecs.slice(0, topSpecs);
  const slowestTests = parsedLogs
    ? [...parsedLogs.playwrightTests]
        .filter((t) => t.durationSeconds !== null)
        .sort((a, b) => b.durationSeconds - a.durationSeconds || a.spec.localeCompare(b.spec))
        .slice(0, topTests)
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    capturedAt,
    source: {
      repo,
      workflow: run.workflowName ?? run.name ?? DEFAULT_WORKFLOW,
      pr: pr?.number ?? null,
      prTitle: pr?.title ?? null,
      prState: pr?.state ?? null,
      prUrl: pr?.url ?? null,
      runId: run.databaseId ?? run.id ?? null,
      headSha: run.headSha ?? run.head_sha ?? null,
      headBranch: run.headBranch ?? run.head_branch ?? null,
      event: run.event ?? null,
      conclusion: run.conclusion ?? null,
      url: run.url ?? run.html_url ?? null,
      createdAt: run.createdAt ?? run.created_at ?? null,
      updatedAt: run.updatedAt ?? run.updated_at ?? null,
      hasJobCreatedAt,
      hasLogs,
      hasTimingApi: timing !== null,
    },
    observed: {
      elapsedSeconds,
      executionSpanSeconds,
      aggregateRunnerSeconds,
      aggregateRunnerMinutes: round2(aggregateRunnerSeconds / 60),
      totalQueueSeconds: hasJobCreatedAt ? observedQueueSum : null,
      phases: totalPhases,
      jobs,
      e2eShards,
      shardSpread,
      artdesignE2e,
      suite: parsedLogs?.suite ?? null,
      testCounts,
      slowestSpecs,
      slowestTests,
    },
    estimates: {
      billedRunnerMinutes: {
        value: billedMinutesEstimate,
        basis:
          "sum(ceil(job.durationSeconds / 60)) across executed jobs; GitHub Actions rounds each job up to whole minutes and reports 0 billable ms on public repos",
      },
      queueSecondsFromDependencies: hasJobCreatedAt
        ? null
        : estimateQueueFromDependencies(jobs, run.createdAt ?? run.created_at ?? null),
      artdesignPreTestBuildAndStartupSeconds: artdesignStartupEstimate,
      e2eShardStartupSeconds: e2eShardStartupEstimates,
      workerTimeNote:
        "Bloodtower Playwright shards run with 2 workers (`Running N tests using 2 workers`), so spec `totalTestSeconds` is observed worker-time (sum of test durations across workers), not direct wall-clock duration.",
    },
    missingData,
  };
};

/** Compute average metrics across a group of analyzed runs (for multi-run before/after baselines). */
export const summarizeRuns = (runs) => {
  const avg = (values) => {
    const valid = values.filter((v) => v !== null && v !== undefined && Number.isFinite(v));
    if (valid.length === 0) return null;
    return round2(valid.reduce((a, b) => a + b, 0) / valid.length);
  };

  return {
    runCount: runs.length,
    elapsedSeconds: avg(runs.map((r) => r.observed.elapsedSeconds)),
    aggregateRunnerSeconds: avg(runs.map((r) => r.observed.aggregateRunnerSeconds)),
    aggregateRunnerMinutes: avg(runs.map((r) => r.observed.aggregateRunnerMinutes)),
    estimatedBilledMinutes: avg(runs.map((r) => r.estimates.billedRunnerMinutes?.value)),
    totalQueueSeconds: avg(runs.map((r) => r.observed.totalQueueSeconds)),
    setupSeconds: avg(runs.map((r) => r.observed.phases.setupSeconds)),
    buildSeconds: avg(runs.map((r) => r.observed.phases.buildSeconds)),
    testSeconds: avg(runs.map((r) => r.observed.phases.testSeconds)),
    otherSeconds: avg(runs.map((r) => r.observed.phases.otherSeconds)),
    shardSpreadSeconds: avg(runs.map((r) => r.observed.shardSpread?.spreadSeconds)),
    slowestShardWallSeconds: avg(runs.map((r) => r.observed.shardSpread?.maxWallSeconds)),
    testCounts: {
      nodeTests: runs[runs.length - 1]?.observed.testCounts?.nodeTests?.total ?? null,
      vitest: runs[runs.length - 1]?.observed.testCounts?.vitest?.total ?? null,
      bloodtowerE2e: runs[runs.length - 1]?.observed.testCounts?.bloodtowerE2e?.listed ?? null,
      artdesignE2e: runs[runs.length - 1]?.observed.testCounts?.artdesignE2e?.listed ?? null,
      grandTotal: runs[runs.length - 1]?.observed.testCounts?.grandTotal ?? null,
    },
  };
};

/** Compare a before run/baseline against an after run/baseline, including test-count parity. */
export const compareReports = (beforeRuns, afterRuns) => {
  const before = summarizeRuns(beforeRuns);
  const after = summarizeRuns(afterRuns);

  const countDrops = [];
  for (const [label, key] of [
    ["node --test", "nodeTests"],
    ["Vitest unit tests", "vitest"],
    ["Bloodtower e2e", "bloodtowerE2e"],
    ["Artdesign e2e", "artdesignE2e"],
  ]) {
    const bVal = before.testCounts[key];
    const aVal = after.testCounts[key];
    if (bVal !== null && aVal !== null && aVal < bVal) {
      countDrops.push(`${label} dropped from ${bVal} to ${aVal} (${aVal - bVal})`);
    }
  }

  const beforeSpecs = new Map();
  for (const r of beforeRuns) {
    for (const s of r.observed.slowestSpecs ?? []) {
      const prev = beforeSpecs.get(`${s.suite}:${s.spec}`);
      beforeSpecs.set(
        `${s.suite}:${s.spec}`,
        prev ? [...prev, s.totalTestSeconds] : [s.totalTestSeconds],
      );
    }
  }
  const afterSpecs = new Map();
  for (const r of afterRuns) {
    for (const s of r.observed.slowestSpecs ?? []) {
      const prev = afterSpecs.get(`${s.suite}:${s.spec}`);
      afterSpecs.set(
        `${s.suite}:${s.spec}`,
        prev ? [...prev, s.totalTestSeconds] : [s.totalTestSeconds],
      );
    }
  }
  const avgList = (arr) =>
    arr && arr.length > 0 ? round2(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
  const specKeys = new Set([...beforeSpecs.keys(), ...afterSpecs.keys()]);
  const slowestSpecDeltas = [...specKeys]
    .map((key) => {
      const [suite, spec] = key.split(":");
      const beforeAvg = avgList(beforeSpecs.get(key));
      const afterAvg = avgList(afterSpecs.get(key));
      return {
        suite,
        spec,
        beforeWorkerSeconds: beforeAvg,
        afterWorkerSeconds: afterAvg,
        deltaSeconds: beforeAvg !== null && afterAvg !== null ? round2(afterAvg - beforeAvg) : null,
      };
    })
    .sort(
      (x, y) =>
        Math.max(y.beforeWorkerSeconds ?? 0, y.afterWorkerSeconds ?? 0) -
        Math.max(x.beforeWorkerSeconds ?? 0, x.afterWorkerSeconds ?? 0),
    )
    .slice(0, 10);

  return {
    schemaVersion: SCHEMA_VERSION,
    before: {
      refs: beforeRuns.map((r) => ({
        pr: r.source.pr,
        runId: r.source.runId,
        headSha: r.source.headSha,
      })),
      summary: before,
    },
    after: {
      refs: afterRuns.map((r) => ({
        pr: r.source.pr,
        runId: r.source.runId,
        headSha: r.source.headSha,
      })),
      summary: after,
    },
    deltas: {
      elapsedSeconds:
        before.elapsedSeconds !== null && after.elapsedSeconds !== null
          ? round2(after.elapsedSeconds - before.elapsedSeconds)
          : null,
      aggregateRunnerMinutes:
        before.aggregateRunnerMinutes !== null && after.aggregateRunnerMinutes !== null
          ? round2(after.aggregateRunnerMinutes - before.aggregateRunnerMinutes)
          : null,
      estimatedBilledMinutes:
        before.estimatedBilledMinutes !== null && after.estimatedBilledMinutes !== null
          ? round2(after.estimatedBilledMinutes - before.estimatedBilledMinutes)
          : null,
      shardSpreadSeconds:
        before.shardSpreadSeconds !== null && after.shardSpreadSeconds !== null
          ? round2(after.shardSpreadSeconds - before.shardSpreadSeconds)
          : null,
      slowestShardWallSeconds:
        before.slowestShardWallSeconds !== null && after.slowestShardWallSeconds !== null
          ? round2(after.slowestShardWallSeconds - before.slowestShardWallSeconds)
          : null,
    },
    slowestSpecDeltas,
    testCountParity: {
      ok: countDrops.length
        ? false
        : before.testCounts.grandTotal === null || after.testCounts.grandTotal === null
          ? null
          : true,
      drops: countDrops,
    },
  };
};

const runLabel = (report) => {
  const prPart = report.source.pr ? `PR #${report.source.pr}` : (report.source.headBranch ?? "run");
  const sha = report.source.headSha ? report.source.headSha.slice(0, 7) : "unknown";
  return `${prPart} (run ${report.source.runId}, \`${sha}\`)`;
};

/** Render one or more analyzed runs as a readable Markdown report. */
export const formatMarkdownReport = (reports) => {
  const lines = [];
  lines.push("# CI Timing Report");
  lines.push("");
  lines.push("## Observed Run Summary");
  lines.push("");
  lines.push(
    "| Reference | Conclusion | Elapsed (obs.) | Exec span (obs.) | Active runner min (obs.) | Queue total (obs.) | Setup (obs.) | Build (obs.) | Test (obs.) | Shard spread (obs.) | Grand total tests |",
  );
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");

  for (const r of reports) {
    const o = r.observed;
    lines.push(
      `| ${runLabel(r)} | ${r.source.conclusion ?? "—"} | ${formatSeconds(o.elapsedSeconds)} | ${formatSeconds(o.executionSpanSeconds)} | ${formatMinutes(o.aggregateRunnerMinutes)} | ${formatSeconds(o.totalQueueSeconds)} | ${formatSeconds(o.phases.setupSeconds)} | ${formatSeconds(o.phases.buildSeconds)} | ${formatSeconds(o.phases.testSeconds)} | ${formatSeconds(o.shardSpread?.spreadSeconds)} | ${o.testCounts?.grandTotal ?? "—"} |`,
    );
  }
  lines.push("");

  for (const r of reports) {
    const o = r.observed;
    lines.push(`## ${runLabel(r)}`);
    lines.push("");
    if (r.source.url) lines.push(`- Workflow run: ${r.source.url}`);
    if (r.source.prUrl) lines.push(`- Pull request: ${r.source.prUrl}`);
    lines.push("");

    // Per-job breakdown (Observed).
    lines.push("### Jobs (Observed)");
    lines.push("");
    lines.push(
      "| Job | Conclusion | Queue (obs.) | Duration (obs.) | Setup | Build | Test | Other |",
    );
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const j of o.jobs) {
      lines.push(
        `| ${j.name} | ${j.conclusion ?? "—"} | ${formatSeconds(j.queueSeconds)} | ${formatSeconds(j.durationSeconds)} | ${formatSeconds(j.phases.setupSeconds)} | ${formatSeconds(j.phases.buildSeconds)} | ${formatSeconds(j.phases.testSeconds)} | ${formatSeconds(j.phases.otherSeconds)} |`,
      );
    }
    lines.push("");

    // Playwright shards (Observed).
    if (o.e2eShards.length > 0) {
      lines.push("### Bloodtower Playwright Shards (Observed)");
      lines.push("");
      lines.push(
        "| Shard | Listed | Passed | Skipped | Failed | Playwright wall (obs.) | Sum test worker-time (obs.) | Job duration (obs.) |",
      );
      lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
      for (const s of o.e2eShards) {
        lines.push(
          `| ${s.jobName} | ${s.listed ?? "—"} | ${s.passed} | ${s.skipped} | ${s.failed} | ${formatSeconds(s.playwrightWallSeconds)} | ${formatSeconds(s.sumTestSeconds)} | ${formatSeconds(s.jobDurationSeconds)} |`,
        );
      }
      if (o.shardSpread) {
        lines.push("");
        lines.push(
          `Shard spread (Playwright wall): **${formatSeconds(o.shardSpread.spreadSeconds)}** (${o.shardSpread.fastestShard} ${formatSeconds(o.shardSpread.minWallSeconds)} .. ${o.shardSpread.slowestShard} ${formatSeconds(o.shardSpread.maxWallSeconds)}).`,
        );
      }
      lines.push("");
    }

    // Test counts (Observed).
    if (o.testCounts) {
      const tc = o.testCounts;
      lines.push("### Test Counts (Observed)");
      lines.push("");
      lines.push("| Suite | Total / Listed | Passed | Skipped | Expected fail | Failed |");
      lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
      if (tc.nodeTests) {
        lines.push(
          `| ` +
            "`node --test`" +
            ` (scripts + hooks) | ${tc.nodeTests.total} | ${tc.nodeTests.passed} | ${tc.nodeTests.skipped} | 0 | ${tc.nodeTests.failed} |`,
        );
      }
      if (tc.vitest) {
        lines.push(
          `| Vitest (${tc.vitest.packages} packages, ${tc.vitest.files} files) | ${tc.vitest.total} | ${tc.vitest.passed} | ${tc.vitest.skipped} | ${tc.vitest.expectedFail} | ${tc.vitest.failed} |`,
        );
      }
      if (tc.bloodtowerE2e) {
        lines.push(
          `| Bloodtower Playwright e2e (4 shards) | ${tc.bloodtowerE2e.listed} | ${tc.bloodtowerE2e.passed} | ${tc.bloodtowerE2e.skipped} | 0 | ${tc.bloodtowerE2e.failed} |`,
        );
      }
      if (tc.artdesignE2e) {
        lines.push(
          `| Artdesign Playwright e2e | ${tc.artdesignE2e.listed} | ${tc.artdesignE2e.passed} | ${tc.artdesignE2e.skipped} | 0 | ${tc.artdesignE2e.failed} |`,
        );
      }
      lines.push(`| **Grand total** | **${tc.grandTotal ?? "—"}** | — | — | — | — |`);
      lines.push("");
    }

    // Suite log-derived sub-phases (Observed log boundaries).
    if (o.suite?.logPhases) {
      const lp = o.suite.logPhases;
      lines.push("### Suite (`pnpm check`) Sub-Phases (Observed Log Timestamps)");
      lines.push("");
      lines.push(
        `- Biome: ${formatSeconds(lp.biomeSeconds)} · \`check:repo\`: ${formatSeconds(lp.checkRepoSeconds)} · \`typecheck\`: ${formatSeconds(lp.typecheckSeconds)} · Workspace \`test\`: ${formatSeconds(lp.unitTestsSeconds)} · \`pack:lint:all\`: ${formatSeconds(lp.packLintSeconds)}`,
      );
      lines.push("");
    }

    // Slowest specs (Observed worker-time).
    if (o.slowestSpecs.length > 0) {
      lines.push(
        `### Top ${o.slowestSpecs.length} Slowest Playwright Specs (Observed Worker-Time)`,
      );
      lines.push("");
      lines.push(
        "| Spec | Suite | Tests | Sum worker-time (obs.) | Max test | Avg test | Projects | Shards |",
      );
      lines.push("| --- | --- | ---: | ---: | ---: | ---: | --- | --- |");
      for (const sp of o.slowestSpecs) {
        lines.push(
          `| \`${sp.spec}\` | ${sp.suite} | ${sp.testCount} | ${formatSeconds(sp.totalTestSeconds)} | ${formatSeconds(sp.maxTestSeconds)} | ${formatSeconds(sp.avgTestSeconds)} | ${sp.projects.join(", ")} | ${sp.shards.length > 0 ? sp.shards.join(", ") : "—"} |`,
        );
      }
      lines.push("");
    }

    // Estimates (explicitly separated from Observed).
    lines.push("### Estimates (Separated from Observed Durations)");
    lines.push("");
    lines.push(
      `- Estimated GitHub billed runner minutes: **${formatMinutes(r.estimates.billedRunnerMinutes.value)}** (${r.estimates.billedRunnerMinutes.basis}).`,
    );
    if (r.estimates.queueSecondsFromDependencies) {
      lines.push(
        `- Estimated total queue wait from dependency timestamps: **${formatSeconds(r.estimates.queueSecondsFromDependencies.totalSeconds)}** (${r.estimates.queueSecondsFromDependencies.basis}).`,
      );
    }
    if (r.estimates.artdesignPreTestBuildAndStartupSeconds) {
      lines.push(
        `- Estimated \`artdesign-e2e\` pre-test build + startup: **${formatSeconds(r.estimates.artdesignPreTestBuildAndStartupSeconds.value)}** (${r.estimates.artdesignPreTestBuildAndStartupSeconds.basis}).`,
      );
    }
    if (r.estimates.e2eShardStartupSeconds.length > 0) {
      const startups = r.estimates.e2eShardStartupSeconds
        .map((e) => `${e.jobName}: ${formatSeconds(e.value)}`)
        .join(", ");
      lines.push(
        `- Estimated Bloodtower shard pre-test startup (\`fixture:compile\` + server boot): ${startups}.`,
      );
    }
    lines.push(`- Worker-time note: ${r.estimates.workerTimeNote}`);
    lines.push("");

    // Missing data.
    lines.push("### Missing Data");
    lines.push("");
    if (r.missingData.length === 0) {
      lines.push("- None.");
    } else {
      for (const item of r.missingData) lines.push(`- ${item}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
};

/** Render a before/after comparison as Markdown. */
export const formatMarkdownComparison = (comparison) => {
  const b = comparison.before.summary;
  const a = comparison.after.summary;
  const fmtRefs = (refs) =>
    refs.map((r) => (r.pr ? `#${r.pr} (${r.runId})` : `run ${r.runId}`)).join(", ");

  const lines = [
    "# CI Timing Comparison (Before vs After)",
    "",
    `- **Before** (${b.runCount} run${b.runCount === 1 ? "" : "s"}): ${fmtRefs(comparison.before.refs)}`,
    `- **After** (${a.runCount} run${a.runCount === 1 ? "" : "s"}): ${fmtRefs(comparison.after.refs)}`,
    "",
    "## Observed Timing Deltas",
    "",
    "| Metric | Before (obs.) | After (obs.) | Delta |",
    "| --- | ---: | ---: | ---: |",
    `| Elapsed wall time | ${formatSeconds(b.elapsedSeconds)} | ${formatSeconds(a.elapsedSeconds)} | ${formatDelta(b.elapsedSeconds, a.elapsedSeconds, "s")} |`,
    `| Active runner minutes | ${formatMinutes(b.aggregateRunnerMinutes)} | ${formatMinutes(a.aggregateRunnerMinutes)} | ${formatDelta(b.aggregateRunnerMinutes, a.aggregateRunnerMinutes, "min")} |`,
    `| Total job queue | ${formatSeconds(b.totalQueueSeconds)} | ${formatSeconds(a.totalQueueSeconds)} | ${formatDelta(b.totalQueueSeconds, a.totalQueueSeconds, "s")} |`,
    `| Setup steps total | ${formatSeconds(b.setupSeconds)} | ${formatSeconds(a.setupSeconds)} | ${formatDelta(b.setupSeconds, a.setupSeconds, "s")} |`,
    `| Build steps total | ${formatSeconds(b.buildSeconds)} | ${formatSeconds(a.buildSeconds)} | ${formatDelta(b.buildSeconds, a.buildSeconds, "s")} |`,
    `| Test steps total | ${formatSeconds(b.testSeconds)} | ${formatSeconds(a.testSeconds)} | ${formatDelta(b.testSeconds, a.testSeconds, "s")} |`,
    `| Slowest e2e shard wall | ${formatSeconds(b.slowestShardWallSeconds)} | ${formatSeconds(a.slowestShardWallSeconds)} | ${formatDelta(b.slowestShardWallSeconds, a.slowestShardWallSeconds, "s")} |`,
    `| E2E shard spread (max - min) | ${formatSeconds(b.shardSpreadSeconds)} | ${formatSeconds(a.shardSpreadSeconds)} | ${formatDelta(b.shardSpreadSeconds, a.shardSpreadSeconds, "s")} |`,
    "",
    "## Estimated Cost Delta (Separated from Observed)",
    "",
    "| Metric | Before (est.) | After (est.) | Delta |",
    "| --- | ---: | ---: | ---: |",
    `| Estimated billed runner minutes | ${formatMinutes(b.estimatedBilledMinutes)} | ${formatMinutes(a.estimatedBilledMinutes)} | ${formatDelta(b.estimatedBilledMinutes, a.estimatedBilledMinutes, "min")} |`,
    "",
    "## Test Count Parity",
    "",
    "| Suite | Before | After | Delta |",
    "| --- | ---: | ---: | ---: |",
    `| \`node --test\` | ${b.testCounts.nodeTests ?? "—"} | ${a.testCounts.nodeTests ?? "—"} | ${formatDelta(b.testCounts.nodeTests, a.testCounts.nodeTests, "count")} |`,
    `| Vitest | ${b.testCounts.vitest ?? "—"} | ${a.testCounts.vitest ?? "—"} | ${formatDelta(b.testCounts.vitest, a.testCounts.vitest, "count")} |`,
    `| Bloodtower e2e | ${b.testCounts.bloodtowerE2e ?? "—"} | ${a.testCounts.bloodtowerE2e ?? "—"} | ${formatDelta(b.testCounts.bloodtowerE2e, a.testCounts.bloodtowerE2e, "count")} |`,
    `| Artdesign e2e | ${b.testCounts.artdesignE2e ?? "—"} | ${a.testCounts.artdesignE2e ?? "—"} | ${formatDelta(b.testCounts.artdesignE2e, a.testCounts.artdesignE2e, "count")} |`,
    `| **Grand total** | **${b.testCounts.grandTotal ?? "—"}** | **${a.testCounts.grandTotal ?? "—"}** | **${formatDelta(b.testCounts.grandTotal, a.testCounts.grandTotal, "count")}** |`,
    "",
    comparison.testCountParity.ok === null
      ? "Parity check: **UNKNOWN** (missing test counts)."
      : comparison.testCountParity.ok
        ? "Parity check: **PASS** (no suite dropped test count)."
        : `Parity check: **WARNING** — ${comparison.testCountParity.drops.join("; ")}.`,
    "",
  ];
  if (comparison.slowestSpecDeltas?.length > 0) {
    lines.push("## Slowest Specs Comparison (Observed Worker-Time)");
    lines.push("");
    lines.push("| Spec | Suite | Before (obs.) | After (obs.) | Delta |");
    lines.push("| --- | --- | ---: | ---: | ---: |");
    for (const sp of comparison.slowestSpecDeltas) {
      lines.push(
        `| \`${sp.spec}\` | ${sp.suite} | ${formatSeconds(sp.beforeWorkerSeconds)} | ${formatSeconds(sp.afterWorkerSeconds)} | ${formatDelta(sp.beforeWorkerSeconds, sp.afterWorkerSeconds, "s")} |`,
      );
    }
    lines.push("");
  }
  return lines.join("\n");
};

// --- GitHub CLI fetch helpers ---

const runGh = (args, { maxBuffer = 64 * 1024 * 1024 } = {}) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer });

const fetchRunBundle = ({ repo, runId, pr = null, includeLogs = true }) => {
  const run = JSON.parse(
    runGh([
      "run",
      "view",
      String(runId),
      "--repo",
      repo,
      "--json",
      "databaseId,workflowName,event,headBranch,headSha,status,conclusion,createdAt,updatedAt,url,jobs",
    ]),
  );

  let jobs = run.jobs ?? [];
  try {
    const pages = JSON.parse(
      runGh([
        "api",
        "--paginate",
        "--slurp",
        `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`,
      ]),
    );
    const apiJobs = Array.isArray(pages) ? pages.flatMap((page) => page.jobs ?? []) : [];
    if (apiJobs.length > 0) {
      jobs = apiJobs;
    }
  } catch (err) {
    console.error(
      `ci-timing: warning: gh api jobs fetch failed for run ${runId} (${err.message}); falling back to gh run view jobs without created_at.`,
    );
  }

  let timing = null;
  try {
    timing = JSON.parse(runGh(["api", `repos/${repo}/actions/runs/${runId}/timing`]));
  } catch (err) {
    console.error(
      `ci-timing: warning: gh api timing fetch failed for run ${runId} (${err.message}); billed minutes will be estimated.`,
    );
  }

  let logText = null;
  if (includeLogs) {
    try {
      logText = runGh(["run", "view", String(runId), "--repo", repo, "--log"]);
    } catch (err) {
      console.error(
        `ci-timing: warning: gh run view --log failed for run ${runId} (${err.message}); log-derived specs and test counts will be marked missing.`,
      );
    }
  }

  return { run, jobs, timing, logText, pr };
};

const resolvePrRuns = ({ repo, prNumber, workflow, allRuns = false }) => {
  const pr = JSON.parse(
    runGh([
      "pr",
      "view",
      String(prNumber),
      "--repo",
      repo,
      "--json",
      "number,title,state,headRefName,headRefOid,url",
    ]),
  );
  const runs = JSON.parse(
    runGh([
      "run",
      "list",
      "--repo",
      repo,
      "--workflow",
      workflow,
      "--branch",
      pr.headRefName,
      "--limit",
      "20",
      "--json",
      "databaseId,headSha,status,conclusion,createdAt,updatedAt,event",
    ]),
  );
  const completed = runs.filter((r) => r.status === "completed" && r.event === "pull_request");
  if (completed.length === 0) {
    throw new Error(
      `No completed pull_request runs of ${workflow} found for PR #${prNumber} (branch ${pr.headRefName}).`,
    );
  }
  if (allRuns) {
    return completed.map((r) => ({ runId: r.databaseId, pr }));
  }
  const headMatch = completed.find((r) => r.headSha === pr.headRefOid) ?? completed[0];
  return [{ runId: headMatch.databaseId, pr }];
};

const loadReportsFromRef = (ref, opts) => {
  if (ref.startsWith("pr:")) {
    const prNumber = Number(ref.slice(3));
    return resolvePrRuns({
      repo: opts.repo,
      prNumber,
      workflow: opts.workflow,
      allRuns: false,
    }).map(({ runId, pr }) =>
      analyzeRun({
        ...fetchRunBundle({ repo: opts.repo, runId, pr, includeLogs: opts.includeLogs }),
        repo: opts.repo,
        topSpecs: opts.topSpecs,
        topTests: opts.topTests,
      }),
    );
  }
  if (ref.startsWith("run:")) {
    const runId = ref.slice(4);
    return [
      analyzeRun({
        ...fetchRunBundle({ repo: opts.repo, runId, includeLogs: opts.includeLogs }),
        repo: opts.repo,
        topSpecs: opts.topSpecs,
        topTests: opts.topTests,
      }),
    ];
  }
  const parsed = JSON.parse(readFileSync(ref, "utf8"));
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.runs)) return parsed.runs;
  return [parsed];
};

/** Parse CLI arguments cleanly without external packages. */
export const parseArgs = (argv) => {
  const args = [...argv];
  let command = "report";
  if (args[0] === "report" || args[0] === "compare") {
    command = args.shift();
  }
  const opts = {
    command,
    repo: DEFAULT_REPO,
    workflow: DEFAULT_WORKFLOW,
    format: "markdown",
    prs: [],
    runs: [],
    inputs: [],
    before: [],
    after: [],
    allRuns: false,
    includeLogs: true,
    topSpecs: DEFAULT_TOP_SPECS,
    topTests: DEFAULT_TOP_TESTS,
    out: null,
  };

  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    const next = () => {
      if (i + 1 >= args.length) throw new Error(`Missing value for ${flag}`);
      return args[++i];
    };
    if (flag === "--repo") opts.repo = next();
    else if (flag === "--workflow") opts.workflow = next();
    else if (flag === "--format") opts.format = next();
    else if (flag === "--pr") opts.prs.push(Number(next()));
    else if (flag === "--run") opts.runs.push(next());
    else if (flag === "--input") opts.inputs.push(next());
    else if (flag === "--before") opts.before.push(next());
    else if (flag === "--after") opts.after.push(next());
    else if (flag === "--top") opts.topSpecs = Number(next());
    else if (flag === "--top-tests") opts.topTests = Number(next());
    else if (flag === "--out") opts.out = next();
    else if (flag === "--all-runs") opts.allRuns = true;
    else if (flag === "--no-logs") opts.includeLogs = false;
    else if (flag === "--help" || flag === "-h") opts.help = true;
    else throw new Error(`Unknown option: ${flag}`);
  }
  return opts;
};

const USAGE = `Usage:
  node scripts/ci-timing.mjs report [--pr <n>]... [--run <id>]... [--input <file.json>]...
                                    [--repo owner/repo] [--workflow check.yml] [--all-runs]
                                    [--no-logs] [--top <n>] [--format markdown|json] [--out <file>]
  node scripts/ci-timing.mjs compare --before <file|run:id|pr:n>... --after <file|run:id|pr:n>...
                                     [--format markdown|json] [--out <file>]`;

const main = () => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }

  let output;
  if (opts.command === "compare") {
    if (opts.before.length === 0 || opts.after.length === 0) {
      throw new Error("compare requires at least one --before and one --after reference.");
    }
    const beforeRuns = opts.before.flatMap((ref) => loadReportsFromRef(ref, opts));
    const afterRuns = opts.after.flatMap((ref) => loadReportsFromRef(ref, opts));
    const comparison = compareReports(beforeRuns, afterRuns);
    output =
      opts.format === "json"
        ? `${JSON.stringify(comparison, null, 2)}\n`
        : formatMarkdownComparison(comparison);
  } else {
    const reports = [];
    for (const file of opts.inputs) {
      reports.push(...loadReportsFromRef(file, opts));
    }
    for (const prNumber of opts.prs) {
      const resolved = resolvePrRuns({
        repo: opts.repo,
        prNumber,
        workflow: opts.workflow,
        allRuns: opts.allRuns,
      });
      for (const { runId, pr } of resolved) {
        const bundle = fetchRunBundle({
          repo: opts.repo,
          runId,
          pr,
          includeLogs: opts.includeLogs,
        });
        reports.push(
          analyzeRun({
            ...bundle,
            repo: opts.repo,
            topSpecs: opts.topSpecs,
            topTests: opts.topTests,
          }),
        );
      }
    }
    for (const runId of opts.runs) {
      const bundle = fetchRunBundle({
        repo: opts.repo,
        runId,
        includeLogs: opts.includeLogs,
      });
      reports.push(
        analyzeRun({
          ...bundle,
          repo: opts.repo,
          topSpecs: opts.topSpecs,
          topTests: opts.topTests,
        }),
      );
    }
    if (reports.length === 0) {
      throw new Error(`Specify at least one --pr, --run, or --input.\n${USAGE}`);
    }
    output =
      opts.format === "json"
        ? `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, runs: reports }, null, 2)}\n`
        : formatMarkdownReport(reports);
  }

  if (opts.out) {
    writeFileSync(opts.out, output, "utf8");
  } else {
    process.stdout.write(output);
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`ci-timing: ${err.message}`);
    process.exit(1);
  }
}
