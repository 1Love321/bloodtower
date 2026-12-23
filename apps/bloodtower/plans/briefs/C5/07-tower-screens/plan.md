Keep this a checklist; do not write a second design doc.

# Brief: C5 / 07-tower-screens — The Tower on screen: level map, room view, the iPad's doors

## Meta

- Plan: [C5-finale-polish.md](../../../C5-finale-polish.md)
- Feature: 07-tower-screens
- Kind: screen
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, MEC-076, DEC-566, DEC-583
- Evals: ./eval.md
- Screen spec: ./screen-spec.md
- Mockup: ./mockup.html (Bob approved 2026-12-03, PR #843; see ./approval.md). Its five tabs have no ids: "Level map and room view", "Shrine found", "Stairs", "Guard battle", "? Help sheet"
- Depends on: 01, 02 (the top level's Fight starts The Warden's battle; Gamewright default, ordered 02 before 07, not ruled by Bob), C4 12, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/web/components/board/Tower*.tsx` (new), `apps/bloodtower/src/web/components/device/TowerPicker.tsx` (new), `apps/bloodtower/src/engine/loops/tower/loop.ts` (the trap becomes a held beat with Continue; today `springTowerTrap` goes straight to the next prompts)
- Builds: MEC-076 (screens; UI-066, UI-067)
- Deps change: no
- Runs: cloud

## What it does

The Tower reuses the Tomb's two halves: the level's room map and the room view (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C5-01). The iPad: Open the next door, Rest (at a found shrine), Retreat.

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - After Continue the map shows the same level and cleared rooms.
  - After a restart and Continue, the Menu and any gear panel come back closed.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-14 all pass (named tests in eval.md, recorded in the PR eval table). EV-09, EV-13 and EV-14 and the top level in EV-04 and EV-06 to EV-08 are Bob's 2026-12-05 rulings.
- Not required: anything this feature's OPEN questions leave unruled until Bob answers; 1.1 work (DEC-502).

## AREA / DEC checklist

- [ ] MEC-076: closed before coding (`decided`).
- [ ] DEC-566: closed before coding (`decided`).
- [ ] DEC-583: closed before coding (`decided`).

## Copy

Exact player-facing text for this screen, by Loremaster, 2026-11-12. Beat order is the table order. A build shows the text below, not the sample text in mockup.html. Locked lines are copied verbatim and cite their source. Words in braces are filled in by the app. Captions equal the spoken text and stay at or under 120 characters. A source marked DRAFT is a best draft waiting on the named owner.

| # | Slot | Exact text | Source |
|---|------|------------|--------|
| 1 | `tower.opening` | The Tower door stands open. Inside, the stairs climb into the dark. | research/stories/ruined-keep/script.md (Bob accepted 2026-11-06) ('tower opening'; MEC-076) |
| 2 | `board.title` | The Tower. Level {N}. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 3 | `board.rooms` | Rooms found: {N}. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 4 | `board.door` | A door, shut and cold. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 5 | `board.shrine` | A shrine. You can rest here. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 6 | `board.stairs` | The stairs climb on. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 7 | `trap.line` | {hero} loses {N} hit points. | Loremaster, 2026-12-05 (Bob, Q9). One line per hero, all shown together on the single held Continue beat (row 16), with the real loss after the 1 HP floor (DEC-960). Used when N is 2 or more. Replaces "Every hero loses 2 hit points." (second sentence of C4-12's rocks line, locked 2026-10-31), which is false for a hero at 1 or 2 HP. The Tomb's Falling Rocks line is unchanged |
| 8 | `ipad.level` | Level {N} | mockup.html |
| 9 | `ipad.title` | The Tower | mockup.html |
| 10 | `button.open-door` | Open the next door | screen-spec (exact label) |
| 11 | `button.rest` | Rest | screen-spec (exact label; only at a found shrine) |
| 12 | `button.retreat` | Retreat | screen-spec (exact label) |
| 13 | `ipad.stairs.title` | Stairs | mockup.html |
| 14 | `button.climb` | Climb | screen-spec (Gamewright ruling) |
| 15 | `button.fight` | Fight | screen-spec; C4-10's round picker |
| 16 | `button.continue` | Continue | Bob, 2026-12-05 (Q8): the trap line is a held beat with one Continue; replaces the retired `tick.auto` ("Moves on by itself."), because no beat on this screen auto-advances. Same label as C4/08's final seal card |
| 17 | `toolbar.help` | ? | C2 feature 04 (Bob 2026-10-31 10:37); aria-label "Help" |
| 18 | `toolbar.menu` | (gear icon, aria-label "Menu") | C2 feature 04 (Bob 2026-10-31 10:37); icon, no visible text |
| 19 | `help.title` | Help | C2 feature 04 |
| 20 | `help.tower-screens` | Tap Open the next door to go deeper. Tap Rest at a shrine, or Retreat to fall back. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 21 | `help.close` | Close | C2 feature 04 |
| 22 | `trap.line.one` | {hero} loses 1 hit point. | Loremaster, 2026-12-05 (Bob, Q9). The line for a hero who loses exactly 1 (a hero at 2 HP, DEC-960) |
| 23 | `trap.line.none` | {hero} loses 0 hit points. | Loremaster, 2026-12-05 (Bob, Q9). The line for a hero who loses 0 (a hero already at 1 HP, DEC-960) |

## Rulings (2026-12-05, Bob, via Warden; Gamewright's brief check for #465)

- Q8: the top level (The Warden's room) uses the normal Tower room panel: the room name, Fight and Retreat (Retreat only with a move left, DEC-687). The board shows the map left and The Warden's phase-1 painting (`foe.warden~phase-1`) on the room-view half. Fight starts The Warden's battle (C5/02). The trap line is a HELD beat with one Continue; the screen-spec wins over the old Copy row 16 `tick.auto`, and the engine changes to match. This is an exception to Q-C4-17's auto-advance rule for the Tower trap beat.
- Q9: the trap line shows each hero's real hit-point loss (the DEC-960 floor). Loremaster's text (2026-12-05): `trap.line` "{hero} loses {N} hit points." (N 2 or more), `trap.line.one` "{hero} loses 1 hit point.", `trap.line.none` "{hero} loses 0 hit points.", one line per hero, all shown together on the single held Continue (Copy rows 7, 22, 23). EV-09 covers heroes at 10, 2 and 1 HP.
- Q11: The Warden's room counts as a Tower room battle for Tomas's Map (DEC-672).
- Stale text fixed: the eval header read EV-01 … EV-10 and the plan said the mockup was "none yet" and the UI cards "to be filed".

## OPEN questions

- Resolved Q-C5-01 **[Bob taste call]**: The Tower has no screen cards. What does the board show in the Tower (MEC-076)? Options: (a) reuse the Tomb's two halves (DEC-583): the level's room map left, the room view right; Gamewright files UI cards for it in a design session; (b) the room map only, full width. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).

## Eval approval

- See ./approval.md (must be filled before coding).
