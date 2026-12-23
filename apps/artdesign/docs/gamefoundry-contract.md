# What ArtDesign relies on in GameFoundry

GameFoundry is a separate service with its own contract, `docs/INTEGRATION_CONTRACT.md` 0.2.0 in `bpaksi/gamefoundry` (tracked in bpaksi/gamefoundry#12). This page lists only the parts ArtDesign reads and what it still lacks. The client is `lib/server/gamefoundry/`.

Checked against the running 0.2.0 service on 2026-12-23.

## Check it again

```bash
GAMEFOUNDRY_LIVE=1 pnpm --dir apps/artdesign exec vitest run lib/server/gamefoundry/live.test.ts
```

It reads and never writes, exports or downloads catalog files. Without `GAMEFOUNDRY_LIVE=1`, or with the service stopped, it is skipped. CI always skips it and tests the client against recorded answers instead (`gamefoundry.test.ts`).

## What it uses

| For | Request | Relied on |
|---|---|---|
| What works now | `GET /health` | `service`, `version`, `gameart`, `references` and `modelHost`, each on its own |
| Pictures and sounds | `GET /api/art/search`, `/api/art/assets/{id}` | `previewUrls`, `files[].cached`, `attribution` |
| A downloaded catalog file | `GET /api/art/assets/{id}/files/{name}` | 404 while it is not cached |
| The reference library | `GET /api/references/collections`, `search`, `items/{id}`, `files/{path}` | Text arrives in stretches |
| A pinned piece of open art | `POST /api/art/assets/{id}/cache` | Only on **Pin**. The board then keeps its own copy |
| Concepts | `GET /api/concepts`, `/api/concepts/{id}`; `POST /api/concepts`, `/{id}/refine` | `brief`, `turns`, `candidates`, `modelUsed`. The words are kept here before they are sent, and a resend first looks for the lost turn |
| A second opinion | `POST /api/projects`, `PUT` its art direction, `POST` its critique | One project for each pack. Asked only when `/health` says writing works, and an answer made by rule is refused |
| A finished concept | `GET /api/concepts/{id}/sample` | `gamefoundry.sample.v1`. The live check leaves it out, because it makes GameFoundry download files and write prompts |

## What it needs

| Need | State | Notes |
|---|---|---|
| Art results that can be shown | **Changed** | Files stay uncached by design, and results carry previews instead (bpaksi/gamefoundry#18) |
| The reference library in the contract | **Met** | bpaksi/gamefoundry#13 |
| A version that changes with the contract | **Met** | It reports 0.2.0 (bpaksi/gamefoundry#14) |
| Projects with art direction, collections and mood boards | **Met** | ArtDesign keeps one project for each pack, for its critiques. Boards stay in ArtDesign, so they work with the service stopped. A concept cannot be linked to a project (bpaksi/gamefoundry#15) |
| A critique that looks at a picture | **Missing** | The request takes `subject` and `notes` only. #1250 ships a critique of the words and says so |
| Image, voice, sound and music generation | **Not built, by choice** | Blocked until Bob approves paid use (bpaksi/gamefoundry#16) |

No ArtDesign issue waits for a missing row.

## Checked, and not

Searches and reads were checked against the running service. Pinning, conversations and critiques change GameFoundry's own data, so they are tested only against a **simulated** service (`lib/server/gamefoundry/simulated.ts`), which answers in the recorded shapes and is never used by the app.

## Design for this

- Only `/health` tells whether writing works. `/v1/models` lists the art presets even with no model installed.
- A listed model can still be too slow. GameFoundry gives it 30 seconds, then falls back to rules with a `fallbackReason` that starts "Timed out". ArtDesign reads that to say the model was too slow. On 2026-12-23, with `llama3.2` in Docker, a first turn timed out, a second took 20 seconds, and a critique timed out in 3 of 3 tries.
- Exporting or pinning makes GameFoundry download those pieces' files, so both belong to a click and never to a page load.
- The reference library is for looking only (Bob, #1237). Nothing from it goes into a pack or to a paid provider.
