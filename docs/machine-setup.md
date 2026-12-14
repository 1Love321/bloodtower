# Machine setup

What a machine that builds Bloodtower (Anvil, Hammer) sets up outside the repo.

## `BLOODTOWER_HOME`

One environment variable, from which every local default path comes (#994). Set it in the shell profile of a machine that wants the layout below. Leave it unset to keep today's defaults; Hammer leaves it unset.

On Anvil (Bob, 2026-12-11): `export BLOODTOWER_HOME=~/Development/Personal/BloodTower`.

```
$BLOODTOWER_HOME/
  bloodtower/                main checkout (layout only; nothing reads this path)
  work/                      pnpm wt worktrees
  packs-src/                 bloodtower-pack-base, -ruined-keep, -dracula
  packs/                     compiled runtime packs
  asset-studio/  asset-studio-work/
  data/                      the main checkout's SQLite folder
```

| Path | Set | Unset (as before) | Wins over it |
| --- | --- | --- | --- |
| `pnpm wt` worktrees | `$BLOODTOWER_HOME/work/<branch>` | `../BloodTower-work/<branch>` | — |
| Bloodtower packs | `$BLOODTOWER_HOME/packs` | `~/BloodTower/packs` | `PACKS_DIR`, then `.wt.json` `packsDir` |
| Bloodtower SQLite (main checkout) | `$BLOODTOWER_HOME/data` | `apps/bloodtower/data` | `DATA_DIR`, then `.wt.json` `dataDir` |
| `simulate.ts --tuning-pass` packs | `$BLOODTOWER_HOME/packs` if it holds `test/manifest.json` | `~/BloodTower/packs` likewise | `--packs-dir` |
| artdesign packs root | `$BLOODTOWER_HOME/packs-src` | `~/Development/Personal/BloodTower-Packs` | `ARTDESIGN_PACKS_ROOT` |
| artdesign compiled packs | `$BLOODTOWER_HOME/packs` | `~/BloodTower/packs` | `PACKS_DIR` |
| asset-studio work folder | `$BLOODTOWER_HOME/asset-studio-work` (layout only) | unchanged | pass `--work-folder` to `pnpm assets:*` |

A blank value counts as unset, a leading `~` is expanded, a relative path is read from the current folder, and a trailing slash is dropped. Only `pnpm setup:machine` (below) creates these folders; otherwise make the ones you use.

## `pnpm setup:machine`

Brings a machine to a ready game-testing table under the layout above (#995). Safe to rerun.

```sh
pnpm setup:machine --root ~/BloodTower --dry-run   # print every step, change nothing
pnpm setup:machine --root ~/BloodTower
pnpm setup:machine                                  # uses $BLOODTOWER_HOME
```

The root is `--root` when given, else `$BLOODTOWER_HOME`, read with the rules above. With neither, it changes nothing and exits non-zero.

Before you run it: Node 22.13 or newer, pnpm 10, and git-lfs with `git lfs install` run once (so git reads the packs' media as clean).

Steps:

1. **Tools.** Node, pnpm and git-lfs. A missing one, or one that is there but fails to run (its real error is shown), stops the run before anything changes. An older Node is a warning.
2. **Folders.** Makes `work/`, `data/`, `asset-studio-work/`, `packs-src/` and `packs/` when missing; leaves existing ones alone.
3. **Repos.** Clones `bpaksi/bloodtower` into `bloodtower/`, the three `bpaksi/bloodtower-pack-*` repos into `packs-src/`, and `bpaksi/asset-studio` into `asset-studio/`, then runs `git lfs pull` in each pack repo. A repo already there is fetched and, when clean and only behind, fast-forwarded. It is never reset, checked out or merged. It is skipped and reported when it has uncommitted or untracked changes, unpushed commits, a branch with no upstream, a detached HEAD or a diverged branch, when it is not the expected repo, or when it is the checkout the command runs from. The dry run applies the same rules against the upstream as last fetched. A git error in one repo is reported and that repo is skipped; the run goes on. A clone that fails after making its folder removes that folder.
4. **Install.** `pnpm install --frozen-lockfile` in `bloodtower/` and `asset-studio/`, then `pnpm run build` in `asset-studio/`.
5. **Packs.** Release-compiles base, ruined-keep and dracula with pack-core's `compilePack` into `packs/<pack id>/`. A pack that fails (a draft asset, missing media) is reported and the others still compile. A skipped pack repo is not compiled (nor are the stories when the base repo is skipped), so its compiled pack stays as it was.
6. **Env template.** Writes `bloodtower.env.example` with `BLOODTOWER_HOME`, `PACKS_DIR`, `ARTDESIGN_PACKS_ROOT` and `PACK_STUDIO_RENDERER` (the renderer program, below) pointing under the root, plus `GAMEFOUNDRY_URL='http://127.0.0.1:8000'` (the optional Gamefoundry service, below), only when the file is missing. Values are single-quoted, so a root with a space works in a shell profile. Paths and a local URL only; it never holds a secret. It never overwrites an existing file: on a machine that already has one, rename `GAMEFOUNDRY_PACKS_ROOT` to `ARTDESIGN_PACKS_ROOT` and add `GAMEFOUNDRY_URL='http://127.0.0.1:8000'` by hand.
7. **Table.** Warns when port 4787 (Bloodtower), 3000 (the web page in `pnpm dev`) or 4799 (artdesign, `apps/artdesign`) is busy, or when `bloodtower/` has no build yet. Then prints how to start Bloodtower and artdesign (`pnpm --dir apps/artdesign dev`), and what the TV (`/board`) and the iPads (`/join`) open.

It exits non-zero for no root, a missing or broken tool, a failed clone, fetch, git query, `git lfs pull`, install, build or release compile. Skipped repos and warnings do not fail it. The end of the output lists every skipped repo with its reason and every error again. A rerun with nothing new upstream and nothing skipped ends with "Nothing changed." A port that cannot be checked (EACCES, say) is a warning with its error, not "busy". `--root` needs a folder: `--root --dry-run` is refused.

### The renderer (`PACK_STUDIO_RENDERER`)

artdesign's Render and `pnpm assets:render` run it once per asset, as `<program> <request.json> [--ai]`. It is `bloodtower/packages/pack-core/src/studio/asset-studio-renderer.ts` (Node 22.18 or newer runs it as it is). A machine whose `bloodtower.env.example` still names the `asset-studio/` folder changes that line by hand.

It runs the built asset-studio CLI from `ASSET_STUDIO_DIR`, or else from `asset-studio/` beside the checkout it is in, in a new temporary work folder each time. So every call is a new take (no reuse of asset-studio's voice cache), and the author's own work folder is not touched. A render calls a real provider with your own `GEMINI_API_KEY` and can cost money.

| Asset | Without `--ai` | With `--ai` |
| --- | --- | --- |
| Voice line | Spoken by its character's voice (needs `ffmpeg` off macOS) | the same |
| Picture, portrait | Made from your master `<pack>/masters/<id>.png` (or `.jpg`, `.jpeg`, `.webp`), at its size | Painted from the asset's `prompt` (else `lore`) |
| Mouth set | Made from your master | Refused |
| Sound, ambient, music | Made from your master `<pack>/masters/<id>.<ext>` | the same |
| Glow mask | Your hand-placed mask (the renderer is not run) | Painted over the picture |

### Gamefoundry (optional Docker service)

Gamefoundry is a separate Docker service, kept as a sibling checkout at `~/Development/Personal/gamefoundry`, outside `$BLOODTOWER_HOME`. `setup:machine` never clones, builds or starts it, and does not check its port (8000). Clone and start it yourself when you want it; `GAMEFOUNDRY_URL` (default `http://127.0.0.1:8000`) tells artdesign where to reach it.

### Moving an existing machine into the layout

1. Pick the root and run `pnpm setup:machine --root <root> --dry-run` to see what it would do.
2. Move each existing clone to its layout folder (`<root>/bloodtower`, `<root>/packs-src/bloodtower-pack-*`, `<root>/asset-studio`) with `mv`, or leave it where it is and let the command clone fresh copies. Commit and push your work first: a moved clone with local work is skipped, never touched. After moving a checkout that has worktrees, run `git worktree repair` in it.
3. Move compiled packs into `<root>/packs/` or let the command compile them; move the main checkout's SQLite folder (`apps/bloodtower/data`) to `<root>/data` to keep saved games.
4. Run `pnpm setup:machine --root <root>`, then copy the lines of `<root>/bloodtower.env.example` you want into the shell profile, `BLOODTOWER_HOME` first.
5. `pnpm wt` worktrees under the old `../BloodTower-work` keep working from there; new ones go to `<root>/work`.

## T3 project scripts

T3 worktrees have no `.wt.json` of their own unless the project's create script writes one, and without it every T3 worktree runs e2e on port 4788 and parallel builds collide (#996). Set these two scripts on the Bloodtower project in T3, on Hammer and on Anvil. Bob or a full-access thread sets them after this lands.

```json
[
  {
    "id": "worktree-create",
    "name": "Worktree setup",
    "command": "node scripts/t3-worktree-create.mjs",
    "runOnWorktreeCreate": true,
    "runOnSettle": false,
    "stopOnSettle": false,
    "async": false
  },
  {
    "id": "worktree-settle",
    "name": "Worktree settle",
    "command": "node scripts/t3-worktree-settle.mjs",
    "runOnWorktreeCreate": false,
    "runOnSettle": true,
    "stopOnSettle": false,
    "async": false
  }
]
```

- **Create** (`pnpm t3:worktree-create`) runs in the new worktree. It writes `.wt.json` with the worktree's own ports and SQLite folder (`.wt-data/`), from the same offset pool as `pnpm wt`: it counts the `.wt.json` of every worktree `git worktree list` shows plus those under the `pnpm wt` folder, and skips an offset whose ports are a main checkout's. Then it runs `pnpm install --frozen-lockfile`. It leaves an existing `.wt.json` as it is and does nothing in the main checkout. It runs before anything else in the worktree, so it is not async. The file it writes carries `"kind": "t3"`, so `worktree-guard` does not treat the T3 worktree as a `pnpm wt` step worktree: T3 threads can still write their memory and remove a child's worktree.
- **Settle** (`pnpm t3:worktree-settle`) stops the servers the worktree started, and nothing else: for each port in its `.wt.json` it stops the listener only when that process's cwd is inside the worktree. A port held by another process is left alone, and with no `.wt.json` it does nothing and exits 0. It needs `lsof`. It exits non-zero only when it could not stop one of its own servers.

The commands call `node` directly so they run before `pnpm install`.
