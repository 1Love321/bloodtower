# Artdesign design: Quiet Studio

Quiet Studio is the approved design system and information architecture for Artdesign: a calm, dark, game-centric studio. The author picks a game thing (a beat, a character, a place), sees it on a stage and edits it in an inspector.

It is the target for the [Plan: Artdesign Quiet Studio UI](https://github.com/bpaksi/bloodtower/milestone/9) slices, #1046 to #1049. The app's behaviour today is described in [README.md](README.md).

## Creative workspace: the wall and the easel

Approved by Bob on 2026-12-23 ([#1237](https://github.com/bpaksi/bloodtower/issues/1237)), for the [Plan: ArtDesign — Creative workspace](https://github.com/bpaksi/bloodtower/milestone/22). Built in #1244 to #1254. It is the way in: the wall replaces the bucket-first home, and the easel stands before the editors. The studio shell and the editors below are what **Details** opens. The tokens, the save rules and the approval rules stay.

The measure: a solo designer sits down, enters a creative flow and makes a finished piece without thinking like a software engineer.

- **The wall.** A pack opens as its artwork and voices, in story order, named in plain words. Only a piece that needs the author carries a mark, and the next one leads. The dense list stays one search away.
- **The easel.** One piece fills the window. **Explore**, **Develop**, **Create**, **Compare** and **Review** are five views of that piece, open in any order. They are not steps. **Use as draft** and **Approve** are actions on the piece.
- **One sheet at a time.** IDs, inheritance, compile and raw data live in a Details sheet, closed until asked for. No panel opens beside another.
- **No interface colour.** Hue belongs to the art. Status is the one exception, and each state also has its word. The accent stays for focus rings.
- **Sound is a piece too.** A voice, an effect and a music bed get the same easel, with a waveform where the picture would be.
- **GameFoundry has no console.** It appears as references, a second opinion and a concept conversation, where the work needs them. When it stops, the pinned references, the brief and every take stay.
- **Say what is true.** A stand-in never reads as finished, a simulated answer is labelled, and a preview says when it differs from what players see.

### As built

- **One main action.** The top bar holds at most one filled button: **Use as draft**, **Approve as final**, **Save brief** or **Add a take**. The view decides which.
- **A side column, 320px, only where a view needs it.** The stage keeps the rest. In Review the artwork has at least 55% of a 1440×900 window.
- **Create is one door.** Files and paintings enter there as takes. The pack does not change. A paid request shows its own terms and takes its own confirmation, and an unclear one blocks the next.
- **Sound.** The words lead, with the waveform under them as the position slider. In Compare louder takes are turned down, never up. In Review the file plays at its own level, because that is what an approval is for. A take that cannot be measured says so and still plays.
- **Machine words stay in Details.** `e2e/journey.spec.ts` walks from the wall to an approved picture and voice line, with GameFoundry and without it, and fails on an ID, a path, a code or JSON on screen. An error keeps its code after its sentence (decision 0003).

### Rulings

| Question | Ruling (Bob, 2026-12-23) |
| --- | --- |
| Build the wall and easel? | Yes |
| What is the project's reference library for? | Looking only. An item is never copied into a pack or sent to a paid provider |
| Does a story's painting win over the place's own picture in live play? | Yes, on a scene's first arrival. The game change is its own Bloodtower issue |

## Solo workspace

Start with the open pack and its work. Offer Resume only for an existing row, group waiting drafts by owner, and keep the library searchable. The home inspector lists release blockers with a time of check. A local preview can succeed while release still has blockers.

Let the work fill the center. In a narrow window put the stage first. Keep search visible and tuck additional filters behind one disclosure. Draft review uses a stable viewing area, a choice of light and dark backgrounds and one explicit decision per take. Preserve the way back to the story.

Keep failures beside the affected take. Lead with the action that recovers it, and disclose diagnostic codes on demand. Connect external services only after a request for assistance or references.

## Approved mockups

Stitch project [`10481576064631006815`](https://stitch.google.com/projects/10481576064631006815). Its three reference screens:

| Screen | ID | Guides |
| --- | --- | --- |
| Artdesign — Characters & NPCs Studio | `30a6b3b732db4ea29545704d53b0c183` | Characters & NPCs editor (#1047) |
| Artdesign — Locations Studio | `cd6b574ffcc448048428621f7d56d3a4` | Locations, Foes & Bosses, Items & Relics editors (#1048) |
| Artdesign — Beats & Scenes Studio | `c998b3802d6a46f6ac58a87ee7e0c82b` | Beats & Scenes, Audio & Tower editors (#1049) |

The project's fourth item is a generated village painting, not a reference screen.

The token values below come from #1045 and from the project's design system, **Quiet Studio** (`657c28b6afb140669266bdaa4ec8b003`), as [recorded on #1045](https://github.com/bpaksi/bloodtower/issues/1045#issuecomment-7651791049). Where the two differ, #1045 wins. For layout detail this file doesn't give, follow the screens.

## Principles

- **Game first.** The navigation and editors are named after game things, not file kinds.
- **Quiet.** Generous whitespace, hairlines rather than boxes of colour, and one restrained accent. Integrations show as small status pills and contextual actions, not banners.
- **One stage, one inspector, one save.** The thing being edited is always visible in the centre, its fields are in the right inspector, and there is one place to save.

## Tokens

The palette is functional and dark only.

### Surfaces and accent

| Role | Value | Use |
| --- | --- | --- |
| Canvas | `#111214` | App background, the Center Stage and input fields |
| Panel | `#17191C` | Top bar, sidebar, inspector, cards, drawer, menus and modals |
| Hairline | `#272A30`, 1px | Every divider, panel edge and control border |
| Hover border | `#3A3E47` | Secondary button on hover |
| Row hover | `#1F2227` | List and tree rows on hover |
| Accent | `#5E6AD2` | Used sparingly: selection, the active tab, the primary action, focus rings |
| Accent hover | `#6E79DC` | Primary action on hover |
| Accent pressed | `#4E59B8` | Primary action while pressed |
| Selected row | `rgba(94, 106, 210, 0.14)` | With a 2px accent left indicator or accent text |
| Active chip | `rgba(94, 106, 210, 0.12)` | With a 1px accent border |
| Floating shadow | `0 8px 24px rgba(0, 0, 0, 0.45)` | Menus, dropdowns and popovers only |

### Text

| Role | Value | Use |
| --- | --- | --- |
| Primary | `#F2F4F8` | Body text, headings, button labels |
| Secondary | `#9BA1A6` | Secondary labels, ghost and icon buttons |
| Muted | `#686E76` | Disabled text, inactive icons, axis prefixes (`X`, `Y`) |

### Status

Status tones are for status only, never decoration. Each state reads as its tone plus its word, so colour is never the only signal.

| State | Value | Design system token |
| --- | --- | --- |
| `missing`, errors | `#FFB4AB` | `error` |
| `draft` | `#FFB867` | `tertiary` |
| `final`, success | `#4CB782` | None: the design system defines no success colour |

### Typography

`Inter` carries all interface text. `JetBrains Mono` is for coordinates, dimensions, percentages, hex codes and numeric input values, with `font-variant-numeric: tabular-nums` so numbers don't jitter while scrubbing.

| Token | Family | Size / line height | Weight | Letter spacing |
| --- | --- | --- | --- | --- |
| `headline-lg` | Inter | 28px / 36px | 600 | -0.02em |
| `headline-md` | Inter | 22px / 28px | 600 | -0.015em |
| `headline-sm` | Inter | 18px / 24px | 600 | -0.01em |
| `title-md` | Inter | 15px / 20px | 600 | -0.005em |
| `title-sm` | Inter | 13px / 18px | 600 | normal |
| `body-md` | Inter | 14px / 22px | 400 | normal |
| `body-sm` | Inter | 13px / 20px | 400 | normal |
| `label-md` | Inter | 12px / 16px | 500 | 0.01em |
| `label-sm` | Inter | 11px / 14px | 500 | 0.02em |
| `mono-md` | JetBrains Mono | 13px / 18px | 400 | normal |
| `mono-sm` | JetBrains Mono | 11px / 16px | 400 | normal |

### Spacing

Padding and whitespace are generous: give content room instead of packing more onto a screen.

| Token | Value | Use |
| --- | --- | --- |
| `space-xs` | 4px | A label and its input, toolbar icons |
| `space-sm` | 8px | Controls within a group, row side padding |
| `space-md` | 16px | Panel and card padding, button side padding |
| `space-lg` | 24px | Between property groups |
| `space-xl` | 32px | The largest step |
| `gutter` | 16px | Grid gutters in modals, asset browsers and pack settings |
| `margin` | 24px | Outer margins of those grids |

### Corner radii

| Token | Value | Use |
| --- | --- | --- |
| `sm` | 2px | Smallest step |
| `DEFAULT` | 4px | Buttons, inputs, checkboxes, chips |
| `md` | 6px | Intermediate step |
| `lg` | 8px | Cards, inspector groups, floating menus |
| `xl` | 12px | Modals |
| `full` | 9999px | Fully round |

### Fixed dimensions

| Part | Size |
| --- | --- |
| Top bar height | 48px |
| Left sidebar width | 260px |
| Right inspector width | 360px |
| Center Stage | Fluid: the remaining width |
| List and tree row height | 32px to 36px |
| Checkbox and radio | 16px |
| Hairline | 1px |

## Studio shell

A 3-column desktop layout under a top bar.

```
┌───────────────────────────────────────────────────────────────┐
│ Top bar 48px: pack · Gamefoundry · Compile · Missing (N)      │
├──────────────┬──────────────────────────────┬─────────────────┤
│ Sidebar      │ Center Stage Canvas          │ Inspector       │
│ 260px        │ fluid                        │ 360px, tabbed   │
│ buckets and  │ live preview and transport   │                 │
│ item list    │                              │ Discard / Save  │
└──────────────┴──────────────────────────────┴─────────────────┘
```

- **Top bar:** the pack switcher, a quiet **Gamefoundry** status pill, a quiet **Compile** status pill, and the **`Missing (N)`** button.
- **Studio drawer:** `Missing (N)` opens a slide-over drawer holding Needs, batch Render, Art Direction and Drop-in. It replaces the permanent Studio banner.
- **Left sidebar:** the game buckets and the item list.
- **Center Stage Canvas:** the live preview of the selected item, with its transport controls centred.
- **Right inspector:** underline tabs, tailored to the item's type, with a single sticky **`Discard / Save`** footer. Every edit saves through it, including mouth-anchor drags and arrow-key nudges. Nothing auto-saves.

## Game buckets

The sidebar lists these in order:

1. **Beats & Scenes**
2. **Characters & NPCs**
3. **Foes & Bosses**
4. **Locations**
5. **Items & Relics**
6. **Audio & Tower**
7. (divider)
8. **All Assets**

A pure, client-side classifier fills them from existing pack-v3 fields and ID prefixes. The pack schema does not change (ruling: Bob, 2026-12-12).

| Bucket | Holds |
| --- | --- |
| Beats & Scenes | beats, quests, `seq.*`, `painting.*` |
| Characters & NPCs | characters, `por.*`, `portrait.*` |
| Foes & Bosses | `foe.*`, `boss.*` |
| Locations | `place.*`, `bd.*` |
| Items & Relics | `item.*` |
| Audio & Tower | `mus.*`, `snd.*`, `amb.*`, `cue.*`, `pool.*` |
| All Assets | Everything, including what is in another bucket. The raw power-user view |

## Editors

Each type has its own Center Stage and inspector tabs. A control that means nothing for a type is not shown.

### Beats & Scenes

- **Stage:** an always-visible 16:9 live `<StagePlayer />` with a centred transport bar: `Replay`, `Cycle Variant`, and a compact test context selector (location, chapter, first visit).
- **Tabs:**
  - `Stage & Bindings`: a clean slot card per channel: Visual, Speaker & Dialog (with an inline, editable line preview), Ambient/Music Bed, SFX, Tower Cue.
  - `Context & Fallbacks`
  - `Timing`

### Characters & NPCs

- **Stage:** an always-visible framed live portrait with a toggleable **Mouth Anchor** crosshair (drag, or nudge with the arrow keys), a quiet monospace readout (`x · y` and px), and a centred transport bar: `Test Mood`, `Audition Voice`, `Mouth Anchor`.
- **Tabs:**
  - `Identity & Voice`
  - `Moods & Lip-Sync`: mood pills (`Default`, the character's moods, `+ Add Mood`), thumbnail pickers for Portrait and Mouth Set (not comma-separated ID fields), and voice delivery (style, pace, pitch).
  - `Dialog`: every line the character speaks, with its text, mood and delivery overrides, waveform, audition and takes.
  - `Media & Takes`
  - `Used in Beats`: every beat that references the character, with a one-click jump to the beat and back.

### Locations

- **Stage:** the framed 16:9 painting with an interactive **Camera Pan/Zoom** overlay (Start and End crop frames and the motion path), `Play Motion`, a duration readout and a `Glow Mask` toggle.
- **Tabs:**
  - `Visual & Motion`: the camera move toggle, duration, Start and End keyframe cards with monospace `X` / `Y` / `Zoom`, and `+ Add Keyframe`.
  - `Audio Beds`: ambient and music bed pickers.
  - `Media & Takes`
  - `Used in Beats`
- **No lip-sync.** A location has no mouth-anchor or lip-sync control anywhere.

### Foes & Bosses

- **Stage:** the visual canvas, with camera and glow.
- **Tabs:**
  - `Visual & Motion`: the camera move and glow.
  - `Battle & Taunt Audio`
  - `Moods & Lip-Sync`: shown only when the foe has a speaking character entry. Without one there is no lip-sync control.
  - `Media & Takes`
  - `Used in Beats`

### Items & Relics

- **Stage:** the item art preview.
- **Tabs:**
  - `Lore & Caption`
  - `Discovery SFX`
  - `Media & Takes`
  - `Used in Beats`

### Audio & Tower

- **Stage:** the waveform with a BS.1770 LUFS loudness readout and inline audition.
- **Tabs:**
  - `Variants`: the pool variant strip, for pools only.
  - `Tower Cue`: the tower cue preview, for cues only.
  - `Media & Takes`
- A loudness that can't be measured shows as unavailable, never as zero.

### All Assets

The raw list of every entry, for work the game buckets don't cover.

## Gamefoundry

Gamefoundry helps in context and stays out of the way.

- **Status:** one quiet pill in the top bar.
- **Pack-wide work:** in the slide-over Studio drawer.
- **One asset's work:** inside `Media & Takes`:
  - a clean takes strip, and **Redo** with a note;
  - **Upload / Drop**, in the easel's **Create**;
  - **Browse GameArt**: a gallery modal over `/api/art/*` with one-click use as a draft, keeping attribution;
  - **Render take** (`asset-studio` or AI mode);
  - **Draft prompt**, a quiet AI helper button.
- **Offline:** when Gamefoundry is off, the GameArt and AI actions are hidden cleanly. That is not an error.
- **Approve to final (DEC-384):** always an explicit action by the author, with a confirmation. Render, redo, drop-in, GameArt and the AI helper only ever make drafts, and nothing approves automatically.

The existing safeguards stay as [README.md](README.md) describes them: a paid render asks first, and story mode keeps the base pack read-only.
