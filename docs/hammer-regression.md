# Hammer post-merge regression pilot (#1079)

Keep GitHub PR and main coverage, including manual full runs. This is a one-off
capacity measurement. No runner, trigger, schedule or gate changes.

## Result on 2026-12-14

Hammer can reproduce the inventory, but this six-worker configuration is a
poor fit for a shared host. It took about 66% longer than the slowest GitHub
shard and missed one GitHub failure. Use only for supplementary diagnosis.
Before scheduling anything, measure fewer workers alongside a representative
build, repeat across commits, align Node and OS, and provide bounded artifact
retention, failure notification and cleanup after interruption.

Both sides ran main `c7d9340a9e86013d4ea0c41127752b4ddcf4f9d2`,
[GitHub e2e-main 49374789848](https://github.com/bpaksi/bloodtower/actions/runs/49374789848).
The Playwright 1.64.0 pin matched the Noble image tag. Hammer used the installed
Chromium headless shell 1248 and WebKit 2370 on Ubuntu 26.04.1, Node 26.15.0.
GitHub used Node 24.22.3. Hammer built once in 10.59 s with installed dependencies,
compiled the fixture under a private TMPDIR and served on 127.0.0.1:4878 with
worktree-local SQLite. No physical hardware.

| Run | Workers | Listed | Passed | Skipped | Failed | Playwright wall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hammer | 6 | 490 | 487 | 3 | 0 | 23.1 min |
| GitHub 1 | 2 | 140 | 138 | 1 | 1 | 11.6 min |
| GitHub 2 | 2 | 81 | 81 | 0 | 0 | 8.6 min |
| GitHub 3 | 2 | 127 | 126 | 1 | 0 | 13.9 min |
| GitHub 4 | 2 | 142 | 141 | 1 | 0 | 10.8 min |

The 490 distinct tests across 66 files matched exactly (61 phone, 319 ipad,
101 desktop, 9 webkit). The same three skipped. The comparator exited 1 for
one difference. GitHub failed iPad `c3-corruption-mark.spec.ts:136` after
14.6 s. At line 197, the only change in the compared board HTML was the
lantern gaining `is-flare`. Hammer passed it in 27.1 s. This single pair
cannot establish the cause or failure rate. The [shard 1 report](https://github.com/bpaksi/bloodtower/actions/runs/49374789848/artifacts/16803250520)
was uploaded (192,697,997 bytes, seven-day retention). The failure log names
the PNG and trace. Other shards finished independently.

GitHub took 15m52s from creation to final update, including a 10 s build step,
setup and four parallel jobs. Hammer's unsharded e2e command alone took
23m08.58s (GNU time, exit 0). Reporter times above are rounded. This compares
two execution layouts, with no estimate of runner cost or cold install time.

### Capacity and failure handling

On Hammer (12 logical CPUs, 14.9 GiB RAM), 277 five-second vmstat samples
excluding the boot average and repeated headers averaged 11.4% idle. In 161
samples idle was at most 10%. Up to 51 tasks were runnable. Linux PSI
`some` total deltas were 516.0 s CPU (37% of elapsed time), 0.34 s memory
and 1.25 s I/O. These include other host activity. GitHub logs lack comparable
pressure counters. No controlled competing load was injected.

The full run left 271 MiB of HTML report, 363 MiB of Playwright results and
107 MiB of walkthrough screenshots. Results occupied 2.8 GiB at one mid-run
sample, so allow extra working space. A separate desktop smoke test at a
1 ms timeout exited 1 during context setup with HTML but no trace. At 500 ms
the test reached its own timeout override and passed. To exercise tracing
after setup, with the same mock environment and prebuilt export:

```bash
pnpm --dir apps/bloodtower e2e join-hydration.spec.ts:25 --project=desktop --workers=1 --timeout=400
```

This exited 1 at line 29 with log, HTML, error context and a 1,594,881-byte
trace that passed `unzip -tq`. Preserve these before repeating without
`--timeout=400`. That rerun passed in 3.4 s. The drill is timing-sensitive.
The port had no listener after the full run or recovery. The fixture remained under TMPDIR and 396 MiB of acceptance databases
survived in `.wt-data/e2e-acceptance`, outside the regular e2e reset. After
inspection I removed both, `.wt-data/e2e`, the temporary logs, reports,
screenshots and generated web output. On repeat runs remove only outputs
owned by that run. Local results have no automatic upload or alert.

## Repeating the measurement

Use an idle, disposable worktree at the main run's exact SHA with a frozen
install. Keep the comparison script separately if measuring an older revision.
Check that `.wt.json` points to this worktree, its e2e port is unused and its
data and output folders are fresh. Even listing tests clears e2e data.
The suite uses a loopback server with `MOCK=1` and per-test mock hosts.
Run from the repository root in Bash on Linux with GNU time and procps.

```bash
set -eu
run=49374789848
d=$(mktemp -d)
echo "$d"
git rev-parse HEAD > "$d/sha"
test "$(gh run view "$run" --json headSha --jq .headSha)" = "$(cat "$d/sha")"
test -z "$(git status --porcelain)"
mkdir "$d/tmp"
export TMPDIR="$d/tmp" MOCK=1 CI=1
unset BT_E2E_PACKS_DIR PACKS_DIR E2E_SLOWMO E2E_ARTIFACTS_DIR
for key in ${!TOWER_@}; do unset "$key"; done
node scripts/check-playwright-image.mjs
pnpm -F bloodtower-e2e exec playwright --version
pnpm -F bloodtower-e2e exec playwright install --dry-run chromium webkit
/usr/bin/time -v -o "$d/build.time" pnpm --dir apps/bloodtower build > "$d/build.log" 2>&1
export E2E_PREBUILT=1
pnpm --dir apps/bloodtower e2e --list > "$d/list" 2>&1
vmstat -t 5 > "$d/vm" &
pid=$!
trap 'kill "$pid"' EXIT
cat /proc/pressure/{cpu,memory,io} > "$d/before"
rc=0
/usr/bin/time -v -o "$d/test.time" pnpm --dir apps/bloodtower e2e --workers=6 > "$d/test.log" 2>&1 || rc=$?
cat /proc/pressure/{cpu,memory,io} > "$d/after"
kill "$pid"
trap - EXIT
echo "Hammer exit $rc"
```

Preserve the exit code and archive the HTML report and test-results under
`apps/bloodtower/src/e2e` before another invocation replaces them. Check the
GitHub conclusion and all four shards independently. Once logs are available,
from a checkout containing the comparator with the same shell variables:

```bash
gh run view "$run" --log > "$d/github.log"
node scripts/hammer-regression.mjs "$d/list" "$d/test.log" "$d/github.log"
test "$rc" -eq 0
```

The offline tool checks the list against both logs by project, spec and title,
ignoring source positions and trailing reporter tags. It exits nonzero on
unmatched results, failures or incomplete counts. It expects one attempt per
test, the default list reporter and four GitHub jobs. It cannot verify source
provenance, host errors or process exits from test rows alone.
