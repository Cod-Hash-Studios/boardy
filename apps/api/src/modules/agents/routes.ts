import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import { grantConnector, readConnector } from "./grants";
import { createAgentLink, listAgentLinks, revokeAgentLink, updateAgentLink } from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("agents");

mount("GET /api/v1/agent-links", {
  summary: "The linked agents",
  description:
    "The caller's own live links; to an owner or an admin, every live one of the organization. How each is linked, when it last acted, what it may do and what it is opened on; never its secret.",
  errors: ["NO_ACTIVE_ORGANIZATION"],
  handler: ({ caller }) => listAgentLinks(caller),
});

mount("POST /api/v1/agent-links", {
  summary: "Link an agent",
  description:
    "A synced folder's link, opened on projects and boards among the caller's own, never wider than their access; one they may not reach answers 404. It holds every capability but `invite`. Its secret, `cb_` and 43 characters, is answered here once: a replay answers it `null`. Refused past 20 live links of the person, and while impersonating.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "TARGET_NOT_FOUND",
    "AGENT_LINK_LIMIT_REACHED",
  ],
  handler: async ({ caller, input: { json } }) => {
    const data = await createAgentLink(caller, json);
    return { data, location: pathOf("/api/v1/agent-links/{id}", { id: data.id }) };
  },
});

mount("PATCH /api/v1/agent-links/{id}", {
  summary: "Change a linked agent",
  description:
    "Its name, its capabilities or its scope, by its person alone, against the revision read; held at the agent's next call. Its use leaves the revision. Refused while impersonating.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "TARGET_NOT_FOUND",
    "AGENT_LINK_NOT_FOUND",
  ],
  handler: ({ caller, input: { param, json }, revision }) =>
    updateAgentLink(caller, param.id, revision, json),
});

mount("DELETE /api/v1/agent-links/{id}", {
  summary: "Withdraw a linked agent",
  description:
    "By its person, an owner or an admin: its next call answers 401 `AGENT_LINK_REVOKED`, at once.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "AGENT_LINK_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => revokeAgentLink(caller, param.id),
});

mount("GET /api/v1/connector-client", {
  summary: "The connector's client that asks",
  description:
    "Read by the page a connector's client sends its person to, before it shows a name or leaves for an address: the name the client registered, once `clientId` is one signed here and `redirectUri` one of its addresses. Any other answers 400 `CONNECTOR_CLIENT_INVALID`. The name is whatever the client wrote: the address it is sent back to is what tells it.",
  errors: ["VALIDATION_ERROR", "CONNECTOR_CLIENT_INVALID"],
  handler: ({ input: { query } }) => readConnector(query),
});

mount("POST /api/v1/agent-links/grants", {
  summary: "Agree to a connector",
  description:
    "What the page a connector's client sends its person to posts once they agree (OAuth 2.1, authorization code with PKCE). `clientId` is the one the client was given when it registered, `redirectUri` one of the addresses it registered, `codeChallenge` its S256 challenge. A link of kind `connector` is made in the caller's name, as `POST /api/v1/agent-links` makes one, opened on `scope` with `capabilities`. `redirectTo` is where the browser goes next: the client's address with its one-time code, exchanged within five minutes for the link's token, and its `state`. A client id not signed here, or an address the client did not register, answers 400 `CONNECTOR_CLIENT_INVALID`, nothing made.",
  errors: [
    "VALIDATION_ERROR",
    "CONNECTOR_CLIENT_INVALID",
    "TARGET_NOT_FOUND",
    "AGENT_LINK_LIMIT_REACHED",
    "FORBIDDEN",
  ],
  handler: async ({ caller, input: { json } }) => {
    const { data, linkId } = await grantConnector(caller, json);
    return { data, location: pathOf("/api/v1/agent-links/{id}", { id: linkId }) };
  },
});

export { router as agentsRoutes };
