# Local browser testing

Fast local UI verification for Bloodtower using deterministic targeted Playwright runs and, when working inside T3 Code, optional native browser inspection. Both paths run against isolated worktree ports and mock tower state (`MOCK=1`, never a real tower), and neither replaces GitHub PR verification.

## Principles

- **CLI works standalone; T3 is optional.** Everything runs from a normal terminal with `pnpm --dir apps/bloodtower e2e:target` (or `node scripts/e2e-target.mjs`) and `pnpm --dir apps/bloodtower dev`. Native T3 browser inspection is an optional visual aid when an interactive UI task asks for browser work in T3 Code.
- **Isolated mock state only.** Local test runs never connect to a real Dark Tower (`MOCK=1`, stray `TOWER_*` variables stripped). Ports, SQLite databases, and compiled fixture packs stay isolated per worktree.
- **GitHub CI stays the merge gate.** Local targeted runs give fast feedback while editing. Every PR that reaches the Bloodtower build still runs full GitHub Actions verification (`.github/workflows/check.yml`: Gitleaks, `pnpm check`, 4-shard Bloodtower `e2e`, and `artdesign-e2e`), and pushes to `main` still run `.github/workflows/e2e-main.yml`. Existing `pnpm --dir apps/bloodtower e2e` is unchanged.

## Deterministic targeted Playwright runs

Run one or more specs on specific Playwright projects without running the whole four-project suite:

```sh
# Focused Story board check (desktop 1440x900)
pnpm --dir apps/bloodtower e2e:target --spec board-tower-flare --project desktop

# Second viewport check (iPad 820x1180)
pnpm --dir apps/bloodtower e2e:target --spec smoke --project ipad

# Multi-viewport check in deterministic order (phone -> ipad)
pnpm --dir apps/bloodtower e2e:target --spec w3-pick-story --project ipad,phone

# Preview isolation settings and exact Playwright command without launching browsers
pnpm --dir apps/bloodtower e2e:target --spec board-tower-flare --project desktop --dry-run

# Inspect all runnable specs, allowed projects, ignored specs, and worktree isolation
pnpm --dir apps/bloodtower e2e:target --list
```

You can also invoke the script directly from the repo root (`node scripts/e2e-target.mjs ...`).

### CLI options

| Flag | Purpose |
| --- | --- |
| `-s, --spec <name>` | Spec short name (`smoke`), filename (`smoke.spec.ts`), `tests/...`, repo-relative path, or absolute path under `apps/bloodtower/src/e2e/tests/`. Repeatable or comma-separated; deduplicated and sorted deterministically. |
| `-p, --project <name>` | Target project: `phone`, `ipad`, `desktop`, or `webkit`. Repeatable or comma-separated; emitted in canonical order (`phone`, `ipad`, `desktop`, `webkit`). When omitted, picks the first compatible default (`desktop`, then `ipad`, then `phone`). |
| `-g, --grep <pattern>` | Filter tests by title or tag pattern (can be combined with `--spec` or used alone with `--project`). |
| `--list` | List runnable specs with allowed projects, ignored specs, and resolved isolation paths. |
| `--dry-run` | Validate spec/project compatibility and print isolation settings plus the exact Playwright command without running it. |
| `--json` | Emit structured JSON with `--list` or `--dry-run`. |
| `--prebuilt` | Set `E2E_PREBUILT=1` to reuse an up-to-date `apps/bloodtower/src/web/out` static export instead of rebuilding first. |
| `--headed` | Launch headed browser windows for local debugging. |
| `--slowmo <ms>` | Set `E2E_SLOWMO=<ms>` between browser actions (non-negative integer). |
| `-h, --help` | Print usage summary. |

### Project gating and validation

`scripts/e2e-target.mjs` reads `apps/bloodtower/src/e2e/playwright.config.ts` directly so local selection never drifts from CI:

| Project | Viewport | Allowed specs |
| --- | --- | --- |
| `phone` | 390x844 (touch) | Runnable specs outside `desktopOnlySpecs` and `ipadOnlySpecs` (`grepInvert: /@desktop-only\|@ipad-only/`) |
| `ipad` | 820x1180 (touch) | Runnable specs outside `desktopOnlySpecs` (`grepInvert: /@desktop-only/`) |
| `desktop` | 1440x900 | Runnable specs outside `ipadOnlySpecs` and `devicesOnlySpecs` (`grepInvert: /@ipad-only\|@devices-only/`) |
| `webkit` | 390x844 (touch, WebKit) | `join-hydration.spec.ts` only (`testMatch`) |

Unknown specs, ignored specs (`testIgnore`), unknown projects, and gated-out `(spec, project)` combinations (for example a `desktopOnlySpecs` file on `phone`, an `ipadOnlySpecs` file on `desktop`, a `devicesOnlySpecs` file on `desktop`, or any non-hydration spec on `webkit`) fail fast with exit code 1 and an explanation instead of silently skipping tests.

## Worktree port and data isolation

Parallel worktrees share a machine without colliding on ports, SQLite state, or compiled fixture packs:

1. **Ports and SQLite folder (`.wt.json`).** Every `pnpm wt` worktree and every T3 worktree created by `scripts/t3-worktree-create.mjs` carries a `.wt.json` with a unique offset (`ports.dev`, `ports.e2e`, `ports.workbench`) and its own `dataDir` (`<worktree>/.wt-data`).
2. **Playwright config (`apps/bloodtower/src/e2e/playwright.config.ts`).** Calls `loadConfig({ env: {} })` and `e2eDataDir(config.dataDir)`:
   - Server binds `127.0.0.1:<ports.e2e>` (`reuseExistingServer: false`).
   - SQLite state is wiped and recreated in `<dataDir>/e2e` (for a worktree, `<worktree>/.wt-data/e2e`; in the main checkout without `.wt.json`, `apps/bloodtower/data/e2e` on port `4788`).
   - Fixture packs compile once per run into `<tmpdir>/bloodtower-e2e-packs-<e2ePort>` (`BT_E2E_PACKS_DIR`).
   - Web server launches with `MOCK=1` (mock tower only).
3. **Environment sanitization (`scripts/e2e-target.mjs`).** Before spawning Playwright, `e2e:target` strips stray `PORT`, `HOST`, `DATA_DIR`, `PACKS_DIR`, `BT_E2E_PACKS_DIR`, `E2E_PREBUILT`, `E2E_SLOWMO`, and any `TOWER_*` variable from the child environment, and explicitly sets `MOCK=1`.

Check isolation before running any live browser test:

```sh
pnpm --dir apps/bloodtower e2e:target --spec board-tower-flare --project desktop --dry-run --json
```

Verify that:
- `isolation.isolated` is `true` and `isolation.wtFile` points to your worktree's `.wt.json` (when running in a worktree).
- `isolation.e2ePort` matches `.wt.json` `ports.e2e` (not another worktree's port or default `4788` in a worktree).
- `isolation.dataDir` sits inside your worktree (`.wt-data/e2e`) and `isolation.packsDir` is scoped to your `e2ePort`.
- `isolation.mockOnly` is `true` and `isolation.realTowerAllowed` is `false`.

## Native T3 browser inspection (optional, UI work)

When working interactively in T3 Code and the task asks for browser inspection of a UI change:

1. **Start an isolated mock host in your worktree.** Build and start the Bloodtower host on your worktree's `ports.dev` (from `.wt.json`) with mock tower mode and isolated SQLite/fixture packs — never against a real tower or another checkout's port:
   ```sh
   pnpm --dir apps/bloodtower build
   PACKS_DIR=/tmp/bloodtower-e2e-packs-<devPort> MOCK=1 pnpm --dir apps/bloodtower start
   ```
   (Compile fixture packs first with `pnpm -F bloodtower-server fixture:compile /tmp/bloodtower-e2e-packs-<devPort>` if you do not already have compiled local packs.)
2. **Check browser state first.** Call `preview_status` before opening any tab. Only call `preview_open` if no automatable tab is already open on the target URL (`http://127.0.0.1:<devPort>/board` for the Story board or `/join` for a player device).
3. **Prefer snapshot locators over coordinates.** Inspect the rendered DOM and accessibility tree using snapshot locators rather than brittle screen coordinates.
4. **Verify key viewports.** Check the Story board at desktop (`1440x900` or `1920x1080`) and a second viewport (`ipad` `820x1180` / `768x1024`, or `phone` `390x844` when relevant).
5. **Clean up tabs and servers.** Close any browser tab you opened before finishing (unless the user asked to keep it open), and stop the local server when done (`pnpm t3:worktree-settle` cleans up worktree listeners safely).
6. **Stay CLI-optional.** Do not rely on `preview_*` tools in scripts, CI, or unattended builds; use `e2e:target` for repeatable automated assertions.

## Recording evidence in PRs

Every PR that runs local targeted browser checks should record concrete evidence in the PR body (`.github/pull_request_template.md`):

- **`## Test evidence (head <sha>)`**:
  - `pnpm check`: exit code and pass counts.
  - `Local, targeted`: exact `e2e:target` commands run (spec + project/viewport), test counts, pass/fail result, and the resolved isolation facts (`wtFile` present/absent, `e2ePort`, `dataDir`, `packsDir`, `MOCK=1`).
  - `Left to CI`: explicitly keep `the full e2e suite` (4 shards in `.github/workflows/check.yml`).
- **`## For Bob`**:
  - Fill every template field with no `<...>` placeholders left behind.
  - Under `Already proven by CI (skip these)`, note what targeted specs verified locally and what full GitHub CI verifies.
  - Under `Try it`, give the exact isolated worktree steps (port from `.wt.json`, URL, and viewport) or `n/a` when there is no UI change.
