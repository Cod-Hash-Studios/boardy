import { publicEnv } from "@/config/env.public";

/**
 * The command that links a folder to a board: the CLI has no origin of its own, so it names the
 * app's, where `/api/v1` is served. Never the secret, which the CLI asks for or reads from
 * `BOARDY_LIEN`. The CLI is not published: it runs from the
 * repository, so the command names a folder of its own outside it.
 */
export const linkCommand = (board: string) =>
  `node packages/cli/src/main.ts relier ${board} ~/boardy/${board} --api ${publicEnv.appUrl}`;

/** The connector's address (AGT-03): under the app's own origin, where `/api` is served. */
export const connectorAddress = () => `${publicEnv.appUrl}/api/mcp`;

/**
 * The command that adds the connector to Claude Code. Never the secret: the shell reads it from
 * `BOARDY_LIEN` as the command runs.
 */
export const connectorCommand = () =>
  `claude mcp add --transport http boardy ${connectorAddress()} --header "Authorization: Bearer $BOARDY_LIEN"`;

/** The same for who signs in from the program itself (AGT-03): no secret to keep. */
export const signedInCommands = () => ({
  claudeCode: `claude mcp add --transport http boardy ${connectorAddress()}`,
  codex: `codex mcp add boardy --url ${connectorAddress()}`,
});
