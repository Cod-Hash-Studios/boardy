import { z } from "zod";
import {
  LOCAL_AGENT_IDS,
  LOCAL_RUN_FAULTS,
  type LocalRun,
  type LocalRunAnswer,
} from "../agents/local";

/** The agent hosted for a person: whether it is plugged, and the plan it says it has. */
export const hostedAgentSchema = z
  .object({ state: z.enum(["ready", "signed-out"]), plan: z.string().nullable() })
  .meta({ id: "HostedAgentDTO" });
export type HostedAgentDTO = z.infer<typeof hostedAgentSchema>;

/** The provider's own page, where the person signs in and is given a code. */
export const hostedSignInSchema = z
  .object({ address: z.url({ protocol: /^https$/ }) })
  .meta({ id: "HostedSignInDTO" });
export type HostedSignInDTO = z.infer<typeof hostedSignInSchema>;

const momentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("asked"), words: z.string() }),
  z.object({ kind: z.literal("did"), tool: z.string(), screens: z.array(z.string()) }),
  z.object({ kind: z.literal("used"), tool: z.string() }),
  z.object({ kind: z.literal("said"), text: z.string(), thought: z.literal(true).optional() }),
  z.object({
    kind: z.literal("wondered"),
    understood: z.string(),
    questions: z.array(z.object({ ask: z.string(), answers: z.array(z.string()) })),
  }),
  z.object({
    kind: z.literal("ended"),
    fault: z.enum([...LOCAL_RUN_FAULTS, "stopped"]).nullable(),
  }),
]);

/** The conversation of the desktop app's contract, as it crosses the network. */
export const hostedRunSchema = z
  .object({
    boardId: z.uuid(),
    agent: z.enum(LOCAL_AGENT_IDS),
    running: z.boolean(),
    waiting: z.literal(true).optional(),
    startedAt: z.iso.datetime(),
    moments: z.array(momentSchema),
  })
  .meta({ id: "HostedRunDTO" }) satisfies z.ZodType<LocalRun>;

/** Whether a run began, and why it did not. */
export const hostedRunAnswerSchema = z
  .discriminatedUnion("ok", [
    z.object({ ok: z.literal(true) }),
    z.object({ ok: z.literal(false), fault: z.enum(LOCAL_RUN_FAULTS) }),
  ])
  .meta({ id: "HostedRunAnswerDTO" }) satisfies z.ZodType<LocalRunAnswer>;

/** A board's run: whole at each change, `null` when there is none, then the stream ends with it. */
export const hostedRunEventSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("run"), run: hostedRunSchema.nullable() }),
    z.object({ type: z.literal("heartbeat") }),
  ])
  .meta({ id: "HostedRunEventDTO" });
export type HostedRunEvent = z.infer<typeof hostedRunEventSchema>;
