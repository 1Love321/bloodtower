// What GameFoundry can do right now, one capability at a time. Art search works with no language
// model, and a model host that answers with no model installed can write nothing.
import { errorText, GfError } from "../../errors.ts";
import { Fields } from "./fields.ts";
import { getJson, NotThere, type Source } from "./request.ts";

export const CAPABILITIES = ["art", "references", "concepts", "writing"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type State =
  | { state: "ready"; note?: string | undefined }
  /** Expected: stopped, not installed, or not in this version. */
  | { state: "off"; why: string }
  /** It answered, and the answer cannot be used. */
  | { state: "unusable"; why: string };

export type Status = {
  answering: boolean;
  version?: string | undefined;
  capabilities: Record<Capability, State>;
};

const HEALTH_MS = 4_000;
const NAMES: Record<Capability, string> = {
  art: "The art catalog",
  references: "The reference library",
  concepts: "The Concept Lab",
  writing: "The language model",
};

/**
 * `why` is for the author, in plain words. GameFoundry's own reason can hold server addresses and
 * paths, so it goes to the log.
 */
function off(why: string, detail?: string | undefined): State {
  if (detail !== undefined) console.debug(`[GF_AI_OFFLINE] ${why} ${detail}`);
  return { state: "off", why };
}

function unusable(what: string, error: unknown): State {
  console.error(`[GF_AI_RESPONSE] ${what}: ${errorText(error)}`);
  return { state: "unusable", why: `${what} sent an answer ArtDesign cannot use.` };
}

/** One capability's reading. A bad answer for one leaves the others as they are. */
function judge(name: Capability, read: () => State): State {
  try {
    return read();
  } catch (error) {
    return unusable(NAMES[name], error);
  }
}

function artState(health: Fields): State {
  if (!health.has("gameart")) return off("This GameFoundry has no art catalog.");
  const art = health.in("gameart");
  if (!art.flag("ready")) return off("The art catalog is not ready.", art.maybeText("reason"));
  if (art.has("mediaCache") && art.in("mediaCache").number("cachedMediaFiles") === 0) {
    return { state: "ready", note: "Search works. No catalog files are downloaded yet." };
  }
  return { state: "ready" };
}

function referencesState(health: Fields): State {
  if (!health.has("references")) return off("This GameFoundry has no reference library.");
  const library = health.in("references");
  if (!library.flag("ready")) {
    return off("The reference library is not ready.", library.maybeText("reason"));
  }
  return library.has("stale") && library.flag("stale")
    ? { state: "ready", note: "Some reference files changed since they were indexed." }
    : { state: "ready" };
}

function writingState(health: Fields): State {
  if (!health.has("modelHost")) return off("This GameFoundry has no language model.");
  const host = health.in("modelHost");
  if (!host.flag("available")) {
    return off("The language model is not running.", host.maybeText("reason"));
  }
  // `/v1/models` lists the art presets even then, so it cannot be asked instead.
  return host.texts("models").length === 0
    ? off("No language model is installed.")
    : { state: "ready" };
}

async function conceptsState(source: Source): Promise<State> {
  try {
    const list = await getJson(source, ["api", "concepts"], {}, HEALTH_MS);
    return judge("concepts", () => {
      new Fields(list, "concepts").each("items", (item) => item.text("id"));
      return { state: "ready" };
    });
  } catch (error) {
    if (error instanceof NotThere) return off("This GameFoundry has no Concept Lab.");
    if (error instanceof GfError && error.code === "GF_AI_OFFLINE") {
      return off("The Concept Lab is not answering.", error.message);
    }
    return unusable(NAMES.concepts, error);
  }
}

/** Never throws for a stopped or changed service: the answer says so. */
export async function gamefoundryStatus(source: Source = {}): Promise<Status> {
  const all = (state: State): Record<Capability, State> => ({
    art: state,
    references: state,
    concepts: state,
    writing: state,
  });
  const [body, concepts] = await Promise.all([
    getJson(source, ["health"], {}, HEALTH_MS).catch((error: unknown) => {
      if (error instanceof GfError) return error;
      throw error;
    }),
    conceptsState(source),
  ]);
  if (body instanceof GfError) {
    if (body.code === "GF_AI_OFFLINE") {
      // Expected when GameFoundry is stopped. Nothing is wrong, so it is not an error line.
      return {
        answering: false,
        capabilities: all(off("GameFoundry is not answering.", body.message)),
      };
    }
    return { answering: true, capabilities: all(unusable("GameFoundry", body)) };
  }
  let health: Fields;
  let version: string | undefined;
  try {
    health = new Fields(body, "health");
    version = health.maybeText("version");
    if (health.maybeText("service") !== "gamefoundry") {
      // Another program can hold the port. Nothing it says about itself is GameFoundry's.
      throw new GfError("GF_AI_RESPONSE", "the service there is not GameFoundry");
    }
  } catch (error) {
    return { answering: true, capabilities: all(unusable("GameFoundry's address", error)) };
  }
  return {
    answering: true,
    version,
    capabilities: {
      art: judge("art", () => artState(health)),
      references: judge("references", () => referencesState(health)),
      concepts,
      writing: judge("writing", () => writingState(health)),
    },
  };
}
