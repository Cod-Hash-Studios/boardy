import { beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { eq } from "drizzle-orm";
import { env } from "../../src/config/env";
import { agentGrants, agentLinks } from "../../src/db/schema";
import { MCP_PATH, OAUTH_PATHS } from "../../src/mcp/oauth";
import { issueConnectorClient } from "../../src/modules/agents";
import { expectFail } from "../helpers/assertions";
import { clearTestUser, signInMember } from "../helpers/auth-mock";
import { db, resetDb } from "../helpers/db";
import { GET, POST, withAuth, withKey } from "../helpers/request";
import { maquettesOf, startScreensStore } from "../helpers/screens";
import { createTestApp } from "../helpers/test-app";

/**
 * The connector's sign-in for a client that holds no secret (AGT-03): the Model Context
 * Protocol's own client, the SDK's, discovers, registers, is sent to the page that asks its
 * person, and exchanges its code, the browser played by the test.
 */
const app = createTestApp();
const ORIGIN = env.authOrigin;
const BACK = "http://localhost:8090/callback";

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

/** What a client keeps of its sign-in, in memory. */
class Remembered implements OAuthClientProvider {
  asked: URL | null = null;
  held: OAuthTokens | undefined;
  #client: OAuthClientInformationMixed | undefined;
  #verifier = "";
  readonly redirectUrl = BACK;
  readonly clientMetadata: OAuthClientMetadata = {
    client_name: "Claude",
    redirect_uris: [BACK],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
  clientInformation = () => this.#client;
  saveClientInformation = (client: OAuthClientInformationMixed) => {
    this.#client = client;
  };
  tokens = () => this.held;
  saveTokens = (tokens: OAuthTokens) => {
    this.held = tokens;
  };
  redirectToAuthorization = (url: URL) => {
    this.asked = url;
  };
  saveCodeVerifier = (verifier: string) => {
    this.#verifier = verifier;
  };
  codeVerifier = () => this.#verifier;
}

const transported = (provider: OAuthClientProvider) =>
  new StreamableHTTPClientTransport(new URL(`${ORIGIN}${MCP_PATH}`), {
    authProvider: provider,
    fetch: async (url, init) => app.request(url, init),
  });

/** Camille, owner, on Maquettes app. */
async function camille() {
  const { user, org } = await signInMember("owner", { person: { name: "Camille" } });
  return { user, org, ...(await maquettesOf(org.id)) };
}

/** A client as it registers itself, and the challenge of a verifier it keeps. */
function registered(redirectUris = [BACK]) {
  const verifier = "v".repeat(64);
  return {
    clientId: issueConnectorClient({ name: "Claude", redirectUris }) ?? "",
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}

const exchange = (fields: Record<string, string>) =>
  app.request(`${ORIGIN}${OAUTH_PATHS.token}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", ...fields }).toString(),
  });

describe("the connector's sign-in (AGT-03)", () => {
  it("the SDK's client, holding no secret, discovers, registers, is agreed to by its person and exchanges its code for the link's token", async () => {
    const { org, projectId, boardId } = await camille();
    const provider = new Remembered();
    // No token: told where to sign in, the client registers and asks for its person's browser.
    await expect(
      new Client({ name: "claude", version: "1" }).connect(transported(provider)),
    ).rejects.toThrow(UnauthorizedError);
    const asked = provider.asked;
    expect(`${asked?.origin}${asked?.pathname}`).toBe(`${ORIGIN}${OAUTH_PATHS.authorize}`);
    expect(asked?.searchParams.get("code_challenge_method")).toBe("S256");
    // The page it lands on posts the person's agreement: the link, and the way back with its code.
    const agreed = await POST<{ data: { redirectTo: string } }>(
      app,
      "/api/v1/agent-links/grants",
      {
        clientId: asked?.searchParams.get("client_id"),
        redirectUri: asked?.searchParams.get("redirect_uri"),
        codeChallenge: asked?.searchParams.get("code_challenge"),
        state: asked?.searchParams.get("state") ?? undefined,
        name: "Claude · web",
        scope: [{ kind: "project", id: projectId }],
      },
      withKey(),
    );
    expect(agreed.status).toBe(201);
    const back = new URL(agreed.json.data.redirectTo);
    expect(`${back.origin}${back.pathname}`).toBe(BACK);
    expect(back.searchParams.get("state")).toBe(asked?.searchParams.get("state") ?? null);
    const [link] = await db.select().from(agentLinks).where(eq(agentLinks.organizationId, org.id));
    expect(link).toMatchObject({ kind: "connector", name: "Claude · web", revokedAt: null });
    // The client exchanges its code, then speaks to the connector as its link.
    await transported(provider).finishAuth(back.searchParams.get("code") ?? "");
    expect(provider.held?.token_type.toLowerCase()).toBe("bearer");
    const client = new Client({ name: "claude", version: "1" });
    await client.connect(transported(provider));
    const outline = (await client.callTool({ name: "outline", arguments: {} })) as {
      content: { text: string }[];
    };
    expect(outline.content[0]?.text).toContain(`Board "Maquettes app" (board: ${boardId})`);
    await client.close();
    // Exchanged once: the code is gone, and neither it nor the token was ever kept.
    expect(await db.select().from(agentGrants)).toEqual([]);
    expect(link?.secretHash).toBe(
      createHash("sha256")
        .update(provider.held?.access_token ?? "")
        .digest("hex"),
    );
  });

  it("AGT-10: agreed to in one press, on the whole account, the link is whole and its agent reads the person's boards", async () => {
    const { org, boardId } = await camille();
    const provider = new Remembered();
    await expect(
      new Client({ name: "claude", version: "1" }).connect(transported(provider)),
    ).rejects.toThrow(UnauthorizedError);
    const asked = provider.asked;
    // What the consent page sends when its person presses « Autoriser » with nothing customized.
    const agreed = await POST<{ data: { redirectTo: string } }>(
      app,
      "/api/v1/agent-links/grants",
      {
        clientId: asked?.searchParams.get("client_id"),
        redirectUri: asked?.searchParams.get("redirect_uri"),
        codeChallenge: asked?.searchParams.get("code_challenge"),
        state: asked?.searchParams.get("state") ?? undefined,
        name: "Claude Code · connecteur",
        whole: true,
        scope: [],
      },
      withKey(),
    );
    expect(agreed.status).toBe(201);
    const [link] = await db.select().from(agentLinks).where(eq(agentLinks.organizationId, org.id));
    expect(link).toMatchObject({ kind: "connector", whole: true });
    await transported(provider).finishAuth(
      new URL(agreed.json.data.redirectTo).searchParams.get("code") ?? "",
    );
    const client = new Client({ name: "claude", version: "1" });
    await client.connect(transported(provider));
    const outline = (await client.callTool({ name: "outline", arguments: {} })) as {
      content: { text: string }[];
    };
    expect(outline.content[0]?.text).toContain(`(board: ${boardId})`);
    await client.close();
  });

  it("tells a client where to sign in, and how: the challenge, the resource's document and the server's", async () => {
    const refused = await app.request(`${ORIGIN}${MCP_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(refused.status).toBe(401);
    const document = `${ORIGIN}${OAUTH_PATHS.resource}${MCP_PATH}`;
    expect(refused.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${document}"`);
    const resource = await GET<Record<string, unknown>>(app, `${OAUTH_PATHS.resource}${MCP_PATH}`);
    expect(resource.json).toMatchObject({
      resource: `${ORIGIN}${MCP_PATH}`,
      authorization_servers: [ORIGIN],
    });
    expect((await GET(app, OAUTH_PATHS.resource)).json).toEqual(resource.json);
    expect((await GET(app, OAUTH_PATHS.server)).json).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}${OAUTH_PATHS.authorize}`,
      token_endpoint: `${ORIGIN}${OAUTH_PATHS.token}`,
      registration_endpoint: `${ORIGIN}${OAUTH_PATHS.register}`,
      code_challenge_methods_supported: ["S256"],
    });
  });

  it("registers a client sent back by https or to the machine itself, and no other", async () => {
    const register = (redirect_uris: unknown) =>
      POST<Record<string, unknown>>(app, OAUTH_PATHS.register, {
        client_name: "Claude",
        redirect_uris,
      });
    const made = await register(["https://claude.ai/api/mcp/auth_callback", BACK]);
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ client_name: "Claude", token_endpoint_auth_method: "none" });
    for (const refused of [
      ["http://attacker.example/callback"],
      ["javascript:alert(1)"],
      ["https://claude.ai/callback#fragment"],
      [],
      "https://claude.ai/callback",
    ]) {
      const answer = await register(refused);
      expect(answer.status).toBe(400);
      expect(answer.json).toMatchObject({ error: "invalid_redirect_uri" });
    }
  });

  it("agrees to no client it did not register, nor to one sent back elsewhere: nothing is made", async () => {
    const { org, projectId } = await camille();
    const { clientId, challenge } = registered();
    const agree = (over: Record<string, unknown>) =>
      POST(
        app,
        "/api/v1/agent-links/grants",
        {
          clientId,
          redirectUri: BACK,
          codeChallenge: challenge,
          name: "Claude",
          scope: [{ kind: "project", id: projectId }],
          ...over,
        },
        withKey(),
      );
    const client = (asked: Record<string, string>) =>
      GET(app, `/api/v1/connector-client?${new URLSearchParams(asked)}`, withAuth());
    // Its payload rewritten under the same MAC, a MAC of another key, an address it never registered.
    const [payload = "", mac = ""] = clientId.split(".");
    const forged = `${Buffer.from(JSON.stringify({ name: "Claude", redirectUris: ["https://evil.example/cb"] })).toString("base64url")}.${mac}`;
    for (const over of [
      { clientId: forged, redirectUri: "https://evil.example/cb" },
      { clientId: `${payload}.${"A".repeat(mac.length)}` },
      { redirectUri: "https://evil.example/cb" },
    ]) {
      const answer = await agree(over);
      expect(answer.status).toBe(400);
      expectFail(answer.json, "CONNECTOR_CLIENT_INVALID");
      // Nor does the page that asks the person learn a name to show.
      const shown = await client({ clientId, redirectUri: BACK, ...over });
      expect(shown.status).toBe(400);
      expectFail(shown.json, "CONNECTOR_CLIENT_INVALID");
    }
    const known = await client({ clientId, redirectUri: BACK });
    expect(known.status).toBe(200);
    expect(known.json).toEqual({ data: { name: "Claude" } });
    expect(await db.select().from(agentLinks).where(eq(agentLinks.organizationId, org.id))).toEqual(
      [],
    );
  });

  it("exchanges a code once, for the client that asked, where it said, holding its verifier, in time; a refusal withdraws the link", async () => {
    const { projectId } = await camille();
    const { clientId, verifier, challenge } = registered();
    const agreed = async () => {
      const answer = await POST<{ data: { redirectTo: string } }>(
        app,
        "/api/v1/agent-links/grants",
        {
          clientId,
          redirectUri: BACK,
          codeChallenge: challenge,
          name: "Claude",
          scope: [{ kind: "project", id: projectId }],
        },
        withKey(),
      );
      return new URL(answer.json.data.redirectTo).searchParams.get("code") ?? "";
    };
    const good = (code: string) => ({
      code,
      client_id: clientId,
      redirect_uri: BACK,
      code_verifier: verifier,
    });
    const live = async () =>
      (await db.select().from(agentLinks)).filter((link) => link.revokedAt === null).length;
    // Each refusal takes the code with it and withdraws the link nobody holds the token of.
    const other = registered(["https://other.example/cb"]).clientId;
    for (const wrong of [
      { code_verifier: "w".repeat(64) },
      { client_id: other },
      { redirect_uri: "http://localhost:9999/callback" },
    ]) {
      const code = await agreed();
      const refused = await exchange({ ...good(code), ...wrong });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toEqual({ error: "invalid_grant" });
      expect(await live()).toBe(0);
      expect((await exchange(good(code))).status).toBe(400);
    }
    // Past its minutes, it opens nothing.
    const late = await agreed();
    await db.update(agentGrants).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await exchange(good(late))).status).toBe(400);
    // In time and whole: the token, once.
    const code = await agreed();
    const first = await exchange(good(code));
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    const token = (await first.json()) as { access_token: string; token_type: string };
    expect(token.access_token).toMatch(/^cb_[A-Za-z0-9_-]{43}$/);
    // The server's alone to compute: whoever saw the code, in a history or a log, derives no token
    // from it without the exchange and its verifier.
    const guessed = createHash("sha256").update(`boardy connector token\n${code}`).digest();
    expect(token.access_token).not.toBe(`cb_${guessed.toString("base64url")}`);
    expect((await exchange(good(code))).status).toBe(400);
    expect(await live()).toBe(1);
    // Any other grant type is none of ours, and an unknown code is no code.
    expect(
      await (await exchange({ ...good("nothing"), grant_type: "refresh_token" })).json(),
    ).toEqual({ error: "unsupported_grant_type" });
    expect((await exchange(good("nothing"))).status).toBe(400);
  });
});
