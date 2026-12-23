import { z } from "zod";
import { assetIdSchema, heroRoleSchema, idSchema } from "./ids.ts";

export const heroSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(80),
  role: heroRoleSchema,
  might: z.number().int().min(1).max(5),
  stealth: z.number().int().min(1).max(5),
  magic: z.number().int().min(1).max(5),
  wits: z.number().int().min(1).max(5),
  ability: z.string().min(1).max(120),
  portrait: assetIdSchema,
  /** Optional: only the Loremaster is voiced in 1.0 (ruling 28, Q-C5-07, DEC-099, DEC-349). */
  voice: assetIdSchema.optional(),
});

/** The heroes of a pack: ids are unique and so are roles (DEC-100). */
export const heroesSchema = z
  .array(heroSchema)
  .min(1)
  .superRefine((heroes, ctx) => {
    const ids = heroes.map((h) => h.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each hero id is unique." });
    }
    const roles = heroes.map((h) => h.role);
    if (new Set(roles).size !== roles.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each hero role is unique (DEC-100)." });
    }
  });

/**
 * A seal's boon (DEC-303, Q-C3-17): the glyph its break reveals and what it gives. Rows pair with a
 * story's seals by place, the first boon going to the first seal.
 */
export const sealBoonSchema = z.strictObject({
  glyph: idSchema,
  text: z.string().min(1).max(120),
  /** Moves added on the next day, once (DEC-1002). */
  move: z.number().int().min(0).max(9),
  status: z.enum(["placeholder", "draft", "final"]),
});

export const sealBoonsSchema = z.array(sealBoonSchema).max(8);

export type Hero = z.infer<typeof heroSchema>;
export type SealBoon = z.infer<typeof sealBoonSchema>;
