# CI Timing Baseline & Measurement Guide

Baseline measurement for Bloodtower's `check` workflow (`.github/workflows/check.yml`) before CI optimization work (issue #1074 / B11). Every observed duration below comes directly from GitHub Actions job timestamps and workflow logs for historical reference PRs **#1064**, **#1065**, and **#1067**. Derived estimates and missing data are kept in separate sections and never mixed into observed totals.

## How to Produce Repeatable Before and After Reports

`scripts/ci-timing.mjs` reads GitHub Actions metadata, REST job timestamps (`created_at`, `started_at`, `completed_at`), `/timing`, and workflow logs via the read-only `gh` CLI (it never modifies git or GitHub state).

### Capture a baseline or single-PR report

```sh
# Reproduce the historical reference baseline (#1064, #1065, #1067) as JSON + Markdown
node scripts/ci-timing.mjs report --pr 1064 --pr 1065 --pr 1067 --format json --out /tmp/ci-before.json
node scripts/ci-timing.mjs report --input /tmp/ci-before.json --format markdown

# Inspect a single workflow run (command is also printed in check's GitHub step summary)
node scripts/ci-timing.mjs report --run 48995870672
```

### Compare before vs after (including test-count parity)

```sh
# Compare saved before-baseline JSON against a new candidate PR or workflow run
node scripts/ci-timing.mjs compare --before /tmp/ci-before.json --after pr:<PR_NUMBER>
node scripts/ci-timing.mjs compare --before /tmp/ci-before.json --after run:<RUN_ID> --format json
```

The `compare` command reports:

- Observed deltas for elapsed wall time, active runner minutes, job queue time, setup/build/test phases, slowest e2e shard wall time, and shard spread (`max - min`).
- Estimated billed runner-minute delta (separated from observed metrics).
- **Test-count parity** across `node --test`, Vitest, Bloodtower Playwright e2e, and Artdesign Playwright e2e — emitting a `WARNING` if any suite drops test count.
- Top slowest spec worker-time changes.

### Workflow instrumentation in `.github/workflows/check.yml`

`.github/workflows/check.yml` emits zero-overhead `ci-timing:` log markers and `$GITHUB_STEP_SUMMARY` lines from `suite`, `e2e-build`, `e2e (1..4)` (including `PWTEST_SHARD_WEIGHTS`), `artdesign-e2e`, and the `check` gate job. No tests, shard weights, CI scope rules, or merge gates were changed.

---

## Historical Reference Baseline (Observed)

Reference PRs captured on 2026-12-13 using each PR's latest completed `check` run on its head commit:

| Reference | Run ID | Head SHA | Conclusion | Elapsed (obs.) | Exec span (obs.) | Active runner min (obs.) | Queue total (obs.) | Setup (obs.) | Build (obs.) | Test (obs.) | Shard spread (obs.) | Grand total tests |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [PR #1064](https://github.com/bpaksi/bloodtower/pull/1064) (merged) | [48995870672](https://github.com/bpaksi/bloodtower/actions/runs/48995870672) | `4273e62` | success | 16m 31s | 16m 28s | 56.1 min | 18s | 4m 25s | 11s | 50m 45s | 5m 00s | 5,012 |
| [PR #1065](https://github.com/bpaksi/bloodtower/pull/1065) (merged) | [48984775986](https://github.com/bpaksi/bloodtower/actions/runs/48984775986) | `a335665` | success | 15m 54s | 15m 51s | 55.4 min | 20s | 4m 08s | 10s | 50m 30s | 6m 18s | 5,016 |
| [PR #1067](https://github.com/bpaksi/bloodtower/pull/1067) (open) | [48992892915](https://github.com/bpaksi/bloodtower/actions/runs/48992892915) | `96b1324` | success | 16m 26s | 16m 23s | 57.2 min | 20s | 4m 27s | 10s | 51m 50s | 4m 06s | 5,022 |
| **3-run mean** | — | — | — | **16m 17s** | **16m 14s** | **56.2 min** | **19.3s** | **4m 20s** | **10.3s** | **51m 02s** | **5m 08s** | — |

> **Variance note (earlier push on PR #1064):** PR #1064's first push ([run 48984432671](https://github.com/bpaksi/bloodtower/actions/runs/48984432671), `ab3454c`, 5,010 tests) took **19m 41s** elapsed and **57.5 min** active runner time because `e2e (3)` stretched to **18m 00s** Playwright wall time (8m 00s shard spread vs `e2e (2)` at 10m 00s). Treat single-run swings of ~1–3 minutes on GitHub-hosted runners as normal noise when evaluating optimizations; compare multi-run baselines when possible.

### Per-Job Breakdown (Observed)

| Job | #1064 Queue / Dur | #1065 Queue / Dur | #1067 Queue / Dur | Setup (3-run range) | Build (3-run range) | Test (3-run range) | Critical path? |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `scope` | 2s / 22s | 3s / 15s | 2s / 14s | 8s–13s | 0s | 0s | Yes (blocks all) |
| `e2e-build` | 2s / 31s | 2s / 27s | 2s / 30s | 11s–14s | 10s–11s | 0s | Yes (blocks `e2e`) |
| `suite` (`pnpm check`) | 2s / 3m 39s | 2s / 3m 38s | 2s / 2m 47s | 23s–33s | 0s | 2m 09s–3m 13s | No (parallel) |
| `artdesign-e2e` | 2s / 1m 13s | 2s / 1m 12s | 3s / 1m 16s | 41s–44s | 0s* | 26s–28s* | No (parallel) |
| `e2e (1)` | 2s / 13m 33s | 2s / 14m 15s | 2s / 14m 11s | 39s–51s | 0s | 12m 37s–13m 33s | No |
| `e2e (2)` | 2s / 10m 52s | 3s / 8m 47s | 2s / 10m 56s | 36s–47s | 0s | 7m 55s–10m 17s | No |
| `e2e (3)` | 2s / 15m 25s | 2s / 15m 00s | 2s / 15m 27s | 41s–58s | 0s | 14m 15s–14m 41s | **Yes (bottleneck)** |
| `e2e (4)` | 2s / 10m 26s | 2s / 11m 49s | 2s / 11m 45s | 35s–45s | 0s | 9m 36s–11m 10s | No |
| `check` (gate) | 2s / 3s | 2s / 3s | 3s / 5s | 0s | 0s | 0s | Yes (final gate) |

\* `artdesign-e2e` runs `next build && next start` inside Playwright's `webServer` within the `artdesign e2e` test step; see Estimates and Missing Data below.

- **Queue time is negligible** on all three reference runs: 2s–3s per job (18s–20s summed across all 9 jobs).
- **Container pull share of setup:** `Initialize containers` (`mcr.microsoft.com/playwright:v1.64.0-noble`) ran 5 times per PR (`e2e (1..4)` + `artdesign-e2e`), taking 19s–30s per job and **113s–131s (~2.0 min)** of aggregate setup runner time per PR.
- **`suite` (`pnpm check`) sub-phases** (observed from log line timestamps):
  - #1064: Biome 3.2s · `check:repo` 34.8s · `typecheck` 40.3s · Workspace `test` 1m 51s · `pack:lint:all` 2.1s
  - #1065: Biome 3.2s · `check:repo` 34.6s · `typecheck` 39.8s · Workspace `test` 1m 51s · `pack:lint:all` 2.0s
  - #1067: Biome 2.1s · `check:repo` 27.4s · `typecheck` 26.3s · Workspace `test` 1m 11s · `pack:lint:all` 1.4s

### Bloodtower Playwright Shard Balance (Observed)

All three reference PRs ran with `PWTEST_SHARD_WEIGHTS: "97:57:89:100"` and 2 workers per shard:

| Shard | Listed (Pass / Skip) | #1064 Wall (Worker-time) | #1065 Wall (Worker-time) | #1067 Wall (Worker-time) |
| --- | ---: | ---: | ---: | ---: |
| `e2e (1)` | 140 (139 / 1) | 12m 36s (24m 44s) | 13m 30s (26m 29s) | 13m 24s (26m 19s) |
| `e2e (2)` | 81 (81 / 0) | 10m 06s (19m 50s) | 7m 54s (15m 25s) | 10m 12s (20m 01s) |
| `e2e (3)` | 127 (126 / 1) | **14m 36s** (28m 56s) | **14m 12s** (28m 07s) | **14m 18s** (28m 22s) |
| `e2e (4)` | 142 (141 / 1) | 9m 36s (18m 39s) | 11m 06s (21m 36s) | 11m 06s (21m 12s) |
| **Spread (`max - min`)** | — | **5m 00s** | **6m 18s** | **4m 06s** |

`e2e (3)` is the slowest shard on every run (14m 12s–14m 36s Playwright wall; 28m 07s–28m 56s summed worker-time), while `e2e (2)` and `e2e (4)` finish 4–6 minutes earlier.

### Test Counts Baseline (Observed)

| Suite | #1064 (`4273e62`) | #1065 (`a335665`) | #1067 (`96b1324`) | Notes |
| --- | ---: | ---: | ---: | --- |
| `node --test` (scripts + hooks) | 990 (990 pass) | 990 (990 pass) | 992 (992 pass) | Part of `pnpm check:repo` |
| Vitest (12 workspace packages) | 3,508 (3,500 pass, 5 skip, 3 xfail) | 3,512 (3,504 pass, 5 skip, 3 xfail) | 3,516 (3,508 pass, 5 skip, 3 xfail) | 308–309 test files |
| Bloodtower Playwright e2e (4 shards) | 490 (487 pass, 3 skip) | 490 (487 pass, 3 skip) | 490 (487 pass, 3 skip) | 4 projects: phone, ipad, desktop, webkit |
| Artdesign Playwright e2e | 24 (24 pass) | 24 (24 pass) | 24 (24 pass) | 1 worker, desktop |
| **Grand total** | **5,012** | **5,016** | **5,022** | Parity baseline for Wave 2 |

### Top 12 Slowest Playwright Specs (Observed Worker-Time)

Averaged across #1064, #1065, and #1067. Because Bloodtower shards run 2 workers in parallel, `Mean worker-time` is the sum of individual test durations across workers, not direct single-shard wall time.

| Rank | Spec | Tests | Mean worker-time (obs.) | Max single test (obs.) | Projects | Shards |
| ---: | --- | ---: | ---: | ---: | --- | --- |
| 1 | `tests/c3-building.spec.ts` | 25 | 6m 42s | 47.1s | ipad | 1 |
| 2 | `tests/c3-day.spec.ts` | 16 | 5m 36s | 45.5s | ipad | 1 |
| 3 | `tests/c4-battle.spec.ts` | 16 | 4m 36s | 35.9s | ipad | 2 |
| 4 | `tests/area-077.spec.ts` | 21 | 3m 28s | 33.0s | desktop, ipad, phone | 1, 4 |
| 5 | `tests/c3-outcome.spec.ts` | 15 | 3m 21s | 29.3s | ipad | 2 |
| 6 | `tests/c4-reward.spec.ts` | 14 | 3m 19s | 20.3s | ipad | 3 |
| 7 | `tests/c4-round.spec.ts` | 13 | 3m 07s | 20.0s | ipad | 3 |
| 8 | `tests/c5-boss-screen.spec.ts` | 8 | 3m 06s | 44.4s | ipad | 3 |
| 9 | `tests/c4-tomb.spec.ts` | 12 | 3m 06s | 31.4s | ipad | 3 |
| 10 | `tests/c5-finale-endings.spec.ts` | 5 | 2m 53s | 47.1s | ipad | 3 |
| 11 | `tests/c3-event.spec.ts` | 15 | 2m 50s | 18.7s | ipad | 1, 2 |
| 12 | `tests/w7-move-map.spec.ts` | 9 | 2m 49s | 24.2s | desktop, ipad, phone | 1, 4 |

All five `c4-reward`, `c4-round`, `c5-boss-screen`, `c4-tomb`, and `c5-finale-endings` specs land together in **shard 3**, directly explaining why `e2e (3)` holds ~28–29m of worker-time and sets the PR wall clock.

---

## Estimates (Separated from Observed Durations)

None of the quantities below are directly reported by GitHub Actions as exact measurements; `scripts/ci-timing.mjs` isolates them under `estimates`:

1. **Estimated GitHub billed runner minutes:** **61 min (#1064)**, **60 min (#1065)**, **62 min (#1067)** — mean **61.0 min** (63 min on #1064 push 1). Calculated as `sum(ceil(job.durationSeconds / 60))` across the 9 executed jobs because GitHub Actions rounds each job up to whole minutes and returns `0` billable ms on public repos.
2. **Estimated `artdesign-e2e` pre-test build + startup:** **13.5s (#1064)**, **12.2s (#1065)**, **11.9s (#1067)**. Computed from the `artdesign e2e` step start timestamp to Playwright's `Running 24 tests using 1 worker` log line; bundles temporary pack workspace copy, `next build`, and `next start`.
3. **Estimated Bloodtower shard pre-test startup:** **7.4s–12.1s per shard** across the three runs. Computed from `playwright e2e (shard N/4)` step start to `Running N tests using 2 workers`; covers `fixture:compile` and `bloodtower-server` startup.
4. **Spec wall-clock impact:** On a 2-worker Bloodtower shard, a spec's wall-clock contribution is approximately half its observed `totalTestSeconds` when workers stay balanced, bounded below by its `maxTestSeconds` (up to 47.1s).
5. **Fallback queue estimate (offline/no-API mode only):** If `gh api .../jobs` is unavailable and only `gh run view --json jobs` is present (`job.created_at` absent), `scripts/ci-timing.mjs` leaves `observed.totalQueueSeconds` as `null` and places dependency-inferred queue waits (`job.startedAt - upstream.completedAt`) strictly under `estimates.queueSecondsFromDependencies`.

---

## Missing Data & Observability Limits

1. **GitHub billed runner minutes (`/timing` API):** `GET /repos/bpaksi/bloodtower/actions/runs/{id}/timing` returned `billable.UBUNTU.total_ms = 0` on all reference runs (standard for public repositories), so true GitHub billing cannot be observed directly.
2. **`artdesign-e2e` build vs test split:** `apps/artdesign/playwright.config.ts` runs `./node_modules/.bin/next build && ./node_modules/.bin/next start` inside `webServer.command` when `E2E_PREBUILT` is unset, so GitHub step timestamps cannot separate build duration from test execution.
3. **`suite` (`pnpm check`) step granularity:** Biome, `check:repo`, `typecheck`, 12 Vitest packages, and `pack:lint:all` run inside a single `pnpm check` step; sub-phase durations are derived from log timestamps rather than GitHub step API entries.
4. **No machine-readable Playwright JSON timing artifact on passing runs:** `check.yml` uploads Playwright reports only `if: failure()`. Per-test timings for passing runs are parsed from `list` reporter text logs (100ms precision above 1s, 6s precision above 1m for shard footers like `14.6m`, and subject to GitHub's log retention window).
5. **Historical runs pre-date `ci-timing:` log markers:** Runs before this change (#1064, #1065, #1067) do not print `PWTEST_SHARD_WEIGHTS` in logs; weights (`97:57:89:100`) were verified from `.github/workflows/check.yml` at those heads. New runs emit `ci-timing:` lines automatically.
6. **Step timestamp quantization:** GitHub step `started_at` / `completed_at` timestamps have 1-second resolution, so summed step durations can differ from `job.completed_at - job.started_at` by 1–4s per job.
7. **Post-merge `e2e-main.yml` runs on #1064 and #1065:** Both merges triggered `e2e-main.yml` ([48997871741](https://github.com/bpaksi/bloodtower/actions/runs/48997871741) and [48998024645](https://github.com/bpaksi/bloodtower/actions/runs/48998024645)), but both were cancelled by `concurrency.cancel-in-progress: true` when subsequent merges landed minutes later. The next completed `e2e-main.yml` run was [48999392303](https://github.com/bpaksi/bloodtower/actions/runs/48999392303) on PR #1066's merge (19m 05s elapsed).

---

## Baseline Pointers for Downstream Wave 2 Work

- **#1076 (B7 — Rebalance Playwright shards):** Bloodtower e2e uses ~88% of PR runner minutes and sets the wall clock via `e2e (3)` (14.2m–14.6m wall vs 7.9m–11.1m on shards 2 and 4; mean spread 5m 08s). Rebalancing `PWTEST_SHARD_WEIGHTS` against measured per-test worker times (~92m total worker-time ÷ 4 ≈ 23m worker-time / ~11.5m wall per shard) has ~2.5–3 min wall-clock headroom without changing test coverage.
- **#1077 (B9 — Align post-merge `e2e-main.yml` scope):** `e2e-main.yml` currently runs full 4-shard Bloodtower e2e (~19m elapsed) on non-Bloodtower app merges like PR #1066 (`artdesign`-only).
- **#1078 (B10 — Audit browser coverage & slow specs):** The top 12 specs above account for ~44m (~48%) of all Bloodtower Playwright worker-time, led by `c3-building.spec.ts`, `c3-day.spec.ts`, `c4-battle.spec.ts`, and multi-viewport `area-077.spec.ts` / `w7-move-map.spec.ts`.

## Wave 2 shard decision (#1076, 2026-12-14)

Keep `97:57:89:100` in both workflows. The candidate `135:102:74:179` improves
the replay on every input, but no equivalent hosted candidate run establishes
a wall-time gain. The same five successful runs supplied both the cut points
and the estimates. Runner contention, startup and worker scheduling can change
the result.

Each cell gives **slowest shard / spread** in seconds. Observed times come
from Playwright footers. Both replay columns use the same per-test measurements
for each row, summing worker seconds per actual shard and dividing by two.
Skipped tests remain in the inventory and contribute no measured time.

| Workflow and run | Observed current | Replay current | Replay candidate |
| --- | ---: | ---: | ---: |
| PR [48984775986](https://github.com/bpaksi/bloodtower/actions/runs/48984775986) | 852 / 378 | 844 / 381 | 761 / 157 |
| PR [48992892915](https://github.com/bpaksi/bloodtower/actions/runs/48992892915) | 858 / 246 | 851 / 251 | 757 / 87 |
| PR [48995870672](https://github.com/bpaksi/bloodtower/actions/runs/48995870672) | 876 / 300 | 868 / 309 | 739 / 107 |
| main [49121429753](https://github.com/bpaksi/bloodtower/actions/runs/49121429753) | 858 / 408 | 850 / 407 | 674 / 91 |
| main [49317160628](https://github.com/bpaksi/bloodtower/actions/runs/49317160628) | 1038 / 522 | 1023 / 515 | 800 / 194 |

The [#1078 inventory baseline](https://github.com/bpaksi/bloodtower/issues/1078#issuecomment-7704813006)
is main `2a249486`. Each run matches all 490 distinct project, spec and title
combinations across 66 files (61 phone, 319 ipad, 101 desktop, 9 webkit).
The script uses #1082's log parser and cuts the ordered list at each quarter
of cumulative worker time. Playwright's four lists concatenate exactly to
the unsharded order for both splits. Actual counts are 140/81/127/142 and
136/102/74/178. Playwright accounts for static skips when sizing shards.

Reproduce from the repo root in an idle worktree while GitHub retains the logs.
Playwright list mode runs the usual fixture setup and resets the worktree's e2e data.

```sh
logs=$(mktemp -d)
for id in 48984775986 48992892915 48995870672 49121429753 49317160628; do
  gh run view "$id" --log > "$logs/$id.log" || exit 1
done
node scripts/shard-weights.mjs "$logs"/*.log
```

For #1077, main now runs a scope job for every push. Only a known safe diff
skips the build and all four shards. Manual dispatch runs them all. Independent
pushes may overlap so an unrelated change cannot cancel earlier coverage.

## Shard retune (R1, 2026-12-17)

Both workflows now use `140:104:78:190` (was `97:57:89:100`), which cuts the
512 tests into 141/104/78/189. Bob approved R1 of the forgekit measurements
report (`docs/reduced-pr-suite-measurements.md`, forgekit#62) on 2026-12-17.
Only the split changes. For both weight sets the four `--shard=n/4` lists
concatenate to the unsharded list (same 512 tests, same order, none twice).

The weights come from the mean per-test time of eight green runs on the
current suite (PR runs 49827739664, 49666956223, 49818243357, 49802738351,
49795488545, 49666826632, 49612886829 and main run 49831475678), cut at the
best contiguous four-way split. Replaying those same runs, the slowest shard
averages about 851 s with the old weights and 737 s with the new ones. Leaving
one run out of the fit gives 744 s, and each weight moves by at most 5.

One hosted run varies by about 60 s per shard, which is as large as half the
gain, so judge a retune over several runs. PR #1120 records the hosted runs.
`scripts/shard-weights.mjs` still compares against the literal
`97:57:89:100`, so it replays logs made before this change.
