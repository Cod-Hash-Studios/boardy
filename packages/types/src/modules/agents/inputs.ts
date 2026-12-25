import { z } from "zod";
import { TARGET_KINDS } from "../access/enums";
import { AGENT_CAPABILITIES, AGENT_LINK_KINDS_MADE } from "./enums";
import { AGENT_LINK_LIMITS } from "./limits";

const agentLinkNameSchema = z
  .string()
  .trim()
  .min(AGENT_LINK_LIMITS.nameMin)
  .max(AGENT_LINK_LIMITS.name);

/** A project or a board the link is opened on (AGT-10): its person's access, narrowed to these. */
const agentLinkScopeTargetSchema = z.object({ kind: z.enum(TARGET_KINDS), id: z.uuid() });

/** Among the person's own projects and boards, never wider than their access (AGT-10). */
const agentLinkScopeSchema = z.array(agentLinkScopeTargetSchema).max(AGENT_LINK_LIMITS.scope);

/**
 * The link opened on everything its person reaches in the organization, what is made later
 * included: their account, with no project to tick. Its `scope` is then left empty.
 */
const agentLinkWholeSchema = z.boolean().optional();

/** A link is whole or on something: never on nothing. */
const onSomething = (input: { whole?: boolean | undefined; scope: readonly unknown[] }) =>
  input.whole === true || input.scope.length > 0;
const NOTHING_OPENED = {
  message: "Open the link on the whole account, or on a project or a board",
};

const agentLinkCapabilitiesSchema = z
  .array(z.enum(AGENT_CAPABILITIES))
  .max(AGENT_CAPABILITIES.length);

export const createAgentLinkSchema = z
  .object({
    kind: z.enum(AGENT_LINK_KINDS_MADE),
    name: agentLinkNameSchema,
    scope: agentLinkScopeSchema,
    whole: agentLinkWholeSchema,
    /** Every capability but `invite` when absent (AGT-05); made with them, in the one request. */
    capabilities: agentLinkCapabilitiesSchema.optional(),
  })
  .refine(onSomething, NOTHING_OPENED);
export type CreateAgentLinkInput = z.infer<typeof createAgentLinkSchema>;

/** The client that asks, and where it is sent back, as it put them in the consent page's address. */
export const connectorClientQuerySchema = z.object({
  clientId: z.string().min(1).max(AGENT_LINK_LIMITS.clientId),
  redirectUri: z.string().min(1).max(AGENT_LINK_LIMITS.redirectUri),
});
export type ConnectorClientQuery = z.infer<typeof connectorClientQuerySchema>;

/**
 * A connector agreed to (AGT-03): the client that asked, as its registration signed it, where it
 * is sent back, its PKCE challenge and its state, and the link the person makes for it.
 */
export const grantConnectorSchema = z
  .object({
    clientId: z.string().min(1).max(AGENT_LINK_LIMITS.clientId),
    redirectUri: z.string().min(1).max(AGENT_LINK_LIMITS.redirectUri),
    /** PKCE's S256 challenge: the 43 characters of a SHA-256 in base64url. */
    codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    /** The client's own, handed back as it came. */
    state: z.string().max(AGENT_LINK_LIMITS.state).optional(),
    name: agentLinkNameSchema,
    scope: agentLinkScopeSchema,
    whole: agentLinkWholeSchema,
    capabilities: agentLinkCapabilitiesSchema.optional(),
  })
  .refine(onSomething, NOTHING_OPENED);
export type GrantConnectorInput = z.infer<typeof grantConnectorSchema>;

export const updateAgentLinkSchema = z
  .object({
    name: agentLinkNameSchema.optional(),
    capabilities: agentLinkCapabilitiesSchema.optional(),
    scope: agentLinkScopeSchema.optional(),
    /** `true` opens it on the whole account, its scope emptied; `false` needs a `scope` with it. */
    whole: agentLinkWholeSchema,
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.capabilities !== undefined ||
      input.scope !== undefined ||
      input.whole !== undefined,
    { message: "Change the name, the capabilities or the scope" },
  )
  .refine(
    (input) =>
      input.whole === true ||
      (input.whole === undefined && input.scope === undefined) ||
      (input.scope?.length ?? 0) > 0,
    NOTHING_OPENED,
  );
export type UpdateAgentLinkInput = z.infer<typeof updateAgentLinkSchema>;
