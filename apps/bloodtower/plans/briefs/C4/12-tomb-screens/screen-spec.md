# Screen spec: C4 / 12-tomb-screens — The Tomb on screen: the map and the view, the iPad's three corridors

- Brief: ./plan.md
- Evals: ./eval.md
- Cards: AREA-094, DEC-583 to DEC-592, DEC-617 to DEC-620

## Rules for every screen

- Viewports: Story board 1920×1080 (Samsung TV); iPad 768×1024, portrait, locked by Bob.
- iPad bottom toolbar on every iPad screen: **?** (help) at the left, the **gear** at the right. Help text is this screen's help line in the Copy table in ./plan.md.
- Gear panels display on the Story board; their picks are made on the iPad. The gear never opens a panel on the iPad alone.
Auto-advance: the Falling Rocks result has no Next; the Pit does not auto-advance: it waits for the pick (a screen with a choice waits for that choice); each advances when its narration or cue ends, or after 4 s when it has no audio (C2-04 rule; Q-C4-17 (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)).
- The board is display only and never scrolls or clips (SCR-013); every story line shows on the board (SCR-014, DEC-057). One primary button per step (SCR-016).
- All story and help text is in the Copy table in ./plan.md (Loremaster, 2026-11-12).

## Purpose

DEC-583's two halves side by side: the map (found rooms, current glowing, doorways, Exit, Undead Advantage count) and the view (the panning room view). The iPad shows up to three corridor cards plus Listen and Leave (DEC-591). A trap or battle replaces the view (DEC-592). Room art is placeholder (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C4-15).

## States and player actions

- Board: shows the state and every line "The Tomb. Rooms found: {N}. / Undead Advantage: {N}. (drawn from 1 up; at 0 it is for screen readers only, #1192) / A cold corridor. Three doors wait. / One listen line for each sound: "You listen at the door." and then "Only the dark, humming.", "A breath of wind, where no wind should be." or "Something shifts its weight." / A trap. / Something wakes in the dark. / The Exit is open." (Copy table: board.* rows); never scrolls. The test pack shows "The Tomb…" and "The Exit is open."; The Ruined Keep pack shows "The barrow…" and "The way out is open." (Copy table: pack.board.*).
- Pit (its own state): the iPad title is "Who takes the fall?" (Gamewright pick; Loremaster can override); the board and iPad read "The floor gives way. Choose one hero to take the fall and lose 4 hit points." (Copy table: trap.pit; locked); the iPads show one button per present hero; the first press takes 4 HP from that hero only, then the trap ends (DEC-606; Sentinel recheck 4).
- Falling Rocks: every hero −2 HP; the board advances after its beat.
- Gear: opens its panel on the Story board; picks on the iPad. Toolbar: **?** left, gear right.
- Help (?): a help sheet on the iPad, "Pick Left, Ahead or Right on your iPad, then Listen, Bold or On guard on that card. Tap Leave to get out." (Copy table: help.tomb-screens), `data-help-screen` = `tomb-screens`; it sends nothing to the host and does not pause.

## Buttons (exact labels)

- Three direction cards **Left**, **Ahead**, **Right** (a wall greys its card); on each open card **Listen**, **Bold**, **On guard** (Bold struck out after Listen, DEC-587).
- **Leave** below the cards.
- A trap or battle in the view hands to its own buttons (C4 10 for a battle; Falling Rocks advances on the board).
- Pit: title "Who takes the fall?"; buttons labeled **{hero}** (the hero's name, nothing else), one per present hero (Gamewright pick); first press wins.

- Signet Reveal and pick (Bob, 2026-12-02, via Warden): when the Barrow's guardian falls, the board shows the Signet Reveal (`item.signet`) with "On one bony hand is a ring with the same crest: the Warden's Signet." (Copy table: pack.board.signet) and the iPad title is "Who takes the Signet?" (Copy table: ipad.signet.title) over one button per present hero, labelled with the hero's name only (Copy table: ipad.signet.button); the group picks the holder (DEC-653, DEC-674). Copy ruled by Bob, 2026-12-03 (#449). The `#signet` mockup tab is a follow-up art issue and does not block EV-20.

## Tokens

- {N}

## What happens next

Back to the loop that called it (see ./plan.md).

## Values (filled from cards)

- Listen sounds, the ids declared in `packs/base/pack.yaml`: `snd.listen-nothing` (still air), `snd.listen-trap` (click and drip), `snd.listen-battle` (shuffling and breathing), played on the board (DEC-618). The earlier underscore ids were placeholders; the mockup's `data-snd` text still shows them.
- Map: a 4×4 grid, entrance on an edge cell, 6–7 rooms at Standard plus the Exit; unrevealed rooms hidden (DEC-603, DEC-583).
- Listen: the room-kind sound plays on the board; the iPad shows no hint text beyond "You listen down the corridor." (Copy table: listen.line) (DEC-618).
- Trap result: Pit (one hero of the group's pick, −4 HP) or Falling Rocks (each −2 HP) (DEC-606); "The floor gives way. Choose one hero to take the fall and lose 4 hit points." (Copy table: trap.pit) (locked by Loremaster, 2026-10-31), "Stones crash from the ceiling. Every hero loses 2 hit points." (Copy table: trap.rocks) (locked by Loremaster, 2026-10-31).

## OPEN questions

- Q-C4-08 ANSWERED by card DEC-603 (in commit 0005 "C4/C5 plans: fill the 14 [TBD] values"; not a Bob question). Card: "**Rooms, guardian's included:** short 4–5, standard 6–7, long 8–10, seeded within the range. / **Grid:** 4×4, 16 cells. The entrance is on an edge cell." Source: design/game-design/cards/DEC-603.md. ~~Old option (a) 7 rooms, guardian hidden in one of the last 3; Gamewright pick (a)~~ (superseded by card DEC-603).
- Resolved Q-C4-15 **[Bob taste call]**: Foe paintings in C4, before the A1 art run (C5): Options: (a) one placeholder painting per foe level, swapped by A1 in C5; (b) A1 draft art now, as the art lands. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
