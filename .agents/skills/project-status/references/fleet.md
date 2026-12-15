# Fleet report

A read-only view of Forgekit in `bpaksi/bloodtower`, the only consumer so far.
From an up-to-date Forgekit `main` checkout run:

`python3 -I <forgekit>/scripts/fleet/report.py --consumer <bloodtower> [--provider PROVIDER] [--json]`

The release is that checkout's `VERSION`; a stale checkout shows newer installs
as `ahead`. Inspection never enrolls, syncs, fetches or writes to a repository.
Do not run `sync.sh` or an upgrade to fill a gap in the report.

## Checkouts

Every local worktree reports its own installed version and declared pin.

| State | Meaning |
| --- | --- |
| `current` | Intact and on the release |
| `pinned` | Intact, older, and `forgekit.yml` pins that version on purpose |
| `behind` | Intact and older with no declared pin |
| `ahead` | Intact and newer than this Forgekit checkout |
| `drift` | Managed files changed or were removed, or the pin and the installed version differ |
| `legacy` | Old version marker without a manifest, so integrity is unverified |
| `not-installed` | Never enrolled: no `.forgekit`, `forgekit.yml` or trace in Git history. Leave it that way unless the owner asks |
| `unknown` | It could not be checked; read the reason |

Common `unknown` reasons: `unreadable` (a folder or file was refused),
`manifest-missing`, `manifest-corrupt` and `version-unavailable` (nothing to
verify against), and `metadata-missing` (`.forgekit` is gone although
`forgekit.yml` or Git history shows it). None of these is drift or never enrolled.

## Upgrades and host

- A PR or run that is `pending` is still in progress or waiting for merge.
  `failed` means a check or run failed or was cancelled. As in `gh pr checks`,
  only the latest run of each workflow, check name and event counts, so a newer
  run replaces a cancelled or failed one. A pass from another event does not.
  `closed` PRs were not merged.
- The latest upgrade run is the latest on Forgekit `main`. It can be a preview.
  A failed one may have opened no PR.
- `offline` means the network call failed. `unknown` means the answer could not
  be established, such as a refused login. Neither is zero or success. A missing
  repository permission is a blocker, not `offline`.
- Host readiness is the doctor coordinator profile for this machine only. Other
  machines are unknown until the report runs there. With several allowed
  providers, pass `--provider`; the report does not choose one.
