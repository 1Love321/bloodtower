import { describe, expect, it } from "vitest";
import { DEFAULT_MOOD_CUTS, moodCutsFrom, moodCutsSchema, moodFromReserve } from "./mood.ts";
import { tuningSchema } from "./tuning.ts";

describe("reserve mood (DEC-971)", () => {
  it("maps each provisional boundary", () => {
    expect(moodFromReserve(24)).toBe("watching");
    expect(moodFromReserve(DEFAULT_MOOD_CUTS.watching_min)).toBe("watching");
    expect(moodFromReserve(DEFAULT_MOOD_CUTS.watching_min - 1)).toBe("hungry");
    expect(moodFromReserve(DEFAULT_MOOD_CUTS.hungry_min)).toBe("hungry");
    expect(moodFromReserve(DEFAULT_MOOD_CUTS.hungry_min - 1)).toBe("furious");
    expect(moodFromReserve(1)).toBe("furious");
  });

  it("keeps zero as Furious and leaves unknown reserves unset", () => {
    expect(moodFromReserve(0)).toBe("furious");
    expect(moodFromReserve(null)).toBeNull();
    expect(moodFromReserve(undefined)).toBeNull();
    expect(moodFromReserve(-1)).toBeNull();
    expect(moodFromReserve(1.5)).toBeNull();
  });

  it("reads custom cut points and falls back when they are missing or invalid", () => {
    expect(moodFromReserve(10, { watching_min: 12, hungry_min: 6 })).toBe("hungry");
    expect(moodCutsFrom(undefined)).toEqual({ ...DEFAULT_MOOD_CUTS });
    expect(moodCutsFrom({ watching_min: 4, hungry_min: 9 })).toEqual({ ...DEFAULT_MOOD_CUTS });
    expect(moodCutsSchema.safeParse({ watching_min: 4, hungry_min: 9 }).success).toBe(false);
  });

  it("accepts optional mood cuts on tuning and rejects inverted cuts", () => {
    const skulls = {
      supply: 12,
      drops_a_night: { heroes_1_to_2: 1, heroes_3_to_4: { each_night: 2, every_other_night: 1 } },
      quest_won_suppresses_drop: true,
      simulated_drop: { skulls: 1, kingdom_die: "d4" },
      tower_drop: [
        { count: 0, percent: 50 },
        { count: 1, percent: 30 },
        { count: 2, percent: 20 },
      ],
      seal_break: { min: 0, max: "held" as const },
    };
    expect(
      tuningSchema.shape.skulls.safeParse({
        ...skulls,
        mood: { watching_min: 10, hungry_min: 4 },
      }).success,
    ).toBe(true);
    expect(tuningSchema.shape.skulls.safeParse(skulls).success).toBe(true);
    expect(
      tuningSchema.shape.skulls.safeParse({
        ...skulls,
        mood: { watching_min: 4, hungry_min: 10 },
      }).success,
    ).toBe(false);
  });
});
