Keep this a checklist; do not write a second design doc.

# Brief: C3 / 12-event-scene — The event scene: the painting, the words and the choice

## Meta

- Plan: [C3-ruined-keep.md](../../../C3-ruined-keep.md)
- Feature: 12-event-scene
- Kind: screen
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, AREA-099, UI-041, UI-035, MEC-072
- Evals: ./eval.md
- Screen spec: ./screen-spec.md
- Mockup: none yet: the screen changes, see ./screen-spec.md. Illusionist draws ./mockup.html from it before Bob approves the evals
- Risk: Low
- Depends on: C3 feature 05 merged, C2 feature 06 merged, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/web/components/board/EventScene.tsx` (new), `apps/bloodtower/src/web/components/device/**` (choice list), `apps/bloodtower/src/engine/views/**`, `apps/bloodtower/src/e2e/tests/c3-event.spec.ts`; Touches amended 2026-11-16 by the coordinator under Bob's standing delegation (Bob to review in the PR). Cause: C3-05 built only the draw and the rules; nothing connects events to a running game. The step ships as two PRs. PR 1 (engine and wire, no new screen), all under `apps/bloodtower/src/`: `engine/loops/day/loop.ts` (an event phase after each group's turn: open, choice prompts, settle no-choice events, then a wait), `engine/loops/day/wait.ts` (an event wait shaped like EffectsWait, plus `openEventWait`), `engine/loops/event/**` (seed the ledger from real hero hit points and gold; a result-shown flag so the effect applies once, EV-15), `engine/loops/session/{view,events,stepShell,gear}.ts` (project the open event; first press wins; the wait-end for the event wait; `gear.ts` only if needed), `engine/loops/chapter/playState.ts` and `server/core/{session,serialize}.ts` (capture and restore the event state on autosave and Continue, EV-15 and EV-16), `server/hub/host.ts` (run the event wait timer and audio-end event), `protocols/v2/{views,common}.ts` (an optional `event` field on the board and device views), tests `engine/loops/day/day.test.ts`, `engine/loops/event/event.test.ts`, new `server/core/eventWait.test.ts` and `server/core/eventSave.test.ts`, and `e2e/tests/support/acceptance.ts` (an event seed hook, as C3/20 did). PR 2 (render): `web/components/board/CoreStoryBoard.tsx` and `board/board.css` (mount EventScene, hide day panels while an event shows), with `EventScene.tsx`, `web/components/device/**`, and `e2e/tests/c3-event.spec.ts` already listed; the Copy lines live in `EventScene.tsx`. Working default for the open question (coordinator, delegated): seed the ledger from the hero cards' hit points and the starting purse split across heroes, and show health and purse on the edge band only while an event is open.; Touches amended a second time 2026-11-16 by the coordinator under Bob's standing delegation (Bob to review in the PR): `apps/bloodtower/src/engine/loops/day/press.ts` (`handleDayPress` takes the event choice press, checks the option is offered and enabled, refreshes the ledger; exports `eventPressRefusal`), new test `engine/loops/session/eventScene.test.ts`, existing drivers that had to press through events and wait-end: `engine/loops/session/{playAgain,towerLost}.test.ts`, `server/core/{audit-r07-fault-injection,effectsWait,hints}.test.ts`, and e2e specs whose assertions broke because heroes now have hit points and gold or events appear in play: `e2e/tests/{c2-play-again,c3-panels,w1-chrome}.spec.ts` (driver and expectation changes only). Non-blocking notes left as is: the lose-a-turn skip has no test and `lostTurns` holds group ids that go stale after Split or Rejoin; a windfall result says +5 when a hero's gold is unknown; the party panel always shows hit points and gold while the edge band still says unavailable (differs from the working default).
- Builds: UI-041
- Deps change: no
- Runs: cloud

## What it does

UI-041: a painting with the event's words on a Scroll (UI-035), the choices on the iPad, the present heroes choosing together (DEC-019).

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - The gear Menu and any gear panel come back closed, the game not paused, the toolbar on every iPad, and item states recomputed (EV-17).
  - An open event shows the same card and choices after Continue.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-17 all pass (named tests in eval.md, recorded in the PR eval table).
- Not required: anything this feature's OPEN questions leave unruled; battle, the Tomb and the Tower (C4, C5).

## AREA / DEC checklist

- [ ] UI-041: closed before coding (`decided`).
- [ ] UI-035: closed before coding (`decided`).
- [ ] MEC-072: closed before coding (`decided`).
- [ ] DEC-019: closed before coding (`decided`).
- [ ] DEC-022: closed before coding (`decided`).
- [ ] DEC-027: closed before coding (`decided`).
- [ ] DEC-018: closed before coding (`decided`).
- [ ] DEC-023: closed before coding (`decided`).

## Copy

Exact player-facing text for this screen, by Loremaster, 2026-11-12. Beat order is the table order. A build shows the text below, not the sample text in mockup.html. Locked lines are copied verbatim and cite their source. Words in braces are filled in by the app. Captions equal the spoken text and stay at or under 120 characters. A source marked DRAFT is a best draft waiting on the named owner.

| # | Slot | Exact text | Source |
|---|------|------------|--------|
| 1 | `event.words (sample)` | Smoke on the road ahead. Something burned here last night. | sample for The Roads; every event's own words come from the pack's event entry, not from this brief (mockup.html, Loremaster 2026-10-31) |
| 2 | `tick.auto` | Moves on by itself. | locked 2026-10-31 (Loremaster); the auto-advance tick (Bob 2026-10-31 10:38) |
| 3 | `event.quiet` | The road is still. Nothing comes. | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31) |
| 4 | `event.windfall` | Fortune smiles. You find {reward}. | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31) |
| 5 | `reveal.gain` | +{N} gold | EV-06 ("+5 gold"); "+N" in mockup |
| 6 | `event.hazard` | Trouble on the road. {effect}. | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31) |
| 7 | `hazard.saved` | {counter} saved you. Nothing is lost. | new - Loremaster. {counter} is the item or ability name when there is one (e.g. "The lantern saved you."), otherwise the hero's name (EV-07) |
| 8 | `hazard.cost.hp.label` | Lose {N} hit points | EV-01; a 1.0 hazard costs hit points only (Gamewright confirmed); the board then shows the line in the next row |
| 9 | `hazard.cost.hp` | −2 hit points each | EV-01 (verbatim) |
| 10 | `event.foes` | Foes block the way. Stand fast or turn back. | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31); the disaster event uses the same line (C4-14 does the same) |
| 11 | `choice.go-around` | Go around | DEC-023, DEC-028 (named in the spec) |
| 12 | `choice.pay-off` | Pay them off (5 gold) | final: DEC-023; cost from events.pay_off = 5 gold (Bob approved 2026-10-31); label form matches C4-14 |
| 13 | `event.people.rumour` | A stranger leans close. '{rumour}' | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31) |
| 14 | `event.people.trick` | A stranger smiles too wide. You've been tricked: {effect}. | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31) |
| 15 | `choice.listen` | Listen | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31); pending Bob (Gamewright default) |
| 16 | `choice.walk-on` | Walk on | new - Loremaster; first drawn in mockup.html (Loremaster copy, 2026-10-31); pending Bob (Gamewright default) |
| 17 | `waiting.other-group` | The other group is deciding. | new - Loremaster (EV-03: the waiting line on absent heroes' iPads) |
| 18 | `toolbar.help` | ? | C2 feature 04 (Bob 2026-10-31 10:37); aria-label "Help" |
| 19 | `toolbar.menu` | (gear icon, aria-label "Menu") | C2 feature 04 (Bob 2026-10-31 10:37); icon, no visible text |
| 20 | `help.title` | Help | C2 feature 04 |
| 21 | `help.event-scene` | Something happened on the road. Make a choice if one is shown; the scene moves on by itself. | locked 2026-10-31 (Loremaster); same text in screen-spec and EV-12 |
| 22 | `help.close` | Close | C2 feature 04 |

## OPEN questions

- ANSWERED Q-C3-02 (Bob, 2026-10-31 10:09 AM ET): hide Fight until C4.
- ANSWERED Q-C3-03 (Bob approved 2026-10-31): in 1.0 people events offer rumour and trick only; the people weight stays 10. (people offers in 1.0)

## Eval approval

- See ./approval.md (must be filled before coding).
