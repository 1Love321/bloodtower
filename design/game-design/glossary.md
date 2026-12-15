# Glossary

Status: **draft for Bob's review**, 2026-10-20. Names follow DEC-509 to DEC-529 (swept 2026-10-29, DEC-530).

One meaning per word, used the same way in every card and document. **Bob** means Bob said it; **proposed** is Claude's draft waiting for his call; **open** names the question card that settles it.

## Play surfaces

Bob's glossary, 2026-12-15. Four things at the table, and one name each. Use these four terms, plus the screen ID (the badge on the TV and the iPad, see `apps/bloodtower/README.md`), in every issue, doc, brief, screen ID label and playtest note. A note that says "the screen" or "the board" alone is ambiguous: say which of the four.

| Term | Means | Also said | Not the same as | Where the code spells it differently | Status |
|---|---|---|---|---|---|
| Tower | The physical game tower | | The game's tower scenes (the tower fight, the tower picker), which are pictures on the TV and the iPad | `packages/tower`, `@dark-tower/tower`, `TOWER_URL`; screens `c5.07-tower` (TV) and `c5.07-tower-picker` (iPad) are *about* the tower, not the Tower | Bob |
| Board | The physical game board | GameBoard, Map | Anything on the TV. The TV never shows a map (DEC-189, DEC-353); the Board and the minis are the only map | "Base board" in setup is the physical Board (`base-board`, `Base board setup`); `/board` and `LiveBoard` are the **TV**, not the Board | Bob |
| TV | The primary game interface for all visuals and audio. Display only: nothing is pressed on it | Screen, Video, Story board (older docs: Dashboard, shared screen). In Bob's notes "StoryBoard" means the TV | The Board (physical), the iPad | `/board`, `LiveBoard`, `StoryBoard.tsx`, `CoreStoryBoard`, `StartupBoard`; `data-bt-role="storyboard"`; the `storyboard` cue target and `storyboardState` message | Bob |
| iPad | The device acting as the game controller. Every press and pick comes from it | Device, controller; a phone standing in for one counts as an iPad | The TV. Never shows the story, only icons and text controls (DEC-201) | `/device`, `/join`, `LiveDevice`, `CoreDeviceScreen`; `data-bt-role="device"`; the `ipad:<hunter>` cue target | Bob |

How to use them:

- File feedback as **surface + screen ID + what you saw**: "TV, `c4.12-tomb#...`: the foe name is cut off."
- Old names still in older docs are listed in [the sweep list](#older-docs-that-use-an-old-name-for-the-tv) below; they mean the TV. A sweep is a follow-up, so don't rename code or old cards by accident.
- "Tower" in a screen or file name is the physical Tower only when it names the hardware (tower connect, volume test, skull drops). The tower scenes of the game are TV and iPad screens.

**Decision (data-bt-role): do not rename.** The screen badge's `data-bt-role` values stay `storyboard` and `device`; they are not renamed to `tv` and `ipad`. Why: the value is part of every screen ID's registration (`defineScreen`), the extractor (`scripts/extract-screens.mjs`), `expected-screens.json`, the paired-shot rows and the e2e specs, and it matches the wire target `storyboard` (spec D8, D38: "the Story board keeps its name, and `storyboard` stays the shared target id"). The glossary maps the code word to the term, so a rename buys no clarity at the table. If Bob wants it, it is its own step: change the `ScreenRole` type, the extractor's `ROLES`, every `defineScreen`, the screenshot and coverage tooling and the e2e specs together, and note that the screen IDs reported in old playtest notes change. Proposed 2026-12-15 (#1090); Bob confirms.

### Older docs that use an old name for the TV

A list only; a sweep is a follow-up. "Dashboard" and "shared screen" mean the TV; "host iPad" is not a thing (there is no host iPad: any joined iPad can press, r2-screen-flow C4).

| File | Old name |
|---|---|
| `design/game-design/requirements.md` | Dashboard, shared screen (R-ENG-16, R-DEV-2, R-DEV-4, R-DEV-6, R-DEV-7) |
| `design/game-design/landing-and-initial-screens.md` | Dashboard |
| `design/game-design/setup-wizard-and-summary.md` | Dashboard |
| `design/game-design/story-engine.md` | Dashboard (E10, E19b, E20b, E20c, E20g and more) |
| `design/game-design/story-pack-format.md` | Dashboard (the `@dashboard` manifest ids, the frozen POC's `dashboard` target) |
| `design/game-design/r2-screen-flow.md` | Dashboard, shared screen, host iPad (C2, C4, C7, C8) |
| `design/game-design/look-and-feel-harness.md` | Dashboard (R-LF-3 to R-LF-5, `@dashboard`) |
| `design/game-design/rtdt-subsystems.md` | Dashboard battle screen |
| `design/game-design/tower-effects-library.md` | Dashboard |
| `design/game-design/cards/DEC-274.md` | host iPad (rejected option) |
| `.agents/roles/adversary-bugs.md`, `.agents/roles/adversary-prd.md` | Dashboard channel |

## Framework

| Term | Means | Not the same as | Status | Cards |
|---|---|---|---|---|
| Engine | The framework every story runs on: the rules, the systems and the features each one offers | A story | Bob | IDEA-008, MEC-014 |
| Story | A story pack: names things, switches engine features on or off, and writes the quests | The engine | Bob | IDEA-008, IDEA-013 |
| Feature | One thing the engine can offer (a tavern's rumours, a merchant), which a story switches on or off | A sub-location | Bob | IDEA-008 |
| Seed | The code that fixes every random draw, so the same seed and choices replay the same game | | Bob | DEC-011 |

## The board

| Term | Means | Not the same as | Status | Cards |
|---|---|---|---|---|
| Wild | Any board space with no building | A location | proposed | DEC-017 |
| Location | A building on the board, entered through its menu: Reinforce, sub-locations, NPCs | A quest marker | Bob | IDEA-006, MEC-019 |
| Reinforce | A building's own action; what it gives is different at each building type | Cleanse, a separate action | Bob | DEC-526, DEC-157 |
| Sub-location | A place inside a location (tavern, merchant, chapel) | A feature | Bob | IDEA-006 |
| NPC | A person at a location the heroes can talk to | A companion, who joins the party | Bob | IDEA-006 |
| Quest marker | Where a quest is this turn: a building (it gains an extra option) or a space in the wild, never a whole kingdom | A quest, which is what plays there | Bob | IDEA-007, IDEA-015, DEC-021 |

## What happens

| Term | Means | Not the same as | Status | Cards |
|---|---|---|---|---|
| Event | Something that happens to the heroes present on a space. Drawn at random when a hero stops in the wild, or placed by a quest | A tower event | Bob | IDEA-014, DEC-017 |
| Event type | The kind of event: **foes**, **strangers** (people), **hazard**, **disaster** (dragon), **windfall** (a find) and **quiet** (nothing) | | Bob | IDEA-014, DEC-022, DEC-520 |
| Encounter | A group's visit to a place, opening its menu | An event, which is drawn in the wild | Bob | DEC-520, MEC-036 |
| Hazard | An event type: something that costs the party unless they hold its counter. Plague (healer), lost (scout), storm | A disaster, which is bigger | Bob | DEC-022, MEC-006 |
| Counter | An item, ally or ability that cancels a specific event type (healer vs plague, scout vs lost) | | proposed | MEC-006 |
| Nugget | One piece of information a story writes (100–500 per story). NPCs hand them out at random, each once; some are false or off-story | A rumour is one way to deliver one | Bob | IDEA-016 |
| Quest | A story's own scene, the part needed to win. It has a location at the start of every turn and can move. On a building it adds an option to that building's menu; in the wild a quest marker shows it | An event, which is random | Bob | MEC-011, IDEA-013, IDEA-015, Q-027 |
| Tower event | Base RtDT's happenings the tower fires after a skull drop (foes spawn, foes strike) | An event | Bob | DEC-521 |

## Battles

| Term | Means | Not the same as | Status | Cards |
|---|---|---|---|---|
| Battle | The round loop the tower runs, as in both originals | Fight, which is only the round choice | Bob | DEC-512, MEC-038 |
| Foe | An enemy type with a name, a group noun and a level; a battle is one foe with a count ("12 brigands") | A foe card, which gives the type and level | Bob | DEC-013, DEC-514 |
| Round | One exchange: the foe shrinks, or a random present hero loses hit points | | Bob | DEC-014, DEC-015 |
| Retreat | The whole group leaves a battle after a round, with a move left; the foe gets a last attack and stays | Going around an event | Bob | DEC-513, DEC-313 |
| Reward | What a won battle pays: loot cards and gold | | Bob | DEC-516, DEC-120 |
| Adversary | The story's big bad; its quests are adversary quests | A foe | Bob | DEC-515 |

## The party

| Term | Means | Not the same as | Status | Cards |
|---|---|---|---|---|
| Hero | One player's named character; its class sets its virtues and fight number | A class | Bob | DEC-528 |
| Party | All the heroes in the game | The present heroes | | |
| Group | 1–4 heroes on one space travelling together with one move; heroes split off or join at any time | The party | Bob | DEC-031 |
| Day | One round: every group moves and acts once, then a skull is dropped into the tower | | Bob | DEC-033, DEC-064 |
| Present heroes | The heroes on the space where something happens; only they take part | The party | Bob | DEC-010, DEC-019 |
| Hit points | A hero's health, counted by the app; 0 gives a corruption | Warriors, which are gone | Bob | IDEA-009 |
| Gold | The money a story counts; a story may rename it on screen | | Bob | DEC-511 |
| Purse | The party's one gold track, counted by the app and shown on the Story board | | Bob | DEC-007, UI-001 |
| Corruption | A card a hero takes at 0 hit points or from some events; a 3rd loses | | Bob | DEC-012, AST-B17 |
