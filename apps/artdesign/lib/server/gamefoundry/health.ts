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
const off = (why: string): State => ({ state: "off", why });

/** One capability's reading. A bad answer for one leaves the others as they are. */
function judge(name: Capability, read: () => State): State {
  try {
    return read();
  } catch (error) {
    console.error(`[GF_AI_RESPONSE] GameFoundry ${name}: ${errorText(error)}`);
    return { state: "unusable", why: errorText(error) };
  }
}

function artState(health: Fields): State {
  if (!health.has("gameart")) return off("This GameFoundry has no art catalog.");
  const art = health.in("gameart");
  if (!art.flag("ready")) return off(art.maybeText("reason") ?? "The art catalog is not ready.");
  if (art.has("mediaCache") && art.in("mediaCache").number("cachedMediaFiles") === 0) {
    return { state: "ready", note: "Search works. No catalog files are downloaded yet." };
  }
  return { state: "ready" };
}

function referencesState(health: Fields): State {
  if (!health.has("references")) return off("This GameFoundry has no reference library.");
  const library = health.in("references");
  if (!library.flag("ready")) {
    return off(library.maybeText("reason") ?? "The reference library is not ready.");
  }
  return library.has("stale") && library.flag("stale")
    ? { state: "ready", note: "Some reference files changed since they were indexed." }
    : { state: "ready" };
}

function writingState(health: Fields): State {
  if (!health.has("modelHost")) return off("This GameFoundry has no language model host.");
  const host = health.in("modelHost");
  if (!host.flag("available")) {
    return off(host.maybeText("reason") ?? "The language model is not running.");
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
    if (error instanceof GfError && error.code === "GF_AI_OFFLINE") return off(error.message);
    return judge("concepts", () => {
      throw error;
    });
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
      console.debug(`[GF_AI_OFFLINE] ${body.message}`);
      return { answering: false, capabilities: all(off(body.message)) };
    }
    console.error(`[${body.code}] GameFoundry health: ${body.message}`);
    return { answering: true, capabilities: all({ state: "unusable", why: body.message }) };
  }
  let health: Fields;
  try {
    health = new Fields(body, "health");
    // Another program can hold the port. Nothing it says about itself is GameFoundry's.
    if (health.maybeText("service") !== "gamefoundry") {
      throw new GfError("GF_AI_RESPONSE", "Something other than GameFoundry is answering there.");
    }
  } catch (error) {
    console.error(`[GF_AI_RESPONSE] GameFoundry health: ${errorText(error)}`);
    return { answering: true, capabilities: all({ state: "unusable", why: errorText(error) }) };
  }
  return {
    answering: true,
    version: health.maybeText("version"),
    capabilities: {
      art: judge("art", () => artState(health)),
      references: judge("references", () => referencesState(health)),
      concepts,
      writing: judge("writing", () => writingState(health)),
    },
  };
}
