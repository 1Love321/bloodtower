import type { SourceAsset } from "@dark-tower/pack-core";
import { GfError } from "../errors.ts";
import type { Workspace } from "./packs.ts";

export function arrivalPreview(
  ws: Workspace,
  row: string,
  origin = process.env.ARTDESIGN_TV_ORIGIN || "http://127.0.0.1:4787",
) {
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):[1-9]\d{0,4}$/.test(origin) ||
    Number(origin.split(":")[2]) > 65535
  )
    throw new GfError("GF_BAD_REQUEST", "Set ARTDESIGN_TV_ORIGIN to the local Bloodtower origin.");
  const binding = ws.active.bindings.find((b) => b.id === "egans-end-first");
  const assets = new Map(
    ws.rows
      .filter((r) => r.section === "assets" && !r.suppressed)
      .map((r) => [r.id, r.value as SourceAsset]),
  );
  const chain = assets.get("seq.egans-end.first");
  const unavailable = () =>
    new GfError(
      "GF_STAGE",
      "The Egan’s End first arrival needs its saved binding, backdrop and caption.",
    );
  if (
    ws.mode !== "story" ||
    row !== "assets:bd.egans-end" ||
    binding?.beat !== "space.arrive" ||
    binding.scope.space !== "N-egans-end" ||
    !binding.guard?.first_visit ||
    !binding.refs.includes("seq.egans-end.first") ||
    chain?.type !== "chain" ||
    chain.steps[0]?.ref !== "bd.egans-end" ||
    !assets.has("bd.egans-end")
  )
    throw unavailable();
  const line = assets.get(chain.steps[1]?.ref ?? "");
  const voice = line?.type === "composite" ? line.layers.voice : undefined;
  const caption = typeof voice === "string" ? assets.get(`${voice}.caption`) : line;
  if (caption?.type !== "atomic" || caption.kind !== "caption" || !caption.text?.trim())
    throw unavailable();
  return { origin, caption: caption.text };
}
