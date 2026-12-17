# Ruined Keep start-flow script (#1091)

Issue: bpaksi/bloodtower #1091 (the Ruined Keep's start hand-off). Author: Loremaster, 2026-12-15 (ET). Status: **accepted by Bob, 2026-12-17, as written** (the Begin title "The Ruined Keep" and intro line 3 in the narrator's voice, both Loremaster's picks). The lines are still placeholders in the product until they are in the `bloodtower-pack-ruined-keep` `pack.json` (#1115). Nothing here is ticked in an approval.md, and nothing changes the pack, the app or any intent file.

Bob's rulings, 2026-12-15 (locked defaults for this script):

1. The story introduction plays **after** Board setup, when Begin is pressed. It is short and skippable, on the TV: narration over the cover painting (`painting.cover`: the keep on its hill at dusk, storm cloud, the lit cottage windows of Greyford below), ending on the herald's ask.
2. The first-move instruction is **one fixed line for the story**, shown after the intro. It is not a pool.
3. **Private hero intros on the iPads are parked.** No private intro lines are written here. When they come back they need their own ruling and a new slot.

Related cards, written in parallel by Gamewright and not created here: DEC-961 to DEC-964, UI-068, UI-069, and `design/game-design/start-flow-rulings-2026-12-15.md`.

Terms follow Bob's glossary of 2026-12-15 (`design/game-design/glossary.md`): Tower is the physical tower, Board is the physical game board (the only map), TV is the main display, iPad is each player's controller. "Heroes" is the word in play; the pick screens say "hunters" and are not touched here.

## Rules these lines keep

- Voice per DEC-834: grim, plain, short, one or two breaths a line, no em dashes. Light low-fantasy flavour only.
- Captions are 120 characters or fewer after any `[pause N]` marker is stripped (DEC-576, A1-13). Longest line below: **87 characters**.
- The hunters are never named or counted. Heroes appear only as "heroes", "your hero" or "your figures".
- Narrator audio plus captions only (Q-C5-07; narrator is Charon, DEC-902). The intro lines are the narrator's. Whether the Warden, Tomas or the Raider ever speak in their own voices is a separate open question for Bob and is not assumed here.
- The Warden is not named and not hinted at: the cover hides the reveal (DEC-662, DEC-665). The keep's lit fire (chapter 1's win line) is also kept back.
- No new art. A voiced narration is optional later; the intro lines are written to read as captions and as speech.

## Locked text this script leads into, kept word for word

These are not rewritten. They are cited so nothing here repeats them.

| Where | Line | Source |
|---|---|---|
| Pack tagline (Pick Story card) | Raiders have closed the roads around Greyford. The herald asks for help. | `research/stories/ruined-keep/script.md` (`tagline`; accepted by Bob 2026-11-27; archived in #943, last present at 64f28717^); `packs/fixture/story/pack.json` and the ruined-keep pack `pack.json` (`tagline`) |
| Chapter 1 card goal (UI-020) | Hear the herald in Greyford. Then open the forest road. | script.md (`chapter 1 goal`); asset `chapter-card.01~vo-01` |
| Chapter 1 opening narration (`chapter.1.opening`) | The roads out of Greyford are closed. Raiders have taken every cart for a month, and the lord's men are not coming. | script.md (`opening`, accepted by Bob 2026-11-06); pack `chapters[0].start`; `apps/bloodtower/plans/briefs/C3/09-chapter-loop/plan.md` |
| The Herald scene, opening (plays when a hero reaches the well) | Tomas the herald meets you at the well. "They take a cart a week now. Will you go?" | script.md (`the herald opening`, accepted by Bob 2026-11-06) |

The intro below stops before "the roads are closed", "a cart a week" and "Will you go?" on purpose, so each of those lines still lands once.

## The script

Every line is accepted text (Bob, 2026-12-17) and a placeholder in the product until #1115 puts it in the pack. Speaker is the narrator unless noted. "Where" uses the glossary terms.

| Slot | Where | Line | Notes (speaker, voice note, caption count) |
|---|---|---|---|
| begin.title | TV, Begin panel | The Ruined Keep | Replaces the title "Begin". The kicker stays "Ready". Panel text, not spoken. Option 1 below (15 chars) |
| begin.now | TV, Begin panel | Press Begin on any iPad. The story starts here on the TV. Any iPad can skip it. | Panel text, not spoken. Says what Begin does (79 chars) |
| begin.after | TV, Begin panel | Listen to the story. Then move the heroes on the Board when the TV tells you. | Panel text, not spoken. Says what comes after: listen, then move on the Board (77 chars) |
| ipad.begin.hint | iPad, beside the Begin button | Press Begin. The story starts on the TV. | Button hint, not spoken (40 chars) |
| ipad.begin.locked | iPad, Begin locked | Finish the Board setup steps first. Begin unlocks when every step is done. | Replaces "The setup steps are not done." Shows only until setup is Done (74 chars) |
| intro.lines (1) | TV, narrator | A storm gathers over the old keep on its hill. | Narrator, low and slow, over `painting.cover`. One breath (46 chars) |
| intro.lines (2) | TV, narrator | Below it, Greyford has barred its doors and lit what lamps it has. | Narrator. One breath. The cottage windows of Greyford are lit in the cover (66 chars) |
| intro.lines (3) | TV, narrator | Tomas the herald waits at the well. [pause 1] He is asking for help. | Narrator. The pause lets the ask land. Ends on the herald's ask and leads into the locked chapter 1 opening. Option 2A (58 chars) |
| intro.skip | iPad button | Skip story | Button label. Any joined iPad can press it. Skipping ends the intro only; the chapter 1 card, the opening narration and the first-move line still follow (10 chars) |
| ipad.intro | iPad, while the intro plays | The story is on the TV. Listen, or press Skip story. | Text next to the Skip button. The iPad never shows the story itself (DEC-201) (52 chars) |
| first_move.line | TV, after the intro | The herald waits at the well in Egan's End, in the north. Heroes, move there. | Fixed for the story: one line, not a pool. Panel text on the TV; could be voiced later (77 chars) |
| first_move.ipad | iPad, at the first move | Your roll is on the TV. Move your figures on the Board toward Egan's End, in the north. | Acting group's iPad only (UI-069). The TV rolls and shows each group's moves; turn 1 goes in the seeded starting order, oldest group first after that (DEC-148) (87 chars) |
| first_move.solo | TV, one hero | The herald waits at the well in Egan's End, in the north. Move your hero there. | Own wording only because "Heroes" is plural. Used when one hero is in play. Does not count or name the hero (79 chars) |

Total intro on the TV: three lines, about 14 to 16 seconds spoken, with the pause.

## Read in order (Begin to the first move)

### With the Tower

1. **TV, Begin panel.** Kicker "Ready". Title: "The Ruined Keep". Then: "Press Begin on any iPad. The story starts here on the TV. Any iPad can skip it." and "Listen to the story. Then move the heroes on the Board when the TV tells you.". The iPad shows Begin (unlocked once setup is Done) with the hint "Press Begin. The story starts on the TV.". Before setup is Done the iPad shows "Finish the Board setup steps first. Begin unlocks when every step is done.".
2. **An iPad presses Begin.** The **Tower plays the game-start sound as the intro begins.** The TV goes to `painting.cover`. The iPads show "The story is on the TV. Listen, or press Skip story." and a "Skip story" button.
3. **TV, narrator over the cover.** "A storm gathers over the old keep on its hill." Then "Below it, Greyford has barred its doors and lit what lamps it has." Then "Tomas the herald waits at the well. He is asking for help." (a one second pause before the ask).
4. **Chapter 1 starts (locked text).** The chapter card (UI-020): "The Roads", "Hear the herald in Greyford. Then open the forest road." Then the opening narration: "The roads out of Greyford are closed. Raiders have taken every cart for a month, and the lord's men are not coming."
5. **TV, first move.** "The herald waits at the well in Egan's End, in the north. Heroes, move there." (one hero: "The herald waits at the well in Egan's End, in the north. Move your hero there."). The acting group's iPad shows "Your roll is on the TV. Move your figures on the Board toward Egan's End, in the north.".
6. **Play.** The app rolls each group's moves and shows them on the TV. Groups move their figures on the Board, in the seeded starting order on turn 1 and oldest group first after that (DEC-148). When a hero reaches Egan's End, the Herald scene opens: "Tomas the herald meets you at the well. ..." (locked).

### Without the Tower

Nothing changes in the text. The same TV and iPad lines show in the same order. Only the game-start sound at step 2 is missing, because it is a Tower cue.

### If Skip story is pressed

Step 3 ends at once and play goes on to step 4. Nothing else is cut, and the first-move line at step 5 still shows.

## Parked

- **Private hero intros on the iPads.** Parked by Bob, 2026-12-15. No lines are written. A later ruling would add an iPad slot per hero and would never count or name the party in shared text.
- **A voiced intro.** Optional later. The lines read as captions and as speech now. The voice would be the narrator's (Charon), subject to the pending question on new character voices.

## Chosen by Bob, 2026-12-17 (two options each)

1. **`begin.title`: A chosen.** A) "The Ruined Keep" (my pick: it names the story the table is about to hear). B) Keep "Begin".
2. **`intro.lines` (3), the herald's ask: A chosen.** A) "Tomas the herald waits at the well. [pause 1] He is asking for help." (my pick: it stays in the narrator's voice). B) "Greyford needs help," Tomas the herald says. [pause 1] "Who will give it?" (Tomas speaks, quoted by the narrator. It leans on the locked "Will you go?" in the Herald scene, so the question is asked twice.)

## Open points for Gamewright and Wright (not Bob)

- Order at chapter 1's start: this script assumes intro, then the chapter card and opening narration, then the first-move line. If the first-move line should come before the chapter card, no wording changes: the line does not repeat the card's goal.
- Egan's End is the herald's village (`N-egans-end`, north kingdom, per the pack's herald quest). Heroes start one per kingdom, so only the northern hero starts near it. The line holds for every hero: all of them head to Egan's End.
