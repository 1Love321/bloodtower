// The dense list's row model. Pure: no Node imports, so client components can use the types and
// the page can build rows on the server and hand them over as plain data.
import {
  listBeats,
  refsOf,
  type SourceAsset,
  type SourceBasePack,
  type SourceCharacter,
  type SourceStoryPack,
} from "@dark-tower/pack-core";
import type { StoredBinding } from "./authoring.ts";

export const SECTIONS = ["characters", "assets", "beats", "quests"] as const;
export type Section = (typeof SECTIONS)[number];

export const ORIGINS = ["base", "extended", "overridden", "story"] as const;
/** Where a row's value comes from, seen from the open pack. */
export type Origin = (typeof ORIGINS)[number];

export const STATUSES = ["missing", "draft", "final"] as const;
export type Status = (typeof STATUSES)[number];

export type Mode = "base" | "story";

export type Media = { type: "image" | "audio"; pack: string; file: string };

export type Row = {
  /** `<section>:<id>`, unique in the list. */
  key: string;
  section: Section;
  id: string;
  name: string;
  /** `atomic` / `pool` / `composite` / `chain` for assets; `character`, `quest` or `beat` otherwise. */
  kind: string;
  /** The atomic sub-kind, the quest type, or a beat's channels. */
  detail?: string | undefined;
  character?: string | undefined;
  mood?: string | undefined;
  /** 0, 1 or N: a pool's refs, a character's portraits, an atomic's file. */
  variants: number;
  origin: Origin;
  status: Status;
  /** The picture is one flat colour, or this shows one that is: it still needs art. */
  standIn?: boolean | undefined;
  /** A story `suppress` override switches the base entry off. */
  suppressed?: boolean | undefined;
  media?: Media | undefined;
  /** An inherited base row in story mode, or a beat. */
  readOnly: boolean;
  /** Where the editable value lives in the open pack's JSON. Absent when read-only. */
  editPath?: readonly string[] | undefined;
  /** What is stored at `editPath` now: an override, the story's own pool, or the entry itself. */
  editValue?: unknown;
  /** The value the row shows: the effective entry (base, merged or the story's own). */
  value: unknown;
  /** In story mode, the base pack's entry for an id the base has (to show what the story changed). */
  baseValue?: unknown;
  /** A beat row's bindings and the assets they bring in. */
  beat?: BeatFacts | undefined;
};

/** Which focus editor a bound asset opens. `missing` has no row to open. */
export type BoundType =
  | "image"
  | "audio"
  | "atomic"
  | "pool"
  | "sequence"
  | "character"
  | "missing";

/** One asset a beat plays, listed once however many bindings, pools or sequences reach it. */
export type BoundAsset = {
  id: string;
  /** The row to open (`assets:<id>` or `characters:<id>`); absent when the ref points at nothing. */
  key?: string | undefined;
  type: BoundType;
  /** The atomic sub-kind, or the asset type. */
  detail: string;
  status: Status;
  character?: string | undefined;
  /** A binding names it itself, not a pool, sequence or composite it sits in. */
  direct: boolean;
};

export const BEAT_ORIGINS = ["base", "story", "unbound"] as const;
export type BeatOrigin = (typeof BEAT_ORIGINS)[number];

export type BeatFacts = {
  /** `story` when the open story binds it, `base` when only the base does, else `unbound`. */
  origin: BeatOrigin;
  /** Story bindings first, then base ones. */
  bindings: {
    id: string;
    layer: "story" | "base";
    refs: string[];
    character?: string | undefined;
  }[];
  bound: BoundAsset[];
  /** Every status among the bound assets; `missing` alone for an unbound beat. */
  statuses: Status[];
  characters: string[];
  /** The registry channels, plus `voice` when a bound asset is a voice line. */
  channels: string[];
};

/** Each layer's beat bindings (`pack.json` `beats`, then legacy `gamefoundry.json` ones). */
export type BindingLayers = { story: readonly StoredBinding[]; base: readonly StoredBinding[] };

export type RowInput = (
  | { mode: "base"; base: SourceBasePack }
  | { mode: "story"; base: SourceBasePack; story: SourceStoryPack }
) & { bindings?: BindingLayers | undefined };

type Owned<T> = { value: T; owner: string };

const IMAGE_KINDS = new Set(["image", "portrait", "mouth_set"]);
const AUDIO_KINDS = new Set(["voice", "sfx", "ambient", "music"]);

const own = <T>(record: Record<string, T>, id: string): T | undefined =>
  Object.hasOwn(record, id) ? record[id] : undefined;

function mediaOf(asset: SourceAsset | undefined, owner: string): Media | undefined {
  if (asset?.type !== "atomic" || asset.file === undefined) return undefined;
  if (IMAGE_KINDS.has(asset.kind)) return { type: "image", pack: owner, file: asset.file };
  if (AUDIO_KINDS.has(asset.kind)) return { type: "audio", pack: owner, file: asset.file };
  return undefined;
}

function assetFacts(
  asset: SourceAsset,
  assets: ReadonlyMap<string, Owned<SourceAsset>>,
): Pick<Row, "kind" | "detail" | "character" | "mood" | "variants" | "status"> {
  switch (asset.type) {
    case "atomic": {
      const needsFile = asset.kind !== "caption" && asset.kind !== "tower_cue";
      if (needsFile && asset.file === undefined) {
        return { kind: "atomic", detail: asset.kind, variants: 0, status: "missing" };
      }
      return { kind: "atomic", detail: asset.kind, variants: 1, status: asset.status ?? "final" };
    }
    case "pool":
      return {
        kind: "pool",
        variants: asset.refs.length,
        status: asset.refs.length === 0 ? "missing" : "final",
      };
    case "composite":
    case "chain": {
      const speaker = asset.type === "composite" ? asset.layers.speaker : undefined;
      const broken = refsOf(asset).some((ref) => !assets.has(ref));
      return {
        kind: asset.type,
        character: speaker?.character,
        mood: speaker?.mood,
        variants: 1,
        status: broken ? "missing" : "final",
      };
    }
  }
}

/** The effective assets of the open pack, each with the pack its media lives in. */
function effectiveAssets(input: RowInput): Map<string, Owned<SourceAsset>> {
  const map = new Map<string, Owned<SourceAsset>>();
  for (const [id, value] of Object.entries(input.base.assets)) {
    map.set(id, { value, owner: input.base.id });
  }
  if (input.mode === "base") return map;
  const { story } = input;
  for (const [id, value] of Object.entries(story.assets)) {
    const inherited = map.get(id);
    if (value.type === "pool" && !value.replace && inherited?.value.type === "pool") {
      const refs = [...inherited.value.refs, ...value.refs];
      map.set(id, { value: { ...value, refs }, owner: story.id });
    } else {
      map.set(id, { value, owner: story.id });
    }
  }
  for (const [id, override] of Object.entries(story.overrides.assets)) {
    if (override.op === "replace") map.set(id, { value: override.value, owner: story.id });
    // A suppressed asset is switched off: nothing that points at it resolves.
    if (override.op === "suppress") map.delete(id);
  }
  return map;
}

type Placement = Pick<
  Row,
  "origin" | "readOnly" | "editPath" | "editValue" | "suppressed" | "baseValue"
>;

/** Origin and edit target of an entry the base has, seen from a story pack. */
function inheritedPlacement(
  section: "characters" | "assets" | "quests",
  id: string,
  story: SourceStoryPack,
): Placement {
  const override = own<{ op: string }>(story.overrides[section], id);
  if (override !== undefined) {
    return {
      origin: override.op === "extend" ? "extended" : "overridden",
      readOnly: false,
      editPath: ["overrides", section, id],
      editValue: override,
      ...(override.op === "suppress" ? { suppressed: true } : {}),
    };
  }
  const local = own<object>(story[section], id) as
    | { type?: unknown; replace?: unknown }
    | undefined;
  if (local !== undefined) {
    const appends = local.type === "pool" && local.replace !== true;
    return {
      origin: appends ? "extended" : "overridden",
      readOnly: false,
      editPath: [section, id],
      editValue: local,
    };
  }
  return { origin: "base", readOnly: true };
}

function placementOf(
  input: RowInput,
  section: "characters" | "assets" | "quests",
  id: string,
): Placement {
  if (input.mode === "base") {
    return {
      origin: "base",
      readOnly: false,
      editPath: [section, id],
      editValue: own<unknown>(input.base[section], id),
    };
  }
  if (Object.hasOwn(input.base[section], id)) {
    return { ...inheritedPlacement(section, id, input.story), baseValue: input.base[section][id] };
  }
  return {
    origin: "story",
    readOnly: false,
    editPath: [section, id],
    editValue: own<unknown>(input.story[section], id),
  };
}

/** Base ids first, in base order; then the story's new ids, in story order. */
function idsOf(input: RowInput, section: "characters" | "assets" | "quests"): string[] {
  const ids = Object.keys(input.base[section]);
  if (input.mode === "base") return ids;
  const seen = new Set(ids);
  return [...ids, ...Object.keys(input.story[section]).filter((id) => !seen.has(id))];
}

function characterValue(input: RowInput, id: string): SourceCharacter | undefined {
  const base = own(input.base.characters, id);
  if (input.mode === "base") return base;
  const override = own(input.story.overrides.characters, id);
  if (override?.op === "replace") return override.value;
  if (override?.op === "extend" && base !== undefined) {
    return { ...base, ...override.value } as SourceCharacter;
  }
  return own(input.story.characters, id) ?? base;
}

function characterRows(input: RowInput, assets: Map<string, Owned<SourceAsset>>): Row[] {
  return idsOf(input, "characters").flatMap((id): Row[] => {
    const value = characterValue(input, id);
    if (value === undefined) return [];
    const portraits = value.presentation.default.portrait.refs;
    const first = portraits[0] === undefined ? undefined : assets.get(portraits[0]);
    const moods = [
      ...new Set([
        ...Object.keys(value.voice.moods ?? {}),
        ...Object.keys(value.presentation.moods ?? {}),
      ]),
    ];
    return [
      {
        key: `characters:${id}`,
        section: "characters",
        id,
        name: value.name,
        kind: "character",
        character: id,
        mood: moods.length > 0 ? moods.join(", ") : undefined,
        variants: portraits.length,
        status: portraits.length === 0 ? "missing" : "final",
        media: first ? mediaOf(first.value, first.owner) : undefined,
        value,
        ...placementOf(input, "characters", id),
      },
    ];
  });
}

function assetRows(input: RowInput, assets: Map<string, Owned<SourceAsset>>): Row[] {
  return idsOf(input, "assets").flatMap((id): Row[] => {
    // A suppressed asset leaves the effective map, so its row shows the base value it switched
    // off; `applySuppress` then marks it missing.
    const entry = assets.get(id) ?? { value: input.base.assets[id], owner: input.base.id };
    if (entry.value === undefined) return [];
    const value = entry.value as SourceAsset;
    return [
      {
        key: `assets:${id}`,
        section: "assets",
        id,
        name: id,
        ...assetFacts(value, assets),
        media: mediaOf(value, entry.owner),
        value,
        ...placementOf(input, "assets", id),
      },
    ];
  });
}

function questRows(input: RowInput): Row[] {
  return idsOf(input, "quests").flatMap((id): Row[] => {
    const base = own(input.base.quests, id);
    let value = base;
    if (input.mode === "story") {
      const override = own(input.story.overrides.quests, id);
      if (override?.op === "replace") value = override.value;
      else if (override?.op === "extend" && base) value = { ...base, ...override.value };
      else value = own(input.story.quests, id) ?? base;
    }
    if (value === undefined) return [];
    return [
      {
        key: `quests:${id}`,
        section: "quests",
        id,
        name: value.name,
        kind: "quest",
        detail: value.type,
        character: value.boss,
        variants: value.scene === undefined ? 0 : 1,
        status: value.scene === undefined ? "missing" : "final",
        value,
        ...placementOf(input, "quests", id),
      },
    ];
  });
}

/**
 * Beats come from the Engine Beat Registry (code, not pack data). Their bindings live in each
 * layer's `pack.json` `beats` and are edited through the beat focus editor, never as a row value,
 * so a beat row is read-only. Variants count the bindings; origin is `story` when the story binds it.
 */
function beatRows(input: RowInput, assets: Map<string, Owned<SourceAsset>>): Row[] {
  const story = input.mode === "story" ? (input.bindings?.story ?? []) : [];
  const base = input.bindings?.base ?? [];
  return listBeats().map((beat) => {
    const own = story.filter((binding) => binding.beat === beat.id);
    const inherited = base.filter((binding) => binding.beat === beat.id);
    const count = own.length + inherited.length;
    const facts = beatFacts(input, assets, beat.channels, own, inherited);
    return {
      key: `beats:${beat.id}`,
      section: "beats",
      id: beat.id,
      name: beat.when,
      kind: "beat",
      detail: beat.channels.join(", "),
      variants: count,
      origin: own.length > 0 ? "story" : "base",
      status: STATUSES.find((status) => facts.statuses.includes(status)) ?? "missing",
      readOnly: true,
      value: beat,
      beat: facts,
    };
  });
}

const assetType = (asset: SourceAsset): BoundType => {
  switch (asset.type) {
    case "atomic":
      if (IMAGE_KINDS.has(asset.kind)) return "image";
      return AUDIO_KINDS.has(asset.kind) ? "audio" : "atomic";
    case "pool":
      return "pool";
    case "composite":
    case "chain":
      return "sequence";
  }
};

/** A beat's bindings and every asset (and speaking character) they reach, each listed once. */
function beatFacts(
  input: RowInput,
  assets: Map<string, Owned<SourceAsset>>,
  channels: readonly string[],
  own: readonly StoredBinding[],
  inherited: readonly StoredBinding[],
): BeatFacts {
  const layers = [
    ...own.map((binding) => ({ binding, layer: "story" as const })),
    ...inherited.map((binding) => ({ binding, layer: "base" as const })),
  ];
  const directIds = new Set(layers.flatMap(({ binding }) => binding.refs));
  // Keyed by row key: an asset and a character may share an id.
  const bound = new Map<string, BoundAsset>();
  const visit = (id: string) => {
    const key = `assets:${id}`;
    if (bound.has(key)) return;
    const direct = directIds.has(id);
    const entry = assets.get(id);
    if (entry === undefined) {
      bound.set(key, { id, type: "missing", detail: "missing", status: "missing", direct });
      return;
    }
    const asset = entry.value;
    const facts = assetFacts(asset, assets);
    const speaker = asset.type === "composite" ? asset.layers.speaker?.character : undefined;
    bound.set(key, {
      id,
      key,
      type: assetType(asset),
      detail: facts.detail ?? asset.type,
      status: facts.status,
      character: speaker,
      direct,
    });
    if (speaker !== undefined && !bound.has(`characters:${speaker}`)) {
      const character = characterValue(input, speaker);
      const portraits = character?.presentation.default.portrait.refs ?? [];
      bound.set(`characters:${speaker}`, {
        id: speaker,
        ...(character === undefined ? {} : { key: `characters:${speaker}` }),
        type: character === undefined ? "missing" : "character",
        detail: "character",
        status: portraits.length === 0 ? "missing" : "final",
        character: speaker,
        direct: false,
      });
    }
    for (const ref of refsOf(asset)) visit(ref);
  };
  for (const id of directIds) visit(id);
  const list = [...bound.values()];
  const scoped = layers.flatMap(({ binding }) => {
    const found = (binding.scope as Record<string, string | undefined>).character;
    return found === undefined ? [] : [found];
  });
  const characters = [
    ...new Set([...scoped, ...list.flatMap((asset) => asset.character ?? [])]),
  ].sort();
  const statuses = STATUSES.filter((status) => list.some((asset) => asset.status === status));
  return {
    origin: own.length > 0 ? "story" : inherited.length > 0 ? "base" : "unbound",
    bindings: layers.map(({ binding, layer }) => ({
      id: binding.id,
      layer,
      refs: [...binding.refs],
      character: (binding.scope as Record<string, string | undefined>).character,
    })),
    bound: list,
    statuses: statuses.length === 0 ? ["missing"] : statuses,
    characters,
    channels: list.some((asset) => asset.detail === "voice")
      ? [...channels, "voice"]
      : [...channels],
  };
}

/**
 * A `suppress` override switches the base entry off in the story: it plays nothing, so it is
 * `missing` with no variants or media. Its value stays, so the inspector shows what was switched off.
 */
const applySuppress = (row: Row): Row =>
  row.suppressed ? { ...row, status: "missing", variants: 0, media: undefined } : row;

/** Every row of the list: characters, assets, beats, then quests. */
export function buildRows(input: RowInput): Row[] {
  const assets = effectiveAssets(input);
  return [
    ...characterRows(input, assets),
    ...assetRows(input, assets),
    ...beatRows(input, assets),
    ...questRows(input),
  ].map(applySuppress);
}
