import { createHash, randomBytes } from "node:crypto";
import {
  type ConnectorClient,
  connectorClientSchema,
  isConnectorRedirect,
  readConnectorClient,
} from "@app/types/modules/agents/connector";
import type { ConnectorClientDTO, ConnectorGrantDTO } from "@app/types/modules/agents/dto";
import type { ConnectorClientQuery, GrantConnectorInput } from "@app/types/modules/agents/inputs";
import { AGENT_LINK_LIMITS } from "@app/types/modules/agents/limits";
import { sameInConstantTime } from "@app/utils/secrets";
import { MINUTE } from "@app/utils/time";
import { AppError } from "../../common/errors";
import { mac, signingSecret, signingSecrets } from "../../common/signatures";
import { withTransaction } from "../../db/tenant";
import type { Caller } from "../auth";
import { grantOfCode, insertGrant, linkBySecretHash, revokeLink, takeGrant } from "./queries";
import { createAgentLink, hashOf } from "./service";

/**
 * A connector that signs in by OAuth 2.1 (AGT-03, `docs/features/agents/agent-links.md`, "The
 * connector"): a client registers itself, its person agrees on a page of ours, and the client
 * exchanges the code it is sent back with for its link's token.
 *
 * Nothing secret is kept. A client is its client id, which carries what it registered under our
 * MAC. A code is kept as its SHA-256. The link's token is our MAC of the code: the server alone
 * computes it, once the exchange is judged, so a code read in a browser's history or a log names
 * no token by itself, and a database read gives neither.
 */

const sha256 = (text: string) => createHash("sha256").update(text).digest();

/**
 * The link's token, `cb_` and 43 characters as every link's: the MAC of its one-time code under a
 * secret of ours. Never a hash of the code alone, which whoever saw the code could compute without
 * its PKCE verifier.
 */
const tokenOf = (code: string, secret: string) =>
  `cb_${mac(secret, `boardy connector token\n${code}`).toString("base64url")}`;

const signed = (payload: string, secret: string) =>
  mac(secret, `boardy connector client\n${payload}`).toString("base64url");

/** RFC 7591: a client's registration, answered as the client id that carries it; `null` when refused. */
export function issueConnectorClient(client: ConnectorClient): string | null {
  const parsed = connectorClientSchema.safeParse(client);
  if (!parsed.success || !parsed.data.redirectUris.every(isConnectorRedirect)) return null;
  const payload = Buffer.from(JSON.stringify(parsed.data)).toString("base64url");
  const clientId = `${payload}.${signed(payload, signingSecret())}`;
  return clientId.length > AGENT_LINK_LIMITS.clientId ? null : clientId;
}

/** The client a client id carries, once its MAC is one of ours; `null` for any other. */
function connectorClientOf(clientId: string): ConnectorClient | null {
  const [payload = "", given = ""] = clientId.split(".");
  const ours = signingSecrets().some((secret) =>
    sameInConstantTime(Buffer.from(signed(payload, secret)), Buffer.from(given)),
  );
  return ours ? readConnectorClient(clientId) : null;
}

const refused = () =>
  new AppError(
    "This connector's client is not one registered here, or asks to be sent back elsewhere",
    "CONNECTOR_CLIENT_INVALID",
  );

/** The client that asks, once it is one registered here, to be sent back where it registered. */
function askedBy({ clientId, redirectUri }: ConnectorClientQuery): ConnectorClient {
  const client = connectorClientOf(clientId);
  if (!client?.redirectUris.includes(redirectUri)) throw refused();
  return client;
}

/** AGT-03: who asks, for the page to name before anything is agreed to or refused. */
export function readConnector(asked: ConnectorClientQuery): ConnectorClientDTO {
  return { name: askedBy(asked).name };
}

/**
 * The person agrees (AGT-03): the link is made as any link is, in their name and within their
 * access, its token derived from a code answered here once, in the address their browser goes to
 * next. The address is one the client registered, and no other.
 */
export async function grantConnector(
  caller: Caller,
  input: GrantConnectorInput,
): Promise<{ data: ConnectorGrantDTO; linkId: string }> {
  askedBy(input);
  const code = randomBytes(32).toString("base64url");
  const linkId = await withTransaction(async (tx) => {
    const link = await createAgentLink(
      caller,
      {
        kind: "connector",
        name: input.name,
        // The whole account, which the consent's one press asks for: left out, the link was made
        // on nothing and opened nothing, whatever its page had said.
        ...(input.whole === true ? { whole: true } : {}),
        scope: input.scope,
        ...(input.capabilities ? { capabilities: input.capabilities } : {}),
      },
      { secret: tokenOf(code, signingSecret()) },
    );
    await insertGrant(
      caller.grant,
      {
        codeHash: hashOf(code),
        agentLinkId: link.id,
        clientHash: hashOf(input.clientId),
        redirectUri: input.redirectUri,
        codeChallenge: input.codeChallenge,
        expiresAt: new Date(Date.now() + AGENT_LINK_LIMITS.grantMinutes * MINUTE),
      },
      tx,
    );
    return link.id;
  });
  const to = new URL(input.redirectUri);
  to.searchParams.set("code", code);
  if (input.state !== undefined) to.searchParams.set("state", input.state);
  return { data: { redirectTo: to.href }, linkId };
}

/**
 * The code exchanged for its link's token (RFC 6749 §4.1.3, PKCE's S256): by the client that
 * asked, sent back where it said, holding the verifier of its challenge, in time. The code is
 * taken whatever the exchange says, so it answers once; one refused leaves a link nobody holds
 * the token of, withdrawn here. `null` for every refusal: a client is told no more.
 */
export async function redeemConnector(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<string | null> {
  const codeHash = hashOf(input.code);
  const grant = await grantOfCode(codeHash);
  if (!grant) return null;
  return withTransaction(async (tx) => {
    const held = await takeGrant(grant, codeHash, tx);
    if (!held) return null;
    const challenge = sha256(input.codeVerifier).toString("base64url");
    const good =
      held.expiresAt.getTime() > Date.now() &&
      held.clientHash === hashOf(input.clientId) &&
      held.redirectUri === input.redirectUri &&
      sameInConstantTime(Buffer.from(challenge), Buffer.from(held.codeChallenge));
    if (!good) {
      await revokeLink(grant, held.agentLinkId, tx);
      return null;
    }
    // The secret that signed at the agreement, the current one but across a rotation: the one whose
    // token is this link's.
    for (const secret of signingSecrets()) {
      const token = tokenOf(input.code, secret);
      if ((await linkBySecretHash(hashOf(token), tx))?.id === held.agentLinkId) return token;
    }
    await revokeLink(grant, held.agentLinkId, tx);
    return null;
  });
}
