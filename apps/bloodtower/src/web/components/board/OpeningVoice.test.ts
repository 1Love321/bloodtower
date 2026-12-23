import type { RuntimePack } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { openingTake } from "./OpeningVoice.tsx";

/** #1196: which take the TV speaks over an opening caption. */

const SOLO = "Your hero stands at the citadel gate.";
const PARTY = "Your heroes stand at their citadel gates.";
const voiced = (id: string, text: string) => ({
  [id]: { type: "atomic", kind: "voice", file: `assets/${id}.m4a` },
  [`${id}.caption`]: { type: "atomic", kind: "caption", text },
});
const assets = {
  ...voiced("grey-stair.04-solo~vo-01", SOLO),
  ...voiced("grey-stair.04-party~vo-01", PARTY),
  "grey-stair.02": { type: "atomic", kind: "caption", text: "No take." },
} as unknown as RuntimePack["assets"];

describe("the Keeper's opening takes (#1196)", () => {
  it("picks the one-hero or the party take by the line on the TV", () => {
    expect(openingTake(assets, "grey-stair.04", SOLO)).toBe("grey-stair.04-solo~vo-01");
    expect(openingTake(assets, "grey-stair.04", PARTY)).toBe("grey-stair.04-party~vo-01");
  });

  it("stays silent for a reworded line, another moment and a line with no take", () => {
    expect(openingTake(assets, "grey-stair.04", `${SOLO} Go.`)).toBeNull();
    expect(openingTake(assets, "grey-stair.01", SOLO)).toBeNull();
    expect(openingTake(assets, "grey-stair.02", "No take.")).toBeNull();
    expect(openingTake({}, "grey-stair.04", SOLO)).toBeNull();
  });
});
