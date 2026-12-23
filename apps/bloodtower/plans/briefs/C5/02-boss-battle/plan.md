Keep this a checklist; do not write a second design doc.

# Brief: C5 / 02-boss-battle — The Warden: his own deck and three phases

## Meta

- Plan: [C5-finale-polish.md](../../../C5-finale-polish.md)
- Feature: 02-boss-battle
- Kind: engine
- Owner: Gamewright (plan, evals); a Wright developer (build)
- Related AREA/docs: AREA-097, DEC-567, DEC-557, DEC-361, DEC-327, DEC-688, DEC-658, DEC-687, DEC-569
- Evals: ./eval.md
- Screen spec: none (engine only; screens are in this cycle's screen features)
- Mockup: none (no screen change)
- Depends on: 01, and its `approval.md` on `main`
- Touches: `apps/bloodtower/src/engine/rules/battle/boss.ts` (new), `packs/test/**` (The Warden), `apps/bloodtower/src/engine/loops/tower/loop.ts` (start the boss battle from the Warden's room, keep phase and deck across a retreat, return `TowerDone` won; today `atWarden()` offers only Retreat or End turn), `apps/bloodtower/src/engine/loops/tower/record.ts` (the saved phase and deck), `apps/bloodtower/src/engine/loops/battle/loop.ts` and `apps/bloodtower/src/engine/loops/battle/foes.ts` (Crushing blow on every hit, Rend at twice the level for every foe, Ward and a level-5 Warden entry), `apps/bloodtower/src/protocols/pack-v2/base.ts` (the strict `tower.warden` tuning schema) and `packs/base/tuning.yaml` (the Warden's phase lines and Crushing blow numbers)
- Builds: DEC-567, DEC-361
- Deps change: no
- Runs: cloud

## What it does

DEC-567: The Warden (level 5, base tuning, Q-C3-08) has an 8-card deck with two Rends and no Falter; at two thirds and one third wounds left he changes phase: a new painting (three in all (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET), Q-C5-02), one more Rend, a stronger ability. No false death; nothing but wounds ends it (Inventive, DEC-549, is 1.1: 1.0 has no potions, DEC-502, DEC-581).

Rulings of 2026-12-05 (Bob, via Warden; see the Rulings section below): he has Ward and Crushing blow; Crushing blow adds to every hit he lands, before the guard's cut; Rend is twice the level for every foe; the phase lines are fixed from the starting wound count; phases fire from any wound source and are one-way; a retreat keeps phase and deck; a win returns `TowerDone` won.

## Cutover

Cutover: N

- Nothing dies or is renamed.

## Survival invariants

- Continue, restore, and restart must keep:
  - The phase and the deck position survive Continue.

## Done-when (e2e)

Contract is ./eval.md. List EV IDs; do not restate them.

- [ ] EV-01 … EV-17 all pass (named tests in eval.md, recorded in the PR eval table). EV-09 moved here from C4/04 (Bob, 2026-11-27, via Warden). EV-10 to EV-17 and the amended EV-01 to EV-06, EV-08 and EV-09 are Bob's 2026-12-05 rulings.
- Not required: anything this feature's OPEN questions leave unruled until Bob answers; 1.1 work (DEC-502).

## AREA / DEC checklist

- [ ] DEC-567: closed before coding (`decided`).
- [ ] DEC-557: closed before coding (`decided`).
- [ ] DEC-361: closed before coding (`decided`).
- DEC-549 is release 1.1 and is not built here (DEC-696). Its Inventive block returns with potions in 1.1.
- [ ] DEC-327: closed before coding (`decided`).

## Values (filled from cards)

- The Warden: level 5; wounds 4 × 5 + 1 per hero after the first (20 for one hero) (DEC-703, DEC-563).
- Phase lines: two thirds and one third of the STARTING wound count, rounded down (20 gives 13 and 6; 21 gives 14 and 7). Phase 1 is the opening state; crossing a line enters the next phase and adds one Rend (DEC-567, DEC-688).
- Crushing blow: every hit he lands (a lost round, the retreat's last attack, the on-guard stance card) is +1 in phase 1, +2 in phase 2, +3 in phase 3, added before the guard's cut (DEC-688).
- Rend: twice the level, for every foe (DEC-557); his phase-3 Rend is 2 × 5 + 3 = 13.
- Ward: the first spell cast in the battle does nothing; the weaker of two in one round (DEC-553, DEC-908, DEC-688).
- Strength per phase (the round-odds level): 5 in every phase at normal difficulty; only the deck and Crushing blow change (DEC-567, DEC-688). Easy and hard shift his level by one (DEC-569).
- Where his data lives (Gamewright default, not ruled by Bob): the phase lines and Crushing blow numbers in base tuning (`tower.warden`), with this build extending the strict schema in `protocols/pack-v2/base.ts`; his name, traits and level-5 entry in `foes.ts`; his paintings are already in `packs/test`.

## Rulings (2026-12-05, Bob, via Warden; Gamewright's brief check for #460)

- Q1: the Warden HAS Ward. DEC-688's "Not picked: Ward" is dropped. EV-09(a) stays on the Warden.
- Q2: Crushing blow adds to every hit he lands (a lost round, the retreat's last attack, the on-guard stance card), added BEFORE the guard's cut.
- Q3: Rend's doubling (twice the level, DEC-557) applies to every foe's Rend.
- Q4: phase lines come from the starting wound count, rounded down (20 gives 13 and 6). A phase fires at or below its line and is checked after every wound change, from any source. A blow crossing both lines to 0 plays phases 2 and 3 in order, then the win (DEC-658). Phase 1 is the opening state.
- Q5: after a retreat and a return, phase and deck stay as saved (including added Rends); no DEC-555 step-up for the Warden; easy and hard shift his level 5 by one (DEC-569).
- Q6: Howl may lift wounds back over a line, but phases are one-way and never fire twice.
- Q7: when the Warden falls, the Tower loop returns `TowerDone` won, which plays the existing win scene, then the end, until C5/03 lands.
- Q11: the Warden's room counts as a Tower room battle for Tomas's Map (DEC-672; C4/10 EV-24 to EV-27).
- The tower show (DEC-327) at arrival and at each phase belongs to C5/08. This feature only emits the `boss.phase` log entries `addBossRend` already writes.

## OPEN questions

- Resolved Q-C5-02 **[Bob taste call]**: The Warden's three phases (DEC-567): three paintings or one? Options: (a) three paintings, one per phase; (b) one painting, darkening at each phase. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).

## Eval approval

- See ./approval.md (must be filled before coding).
