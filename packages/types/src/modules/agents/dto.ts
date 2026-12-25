import { z } from "zod";
import { shownOnce } from "../../route-entries";
import { TARGET_KINDS } from "../access/enums";
import { AGENT_CAPABILITIES, AGENT_LINK_KINDS } from "./enums";

/** A project or a board the link is opened on (AGT-10), named as it is now (AGT-04). */
export const agentLinkScopeEntrySchema = z
  .object({
    kind: z.enum(TARGET_KINDS),
    id: z.uuid(),
    name: z.string(),
    /** The board's project; a project's own id. */
    projectId: z.uuid(),
  })
  .meta({ id: "AgentLinkScopeEntryDTO" });

/** A linked agent as its person, or an `owner` or `admin`, reads it (AGT-04). Never its secret. */
export const agentLinkSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(AGENT_LINK_KINDS),
    name: z.string(),
    capabilities: z.array(z.enum(AGENT_CAPABILITIES)),
    scope: z.array(agentLinkScopeEntrySchema),
    /** Opened on everything its person reaches, what is made later included: `scope` is then empty. */
    whole: z.boolean(),
    /** The person it acts for: its access is theirs, narrowed by the scope. */
    person: z.object({ id: z.uuid(), name: z.string() }),
    /** The caller's own link, which they may change. */
    isOwn: z.boolean(),
    /** Written at most once a minute; `null` until its first call. */
    lastUsedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    revision: z.int().positive(),
  })
  .meta({ id: "AgentLinkDTO" });
export type AgentLinkDTO = z.infer<typeof agentLinkSchema>;

/** A link made: its secret, `cb_` and 43 characters, answered here once and never again (AGT-03). */
export const createdAgentLinkSchema = agentLinkSchema
  .extend({ secret: shownOnce(z.string()) })
  .meta({ id: "CreatedAgentLinkDTO" });
export type CreatedAgentLinkDTO = z.infer<typeof createdAgentLinkSchema>;

/** A connector's client registered here, by the name it gave itself (AGT-03). */
export const connectorClientNameSchema = z
  .object({ name: z.string() })
  .meta({ id: "ConnectorClientDTO" });
export type ConnectorClientDTO = z.infer<typeof connectorClientNameSchema>;

/**
 * A connector agreed to: where the person's browser goes next, the client's own address with its
 * one-time code and its state. Answered once: the code is the key to the link's token.
 */
export const connectorGrantSchema = z
  .object({ redirectTo: shownOnce(z.string()) })
  .meta({ id: "ConnectorGrantDTO" });
export type ConnectorGrantDTO = z.infer<typeof connectorGrantSchema>;
