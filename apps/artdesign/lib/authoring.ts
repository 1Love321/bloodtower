// Artdesign's authoring sidecar, `gamefoundry.json`, next to a pack's `pack.json`. It holds what
// pack-v3 has no field for: mouth-anchor points, prompt/seed history, disabled pool variants, the
// pack's art direction and drop-in tags. Beat bindings now live in `pack.json`'s `beats` (#969); a
// sidecar's legacy `bindings` are still read as a fallback. The compiler never reads the sidecar.
// Pure: client components use the types and validator.
import {
  type BeatBinding,
  type BeatCandidate,
  type BeatContext,
  type BindingGuard,
  explainBeat,
  getBeat,
  type Pool,
} from "@dark-tower/pack-core";
import { editableEntry } from "./edit-target.ts";
import { isObject } from "./objects.ts";
import type { Row } from "./rows.ts";

export const AUTHORING_FILE = "gamefoundry.json";

/**
 * A record's own value for `key`, or `undefined`. Ids such as `constructor` or `toString` are valid
 * pack ids, so a plain `record[key]` would return an Object.prototype member instead.
 */
export const own = <T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined => (record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined);

/** Scope dimensions a Artdesign binding may name. `venue` is dropped (see the Beat Registry). */
export const BINDABLE_SCOPES = ["space", "building_type", "kingdom", "terrain"] as const;
export type BindableScope = (typeof BINDABLE_SCOPES)[number];

/** State guards a binding may name. */
export const BINDABLE_GUARDS = ["first_visit", "chapter"] as const;
export type BindableGuard = (typeof BINDABLE_GUARDS)[number];

/** Every modifier, scopes then guards. */
export const BINDABLE_MODIFIERS = [...BINDABLE_SCOPES, ...BINDABLE_GUARDS] as const;

/** A mouth anchor point on a portrait, 0..1 from the top-left corner. */
export type Anchor = { x: number; y: number };

export type HistoryEntry = { at: string; prompt: string; seed?: string | undefined };

export type StoredBinding = {
  id: string;
  beat: string;
  scope: Partial<Record<BindableScope, string>>;
  guard?: { first_visit?: boolean | undefined; chapter?: string | undefined } | undefined;
  refs: string[];
  mode?: "shuffle-bag" | "random" | undefined;
};

/** Drop-in identification tags for an asset (pack-v3 has no tag field). */
export type AssetTags = {
  character?: string | undefined;
  mood?: string | undefined;
  tags: string[];
  caption?: string | undefined;
};

export type Authoring = {
  version: 1;
  /** Portrait asset id → its mouth anchor. */
  anchors: Record<string, Anchor>;
  /** Asset id → every prompt saved for it, oldest first. */
  history: Record<string, HistoryEntry[]>;
  /** Pool asset id → refs switched off (taken out of `refs`, kept here to switch back on). */
  disabled: Record<string, string[]>;
  /**
   * Legacy beat bindings written before #969. Read as a fallback only: new and edited bindings go
   * to `pack.json`'s `beats`, and an edit moves the legacy binding there.
   */
  bindings: StoredBinding[];
  /** The pack's art direction, fed to the AI helper's prompt drafts. */
  artDirection?: string | undefined;
  /** Asset id → its drop-in tags. */
  tags?: Record<string, AssetTags> | undefined;
};

/** One edit of a `gamefoundry.json` (POST /api/authoring). `row` is a row key. */
export type AuthoringOp =
  | { op: "anchor"; row: string; x: number; y: number }
  | { op: "prompt"; row: string; prompt: string; seed?: string | undefined }
  | { op: "variant"; row: string; ref: string; enabled: boolean }
  | { op: "binding.put"; binding: StoredBinding }
  | { op: "binding.delete"; id: string }
  | { op: "art"; text: string };

/**
 * The stored value an op replaces, and what it becomes. The editor sends the one it opened with, so a
 * newer one is not erased. Undefined for an op that states a change instead of a value.
 */
export function opTarget(
  op: AuthoringOp,
  rows: readonly Row[],
  authoring: Pick<Authoring, "anchors" | "artDirection" | "bindings">,
): { what: string; value: unknown; next: unknown } | undefined {
  switch (op.op) {
    case "prompt": {
      const row = rows.find((item) => item.key === op.row);
      if (row === undefined) return undefined;
      const entry = editableEntry(row);
      const prompt = isObject(entry) && typeof entry.prompt === "string" ? entry.prompt : "";
      return { what: `The brief of ${row.id}`, value: prompt, next: op.prompt };
    }
    case "anchor": {
      const id = op.row.replace(/^assets:/, "");
      return {
        what: `The mouth anchor of ${id}`,
        value: own(authoring.anchors, id) ?? null,
        next: { x: op.x, y: op.y },
      };
    }
    case "art":
      return {
        what: "The art direction",
        value: authoring.artDirection ?? "",
        next: op.text.trim(),
      };
    case "binding.put":
      return {
        what: `The binding ${op.binding.id}`,
        value: authoring.bindings.find((item) => item.id === op.binding.id) ?? null,
        next: op.binding,
      };
    default:
      return undefined;
  }
}

export const emptyAuthoring = (): Authoring => ({
  version: 1,
  anchors: {},
  history: {},
  disabled: {},
  bindings: [],
});

const ID = /^[a-z0-9][a-z0-9._-]*$/;

const unit = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/** The problems in one binding. `assetIds` are the effective asset ids the refs may name. */
export function bindingIssues(
  binding: unknown,
  assetIds: ReadonlySet<string> | undefined = undefined,
): string[] {
  if (!isObject(binding)) return ["a binding must be an object."];
  const issues: string[] = [];
  const { id, beat, scope, guard, refs, mode } = binding;
  for (const key of Object.keys(binding)) {
    if (!["id", "beat", "scope", "guard", "refs", "mode"].includes(key)) {
      issues.push(`unknown field "${key}".`);
    }
  }
  if (typeof id !== "string" || !ID.test(id)) {
    issues.push("`id` must be lowercase letters, digits, dot, dash or underscore.");
  }
  const template = typeof beat === "string" ? getBeat(beat) : undefined;
  if (template === undefined)
    issues.push(`\`beat\` "${String(beat)}" is not in the Beat Registry.`);
  const allowed = new Set<string>(template?.scopes ?? []);
  const checkModifier = (key: string) => {
    if (key === "venue") {
      issues.push("`venue` is not a binding modifier (dropped until a story needs sub-locations).");
    } else if (!(BINDABLE_MODIFIERS as readonly string[]).includes(key)) {
      issues.push(`"${key}" is not a binding modifier; use ${BINDABLE_MODIFIERS.join(", ")}.`);
    } else if (template !== undefined && !allowed.has(key)) {
      issues.push(`${template.id} cannot be scoped by "${key}".`);
    }
  };
  if (!isObject(scope)) {
    issues.push("`scope` must be an object.");
  } else {
    for (const [key, value] of Object.entries(scope)) {
      if ((BINDABLE_GUARDS as readonly string[]).includes(key)) {
        issues.push(`"${key}" is a guard: put it under \`guard\`.`);
        continue;
      }
      checkModifier(key);
      if (typeof value !== "string" || value === "") issues.push(`scope.${key} must be text.`);
    }
  }
  if (guard !== undefined) {
    if (!isObject(guard)) {
      issues.push("`guard` must be an object.");
    } else {
      for (const [key, value] of Object.entries(guard)) {
        if ((BINDABLE_SCOPES as readonly string[]).includes(key)) {
          issues.push(`"${key}" is a scope: put it under \`scope\`.`);
          continue;
        }
        checkModifier(key);
        if (key === "first_visit" && typeof value !== "boolean") {
          issues.push("guard.first_visit must be true or false.");
        }
        if (key === "chapter" && (typeof value !== "string" || value === "")) {
          issues.push("guard.chapter must be text.");
        }
      }
    }
  }
  if (!Array.isArray(refs) || refs.length === 0) {
    issues.push("`refs` must list at least one asset.");
  } else {
    for (const ref of refs) {
      if (typeof ref !== "string" || ref === "") issues.push("every ref must be an asset id.");
      else if (assetIds !== undefined && !assetIds.has(ref)) {
        issues.push(`ref "${ref}" is not an asset in this pack.`);
      }
    }
  }
  if (mode !== undefined && mode !== "shuffle-bag" && mode !== "random") {
    issues.push('`mode` must be "shuffle-bag" or "random".');
  }
  return issues;
}

/** Parse a `gamefoundry.json`. Every problem comes back with its path; nothing is dropped quietly. */
export function parseAuthoring(
  raw: unknown,
): { ok: true; value: Authoring } | { ok: false; issues: string[] } {
  if (!isObject(raw)) return { ok: false, issues: ["(file): must be a JSON object."] };
  const issues: string[] = [];
  if (raw.version !== 1) issues.push("version: must be 1.");
  for (const key of Object.keys(raw)) {
    if (
      !["version", "anchors", "history", "disabled", "bindings", "artDirection", "tags"].includes(
        key,
      )
    ) {
      issues.push(`${key}: unknown field.`);
    }
  }
  const anchors = raw.anchors ?? {};
  if (!isObject(anchors)) issues.push("anchors: must be an object.");
  else {
    for (const [id, anchor] of Object.entries(anchors)) {
      if (!isObject(anchor) || !unit(anchor.x) || !unit(anchor.y)) {
        issues.push(`anchors.${id}: x and y must be numbers from 0 to 1.`);
      }
    }
  }
  const history = raw.history ?? {};
  if (!isObject(history)) issues.push("history: must be an object.");
  else {
    for (const [id, list] of Object.entries(history)) {
      if (!Array.isArray(list)) {
        issues.push(`history.${id}: must be a list.`);
        continue;
      }
      list.forEach((entry, index) => {
        if (
          !isObject(entry) ||
          typeof entry.at !== "string" ||
          typeof entry.prompt !== "string" ||
          (entry.seed !== undefined && typeof entry.seed !== "string")
        ) {
          issues.push(
            `history.${id}.${index}: needs text \`at\` and \`prompt\`, optional \`seed\`.`,
          );
        }
      });
    }
  }
  const disabled = raw.disabled ?? {};
  if (!isObject(disabled)) issues.push("disabled: must be an object.");
  else {
    for (const [id, list] of Object.entries(disabled)) {
      if (!Array.isArray(list) || list.some((ref) => typeof ref !== "string")) {
        issues.push(`disabled.${id}: must be a list of asset ids.`);
      }
    }
  }
  const bindings = raw.bindings ?? [];
  if (!Array.isArray(bindings)) issues.push("bindings: must be a list.");
  else {
    const seen = new Set<string>();
    bindings.forEach((binding, index) => {
      for (const issue of bindingIssues(binding)) issues.push(`bindings.${index}: ${issue}`);
      const id = isObject(binding) ? binding.id : undefined;
      if (typeof id === "string") {
        if (seen.has(id)) issues.push(`bindings.${index}: id "${id}" is used twice.`);
        seen.add(id);
      }
    });
  }
  if (raw.artDirection !== undefined && typeof raw.artDirection !== "string") {
    issues.push("artDirection: must be text.");
  }
  const tags = raw.tags;
  if (tags !== undefined) {
    if (!isObject(tags)) issues.push("tags: must be an object.");
    else {
      for (const [id, entry] of Object.entries(tags)) {
        const text = (value: unknown) => value === undefined || typeof value === "string";
        if (
          !isObject(entry) ||
          !Array.isArray(entry.tags) ||
          entry.tags.some((tag) => typeof tag !== "string") ||
          !text(entry.character) ||
          !text(entry.mood) ||
          !text(entry.caption)
        ) {
          issues.push(`tags.${id}: needs a \`tags\` text list, optional character, mood, caption.`);
        }
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      version: 1,
      anchors: anchors as Authoring["anchors"],
      history: history as Authoring["history"],
      disabled: disabled as Authoring["disabled"],
      bindings: bindings as StoredBinding[],
      ...(typeof raw.artDirection === "string" ? { artDirection: raw.artDirection } : {}),
      ...(isObject(tags) ? { tags: tags as Record<string, AssetTags> } : {}),
    },
  };
}

/** A stored binding as the resolver reads it. */
export function toBeatBinding(stored: StoredBinding): BeatBinding {
  const pool: Pool = {
    type: "pool",
    refs: stored.refs,
    mode: stored.mode ?? "shuffle-bag",
    replace: false,
  };
  const guard: BindingGuard = {};
  if (stored.guard?.first_visit !== undefined) guard.first_visit = stored.guard.first_visit;
  if (stored.guard?.chapter !== undefined) guard.chapter = stored.guard.chapter;
  return {
    id: stored.id,
    beat: stored.beat,
    scope: { ...stored.scope },
    guard: Object.keys(guard).length > 0 ? guard : undefined,
    pool,
  };
}

/**
 * The specificity fallback chain for a beat in a context: story's matching bindings best first,
 * then base's. In base mode the story layer is empty.
 */
export function fallbackChain(
  layers: { story: readonly StoredBinding[]; base: readonly StoredBinding[] },
  beatId: string,
  ctx: BeatContext,
): BeatCandidate[] {
  return explainBeat(
    { story: layers.story.map(toBeatBinding), base: layers.base.map(toBeatBinding) },
    beatId,
    ctx,
  );
}

/** Bindings for one beat in a layer. */
export const bindingsFor = (bindings: readonly StoredBinding[], beatId: string): StoredBinding[] =>
  bindings.filter((binding) => binding.beat === beatId);

/** A pack.json `beats` entry, loosely typed: the pack schema has already checked it. */
export type PackBinding = {
  id: string;
  beat: string;
  scope?: Record<string, unknown> | undefined;
  guard?: Record<string, unknown> | undefined;
  pool: { refs: string[]; mode?: "shuffle-bag" | "random" | undefined; weights?: number[] };
  notes?: string | undefined;
};

/** A pack.json binding as the editor's stored shape. */
export function fromPackBinding(binding: PackBinding): StoredBinding {
  const guard: NonNullable<StoredBinding["guard"]> = {};
  if (typeof binding.guard?.first_visit === "boolean")
    guard.first_visit = binding.guard.first_visit;
  if (typeof binding.guard?.chapter === "string") guard.chapter = binding.guard.chapter;
  return {
    id: binding.id,
    beat: binding.beat,
    scope: { ...(binding.scope ?? {}) } as StoredBinding["scope"],
    ...(Object.keys(guard).length > 0 ? { guard } : {}),
    refs: [...binding.pool.refs],
    ...(binding.pool.mode === undefined ? {} : { mode: binding.pool.mode }),
  };
}

/**
 * The editor's binding as a pack.json `beats` entry. Fields the editor does not show (`notes`, a
 * `flag` guard, weights for the same refs) are kept from the entry it replaces.
 */
export function toPackBinding(stored: StoredBinding, previous?: PackBinding): PackBinding {
  const guard: Record<string, unknown> = {};
  if (typeof previous?.guard?.flag === "string") guard.flag = previous.guard.flag;
  if (stored.guard?.first_visit !== undefined) guard.first_visit = stored.guard.first_visit;
  if (stored.guard?.chapter !== undefined) guard.chapter = stored.guard.chapter;
  const sameRefs =
    previous !== undefined &&
    previous.pool.refs.length === stored.refs.length &&
    previous.pool.refs.every((ref, i) => ref === stored.refs[i]);
  const weights = sameRefs ? previous?.pool.weights : undefined;
  return {
    id: stored.id,
    beat: stored.beat,
    scope: { ...stored.scope },
    ...(Object.keys(guard).length > 0 ? { guard } : {}),
    pool: {
      refs: [...stored.refs],
      mode: stored.mode ?? "shuffle-bag",
      ...(weights === undefined ? {} : { weights: [...weights] }),
    },
    ...(previous?.notes === undefined ? {} : { notes: previous.notes }),
  };
}

/**
 * A layer's effective bindings: pack.json's `beats` first, then any legacy sidecar binding whose
 * id pack.json does not have (the read fallback for packs authored before #969).
 */
export function mergeBindings(
  pack: readonly StoredBinding[],
  legacy: readonly StoredBinding[],
): StoredBinding[] {
  const ids = new Set(pack.map((binding) => binding.id));
  return [...pack, ...legacy.filter((binding) => !ids.has(binding.id))];
}
