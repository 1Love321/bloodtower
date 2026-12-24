Keep this a checklist; do not write a second design doc.

# Brief: C3 / 11-day-on-the-board — The day on the board: day roll, days left, threat bar, effects panel

## Meta

- Plan: [C3-ruined-keep.md](../../../C3-ruined-keep.md)
- Feature: 11-day-on-the-board
- Kind: screen
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, AREA-099, SCR-014, UI-021, UI-022, UI-028, UI-030, UI-047
- Evals: ./eval.md
- Screen spec: ./screen-spec.md
- Mockup: none yet: the screen changes, see ./screen-spec.md. Illusionist draws ./mockup.html from it before Bob approves the evals
- Risk: Med
- Depends on: C3 feature 04 merged, C2 feature 06 merged, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/web/components/board/**` (new day panels), `apps/bloodtower/src/web/components/device/**` (Regroup prompt), `apps/bloodtower/src/engine/views/**`, `apps/bloodtower/src/e2e/tests/c3-day.spec.ts` (new)
- Builds: UI-021, UI-022, UI-028, UI-047, UI-030 (corruptions shown)
- Deps change: no
- Runs: cloud

## What it does

The Story board shows each day's roll (UI-021), the edge band with Day N and days left (UI-028, DEC-686), the threat bar (UI-047), the end-of-day effects panel with "+1 day" lines (UI-022, DEC-115, DEC-699), and each hero's corruptions on the hero panel (UI-030). The iPad runs the Regroup step (DEC-640) and the skull placement prompts (DEC-092).

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - The gear Menu and any gear panel come back closed, the game not paused, the toolbar on every iPad, and item states recomputed (EV-20).
  - The board after Continue shows the same days left and skulls as before the quit.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-20 all pass (named tests in eval.md, recorded in the PR eval table).
- Not required: anything this feature's OPEN questions leave unruled; battle, the Tomb and the Tower (C4, C5).

## AREA / DEC checklist

- [ ] SCR-014: closed before coding (`decided`).
- [ ] UI-021: closed before coding (`decided`).
- [ ] UI-022: closed before coding (`decided`).
- [ ] UI-028: closed before coding (`decided`).
- [ ] UI-030: closed before coding (`decided`).
- [ ] UI-047: closed before coding (`decided`).
- [ ] DEC-686: closed before coding (`decided`).
- [ ] DEC-699: closed before coding (`decided`).
- [ ] DEC-115: closed before coding (`decided`).
- [ ] DEC-640: closed before coding (`decided`).
- [ ] DEC-092: closed before coding (`decided`).
- [ ] DEC-093: closed before coding (`decided`).

## OPEN questions

- ANSWERED Q-C3-04 (Bob approved 2026-10-31): count the actual nights the 1,2,1,2 pattern gives. (days left for 3–4 heroes)
- ANSWERED Q-C3-19 (Bob approved 2026-10-31): the threat bar shows only the coming drop.

## Bob's rulings on blocked evals (2026-11-07)

Touches stay as they are. Each blocked eval stays in the contract and goes live in the step named here.

1. EV-03, EV-04, EV-14, EV-17, EV-18 and EV-06's effects-panel shots: the effects wait, its 4 s timer and the audio-end event go to a new engine step for the day loop (`loops/day/loop.ts`).
2. EV-08, the names half: the engine keeps corruption counts only. The names come with C3-08. The count shows on the hero panel now.
3. EV-15, EV-16: the host's split and use-item actions and a potion fixture go to their own step.
4. EV-09, and EV-01's seeded virtue and corruption groups: a test-only day-clock seed hook (skulls per building, the next kingdom, hero sheets) goes to the new engine step from ruling 1.
5. EV-05, and the Regroup stop of EV-11 and EV-13: the test story starts each hero in a different kingdom, so Regroup never shows. The same seed hook puts two heroes on one space.
6. EV-19 found a bug: Continue does not keep the day clock (21 days left before the quit, 23 after). A test-first fix goes on its own `fix/` branch. The EV-19 e2e is live here (no longer marked `test.fail`).

## Eval approval

- See ./approval.md (must be filled before coding).
