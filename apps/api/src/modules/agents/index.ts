/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */

export {
  /** @public what the connector's OAuth endpoints (`src/mcp/oauth.ts`) register and exchange. */
  issueConnectorClient,
  redeemConnector,
} from "./grants";
export {
  /** @public the links of the agent hosted for a person (`hosted`). */
  hostedLink,
  withdrawHostedLinks,
} from "./hosted-link";
