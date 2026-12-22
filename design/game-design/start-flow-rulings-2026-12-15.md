# Start-flow rulings, 2026-12-15

Source: Bob's playtest of 2026-12-14, issue #1091 ("Ruined Keep: design the game start → setup → story introduction → play on the Board flow"). Rulings: Bob, 2026-12-15 (his defaults for #1091, given through the foundry#92 coordinator). Design only. The first three rulings are Bob's of 2026-12-15. The four-beat table, the variants, the 1.0 or 1.1 split and rulings 4 to 8 are Gamewright's draft, which Bob accepted as written on 2026-12-17.

Bob's finding: after setup the players do not know what to do. On the Begin screen, "The players are left feeling not knowing what to do."

Words: **Tower** is the physical tower. **Board** is the physical board and the only map. **TV** is the Story board (`/board`). **iPad** is the controller (`/device`). The TV never shows a map (DEC-189, DEC-353).

The words on screen are Loremaster's. This note names slots only. They are in [the script](specs/ruined-keep-start-flow-script.md).

> **Changed 2026-12-21 (Bob, #1186):** there is no Begin step. The last setup press starts the story, and the introduction plays by itself with Skip on every iPad. Where this file says Begin, read that press. DEC-962 and SCR-012 have the current words.

## Rulings

| # | Ruling | By | Cards |
|---|---|---|---|
| 1 | The story introduction plays after the Board setup, once Begin is pressed. Not before. | Bob, 2026-12-15 | DEC-962 |
| 2 | The first-move instruction is one fixed line per story, a pack field. It is not built from where the heroes start. | Bob, 2026-12-15 | DEC-963 |
| 3 | Private hero intros on the iPads (R-WIZ-5 step 10) stay parked. Not in 1.0. | Bob, 2026-12-15 | DEC-964 |
| 4 | The hand-off is four beats: game start, setup, story introduction, play on the Board. | Gamewright draft, accepted by Bob, 2026-12-17 | DEC-961 |
| 5 | Begin says what it starts and what to do after, in slots. | Gamewright draft, accepted by Bob, 2026-12-17 | UI-068, SCR-012 |
| 6 | The introduction is the story's opening hook (DEC-626). It is 2 to 4 lines over `painting.cover`, on the TV only. Any joined iPad can skip it, first press wins. | Gamewright draft, accepted by Bob, 2026-12-17 | DEC-962 |
| 7 | The first-move line shows in turn 1 only, with the roll (DEC-108), until the first group moves. The acting iPad repeats a shorter version. | Gamewright draft, accepted by Bob, 2026-12-17 | DEC-963, UI-069 |
| 8 | No new art or voice in 1.0. The cover painting is reused. A voiced intro line is a 1.1 `kind:art` follow-up. | Gamewright draft (Bob's default), accepted by Bob, 2026-12-17 | DEC-962 |

## Four beats

| Beat | TV | iPad | Tower | Players are told |
|---|---|---|---|---|
| 1. Game start | The setup header from #1098: the game title and the selected players. No map. | Join and hero pick as built (SCR-010). Then the first setup step, with Done. | Nothing new. Tower connect already ran. No game-start cue yet. | "Set up the Board." The header and the first step's own line say so. |
| 2. Setup, ending in Begin | One setup step at a time (SCR-011). Last, the Begin panel (UI-068): `begin.title`, `begin.now`, `begin.after`. | Only Done for each step (#1098). On the Begin step, a Begin button and `ipad.begin.hint`. First press wins (SCR-012). | Nothing. | Each step's one line. At Begin: what Begin starts and what to do after. |
| 3. Story introduction | The cover painting (`painting.cover`) and `intro.lines`, one line at a time, narrated. A small skip hint. | A quiet card with the story title, `ipad.intro` and one Skip button (`intro.skip`). No hero intros. | CUE-001 plays once as the introduction starts. A story may swap it (DEC-279). | Nothing to do. Listen, or press Skip on any iPad. |
| 4. Play on the Board | Turn 1 starts. Chapter 1's start narration, then the roll (DEC-108) and the `first_move.line` banner. Names the acting group. No map. | The acting group's iPad shows `first_move.ipad` above its move controls. Other iPads show the usual waiting card. | DEC-108's one short roll cue. Nothing added. | The fixed line: Ruined Keep sends the heroes to the herald at Egan's End. Move on the Board. |

Notes on the table:

- **Skip:** any joined iPad. First press wins, as Begin does. Skip stops the narration and any cue still playing, then beat 4 starts. When the last line ends, beat 4 starts by itself.
- **Who acts first:** the first group in the seeded starting order (DEC-148). The order is oldest to newest after that. With one hero it is that hero.
- **The line goes away:** when the acting group makes its first move. It is not shown again.
- **Chapter 1's start narration** (`chapter.start`, "The roads out of Greyford are closed…") still plays at the start of play. It is a chapter beat, not the introduction, so Skip does not remove it. The introduction lines must not repeat it. Loremaster decides which of the two carries the closed-roads fact.
- **Length:** the introduction should run about 20 seconds at most. That is a target for Loremaster, not a lint.

## Variants

| Case | What changes |
|---|---|
| Solo (1 hero) | Nothing in the flow. The one hero is the acting group. Ruined Keep starts hero-a in kingdom N, where chapter 1 is. The line is the same, in its one-hero wording (`first_move.solo`). |
| 2 to 4 heroes | Same flow. Ruined Keep starts one hero per kingdom (N, E, S, W). The line must be true from every start, so it names Egan's End and its kingdom ("in the north"), never a direction from where a hero stands. Heroes in E, S and W walk there. The first group is the first in the seeded order. |
| No Tower | Beat 3 has no cue (DEC-305). Beat 4 has no roll cue. Nothing else changes. `begin.now` and `begin.after` must not mention a Tower sound. |
| Continue | A restored game skips the introduction and the first-move line (MEC-032 .38). It gets the restore checklist (R-WIZ-7), not Begin. |
| Play again | Setup runs again (DEC-708) and so does Begin, the introduction and the line. The introduction is skippable. |
| Story with no hook | Begin goes straight to the first move (DEC-626). |
| Story with no first-move line | Turn 1 runs as it does today, with no banner. |
| A skipped introduction | Beat 4 starts at once. Chapter 1's start narration and the line still show. |

## 1.0 or 1.1

| Piece | Release |
|---|---|
| Setup header with title and players (#1098) | 1.0, in #1098 |
| Begin panel slots (UI-068) and the iPad hint | 1.0 |
| Story introduction: lines over `painting.cover`, narrated by the existing narration tool, Skip, CUE-001 | 1.0 |
| First-move line, pack field, TV banner and acting-iPad hint (UI-069) | 1.0 |
| Ruined Keep script for all of the above (Loremaster) | 1.0 |
| Full Board setup guide (#1099) | 1.1, possibly |
| Private hero intros and secret goals on the iPads (DEC-964, #468) | 1.1 |
| A recorded voice for the herald or the introduction | 1.1, `kind:art` |
| An introduction clip or a new painting | 1.1, `kind:art` |

## Follow-ups to file

One issue per area. All are filed: #1112 (TV), #1113 (iPad), #1114 (engine and pack), #1115 (script) and #1116 (docs).

| Title | Kind | What |
|---|---|---|
| TV: Begin panel slots, story introduction screen and first-move banner | `kind:code` | The TV reads `begin.*`, plays `intro.lines` over `painting.cover` with a skip hint, and shows the `first_move.line` banner with turn 1's roll. No map. Tests for solo, 4 heroes and no Tower. |
| iPad: Begin hint, Skip button and first-move line | `kind:code` | `ipad.begin.hint` under Begin. An introduction card with Skip on every iPad. `first_move.ipad` on the acting iPad only. First press wins. |
| Engine and pack: the introduction hook, Skip and the `first_move` field | `kind:code` | An optional `first_move` pack field (line and iPad line). Skip as a first-press-wins action. CUE-001 once at the introduction's start, none without the Tower. Continue skips both. The banner clears on the first move. Pack lint accepts a story with no hook or no line. |
| Ruined Keep start-flow script | `kind:story` | Loremaster writes `begin.title`, `begin.now`, `begin.after`, `ipad.begin.hint`, `intro.lines` (2 to 4 lines, each at most 120 characters), `intro.skip`, `first_move.line` and `first_move.ipad`, and the pack text. Keeps the introduction and `chapter.start` from repeating. |
| Docs: retire the older start-flow text | `kind:docs` | DEC-111's sentence that a story without an opening fails the lint (DEC-626 replaced it). R-WIZ-5 steps 10 and 11 and `landing-and-initial-screens.md` steps 3 and 5 marked as replaced for 1.0. Gamewright. |
| No `kind:art` issue in 1.0 | — | Bob's default is no new art. File one in 1.1 only if a voiced line or a new picture is wanted. |

## Notes

- **Accepted by Bob, 2026-12-17:** rows 4 to 8, the variants and the 1.0 or 1.1 split, as Gamewright drafted them. DEC-961, UI-068 and UI-069 are `decided`. Cards for Bob's own three rulings of 2026-12-15 (DEC-962, DEC-963, DEC-964) carry his ruling and Gamewright's detail as separate parts; the detail is accepted too.
- **Conflict with DEC-111:** it says every story must supply an opening narration or fail the pack lint. DEC-626 (Bob, 2026-10-30) lets a story have no hook. DEC-626 is newer and wins. DEC-111 is not edited here.
- **Conflict with older flow docs:** `landing-and-initial-screens.md` puts a 20 to 30 second intro clip before setup, and R-WIZ-5 steps 10 and 11 put private handouts and the opening scene after setup. Ruling 1 and the 1.0 no-new-art default replace both for 1.0. The docs are not edited here.
- **The turn-1 order:** DEC-148 gives the first turn a seeded random order, not "oldest first". Oldest first applies from turn 2.
- **Related:** #1098 (Board setup on TV and iPad), #1099 (full setup guide), #1096, #1100, #468 (parked, 1.1).
