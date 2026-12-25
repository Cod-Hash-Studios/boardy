import { z } from "zod";
import { AGENT_LINK_LIMITS } from "./limits";

/**
 * A connector's client as it registered itself (RFC 7591, AGT-03): its name and the addresses it
 * may be sent back to. Nothing of it is stored: its client id carries it whole,
 * `<payload>.<mac>`, the payload this object as base64url JSON, the MAC the API's own, which the
 * API alone checks. The page that asks the person reads it once the API has checked it: a
 * name is whatever its client wrote, and the one thing to trust is the address the browser is sent to.
 */
export const connectorClientSchema = z.object({
  name: z.string().max(AGENT_LINK_LIMITS.clientName),
  redirectUris: z
    .array(z.string().max(AGENT_LINK_LIMITS.redirectUri))
    .min(1)
    .max(AGENT_LINK_LIMITS.redirectUris),
});
export type ConnectorClient = z.infer<typeof connectorClientSchema>;

/** The client a client id carries, its MAC unread; `null` for anything else. */
export function readConnectorClient(clientId: string): ConnectorClient | null {
  const [payload = ""] = clientId.split(".");
  try {
    const binary = atob(payload.replaceAll("-", "+").replaceAll("_", "/"));
    const json = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    const parsed = connectorClientSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * An address a client may be sent back to with its code: https anywhere, http on the person's own
 * machine alone, where a command-line agent listens (RFC 8252, §7.3), and never with a fragment.
 */
export function isConnectorRedirect(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash !== "" || url.username !== "" || url.password !== "") return false;
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
}
