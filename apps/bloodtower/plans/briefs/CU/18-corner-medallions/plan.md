Keep this a checklist; do not write a second design doc.

# Brief: CU / 18-corner-medallions — iPad corner medallions: ? and gear in the lower corners

## Meta

- Plan: [catchup/README.md](../../../catchup/README.md) (Bob, via Warden, 2026-11-29: build queued)
- Feature: 18-corner-medallions
- Kind: ui
- Owner: Gamewright (brief, evals); Illusionist (art, mockup re-draws); a Wright developer (build)
- Related AREA/docs: DEC-706, ART-080, UI-032 (amended in #678 @ cb3ab75d); DEC-233, DEC-227, DEC-930, AREA-078; CU/06 (toolbar order); C2/13 (parked corner stub, superseded by this brief)
- Evals: ./eval.md
- Screen spec: none (the cards are the spec)
- Mockup: ./mockup.html (wraps ./art/mock-portrait-768x1024.png, ./art/mock-landscape-1024x768.png, ./art/medallion-states.png)
- Risk: Med (every iPad screen changes; 24 approved mockups re-drawn)
- Depends on: #678 merged (done, cb3ab75d); this folder on main with the eval.md approval row filled
- Touches:
  - `apps/bloodtower/public/ipad/corners/corner-{tl,tr,bl,br}.png` (replace from ./art/)
  - `apps/bloodtower/public/ipad/README.md` (corner file sizes line)
  - `apps/bloodtower/src/web/components/device/IpadCorners.tsx`
  - `apps/bloodtower/src/web/components/device/ChromeBar.tsx` (help and menu buttons only)
  - `apps/bloodtower/src/web/app/globals.css` (`--bt-ipad-corner`, `.bt-ipad-corner*`, `.bt-bottom-bar` and its `::before`, `.bt-help`, `.bt-bottom-bar .bt-ghost*`, `.bt-scroll` bottom padding, new `--bt-safe-bottom`)
  - `apps/bloodtower/src/web/components/device/ipadCorners.test.ts`, `apps/bloodtower/src/web/components/device/chromeBar.test.ts`
  - `apps/bloodtower/src/e2e/tests/ipad-parchment-shell.spec.ts` (rule-clears-corners pin; chamfer rule must skip ? and gear)
  - `apps/bloodtower/src/e2e/tests/w1-chrome.spec.ts` (only if `expectBar` breaks)
  - `apps/bloodtower/src/e2e/tests/cu18-corner-medallions.spec.ts` (new)
  - `docs/assets/inventory.md` (corner row)
  - Illusionist: `apps/bloodtower/plans/briefs/_style-base/bt-style.css` (corners and bottom bar), the 24 `mockup.html` files in the re-draw table, and `_style-base/style-guide.png` if it shows the corners
  - Bob rows: the 24 `approval.md` files in the re-draw table (after Bob approves, see below)
- Builds: DEC-706, ART-080, UI-032
- Deps change: no
- Runs: cloud
- Start: Monday 2026-11-30 (weekend rule)

## What it does

Bob, via Warden, 2026-11-29: the ? and gear move into round medallions set in the lower theme B corners, so corner art and button read as one piece. Upper corners are plain filigree and hold nothing.

What main does today:
- `IpadCorners.tsx` draws four `span`s with `url("/ipad/corners/corner-<c>.png")`, one 512×512 PNG per corner, no @2x/@3x.
- `globals.css`: `--bt-ipad-corner: clamp(4.75rem, 22vw, 12.5rem)` (about 169 px at 768 wide). The bar rule (`.bt-bottom-bar::before`) runs from `left: var(--bt-ipad-corner)` to `right: var(--bt-ipad-corner)`, clear of the corners.
- `ChromeBar.tsx` `footer.bt-bar--bottom`: `?` text button first (`data-action="help"`, `aria-label="Help"`, no `aria-expanded`), `.bt-bar-mid` (Back, Replay), inline SVG gear last (`data-action="menu"`, `aria-label="Menu"`, `aria-expanded`). Square chamfered `bt-ghost` buttons sitting on the corner art.

Build:
- [ ] Assets: copy `./art/corner-{tl,tr,bl,br}.png` over `public/ipad/corners/` (same names). They are Illusionist's @3x files (480×480 px; tl = upper-left, tr = upper-right, bl = lower-left, br = lower-right). Ruling (Gamewright): the app loads one file per corner and every iPad is @2x, so one @3x file per corner is enough; no `image-set`, no new names.
- [ ] Glyphs: reuse the app's own: the `?` text in the title font and the existing inline SVG gear. Do not ship `glyph-help.png` or `glyph-gear.png`. Why: the art holds no glyphs (ART-080); text and SVG take `currentColor` for the states and greyed look; CU/06 EV-01 reads the `?` text; Illusionist's gear already copies the app cog.
- [ ] Corners: fixed `--bt-ipad-corner: 160px` (1 CSS px = 1 pt on iPad). No `clamp`, no `vw`. Same in portrait and landscape.
- [ ] Medallions: ? and gear stay the first and last children of `footer.bt-bar--bottom`. Each is a 64×64 hit box centred 44 pt from its side and 44 pt up from the bottom (plus the lift), holding a 60 pt round disc (`[data-medallion]`) that fills the art's 52 pt hole and sits under the 4 pt ring. At least 16 pt clear of Back (left) and Replay (right). No chamfer or `clip-path` on these two.
- [ ] States on the disc: idle (parchment disc, ink glyph); pressed (`:active`, about 100 ms, one tone darker, soft inner shadow); open (`aria-expanded="true"` on Help while the help sheet is up, on Menu while the Menu is up: stays at the pressed tone); focus (`:focus-visible`: thin ink ring just outside the disc). Disabled (if ever set): about 40% ink, greyed, never hidden, box unchanged.
- [ ] Help gets `aria-expanded` like Menu. Labels stay "Help" and "Menu".
- [ ] Rule: the bar's top rule sits on the medallion centre line and runs into each lower flourish (ends between 74 and 146 px in from each side). It does not cross a disc.
- [ ] Face ID lift: `--bt-safe-bottom: env(safe-area-inset-bottom, 0px)` on `:root`; all lift maths read that one var. Lift = max(0, inset − 14 pt). Both lower corners, both medallions and the rule move up by the lift. Art unchanged.
- [ ] Body clear: `.bt-scroll` ends at least 72 pt above the bottom (plus the lift); no body control under a corner or a hit box.
- [ ] Upper corners: no control, medallion, rosette or boss; nothing clickable under them.
- [ ] Help sheet and Menu open and close as today; Close sends nothing (CU/06 EV-04 stands).

## Mockup re-draws (in the build PR)

Illusionist owns every mockup edit. The build PR holds them. Two edits reach all style-base mockups:
- Auto by path: every listed mockup gets its corners from `_style-base/bt-style.css`, which loads `../../../public/ipad/corners/corner-*.png`. Swapping the PNGs updates the corner art itself with no hand edit. No mockup embeds or crops the corner PNGs (no base64, no copies).
- Shared hand edit (once): `_style-base/bt-style.css` sizes the corners `min(22%, 168px)` and draws `.bt-bar--bottom .bt-iconbtn` as square bone buttons. Illusionist sets the corners to a fixed 160 px and draws the bar's first and last buttons as medallions, rule into the flourish, as in ./mockup.html.
- Per-mockup hand edit: where the mockup's own `<style>` has `.mk-q{… border-radius:50% …}`, delete it (it redraws ? as a 44 or 48 px bordered circle over the medallion).

| Brief | Screenshot EV(s) vs iPad mockup | Corner art | Hand edit needed | New Bob row in approval.md |
|---|---|---|---|---|
| C2/04-ipad-menu-close | EV-05 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C2/05-session-enter | EV-10 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C2/06-session-screen | EV-10 (1024×768) | auto by path | style-base + drop `.mk-q` | yes |
| C2/07-play-again | EV-08 (1024×768) | auto by path | style-base + drop `.mk-q` | yes |
| C2/08-tower-lost-pause | EV-09 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C2/09-ipad-awake | EV-09 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C2/11-continue-piece-check | EV-09, EV-22 (1024×768) | auto by path | style-base + drop `.mk-q` | yes |
| C3/11-day-on-the-board | EV-06 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C3/12-event-scene | EV-05 | auto by path | style-base + drop `.mk-q` | yes |
| C3/13-building-menu | EV-05 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C3/14-quest-scene | EV-05 | auto by path | style-base + drop `.mk-q` | yes |
| C3/15-chapter-card | EV-04, EV-22 | auto by path | style-base + drop `.mk-q` | yes |
| C3/16-outcome-scene | EV-04 | auto by path | style-base + drop `.mk-q` | yes |
| C3/17-game-stats | EV-05, EV-19 | auto by path | style-base + drop `.mk-q` | yes |
| C4/09-battle-board | EV-04, EV-23 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C4/10-round-picker | EV-04, EV-18 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C4/11-reward-and-retreat | EV-04 | auto by path | style-base + drop `.mk-q` | yes |
| C4/12-tomb-screens | EV-05 | auto by path | style-base + drop `.mk-q` | yes |
| C4/13-seal-break-live | EV-04, EV-22 | auto by path | style-base + drop `.mk-q` | yes |
| C4/14-fight-buttons | EV-04 (768×1024) | auto by path | style-base + drop `.mk-q` | yes |
| C5/07-tower-screens | EV-04 | auto by path | style-base + drop `.mk-q` | yes |
| C5/08-boss-screen | EV-04 | auto by path | style-base + drop `.mk-q` | yes |
| C5/09-finale-and-endings | EV-05 | auto by path | style-base + drop `.mk-q` | yes |
| CU/09-hints-and-rules | EV-08 (768×1024) | auto by path | style-base; its `.mk-ipad` frame is half size (384×512), so scale corners and medallions to half there | yes |

Checked and not affected (no re-draw, no row):
- C2/01: its screenshot EV checks DOM only; the mockup is superseded (Bob, 2026-10-31).
- C2/03, CU/03, CU/10: board-only screenshots.
- C2/12, C2/13: parked stubs; the EV is a placeholder, not run. C2/13 is superseded by this brief.
- CU/04, CU/05, CU/08, CU/13, CU/14, CU/15: low-fi iPad sketches with no corner art and no medallion look (? drawn as plain text).
- C5/10, CU/02: no mockup.html (manual and board checks).

Approval rows for the re-draws:
- [ ] One new row per affected approval.md (24): `| mockup.html | Bob | <date> | corner medallions re-draw | <blob> |`.
- [ ] Recorded only after Bob approves the re-drawn mockups on the build PR. Never pre-filled.

## Cutover

Cutover: Y

- The `--bt-ipad-corner` `clamp(4.75rem, 22vw, 12.5rem)` dies; fixed 160 px.
- The 512×512 corner PNGs are replaced (same names).
- The rule-clears-corners pin in `ipad-parchment-shell.spec.ts` (`ruleLeft >= blRight`) dies; the rule now runs into the flourish.
- The square chamfered ? and gear buttons die; they become medallions.
- `_style-base/bt-style.css` corner sizing `min(22%, 168px)` and the square bar buttons die.

## Survival invariants

- Continue, restore, and restart must keep:
  - Four 160 px corners; ? first and gear last in the bar, in their medallions at the same boxes (lift included).
  - Help sheet and Menu closed, both medallions idle (`aria-expanded` false), game not paused.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-19 all pass (named tests in eval.md, recorded in the PR eval table).
- [ ] The 24 mockups in the re-draw table updated by Illusionist in the same PR; Bob's re-draw rows recorded after he approves them.
- [ ] CU/06 EV-01 to EV-08 and C4/11 EV-07 still pass (order and Back unchanged).
- [ ] `pnpm check` and the Bloodtower e2e suite pass.
- Not required: a real Face ID device run (the inset is emulated); iPad mini or 13-inch layouts beyond EV-07; the Story board (no corners there).

## AREA / DEC checklist

- [ ] DEC-706: amended by Bob 2026-11-29 (#678); closed before coding.
- [ ] ART-080: amended by Bob 2026-11-29 (#678); final art approved 9:40 AM ET; closed before coding.
- [ ] UI-032: amended by Bob 2026-11-29 (#678); closed before coding.
- [ ] DEC-227 (greyed, never hidden) and DEC-930 (order): unchanged.

## Eval approval

- See ./approval.md (must be filled before coding).
- Bob approved the direction (9:28 AM ET) and the final art and mockup (9:40 AM ET) via Warden. He has not seen eval.md. As in CU/16 and CU/17, eval.md needs its own Bob row ("approved as written") before coding. That row is empty.
