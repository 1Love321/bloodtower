# `@dark-tower/pack-core`

The pack-v3 contract: Zod schemas and TypeScript types for both pack forms.

- **Source Pack** (`sourcePackSchema`): the authoring format. A `base` pack stands alone; a `story` pack `extends` one base and changes its entries with `replace`, `extend` or `suppress` overrides (`overrideSchema`, `applyOverride`).
- **Compiled Runtime Pack** (`runtimePackSchema`): the fast-load format. Flat, with authoring-only text (character `profile`, asset `prompt`/`lore`) removed and media as relative file paths.

Content: first-class characters (`profile`, `voice` with mood modifiers, `presentation` with a `default` and per-mood partial slots; `resolvePresentation` merges them), a four-node asset graph (`atomic`, `pool`, `composite`, `chain`), and board and quest schemas with terrain, random placement and character bosses.

Gameplay data (ported from `pack-v2`): `heroes` (unique ids and roles, DEC-100), `tuning` (DEC-703 tables, with the DEC-022/064/604 sum-to-100 rules) and `seal_boons` on a base pack; `scenes`, `items` and `endings` on a story pack; all six in a runtime pack. `conditionSchema` and `effectSchema` are exported for the compiler. Also ported: `building_types` and `quest_types` (base), `cover`, `settings` and `tower.unlock` (`towerUnlockIssues` lints it), `towerModeSchema` and `packMetadataSchema` (the manifest of an unplayable pack). The package stays pure: no `node:fs`, no media I/O. File-based A1 rules belong to the compiler (#948).

Campaign structure (`campaign.ts`, ported from pack-v2 `story.ts`): `playable`, `tagline`, `engine_min`, `players` (min ≤ max), `day.move_roll` (accepted, no longer read), `start` assignments, `setup` steps (unique, never `seals-and-skulls`), `game` entry points, `chapters` (unique ids and indexes; chapter quests take the v2 fields plus a v3 `boss`) and `seals` (unique ids; a `voice` must be a declared voice asset). All optional on a story pack and carried into the runtime pack. `campaignTowerUnlockIssues` checks `tower.unlock` against the chapters, chapter and top-level quests, and items.

Board extras (ported from pack-v2 `base.ts`): `region_labels`, `river_crossings`, `draft_note`, and space `region`, `neighbours` (unique compass slots, P2-3) and `notes`. A base or runtime board resolves every region, neighbour and crossing; a story board (`storyBoardSchema`) is checked once merged over its base.

Beat bindings (`beats/binding.ts`): `beats` on a base pack (base layer) and a story pack (story layer). A binding is the resolver's `BeatBinding` (`id`, `beat`, `scope`, optional `guard`, `pool`), plus authoring `notes` the compiler strips. Its beat must be in the Engine Beat Registry and its scope may only use that beat's dimensions (no `venue`). A runtime pack keeps `beats: { story, base }`, so `resolveBeat(pack.beats, …)` keeps story-over-base precedence.

Lint (`lint.ts`): `questShapeIssues` (P2-1), `flagCoverageIssues` (P2-3) and `captionIssues` (A1-13, captions are at most `CAPTION_MAX` = 120 code points; the asset schemas enforce the same cap). `packIssues` turns a Zod error into `{ rule, path, message }` rows. The P2-1/P2-3 checks read a structural `LintStory`, so the compiler can lint any story shape that has chapters, entry points, scenes and endings.

```ts
import { runtimePackSchema, sourcePackSchema } from "@dark-tower/pack-core";

const pack = sourcePackSchema.parse(json);
```

No I/O. Base and runtime packs reject references that do not resolve; a story pack's references may point into its base, so the compiler checks those.
