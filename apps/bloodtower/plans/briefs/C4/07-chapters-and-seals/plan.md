Keep this a checklist; do not write a second design doc.

# Brief: C4 / 07-chapters-and-seals — Chapters 2 and 3 in play, the seal break and the seal lines

## Meta

- Plan: [C4-battle-tomb.md](../../../C4-battle-tomb.md)
- Feature: 07-chapters-and-seals
- Kind: engine
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, MEC-033, DEC-303, DEC-306, DEC-409, DEC-662, Q-C3-17
- Evals: ./eval.md
- Screen spec: none (engine only; screens are in this cycle's screen features)
- Mockup: none (no screen change)
- Depends on: 01, 06, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/engine/loops/chapter/close.ts`, `packs/test/**` (chapter 2 and 3 cards, seal lines)
- Builds: DEC-303, DEC-306, DEC-409, AREA-097
- Deps change: no
- Runs: cloud

## What it does

Chapters 2 (The Keep: The Barrow, The Shrine) and 3 (The Tower: The Lock, The Last Stand) play. Each chapter win breaks one seal (tower only): the glyph and its boon from the base pack (Q-C3-17), then the freed skulls. Chapter 3's seal is The Warden's Seal and breaks live before the Tower (DEC-303). With `c4_end_after_chapter_3` on, the order after chapter 3 is: The Warden's Seal breaks live, then the C4 win scene (C4/08), then the game ends; the glyph and boon Reveal and the freed-skull picks do not play on this last seal break, and the C5 finale lines on `the-tower` do not play (Bob, 2026-12-02, via Warden). The Lock has no *Force it*: without the Signet it stays disabled, and it is exempt from DEC-654's need-free-option line (Bob, 2026-12-02, via Warden; DEC-674, DEC-654). Each break plays a Loremaster line per chapter (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C4-10): `[COPY: seal break ch1, Loremaster = "The roads are clear, and a seal breaks like an old oath giving way. Ahead stands the Ruined Keep."]`, `[COPY: seal break ch2, Loremaster = "The Keep gives up its dead, and a second seal cracks. The Tower waits."]`, `[COPY: seal break ch3, Loremaster = "The last stand holds, and the third seal breaks. Only the Warden remains."]`.

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - A chapter won but not yet closed resumes at its seal break, not past it.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-08 all pass (named tests in eval.md, recorded in the PR eval table).
- Not required: anything this feature's OPEN questions leave unruled until Bob answers; the Tower finale and A1 art (C5).

## AREA / DEC checklist

- [ ] MEC-033: closed before coding (`decided`).
- [ ] DEC-303: closed before coding (`decided`).
- [ ] DEC-306: closed before coding (`decided`).
- [ ] DEC-409: closed before coding (`decided`).
- [ ] DEC-662: closed before coding (`decided`).
- [ ] Q-C3-17: closed before coding (`decided`).

## OPEN questions

- Resolved Q-C4-10 **[Bob taste call]**: Who speaks the seal-break line at each chapter win? Options: (a) the Loremaster, one line per chapter: `[COPY: seal break ch1, Loremaster = "The roads are clear, and a seal breaks like an old oath giving way. Ahead stands the Ruined Keep."]`, `[COPY: seal break ch2, Loremaster = "The Keep gives up its dead, and a second seal cracks. The Tower waits."]`, `[COPY: seal break ch3, Loremaster = "The last stand holds, and the third seal breaks. Only the Warden remains."]`; (b) the Narrator, one shared line "A seal breaks. The tower shudders.". Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).

## Eval approval

- See ./approval.md (must be filled before coding).

> Note (Q-C4-10): the docs use pick (a), the Loremaster per chapter. If Bob picks (b), the Narrator line kept for it is: "A seal breaks. The tower shudders."
