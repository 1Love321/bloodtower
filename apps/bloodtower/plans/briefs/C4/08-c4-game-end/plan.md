Keep this a checklist; do not write a second design doc.

# Brief: C4 / 08-c4-game-end — The C4 game end: chapter 3 won, or lost on any chapter

## Meta

- Plan: [C4-battle-tomb.md](../../../C4-battle-tomb.md)
- Feature: 08-c4-game-end
- Kind: engine
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, MEC-032, DEC-144, DEC-116, DEC-117, Q-C3-18
- Evals: ./eval.md
- Screen spec: ./screen-spec.md (the final seal break state only; the rest of the screens are in this cycle's screen features)
- Mockup: none (C4/08 has no `mockup.html` of its own). The final seal break state is the `#final-seal` tab of `../13-seal-break-live/mockup.html` (Bob approved it 2026-12-04)
- Depends on: 01, 07, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/engine/loops/game/**`, `apps/bloodtower/src/server/timing/stats.ts`, `apps/bloodtower/src/web/components/board/SealBreak.tsx` (a glyph-less final-seal variant), `apps/bloodtower/src/engine/loops/chapter/loop.ts` (`breakSeal` picks the seal by chapter index, not at random)
- Builds: MEC-032, DEC-144, DEC-116
- Deps change: no
- Runs: cloud

## What it does

With `c4_end_after_chapter_3` on, chapter 3 won ends the game won: The Warden's Seal breaks live first (C4/07, DEC-303), with no glyph or boon Reveal and no freed-skull picks on that last break, then the DEC-144 win scene and `[COPY: chapter 3 win, Loremaster = "The gate is open and the last stand held. The Warden's door is open, for now."]` (Q-C4-01; the line was reworded by the script, "The Lock is turned…" misread a forced gate), then the game ends. The final seal break (Bob, 2026-12-04, via Warden): the board plays the tower seal breaking under the banner "The Warden's Seal" with no Reveal panel, and the `seal-break.03` line plays; the iPad shows a plain "The Warden's Seal breaks" card with one Continue that waits for a press, then the C4 win scene, then the end; the engine records `seal_broken` itself, with no physical-seal confirm. Seal N breaks at chapter N, fixed (not random). The C5 finale lines on `the-tower` (its `end` narration and the `tower-end` scene) do not play (Bob, 2026-12-02, via Warden). Losses unchanged. Stats add battles won, retreats, falls and Tomb rooms; key moments add battle won and Tomb cleared.

Key-moment ids (new in C4, added to Q-C3-18's list): `km.battle_won` (a battle won), `km.tomb_cleared` (the Tomb's guardian beaten).

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - The finished record is written once and is unchanged after a reload.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-07 all pass (named tests in eval.md, recorded in the PR eval table). EV-07 is the chapter 3 close-out order (Bob, 2026-12-02, via Warden). EV-06 adds the end rule to Best time (Bob, 2026-11-27, via Warden).
- Not required: anything this feature's OPEN questions leave unruled until Bob answers; the Tower finale and A1 art (C5).

## AREA / DEC checklist

- [ ] MEC-032: closed before coding (`decided`).
- [ ] DEC-144: closed before coding (`decided`).
- [ ] DEC-116: closed before coding (`decided`).
- [ ] DEC-117: closed before coding (`decided`).
- [ ] Q-C3-18: closed before coding (`decided`).

## OPEN questions

- Resolved Q-C4-01: What ends a C4 game won, before the C5 finale exists? Options: (a) chapter 3 won (The Lock and The Last Stand done) ends the game won, behind tuning switch `c4_end_after_chapter_3` (on in C4, off in C5), with the DEC-144 win scene and `[COPY: chapter 3 win, Loremaster = "The Lock is turned and the last stand held. The Warden's door is open, for now."]`; (b) chapter 3 has no end: the game plays until it is lost, and the win is tested only by fixture until C5. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).

## Eval approval

- See ./approval.md (must be filled before coding).
