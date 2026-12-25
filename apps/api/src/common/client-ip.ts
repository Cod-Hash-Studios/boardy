import { BlockList, isIP } from "node:net";
import { env } from "../config/env";
import { addressKey, clientIpFrom, isOwnNetwork } from "./forwarded-for";
import { log } from "./logger";

/** The one header the client address travels under inside the API, as Better Auth reads it. */
const FORWARDED_FOR = "x-forwarded-for";

/** Headers a client can forge as easily as an edge can set them: dropped, never read. */
const UNREAD_HEADERS = ["x-real-ip", "cf-connecting-ip", "true-client-ip", "forwarded"];

/** Development's client, the browser on this machine. */
const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addAddress("::1", "ipv6");

const isLoopback = (address: string) =>
  LOOPBACK.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/** Whether the proxy warning was logged. Tests reset it. */
export const proxyClient = { warned: false };

/**
 * Resolves the client address once, in the first middleware, and leaves it
 * alone under `x-forwarded-for`. It may cross one `cdn` layer in front of the edge.
 *
 * `peer` must come from the request Bun accepted: `requestIP()` returns
 * `null` for a rebuilt `Request`.
 */
export function resolveClientIpHeaders(
  headers: Headers,
  peer: string | null | undefined,
  cdn: BlockList = env.TRUSTED_PROXIES,
): Headers {
  const address = clientIpFrom(headers.get(FORWARDED_FOR), peer, cdn);
  // Warn once when a browser resolves to our own network or to the CDN's
  // edge: a misconfigured proxy makes every client one address. Only for
  // browser requests, since server reads, webhooks and probes come from the
  // private network by design.
  const fromBrowser = headers.has("cookie") || headers.has("origin");
  if (fromBrowser && address !== null && !proxyClient.warned) {
    const sent = headers.get(FORWARDED_FOR)?.split(",").length ?? 0;
    const collapse =
      isOwnNetwork(address) && !isLoopback(address)
        ? "a browser's request resolved to a private address: unless the clients are on a private network, a hop in front of the edge appends nothing to x-forwarded-for"
        : sent <= 1 && cdn.check(address, isIP(address) === 6 ? "ipv6" : "ipv4")
          ? "a browser's request resolved to the CDN's own address: the edge trusts no CDN range (Traefik's forwardedHeaders.trustedIPs), so it dropped the x-forwarded-for the CDN sent"
          : null;
    if (collapse !== null) {
      proxyClient.warned = true;
      log.warn(
        `${collapse}, so every client counts as one address for every per-address limit and the statistics' visitors`,
        { proxyAddress: address },
      );
    }
  }
  const resolved = new Headers(headers);
  for (const name of UNREAD_HEADERS) resolved.delete(name);
  if (address) resolved.set(FORWARDED_FOR, address);
  else resolved.delete(FORWARDED_FOR);
  return resolved;
}

declare const CLIENT_ADDRESS: unique symbol;

/**
 * A client address, made here alone. Outside this file it is passed on,
 * recorded, or keyed through `addressBudgetKey()`, nothing else.
 */
export type ClientAddress = string & { readonly [CLIENT_ADDRESS]: true };

/** The address `resolveClientIpHeaders()` left, which Better Auth reads too. */
export function clientAddressOf(headers: Headers | null | undefined): ClientAddress | null {
  const value = headers?.get(FORWARDED_FOR) ?? null;
  return value !== null && isIP(value) ? (value as ClientAddress) : null;
}

/**
 * The key of every per-address budget: an IPv6 address by its /64, `unknown`
 * for none. Never key a budget on the whole address.
 */
export function addressBudgetKey(address: ClientAddress | null): string {
  return address === null ? "unknown" : addressKey(address);
}

/** The statistics' visitor: a hash of the day's salt, the whole address and the user agent. */
export function visitorHash(
  salt: string,
  address: ClientAddress | null,
  userAgent: string,
): string {
  return new Bun.CryptoHasher("sha256")
    .update([salt, address ?? "", userAgent].join("\u0000"))
    .digest("hex");
}
