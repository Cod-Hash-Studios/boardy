import type { Context } from "hono";
import { Hono } from "hono";
import { addressBudgetKey, clientAddressOf } from "../common/client-ip";
import { rateLimited } from "../common/errors";
import { env } from "../config/env";
import { issueConnectorClient, redeemConnector } from "../modules/agents";
import { consumeThrottle } from "../modules/rate-limit";
import type { HonoEnv } from "../types";

/**
 * The connector's sign-in for a client that sends no secret of its own, Claude on the web and the
 * phone (AGT-03, `docs/features/agents/agent-links.md`, "The connector"): OAuth 2.1 as the Model
 * Context Protocol asks it of a server. A client reads where to sign in (RFC 9728, RFC 8414),
 * registers itself (RFC 7591), sends its person to the page that asks them, then exchanges the
 * code it is sent back with for the link's token (RFC 6749 §4.1.3, PKCE's S256).
 *
 * Served under the app's own address, which the web origin carries: the two documents at its
 * root, where a client looks for them, the two endpoints under `/api`.
 */
export const MCP_PATH = "/api/mcp";

export const OAUTH_PATHS = {
  resource: "/.well-known/oauth-protected-resource",
  server: "/.well-known/oauth-authorization-server",
  register: "/api/oauth/register",
  token: "/api/oauth/token",
  /** The web app's page that asks the person, which the API names and never serves. */
  authorize: "/oauth/authorize",
} as const;

/** The app's public origin: the connector's, its documents' and its endpoints' alike. */
const origin = () => env.authOrigin;

/** What a 401 of the connector answers: where a client learns how to sign in (RFC 9728 §5.1). */
export const connectorChallenge = () =>
  `Bearer resource_metadata="${origin()}${OAUTH_PATHS.resource}${MCP_PATH}"`;

/**
 * By address, wide: a hosted agent's servers register and exchange for many people from a few
 * addresses, a registration stores nothing, and an exchange is judged on its code and verifier.
 */
const REGISTRATIONS = { policy: "connector-registrations", limit: 600, windowSeconds: 3600 };
const EXCHANGES = { policy: "connector-exchanges", limit: 1200, windowSeconds: 3600 };

async function spend(c: Context<HonoEnv>, rule: typeof REGISTRATIONS): Promise<void> {
  const address = addressBudgetKey(clientAddressOf(c.req.raw.headers));
  const budget = await consumeThrottle(`${rule.policy}:${address}`, rule);
  if (!budget.allowed) throw rateLimited("Too many requests", budget.throttled);
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The exchange's fields, sent as a form (RFC 6749) or as JSON. */
async function fields(c: Context<HonoEnv>): Promise<Record<string, unknown>> {
  const type = c.req.header("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const body: unknown = await c.req.json();
      return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    }
    return Object.fromEntries(new URLSearchParams(await c.req.text()));
  } catch {
    return {};
  }
}

export function oauthRoutes() {
  const routes = new Hono<HonoEnv>();
  const resource = (c: Context<HonoEnv>) =>
    c.json({
      resource: `${origin()}${MCP_PATH}`,
      authorization_servers: [origin()],
      bearer_methods_supported: ["header"],
      resource_name: "Boardy",
    });
  // The path-aware address RFC 9728 derives from the connector's, and the root a client may probe.
  routes.get(OAUTH_PATHS.resource, resource);
  routes.get(`${OAUTH_PATHS.resource}${MCP_PATH}`, resource);
  routes.get(OAUTH_PATHS.server, (c) =>
    c.json({
      issuer: origin(),
      authorization_endpoint: `${origin()}${OAUTH_PATHS.authorize}`,
      token_endpoint: `${origin()}${OAUTH_PATHS.token}`,
      registration_endpoint: `${origin()}${OAUTH_PATHS.register}`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    }),
  );
  routes.post(OAUTH_PATHS.register, async (c) => {
    await spend(c, REGISTRATIONS);
    const body = await fields(c);
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(text) : [];
    const name = text(body.client_name).trim().slice(0, 100) || "MCP client";
    const clientId = issueConnectorClient({ name, redirectUris: uris });
    if (!clientId) {
      return c.json(
        {
          error: "invalid_redirect_uri",
          error_description:
            "Register one to five redirect addresses, each https, or http on localhost.",
        },
        400,
      );
    }
    return c.json(
      {
        client_id: clientId,
        client_name: name,
        redirect_uris: uris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
      },
      201,
    );
  });
  routes.post(OAUTH_PATHS.token, async (c) => {
    await spend(c, EXCHANGES);
    const body = await fields(c);
    if (text(body.grant_type) !== "authorization_code") {
      return c.json({ error: "unsupported_grant_type" }, 400);
    }
    const token = await redeemConnector({
      code: text(body.code),
      clientId: text(body.client_id),
      redirectUri: text(body.redirect_uri),
      codeVerifier: text(body.code_verifier),
    });
    if (!token) return c.json({ error: "invalid_grant" }, 400);
    // The link's own token: it holds until its person withdraws the link, so it names no expiry.
    return c.json({ access_token: token, token_type: "Bearer", scope: "mcp" });
  });
  return routes;
}
