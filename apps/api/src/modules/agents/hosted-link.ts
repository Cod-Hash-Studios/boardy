import { randomUUID } from "node:crypto";
import { mac, signingSecret, signingSecrets } from "../../common/signatures";
import { withTransaction } from "../../db/tenant";
import type { Caller } from "../auth";
import { holdPersonsLinks, lockOwnPrints } from "./queries";
import { createAgentLink, hashOf, revokeAgentLink } from "./service";

/**
 * The link of the agent we host for a person, one in each organization, as the desktop app makes one
 * for each agent of a machine: on their whole account, able to draw, neither to delete nor to invite.
 * Its token is our MAC of its id, so the server alone computes it for a turn and none is ever kept.
 */
const NAME = "Claude Code in the browser";

const tokenOf = (id: string, secret: string) =>
  `cb_${mac(secret, `boardy hosted agent link\n${id}`).toString("base64url")}`;

/** The live ones among a person's links, whichever of our secrets signed them, with their tokens. */
async function ownHosted(caller: Caller, tx: Parameters<typeof lockOwnPrints>[2]) {
  const prints = await lockOwnPrints(caller.grant, caller.user.id, tx);
  return prints.flatMap(({ id, secretHash }) => {
    const secret = signingSecrets()
      .map((key) => tokenOf(id, key))
      .find((token) => hashOf(token) === secretHash);
    return secret ? [{ id, secret }] : [];
  });
}

/** The link, and its token for one turn; made again once its person withdrew it. */
export async function hostedLink(caller: Caller): Promise<{ id: string; secret: string }> {
  return withTransaction(async (tx) => {
    // Two first turns at once make one.
    await holdPersonsLinks(caller.grant, caller.user.id, tx);
    const [held] = await ownHosted(caller, tx);
    if (held) return held;
    const id = randomUUID();
    const secret = tokenOf(id, signingSecret());
    await createAgentLink(
      caller,
      {
        kind: "connector",
        name: NAME,
        scope: [],
        whole: true,
        capabilities: ["write_screens", "arrange", "manage", "comment"],
      },
      { id, secret },
    );
    return { id, secret };
  });
}

/** Its person unplugged the agent: no link outlives it. */
export async function withdrawHostedLinks(caller: Caller): Promise<void> {
  await withTransaction(async (tx) => {
    for (const { id } of await ownHosted(caller, tx)) await revokeAgentLink(caller, id);
  });
}
