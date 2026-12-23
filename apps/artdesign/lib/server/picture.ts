// Adapt asset-studio's single picture request. Never create a studio job, export
// into a pack or send other creative context to a provider.
import { AI_SIZES } from "@dark-tower/pack-core/studio";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import type { Renderer } from "./generation.ts";
import { imageModels } from "./providers.ts";

// Only local, fixed messages may be displayed. Providers can echo credentials.
export class PictureError extends Error {}
const invalid = () =>
  new PictureError("Expected one complete landscape or portrait image in the requested format.");
async function responseBody(response: Response) {
  const limit = 24 * 1024 * 1024;
  if (!response.body || Number(response.headers.get("content-length")) > limit) throw invalid();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw invalid();
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw invalid();
  }
}
export const renderPicture: Renderer = async ({ tool, model, brief, pictureKind }) => {
  const gemini = tool === "Gemini";
  const key = process.env[gemini ? "GEMINI_API_KEY" : "OPENAI_API_KEY"]?.trim();
  if (!key || !imageModels[tool].includes(model))
    throw new PictureError("Check the image model and API key.");
  const portrait = pictureKind === "portrait";
  const { width, height } = AI_SIZES[pictureKind];
  const endpoint = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    : "https://api.openai.com/v1/images/generations";
  const headers = new Headers({ "Content-Type": "application/json" });
  if (gemini) headers.set("x-goog-api-key", key);
  else headers.set("Authorization", `Bearer ${key}`);
  const body = gemini
    ? {
        contents: [
          { parts: [{ text: `Paint a picture, ${width}x${height} pixels.\nSubject: ${brief}` }] },
        ],
        generationConfig: {
          candidateCount: 1,
          responseModalities: ["IMAGE"],
          imageConfig: { aspectRatio: portrait ? "4:5" : "16:9" },
        },
      }
    : {
        model,
        prompt: brief,
        n: 1,
        size: portrait ? "1024x1280" : "1536x864",
        quality: "medium",
        output_format: "png",
      };
  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    switch (response.status) {
      case 401:
      case 403:
      case 404:
        throw new PictureError("Check the server API key and image model access.");
      case 429:
        throw new PictureError(
          "Provider rate limit reached. Check quota and wait before retrying.",
        );
      case 400:
      case 422:
        throw new PictureError(
          "The provider rejected this request. Check the saved brief and model settings.",
        );
      default:
        throw new PictureError("The image provider is unavailable. Check its service status.");
    }
  }
  const data = await responseBody(response);
  let encoded: unknown;
  let mime = "image/png";
  if (gemini) {
    const candidate = data?.candidates?.[0];
    if (
      !Array.isArray(data?.candidates) ||
      data.candidates.length !== 1 ||
      !Array.isArray(candidate?.content?.parts) ||
      (candidate.finishReason && candidate.finishReason !== "STOP")
    )
      throw invalid();
    const images = candidate.content.parts.filter(
      (part: { inlineData?: unknown; thought?: boolean }) => part?.inlineData && !part.thought,
    );
    if (
      images.length !== 1 ||
      !["image/png", "image/jpeg", "image/webp"].includes(images[0].inlineData.mimeType)
    )
      throw invalid();
    mime = images[0].inlineData.mimeType;
    encoded = images[0].inlineData.data;
  } else {
    if (!Array.isArray(data?.data) || data.data.length !== 1) throw invalid();
    encoded = data.data[0]?.b64_json;
  }
  if (typeof encoded !== "string" || !encoded.length) throw invalid();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > 16 * 1024 * 1024 || bytes.toString("base64") !== encoded) throw invalid();
  const info = await getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
    failOn: "warning",
  })
    .metadata()
    .catch(() => {
      throw invalid();
    });
  // Gemini rounds dimensions to model-specific increments. Never crop to fit.
  if (
    !info.width ||
    !info.height ||
    Math.abs((info.width * height) / (info.height * width) - 1) > 0.02 ||
    mime !== `image/${info.format}` ||
    (!gemini &&
      (info.width !== (portrait ? 1024 : 1536) || info.height !== (portrait ? 1280 : 864)))
  )
    throw invalid();
  // addCandidate performs a full pixel decode before publication.
  return bytes;
};
