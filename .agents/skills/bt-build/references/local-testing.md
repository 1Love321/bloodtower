## Local browser testing

Operational reference for `bt-build` builders running fast local Playwright checks or optional T3 browser inspection. Full human-facing reference: [docs/local-browser-testing.md](../../../../docs/local-browser-testing.md).

### Rules

- **T3 for requested browser work, project scripts for automated tests.** Every builder can run targeted Playwright tests from the shell with `pnpm --dir apps/bloodtower e2e:target` (no T3 browser dependency). Use T3 `preview_*` tools only when the task explicitly asks for interactive browser work or visual inspection of a live page.
- **Mock-only, isolated worktrees.** Every targeted run enforces `MOCK=1` (no real tower) and strips stray `PORT`, `HOST`, `DATA_DIR`, `PACKS_DIR`, `BT_E2E_PACKS_DIR`, and `TOWER_*` environment variables. In a worktree with `.wt.json`, `playwright.config.ts` binds `127.0.0.1:<ports.e2e>`, wipes `<dataDir>/e2e`, and compiles fixture packs into `<tmpdir>/bloodtower-e2e-packs-<e2ePort>`.
- **GitHub CI remains mandatory.** Targeted local runs speed up inner-loop verification; they never replace GitHub Actions `check` (full `pnpm check` + 4-shard Bloodtower `e2e` + `artdesign-e2e`). Leave `pnpm --dir apps/bloodtower e2e` and `.github/workflows/*.yml` intact.

### Targeted Playwright workflow

1. **Inspect isolation and command (dry run):**
   ```sh
   pnpm --dir apps/bloodtower e2e:target --spec board-tower-flare --project desktop --dry-run
   ```
   Confirm `.wt.json` is detected (in a worktree), `e2ePort` matches `.wt.json`, `dataDir` is inside `<worktree>/.wt-data/e2e`, `packsDir` is scoped to `e2ePort`, and `tower: mock only (MOCK=1)`.

2. **Run a focused Story board spec (`desktop` 1440x900) and a second viewport (`ipad` 820x1180 or `phone` 390x844):**
   ```sh
   # Story board (desktop)
   pnpm --dir apps/bloodtower e2e:target --spec board-tower-flare --project desktop

   # Second viewport (iPad; use --prebuilt when apps/bloodtower/src/web/out was just built)
   pnpm --dir apps/bloodtower e2e:target --spec smoke --project ipad --prebuilt
   ```
   Use `--list` to see runnable specs and their allowed projects from `playwright.config.ts`. Incompatible spec/project pairs (e.g. `desktopOnlySpecs` on `phone`, `ipadOnlySpecs` on `desktop`, `devicesOnlySpecs` on `desktop`, non-hydration specs on `webkit`) exit non-zero immediately.

3. **Keep `pnpm check` green** before opening or updating the PR (`pnpm check` runs `scripts/e2e-target.test.mjs` via `pnpm check:repo`).

### Native T3 browser inspection (when asked for browser work)

- Start the mock host on the worktree's `ports.dev` from `.wt.json` with `MOCK=1` and isolated fixture packs; never touch a real tower or port `4787` from a worktree.
- Call `preview_status` first; call `preview_open` only when no automatable tab is open on the target URL.
- Prefer snapshot locators over coordinates.
- Inspect the primary view (e.g. `/board` at desktop) and a second viewport (e.g. `/join` or `/device` at iPad `820x1180` / `768x1024`).
- Close any tab opened for inspection before handing back, and stop the local dev/start server (`pnpm t3:worktree-settle` stops listeners owned by the current worktree).

### PR evidence checklist

Record these in the PR body on every push:
- `## Test evidence (head <sha>)`:
  - `pnpm check` exit code and summary.
  - Each `e2e:target` command executed, project/viewport, passed test count, and isolation proof (`.wt.json` path, `e2ePort`, `dataDir`, `packsDir`, `MOCK=1`).
  - `Left to CI: the full e2e suite`.
- `## For Bob`:
  - Fill every required template field (`Decision asked`, `Time needed`, `Already proven by CI (skip these)`, `Try it`, `Look closely at`, `Screenshots`) with zero `<...>` placeholders.
