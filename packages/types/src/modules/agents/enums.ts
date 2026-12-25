/**
 * What a link may do beyond reading, each opening the routes whose entry names it. Declared below every module: `RouteEntry.agent` reads it.
 */
export const AGENT_CAPABILITIES = [
  "write_screens",
  "arrange",
  "manage",
  "comment",
  "delete",
  "invite",
] as const;
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];

/** A new link holds every capability but `invite` (AGT-05). */
export const NEW_LINK_CAPABILITIES = [
  "write_screens",
  "arrange",
  "manage",
  "comment",
  "delete",
] as const satisfies readonly AgentCapability[];

/** How an agent is linked: a synced folder on the machine, or a connector (AGT-02, AGT-03). */
export const AGENT_LINK_KINDS = ["folder", "connector"] as const;
export type AgentLinkKind = (typeof AGENT_LINK_KINDS)[number];

/** The kinds a link is made of: a synced folder, or the connector's tools (AGT-02, AGT-03). */
export const AGENT_LINK_KINDS_MADE = [
  "folder",
  "connector",
] as const satisfies readonly AgentLinkKind[];

/**
 * What an operation's entry says of an agent: the capability that opens it, `read` for any link
 * within its scope, `never` for none. An entry without the field refuses a bearer.
 */
export type AgentField = AgentCapability | "read" | "never";
