Keep this a checklist; do not write a second design doc.

# Brief: C4 / 11-reward-and-retreat — The battle's end on screen: reward, retreat and fall

## Meta

- Plan: [C4-battle-tomb.md](../../../C4-battle-tomb.md)
- Feature: 11-reward-and-retreat
- Kind: screen
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, UI-039, UI-040, UI-036, DEC-120, DEC-016, DEC-177
- Evals: ./eval.md
- Screen spec: ./screen-spec.md
- Mockup: none yet; Illusionist draws ./mockup.html from ./screen-spec.md before Bob approves the evals
- Depends on: 03, 09, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/web/components/board/{BattleReward,RetreatResult}.tsx` (new), `apps/bloodtower/src/web/components/device/RewardTaker.tsx` (new)
- Builds: UI-039, UI-040
- Deps change: no
- Runs: cloud

## What it does

UI-040: the gold and drawn card on a Reveal; the iPads pick who takes the card. In 1.0 every win shows the gold and no card (Bob, 2026-11-30; DEC-120); the card and its pick come in 1.1. UI-039: what a retreat or fall cost, the foe painting and its step-up.

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - An untaken reward card is still waiting after Continue.
  - After a restart and Continue, the Menu and any gear panel come back closed.
  - A beat interrupted by restart shows again or the next one shows, its effect applied once.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-16 all pass (named tests in eval.md, recorded in the PR eval table).
- Not required: anything this feature's OPEN questions leave unruled until Bob answers; the Tower finale and A1 art (C5).

## AREA / DEC checklist

- [ ] UI-039: closed before coding (`decided`).
- [ ] UI-040: closed before coding (`decided`).
- [ ] UI-036: closed before coding (`decided`).
- [ ] DEC-120: closed before coding (`decided`).
- [ ] DEC-016: closed before coding (`decided`).
- [ ] DEC-177: closed before coding (`decided`).

## Copy

Exact player-facing text for this screen, by Loremaster, 2026-11-12. Beat order is the table order. A build shows the text below, not the sample text in mockup.html. Locked lines are copied verbatim and cite their source. Words in braces are filled in by the app. Captions equal the spoken text and stay at or under 120 characters. A source marked DRAFT is a best draft waiting on the named owner.

| # | Slot | Exact text | Source |
|---|------|------------|--------|
| 1 | `board.victory` | Victory. You found {N} gold. | New 1.0 row, Loremaster, by Bob's ruling of 2026-11-30 (DEC-120). Replaces the 2026-10-31 line "Victory. You found {N} gold and a card." for 1.0; that older line waits for 1.1. Same text in screen-spec |
| 2 | `board.who-takes` | Who takes {item}? | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 3 | `button.give` | Give to {hero} | screen-spec (exact label; one per present hero) |
| 4 | `board.taken` | {hero} takes {item}. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 5 | `board.retreat` | You fell back. It cost {item}. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 6 | `board.fall` | {hero} fell. It cost {item}. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 7 | `board.step-up` | The foe grows stronger. | locked 2026-10-31 (Loremaster); same text in screen-spec (shown with the retreat or fall line only when the step-up roll hits) |
| 8 | `reveal.gold` | {N} gold | mockup.html (the Reveal's gold) |
| 9 | `chip.foe-level` | Foe level {N} → {N+1} | screen-spec (data format, DEC-555) |
| 10 | `tick.auto` | Moves on by itself. | locked 2026-10-31 (Loremaster) |
| 11 | `ipad.see-board` | See the Story board. | new - Loremaster (first drawn in mockup.html) |
| 12 | `toolbar.help` | ? | C2 feature 04 (Bob 2026-10-31 10:37); aria-label "Help" |
| 13 | `toolbar.menu` | (gear icon, aria-label "Menu") | C2 feature 04 (Bob 2026-10-31 10:37); icon, no visible text |
| 14 | `help.title` | Help | C2 feature 04 |
| 15 | `help.reward-and-retreat` | Tap Give to {hero} on an iPad to choose who takes the card. | locked 2026-10-31 (Loremaster); same text in screen-spec |
| 16 | `help.close` | Close | C2 feature 04 |

In 1.0, only row 1's gold-only victory line is used. Rows 2, 3, 4 and 15 (`board.who-takes`, `button.give`, `board.taken`, `help.reward-and-retreat`) stay locked for 1.1 (Bob, 2026-11-30; DEC-120). No 1.0 screen shows them. Evals for the card pick use a test-only card (see ./eval.md).

## OPEN questions

- Resolved Q-C4-17: Does the C2-04 auto-advance rule (advance when narration or cue ends, or after 4 s with no audio) also apply to battle round results and Reveals? Options: (a) yes, every beat in C4 and C5 (round results, victory, reward/retreat/fall, trap, close Scroll, glyph/boon Reveal, boss phase show, win line) follows it; (b) battle beats wait for a press on any iPad; (c) round results hold 2 s, other beats follow the rule. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET). (features C4 09, 11, 12, 13; C5 08, 09)

- None.

## Eval approval

- See ./approval.md (must be filled before coding).
