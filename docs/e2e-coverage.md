# Bloodtower browser coverage audit (#1078)

## Where worker time goes

The [#1074 baseline](ci-timing.md#top-12-slowest-playwright-specs-observed-worker-time)
averages summed Playwright durations from PRs #1064, #1065 and #1067.
The five most expensive files were as follows. Concurrent workers overlap,
so these times cannot predict a change in wall time. #1076 owns shard measurements.

| Rank | Spec | Mean worker time | Project coverage |
| --- | --- | ---: | --- |
| 1 | c3-building | 402 s | iPad |
| 2 | c3-day | 336 s | iPad |
| 3 | c4-battle | 276 s | iPad |
| 4 | area-077 | 208 s | phone, iPad, desktop |
| 5 | c3-outcome | 201 s | iPad |

Four of five already run in one project. Start with the rule checks inside
expensive journeys before considering any changes to viewport coverage.

## Repeated checks across projects

At `2a249486`, 490 project runs in 66 files represent 374 distinct tests.
313 run once, 15 twice, 37 three times and 9 four times. Rank by additional
project runs beyond the first for each test. These are opportunities to
inspect shared assertions, not a count of redundant assertions. A test can
branch on the project or create its own browser context.

| Rank | Spec | Additional runs | Shared assertion and reason to keep browser coverage |
| --- | --- | ---: | --- |
| 1 | join-hydration | 27 | Nine tests across all four projects. Check empty hydration diagnostics and injected attributes. WebKit adds an engine even at phone width. |
| 2 | w5-setup | 16 | Eight tests across three Chromium projects. Check the seals-and-skulls step and navigation as controls reflow. |
| 3 | area-077 | 14 | Seven across three. Check device screen transitions and prompt availability through a live session. |
| 4 | w4-party | 10 | Six on phone and iPad, two on all three. Check option labels and default selection alongside touch controls. |
| 5 | w3-pick-story | 8 | Eight on phone and iPad. Check the focused cover and screen changes at both widths. |

To reproduce, run from the repository root in an idle worktree (the
Playwright config resets its test data even for discovery).

```sh
pnpm -F bloodtower-e2e exec playwright test --list --reporter=list |
  awk '/^  \[/ {sub(/^  \[[^]]+\] › /, ""); if (++seen[$0] > 1) {split($0, a, ":"); extra[a[1]]++}}
       END {for (f in extra) print extra[f], f}' | sort -rn
```

For a parity check, save the list before and after, retaining the project,
file and full title path in order. Strip only source coordinates and compare
without sorting. Keep project filters, tags, declaration order and merge gates intact.

## Candidates for additional lower-level tests

Ranked by baseline cost of the containing spec. Confirm gaps against existing
unit tests before adding cases. Keep each browser assertion in place.

1. **c3-building** — table-test the engine's three-gold affordability boundary
   (EV-03) and two-skull Cleanse eligibility (EV-04). The browser still checks
   which actions the player actually sees.
2. **c3-day** — exercise the server's queued Rejoin rejection and cancellation
   across restore (CU/04 EV-24, EV-27). Keep the toast, prompt and reload checks.
3. **c4-battle** — test deterministic duel transitions and HP deltas in the
   engine (EV-04, EV-05). Keep the visible result, audio timing and help checks.

## Stable locator conventions

[PR #1069](https://github.com/bpaksi/bloodtower/pull/1069) recorded a strict
locator failure at `7d1898b`. In c3-event, the group container carried the
hero marker, so `#band [data-hero-panel="hero-a"] [data-health]` found four
health nodes. The fix reserved the marker for individual slots. A longer wait
could never disambiguate them. Keep the per-hero 9/9 and 7/9 checks strict.

- Start at the owning dialog, screen or entity. Give repeated entities unique
  domain identifiers. Use exact accessible names for actions within that scope.
- When uniqueness fails, inspect both the marker owner and the descendants.
  Avoid positional shortcuts unless order itself is under test. Assert counts
  explicitly for collections and use Playwright's retrying assertions.
- In [sound-dialog.spec.ts](../apps/bloodtower/src/e2e/tests/sound-dialog.spec.ts)
  the startup frame can coexist with Sound. Scope Continue to Sound for both
  the click and full-visibility check at all three sizes. Keep three Test
  buttons, three sliders and the same music value (35) before and after reload.
  Reuse a locator so it resolves against the new DOM. Keep absence checks
  on the page when the requirement applies to the whole page.

The active #1057 layout work owns area-077, w7-move-map and board-v4-layout.
This example changes none of those files.
