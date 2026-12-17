# The Ruined Keep: feature coverage matrix and v1.0 / v1.1 scope recommendation

**Version 1** (2026-12-17). Design only. Issue #1144, milestone "Ruined Keep" (#1145 to #1153). Written by a coding agent for Bob. **Nothing here is a ruling.** Every keep, defer, remove or add below is a recommendation for Bob; no cut is made until he says so.

**Read against** `main` at `28bd84a5` and `bloodtower-pack-ruined-keep` at `dcd12e77` (pack `0.1.0`, `pack-v3`, one `pack.json`). When either moves, bump this document's version and re-check the rows marked *pack* or *code*.

**Not played.** This is a desk audit of the actual pack, the cards, the open issues and the engine's folders and tests. Nothing in it comes from a table. The two-player hour (#1153), the repeatable scenarios (#1152) and the visual trial (#1143) are what turn each "planned" below into "passed". Where a row says "unverified", this document did not run the code.

## 1. How to read the matrix

**Surfaces** use Bob's four terms: **Tower** (physical tower), **Board** (physical board), **TV** (all visuals and audio), **iPad** (the controller). The TV never shows a map (DEC-189, DEC-353); places are named in words. Screen IDs come from the SCR, UI and CUE cards. Where a feature has no screen card on `main`, the row says "no card" instead of inventing one.

**Evidence levels**

| Level | Meaning |
|---|---|
| **pack** | Present in the Ruined Keep `pack.json` at the revision above. |
| **code** | The engine has a loop, rule folder or test for it on `main`. Not run for this audit. |
| **issue** | Specified in an open issue, not built. |
| **sim** | Exercised by the C5-06 headless pass (`apps/bloodtower/src/sim/c5-06-balance-report.md`, 300 games, 0 wins). |
| **none** | No evidence found. |

**Route IDs.** A route is a repeatable path through the game that tests a feature when the story does not offer it naturally. #1152 turns each route into seeded scenarios, so the "Seed" column holds the route today and #1152 assigns the seed numbers. Until then no row has a seed.

| Route | Path |
|---|---|
| **R1 Direct** | Herald (Take the job), Ambush (Fight), Barrow, Lock, Tower. Both detours skipped. |
| **R2 Toll** | Herald (Ask for pay first), Ambush (Pay the toll, 10 gold), Barrow, Lock, Tower. |
| **R3 Full** | R1 plus the Shrine (either option) and The Last Stand (Hold the line, won), in both orders. |
| **R4 Blade** | R1 plus the Shrine, Pray at the altar (oath-blade), then the Warden. |
| **R5 Rest** | R1 plus the Shrine, Rest at the altar (full heal), then the Warden. |
| **R6 Last Stand lost or declined** | R1 plus The Last Stand: a loss in battle, a retreat, and "Fall back". |
| **R7 Early Lock** | Lock first with both detours unfinished, then visit them before first Tower entry. |
| **R8 Tower retreat** | Enter the Tower, retreat, re-enter. Detours stay closed. |
| **R9 Three losses and the Tower fall** | Skulls, four fallen buildings, a corruption loss, and a party fall inside the Tower (DEC-956), each from a prepared state. |
| **R10 Continue** | Save and Continue at each mid-state: mid-battle, a pending iPad choice, a Warden strike, the Lock. |
| **R11 No Tower** | The same R1 with no physical Tower (simulated drops). |
| **R12 Party sizes** | R1 at 1, 2, 3 and 4 heroes, including a split party. |

## 2. Coverage matrix (v1.0)

"Natural" means a normal game reaches the feature without the table steering. "Alt" means only a route above reaches it.

### 2.1 Setup, start and the day

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-01 | Party size 1 to 4, default 4 | iPad: SCR-008 (settings), SCR-010 (join) | Natural | R12 | pack (`party-size` setting), code | The only story setting. Length and difficulty come from the engine. Sim runs 2 to 4 heroes, no solo (DEC-959). Solo is **unmeasured**. | #1152 |
| F-02 | One hero per kingdom start (N, E, S, W) at each citadel | Board; iPad: SCR-011 (setup) | Natural | R12 | pack (`start.mode: one-per-kingdom-citadel`) | At 2 and 3 heroes, which kingdoms start occupied is not stated in the pack. Chapter 1 is N only, so a hero who starts in W or S walks to N first. **Pacing cost, unmeasured.** | #1152, #1153 |
| F-03 | Begin, introduction, first-move line | TV and iPad: SCR-012 (Begin), UI-068, UI-069 | Natural | R1 | issue (#1115, DEC-961 to DEC-964) | Words not yet in the pack; the pack carries no `first_move.line`. Introduction must not repeat the chapter 1 narration. | #1115 |
| F-04 | Day loop: 2d4 move roll, floor 2, no modifiers | TV and iPad: SCR-014 (Play), MEC-034 | Natural | R1 | pack (`day.move_roll`), code | The roll's legibility from the seats is a #1143 question. | #1143 |
| F-05 | Group turn, split parties, spending moves | TV and iPad: MEC-035, SCR-014 | Natural | R12 | code | Split-party behavior is named as a test in #1145, #1149 and #1102, none built as a scenario. | #1145, #1149, #1152 |
| F-06 | Move on the Board by hand, then confirm | Board, iPad | Natural | R1 | code | Hand-moved pieces can disagree with the engine. "Fix my position" exists under restrictions; "Check the Board" (UI-033, DEC-978) is new. | #1149 |
| F-07 | Check the Board (read-only TV list from iPad Menu → Table) | TV and iPad: UI-033 | Alt | R7, R8, R10, R12 | issue | Not built. Lists Warden, quest markers, skulls per building, reserve. Depends on #1102 for the Warden row. | #1149 |

### 2.2 Places and encounters

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-08 | Village tavern: rest, rumours | iPad, TV: MEC-022, MEC-075 | Natural | R1 | code | The people event's rumour does nothing today (#1104). 1.0 rumours should point to the detours (DEC-974). | #1147 |
| F-09 | Sanctuary: cure | iPad, TV: MEC-021 | Natural | R1, R4 | code, sim | **Known engine bug from the C5-06 report:** selecting an unaffordable hero with 2 or more corruptions soft-locks the Sanctuary Cure (no Back). Not verified fixed. | file or confirm |
| F-10 | Citadel: rally, virtue draw | iPad, TV: MEC-020 | Natural | R1 | code | Gold is spent only here and on cures. After a group holds 4 virtues gold has no sink, which is #1103's problem. | #1103 |
| F-11 | Bazaar: buy healing potions | iPad, TV: MEC-023, UI-043 | Natural | R1 | issue | `bazaar: []` today; the Board shows a building that does nothing but Cleanse. 8 gold, 2 per chapter (DEC-975). | #1103 |
| F-12 | Wild events, seeded weighted draw | TV, iPad: MEC-072, MEC-005 | Natural | R1, R12 | code | Base pack content. Frequency per game is unmeasured. | #1152 |
| F-13 | Cleanse (reserve and skulls) | Board, TV, iPad | Natural | R1 | code | Cleanse changes the building count and the reserve; "Check the Board" must show both. | #1149 |

### 2.3 Chapters, quests and story

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-14 | Chapter loop: three chapters, chapter card, narration | TV: MEC-033, MEC-041, MEC-044 | Natural | R1 | pack (3 chapters), code | The pack's chapter 1 `end.when` is the flag `proving-grounds-open`, which `game.start` sets. **Verify** that chapter 1 does not close on turn 1. The Lock sets `lock-opened`, a different flag. | #1145 |
| F-15 | Required quests: Herald, Ambush, Barrow, Lock | TV, iPad: MEC-077, MEC-011 | Natural | R1, R2 | pack | Pack says `tower.unlock.chapter_quests_done: 3`, but DEC-967 says four required quests across three chapters. **Conflict**, section 4. | #1145 |
| F-16 | Herald: Take the job (Tomas's Map) vs Ask for pay (10 gold) | iPad: SCR-016 | Natural | R1, R2 | pack | Choice is real but the map's +5 Wild spend and the 10 gold are both small. No evidence either matters. | #1152 |
| F-17 | Ambush: Fight vs Pay the toll (10 gold) | TV, iPad | Natural | R1, R2 | pack | Toll skips the first battle, so the first fight with the new foe deck (#1150) differs by route. DEC-980 says measure from the first ordinary fight. | #1150, #1152 |
| F-18 | Optional Shrine: Rest at the altar (full heal) vs Pray (oath-blade, +3 Wild against the Warden) | TV, iPad | Alt | R3, R4, R5 | pack | Potions (#1103) could make "free healing" automatic. DEC-975 asks whether the choice still matters. Not tested. | #1103, #1147 |
| F-19 | Optional Last Stand: Hold the line (level-3 battle) vs Fall back | TV, iPad | Alt | R3, R6 | pack | Reward (weaker Warden opening) is not built; today it is pure risk. | #1146 |
| F-20 | Detour closing on first Tower entry, for the whole party | TV, iPad | Alt | R7, R8 | issue | Not built. Pack's current rule is a count of 3. | #1145 |
| F-21 | Items: Tomas's Map, the Signet, the oath-blade | iPad: MEC-061 | Natural | R1, R4 | pack | Signet comes from the Barrow with no option id. Map and blade each act once on a spend or a passive. | #1152 |
| F-22 | Greyford grain story and the two vows | TV: SCR-018, SCR-016 | Natural | R1, R2 | issue | Words not yet in the pack: no sacks, seals or crest clue (DEC-984 to DEC-989). | #1148 |
| F-23 | Nuggets, narrator voice, seal-break voice lines | TV: MEC-044, MEC-064 | Natural | R1 | pack (24 voice lines) | Voice lines exist for chapter cards and seal breaks. Chapter `start` narration is text, not the voiced line. | #1148 |

### 2.4 Battle

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-24 | Battle loop: horn, rounds, retreat, reward | TV, iPad: MEC-024, MEC-038 | Natural | R1 | code (`engine/loops/battle`), sim | **All 300 sim games were lost.** Fall rates of 2.02 to 3.06 per game. | #1152 |
| F-25 | Ordinary eight-card foe deck, traits, status step | TV: DEC-557, DEC-559, DEC-649, DEC-980 | Natural | R1, R3 | issue | Placeholder deck is eight identical Strikes. | #1150 |
| F-26 | Show the revealed attack and consequence before iPad picks | TV: UI-026, DEC-979 | Natural | R1 | issue | Depends on #1150. | #1151 |
| F-27 | Guard, retreat, fall (DEC-119: corruption, back at 1 HP) | iPad, TV | Natural | R1, R9 | code, sim | Interacts with the public rescue (#1122, 1.1). | #1122 |
| F-28 | Foe levels 1 to 4 and the Warden's three phases | TV: `foe.level-*`, `foe.warden~phase-*` | Natural | R1 | pack (images), code (`boss.test.ts`, `bossDeck.test.ts`) | **The Warden's portrait, mouths and anchor are placeholders** (`por.warden`, `por.warden~enraged`, `mouth.warden*`, `anchor.warden`, 38 and 86 byte files). `pack:lint --release` passes them. | #1102, #1136 |

### 2.5 Tomb

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-29 | The Barrow as a Tomb: branching rooms, battle, trap, hidden guardian | TV, iPad: MEC-026, DEC-593 | Natural | R1 | pack (`quest_type: tomb`), code (`loops/tomb`, `rules/trap`) | The only dungeon in 1.0. Its length is unmeasured and it is a required quest (Signet). | #1152 |
| F-30 | Trap rooms, dead garrison, Signet reward | TV: `painting.trap-*`, `foe.keep-garrison` | Natural | R1 | pack | Fine. Clues about the crest need to hold on the toll route (DEC-984, DEC-989). | #1148 |

### 2.6 Skulls, corruption, virtues, gold

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-31 | Skull clock, night drop, seals | Tower, TV: MEC-015, SCR-014 | Natural | R1, R11 | code, sim | **Largest balance risk.** 65% to 82% of losses were skulls. Supply 24 (candidates 32 to 36). Table spreads skulls so buildings never fall (PT-11). | #1102, #1152 |
| F-32 | Three losses: skulls, four fallen buildings, corruption | TV: SCR-018, `painting.finale-loss` | Alt | R9 | pack (`endings.loss`), sim (skulls and corruption seen, buildings **not** seen) | The buildings loss is not reachable in the sim and is only reachable in play after #1102. | #1102, #1152 |
| F-33 | Corruption (RtDT's 12) and the third-corruption loss | iPad, TV | Natural | R1, R9 | code, sim | 13% to 26% of simulated losses. | #1152 |
| F-34 | Virtues: class virtues, 8-tile citadel pool, 4 held | iPad: MEC-080 | Natural | R1 | code | Crafty, Inventive, Callous and Lucky are out (DEC-581). | #1103 |
| F-35 | Gold: Rally 5, Cure 10, virtue draw 10 | iPad, TV | Natural | R1 | code | Gold stops mattering once a group holds 4 virtues (#1103). | #1103 |

### 2.7 The Warden and the Tower

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-36 | The Warden roams the Board after The Barrow: move, arrival skull, strike | Board (physical token), TV words, iPad pick: UI-053, UI-054, DEC-775, DEC-825 | Natural | R1, R7 | issue | Not built. Largest new feature in the milestone. Uses his placeholder portrait on a TV Reveal. | #1102 |
| F-37 | Lock cancels that night's roaming move; Warden returns home at unlock | TV, Board: DEC-976, DEC-977 | Alt | R7 | issue | Needs a one-step-from-target scenario with three skulls. | #1102, #1152 |
| F-38 | The Tower finale: rooms, stair guards, the Warden battle | Tower, TV, iPad: MEC-076, `painting.tower-*-map` | Natural | R1, R8 | code (`loops/tower`), sim | **100% of simulated parties that reached the Tower fell inside it.** Win rate 0 of 300. | #1152 |
| F-39 | Warden's opening weakened after a Last Stand win | TV: DEC-969 | Alt | R3, R6 | issue | Reduction and harmless-opening handling are open for tuning. | #1146 |
| F-40 | Final choice: Shatter the shard or Swear the oath | TV, iPad: SCR-018, UI-046 | Natural | R1, R4 | pack (`tower-end` scene, two win endings) | Costs must be on the TV before the vote (DEC-987, DEC-988). Not yet worded. | #1148 |
| F-41 | Outcome scene and Game stats | TV, iPad: SCR-018, SCR-019 | Natural | R1, R9 | pack (`finale-ending`), code | The `finale-ending` beat's pool lists `painting.finale-win` and `painting.finale-loss` with `mode: random`. **Verify** that a win cannot show the loss painting and the reverse. | #1152 |

### 2.8 Continuity, Tower and table

| ID | Feature | Surface and IDs | Reached | Route or seed | Evidence | Gap | Issue |
|---|---|---|---|---|---|---|---|
| F-42 | Continue (save and resume) with pending state | iPad, TV: MEC-039, MEC-071 | Alt | R10 | code (`battle/resume.test.ts`) | Every new Ruined Keep feature (strike pick, potion stock, roaming, detours, revealed card) needs a Continue case. Named in #1102, #1145, #1149, #1151. | #1152 |
| F-43 | No-Tower play | iPad, TV | Alt | R11 | code | Required by #999/#1000 for one of two full games. | #1000 |
| F-44 | Tower hardware: held-skull restore, ten drops at 12/11/10 seals | Tower | Alt | hardware only | issue | #1000 H01 and H03. No sim can cover this. | #1000 |
| F-45 | Danger and roll legibility from the seats | TV: `shell.story-board`, Egan's End views | Natural | trial | issue | DEC-972 trial. | #1143 |
| F-46 | Playtest time: about 60 minutes, first move to ending | all | Natural | R1, R2 | none | No measured minutes exist. The sim reports days, not minutes. | #1153 |

## 3. Features with no natural opportunity (alternates required)

A feature is "alt" above when a normal game does not reach it. Each needs a route, and none of those routes exists as a test yet.

| Feature | Why a normal game can miss it | Repeatable alternate |
|---|---|---|
| Last Stand won and lost (F-19, F-39) | Optional and closes on first Tower entry. | R3, R6 |
| Shrine either choice (F-18) | Optional. | R4, R5 |
| Early Lock with detours still open (F-37, F-20) | Needs the party to rush. | R7 |
| Warden one step from a three-skull building (F-37) | Skull placement is by the table. | Prepared state in a #1152 fixture |
| Buildings loss (F-32) | Never seen in 300 sim games; PT-11 says the table spreads skulls. | Prepared state, then after #1102 a real run |
| Corruption loss at the third corruption (F-33) | Rare without falls. | Prepared state |
| Tower fall (F-38, R9) | Sim: always. A human game may never reach it. | Prepared state at the stairs |
| Tower retreat and re-entry (F-20, R8) | Only if the party retreats. | R8 |
| Continue mid-state (F-42) | Needs a quit at the right moment. | R10 |
| Solo (F-01) | Not in the sim; DEC-959 excludes it. | R12 at 1 hero |

## 4. Essential gaps, conflicts and untested cases

**Essential missing (the 1.0 game cannot be signed off without them)**

1. **No Warden on the Board and nothing that threatens buildings (#1102).** 1.0's only pressure is the faceless skull clock, and one of the three losses is not reachable. Open.
2. **The ordinary foe deck is eight identical Strikes (#1150, #1151).** DEC-980 and DEC-979 are rulings, not code.
3. **The Bazaar sells nothing (#1103).** Gold has no sink after the fourth virtue.
4. **The Ruined Keep pack has no `first_move.line`, no opening hook, no rumours and no grain or vow story.** #1115, #1147 and #1148 own them; none are in the pack yet.
5. **The Tower cutoff and detour closing are not built (#1145).**
6. **The balance result stands at 0 of 300 wins.** The sim has not been re-run since the Warden, the deck and the Bazaar changes, so no 1.0 number is trustworthy yet.

**Conflicts found**

| # | Conflict | Where | What to do |
|---|---|---|---|
| C-1 | Pack `tower.unlock.chapter_quests_done: 3` vs DEC-967 (four required quests, Lock completes the unlock). | pack, #1145 | #1145 owns it. Confirm it counts The Lock as the unlock trigger, not a count. |
| C-2 | DEC-738 ("Warden back to the Tower at the last chapter") vs DEC-976 (back at the Lock's unlock). | cards, #1102 | Bob already ruled for 1.0. Edit DEC-738 or add the 1.0 override card as #1102 asks. |
| C-3 | DEC-921 gives a 90-minute provisional Short estimate; DEC-966 says about 60 minutes for this story only. | cards | Fine as written; record the override on the card when #1153 reports. |
| C-4 | Chapter 1 `end.when` is a flag `game.start` sets. | pack | Verify; may be intended (engine ends a chapter on its quests, flag as a guard). |
| C-5 | `finale-ending` pool holds a win and a loss painting with `mode: random`. | pack | Verify the engine selects by outcome. If it does not, a win can show the loss scene. |
| C-6 | A top-level `quests.lost-cairn` (cave, boss `warden`) is in the pack and no chapter uses it. | pack | Ask whether it is dead content. The Cave is 1.1 (DEC-502). |
| C-7 | DEC-965 to DEC-989 appear in issues as rulings but only DEC-960 to DEC-964 are cards on `main`. | cards | The ruling cards need a design PR. Not part of this issue. |
| C-8 | #1148 asks for "no extra fight or v1.1 recap" and #1124 plans a 1.1 recap. | issues | Consistent. Noted so no one folds the recap into 1.0. |

**Untested**

- The Warden strike's iPad pick, a split-party strike, and Continue in the middle of it.
- Chapter transitions with a detour open (Shrine into chapter 3).
- Potion stock refresh at chapter start under Continue.
- The Last Stand reward shown once and never repeated after a reload.
- The revealed foe card after Continue (no second draw).
- Solo play.

## 5. Scope review: keep, defer, remove, missing

All of this is a recommendation for Bob. "Pacing cost" is the effect on the 60-minute target (DEC-966), from the pack's route length and the sim's days. **No row has measured minutes**, so the cost is a rank (low, medium, high) and #1153 replaces it with numbers.

### 5.1 Version 1.0

| Feature | Rec. | Why | Pacing cost |
|---|---|---|---|
| Four required quests (Herald, Ambush, Barrow, Lock) and the Tomb | **Keep** | The Tomb is the only dungeon in 1.0 (DEC-593); the Signet is its reward. | High: the Tomb is the longest single quest. |
| Shrine and Last Stand as optional detours | **Keep** | Gives the route choice P-001 found missing. Closing on first Tower entry keeps the optional ones optional. | Medium each; a full run adds both. |
| Warden roaming after The Barrow (#1102) | **Keep, and check the sim first** | Fixes the missing pressure and makes the buildings loss reachable. Largest new feature. | Medium: one move a day, a Reveal per strike. |
| Ordinary foe deck with traits (#1150, #1151) | **Keep** | Without it every fight is the same, and fights are the 1.0 game. | Low to medium: a reveal before each round. |
| Bazaar healing potions (#1103) | **Keep, but see rows below** | Gives gold a sink and the Bazaar a purpose. | Low per buy; the Shrine could be skipped. |
| Check the Board (#1149) | **Keep** | Read-only and cuts rule disputes at a split table. | Low. |
| Start-flow script (#1115) | **Keep** | Small and already designed (DEC-961 to DEC-964). | Low: about 20 seconds. |
| Greyford grain story and two vows (#1148) | **Keep** | The only thing that makes the finale choice mean something. Words only, no new fight. | Low. |
| Warden's weaker opening after a Last Stand win (#1146) | **Keep, tune late** | Rewards the riskier detour; without it the Last Stand is pure cost. | Low. |
| **Gold sinks: Bazaar potion price 8, stock 2 (DEC-975)** | **Keep, flag** | Placeholder numbers; #1152 and #1153 test them. Could displace the Shrine's full heal. | Low. |
| **Hero-per-kingdom start at 2 and 3 heroes** | **Flag** | A hero who starts in a kingdom chapter 1 does not use walks several days first. | **Unknown; possibly high.** Ask Bob whether a smaller party should start together. |
| **Solo (1 hero)** | **Missing from the sim, flag** | The pack allows it. DEC-959 says "no solo" in the sim. | Unknown. Either test it or hide it. |
| Skull supply of 24 | **Flag, do not change here** | Sim says 65% to 82% of losses. Candidate 32 to 36 is Bob's call (DEC-817). | High. |
| Warden level 5 and `howl_regrow` 2 | **Flag, do not change here** | Sim says no party survives the Tower. | High. |

**Nothing is recommended for removal from 1.0.** Two things would be removable if the 60-minute target fails in #1153, in this order: the Shrine's second choice (keep only the heal) and the Last Stand's reward text. Neither is recommended now.

### 5.2 Version 1.1 (stays in 1.1)

| Item | Issue | Rec. | Why |
|---|---|---|---|
| Timed rumour battles (leads) | #1104 | **Keep in 1.1** | DEC-974. 1.0 rumours point to the detours. |
| Public Tower bargain | #1122 | **Keep in 1.1** | DEC-981. Needs the fall rules and DEC-800, DEC-905, DEC-956 resolved. It needs 1.0's falls to be real first. |
| Lock ritual | #1123 | **Keep in 1.1** | DEC-982. Depends on the Lock and the Warden's return being stable in 1.0. |
| Illustrated recap (painting plus three lines) | #1124 | **Keep in 1.1** | DEC-983. Needs a verified run record that 1.0 does not yet keep. |
| Lieutenants, hunters, adversary quests, Dracula's own strike | #1102 | **Keep in 1.1** | Named in #1102's own "Stays in 1.1". |
| Gear, fence, cursed items, haggle die, hires | #1103 | **Keep in 1.1** | Named in #1103's own "Stays in 1.1". |
| Five other dungeon types | DEC-502 | **Keep in 1.1** | DEC-593. |
| Dracula | DEC-691, DEC-812 | **Later drop** | Not part of 1.0 or this milestone. |
| Private hero intros | DEC-964 | **Keep parked** | Bob's ruling. |

### 5.3 Missing work (nothing yet covers it)

| Proposal | Where it comes from | Existing issue | Rec. |
|---|---|---|---|
| Balance re-run after #1102, #1103, #1150 | C5-06 report, DEC-817 | #1102, #1103 each name a re-run; **#1152 is the combined one** | Covered. Do not file a fourth. |
| Fix the Sanctuary Cure soft-lock | C5-06 report, EV-03 | None found for this audit. **Verify first**, then file a `kind:code` bug if it still reproduces. | Follow-up (below). |
| Replace the Warden's placeholder portrait, mouths and anchor | pack README | #1136 (art brief handoff, named in #1148) | **Check #1136 covers the Warden portrait specifically.** The roaming Reveal uses it. |
| Record the 1.0 override of DEC-738 | #1102 | #1102's Done-when | Covered. |
| Cards for DEC-965 to DEC-989 | issue bodies | None | A design PR, outside this issue's scope. |
| Minutes-per-quest instrumentation | DEC-966 | #1153 times it by hand | Covered by hand; a script could come later. |
| Hand-moved Warden token vs engine disagreement | #1102 | #1102 ("Continue's piece check lists his token") | Covered. |
| Solo test | F-01 | None | Follow-up. |

## 6. Cross-reference

| Issue | What it owns | What this matrix adds |
|---|---|---|
| #1102 Warden roams after The Barrow | F-36, F-37, F-31 (buildings loss) | Its portrait is a placeholder (F-28). The buildings loss is only reachable after it lands. Needs a prepared-state fixture for DEC-977. |
| #1103 Bazaar healing potions | F-10, F-11, F-35 | Price, stock and the Shrine's full heal interact (F-18). The unspent-gold figure comes from #1152. |
| #1115 Start-flow script | F-03 | Pack has none of it. Egan's End is named, which matches #1143's views and the `egans-end-first` beat. |
| #999 Hands-on Gamefoundry session | pack edits, draft renders, one approval | Any new Ruined Keep copy lands through this path. It stays a pack-repo PR. #999 verifies the tool, not the game. |
| #1000 1.0 verification and sign-off | G-C3, G-C4, G-1.0, hardware H01 and H03 | The routes R1 to R12 are the checklist's body. This matrix does not replace its sign-off. #1000 already asks for a rush against a detour (#1102), a potion before the Shrine (#1103) and one roaming chapter. |
| #1104 timed battles, #1122 bargain, #1123 ritual, #1124 recap | 1.1 | Kept in 1.1 (5.2). No duplicate filed. |
| #1143 Visual trial | F-45, F-04 | Egan's End views and the roll. Its results feed #999 and #1000, not replace them. |
| #1145 to #1151 | Route, deck, reveal, rumours, grain, Check the Board, Last Stand reward | Each row above names its issue. |
| #1152 and #1153 | Scenarios and the table hour | This matrix is their input. They should cover the "Not natural" rows in section 3. |

**Uncovered proposals identified**: the Sanctuary Cure soft-lock, solo play, the Warden's placeholder portrait (confirm #1136), and the missing ruling cards. None is filed as an issue from this PR, per the follow-up rule (see PR body).

## 7. Open questions for Bob

1. **Small parties' start.** Should 2 and 3 hero parties start together in the N kingdom, so chapter 1 does not cost days of walking? Today each hero starts in their own kingdom.
2. **Solo.** Ship it, hide it, or test it before sign-off?
3. **Balance numbers.** Supply, Warden level, `howl_regrow` and foe count wait for #1152's re-run. Bob lists the tuning changes under DEC-817. No change is proposed here.
4. **If the hour runs over.** Which comes out first if #1153 measures well over 60 minutes: a detour, the Tomb's length, or the new Warden strike? This audit recommends deciding the order now so #1153 can report against it.
5. **Cards for DEC-965 to DEC-989.** Should a design PR add them to `cards/` before 1.0 sign-off?

## 8. Hand-off

- **#1152** builds the scenarios from section 2 and 3 and reports against the `Evidence` column.
- **#1153** times R1 or R2 and one detour route and answers section 7.
- **#1143** records the legibility rows F-04 and F-45.
- **When anything lands**, bump the version at the top and re-check the rows marked *code* or *pack*.
