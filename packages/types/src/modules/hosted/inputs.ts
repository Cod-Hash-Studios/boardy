import { z } from "zod";
import { localRunSchema } from "../agents/local";
import { HOSTED_WAYS } from "./enums";
import { HOSTED_LIMITS } from "./limits";

export const beginHostedSignInSchema = z.strictObject({ way: z.enum(HOSTED_WAYS) });

/** Passed on once and kept nowhere: neither a row, a log, an error nor an answer ever holds it. */
export const hostedCodeSchema = z.strictObject({
  code: z.string().trim().min(1).max(HOSTED_LIMITS.code).regex(/^\S+$/),
});

/** What a page asks of the machine's agent, but for the tools only a machine has. */
export const hostedRunInputSchema = localRunSchema.omit({ agent: true, tools: true });
export type HostedRunInput = z.infer<typeof hostedRunInputSchema>;
