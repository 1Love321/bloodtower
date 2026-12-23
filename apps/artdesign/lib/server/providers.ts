import { GfError } from "../errors.ts";

export type Tool = "Gemini" | "OpenAI";
type State = "configured" | "verified" | "unknown" | "unavailable";
export type Capability = { tool: Tool; model: string; state: State; cost: string; note: string };

export function cost(amount: string | undefined, currency: string | undefined) {
  if (!amount || !/^\d+(\.\d+)?$/.test(amount) || !currency || !/^[A-Z]{3}$/.test(currency))
    return "Cost unknown — charges may apply.";
  return `Estimate per image · ${amount} ${currency}`;
}
export const imageModels = {
  Gemini: ["gemini-3.1-flash-image", "gemini-2.5-flash-image"],
  OpenAI: [
    "gpt-image-2.5-flare",
    "gpt-image-2.5-sunburst",
    "gpt-image-2.6-flare",
    "gpt-image-2.6-sunburst",
  ],
};
export async function capability(
  tool: Tool,
  check: boolean,
  env: Record<string, string | undefined> = process.env,
  request = fetch,
): Promise<Capability> {
  const prefix = `ARTDESIGN_${tool.toUpperCase()}`;
  const model = env[`${prefix}_MODEL`]?.trim() || "";
  const key = env[`${tool.toUpperCase()}_API_KEY`]?.trim();
  const result = (state: State, note: string): Capability => ({
    tool,
    model,
    state,
    note,
    cost: cost(env[`${prefix}_PRICE`], env[`${prefix}_CURRENCY`]),
  });
  if (!key) return result("unavailable", "Missing API key.");
  if (!/^[\w.-]+$/.test(model) || model === "." || model === "..")
    return result("unavailable", "Set an image model.");
  if (!imageModels[tool].includes(model))
    return result(
      "unavailable",
      `Unsupported image model. Set ${prefix}_MODEL to one of ${imageModels[tool].join(", ")}.`,
    );
  if (!check) return result("configured", "Connection not checked yet.");
  const gemini = tool === "Gemini";
  const endpoint = gemini
    ? "https://generativelanguage.googleapis.com/v1beta/models/"
    : "https://api.openai.com/v1/models/";
  try {
    const response = await request(endpoint + model, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
      headers: gemini ? { "x-goog-api-key": key } : { Authorization: `Bearer ${key}` },
    });
    if (!response.ok)
      return result(
        response.status === 429 || response.status >= 500 ? "unknown" : "unavailable",
        response.status === 429
          ? "Rate limit reached. Check quota and wait before checking again."
          : `Model check returned HTTP ${response.status}. Check the key and model access.`,
      );
    const data = await response.json();
    if (!data || typeof data !== "object")
      return result("unknown", "The provider sent an unreadable response.");
    if (gemini ? data.name !== `models/${model}` : data.id !== model)
      return result("unknown", "Model could not be confirmed.");
    if (
      gemini &&
      Array.isArray(data.supportedGenerationMethods) &&
      !data.supportedGenerationMethods.includes("generateContent")
    )
      return result("unavailable", "This model cannot generate images through generateContent.");
    return result("verified", "Model connection verified.");
  } catch (error) {
    // Never relay raw provider errors, which can include credentials.
    if (error instanceof Error && error.name === "TimeoutError")
      return result("unknown", "Connection timed out. Try again.");
    if (error instanceof SyntaxError)
      return result("unknown", "The provider sent an unreadable response.");
    return result("unknown", "Could not connect. Check your network and try again.");
  }
}
export function requireVerified(report: Capability, tool: Tool, model: string) {
  if (report.state !== "verified" || report.tool !== tool || report.model !== model)
    throw new GfError(
      "GF_RENDERER_MISSING",
      "Verify the selected tool and model first. " +
        (report.state === "verified" ? "The selected model changed." : report.note),
    );
}
