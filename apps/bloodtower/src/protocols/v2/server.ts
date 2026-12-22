import { z } from "zod";
import { loggedPayloadSchema } from "../hostLog.ts";
import { message, roleSchema, tokenSchema } from "./common.ts";
import { refuseBoardContent } from "./refuse.ts";
import { boardViewMessageSchema, deviceViewMessageSchema } from "./views.ts";

const issue = (ctx: z.RefinementCtx, messageText: string) => {
  ctx.addIssue({ code: "custom", message: messageText });
};

/** `storyboard`, or `ipad:<hero>` for a hero this device holds. */
export const channelSchema = z
  .string()
  .refine((value) => value === "storyboard" || /^ipad:[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value), {
    message: "A channel is storyboard or ipad:<hero>.",
  });

export const welcomePayloadSchema = z
  .strictObject({
    clientId: z.string().min(1).max(64),
    role: roleSchema,
    token: tokenSchema,
    channels: z.array(channelSchema).max(16),
    versions: z.strictObject({
      protocol: z.literal(2),
      server: z.string().min(1).max(32),
      node: z.string().min(1).max(32),
    }),
  })
  .superRefine((value, ctx) => {
    if (new Set(value.channels).size !== value.channels.length) {
      issue(ctx, "A channel is listed twice.");
    }
    if (value.role === "storyboard") {
      if (value.channels.length !== 1 || value.channels[0] !== "storyboard") {
        issue(ctx, "A story board socket subscribes only to the storyboard channel.");
      }
      return;
    }
    if (value.channels.includes("storyboard")) {
      issue(ctx, "A device socket does not subscribe to the storyboard channel.");
    }
  });

export const errorCodeSchema = z.enum([
  "invalid-json",
  "invalid-envelope",
  "unknown-type",
  "invalid-payload",
  "invalid-state",
  "private-on-storyboard",
  "storyboard-control",
  /** A tower command the pressing iPad asked for did not take (C2/05, MEC-039 .11). */
  "tower-command-failed",
  /** The last night is over and the next one did not start (#1195). It says nothing about a token. */
  "night-start-failed",
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorPayloadSchema = z
  .strictObject({
    code: errorCodeSchema,
    message: z.string().min(1).max(300),
    actionable: z.string().min(1).max(300).optional(),
  })
  .superRefine((value, ctx) => refuseBoardContent(value, ctx));

export const welcomeMessageSchema = message("welcome", welcomePayloadSchema);
export const errorMessageSchema = message("error", errorPayloadSchema);

export const loggedMessageSchema = message("logged", loggedPayloadSchema);

/**
 * The host says it is still there (#1195). A page cannot tell a sleeping Mac or a lost Wi-Fi from a
 * quiet table: the socket stays open. After `BEAT_LOST_MS` with nothing heard the page takes the
 * host for lost and tries again.
 */
export const BEAT_MS = 4_000;
export const BEAT_LOST_MS = 13_000;
export const beatMessageSchema = message("beat", z.strictObject({}));

export const serverMessageSchema = z.discriminatedUnion("type", [
  welcomeMessageSchema,
  errorMessageSchema,
  loggedMessageSchema,
  beatMessageSchema,
  boardViewMessageSchema,
  deviceViewMessageSchema,
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export const SERVER_MESSAGE_TYPES: readonly string[] = serverMessageSchema.options.map(
  (option) => option.shape.type.value,
);
