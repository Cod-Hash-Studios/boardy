import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { SECOND } from "@app/utils/time";
import { fetchWithin, OversizedAnswer, readAtMost, UnansweredError } from "../../common/outbound";

/**
 * A site's own icon, and a file a screen names on another site (`publicFile()`), read from the
 * public web: the one place the API follows an address a person typed or a screen wrote, so the one
 * place a request could be turned on what the server alone reaches
 * (OWASP, server-side request forgery). What keeps it out:
 *
 * - the address is a public name, `https`, on its own port, with no credentials (`siteHostOf()`);
 * - every address the name resolves to is public, or nothing is asked (`isPublicAddress()`);
 * - the request goes to the address that was checked, the name kept for the certificate and the
 *   `Host` header alone, so a name resolved a second time cannot answer another address;
 * - a redirect is followed by hand, each hop held to the same three, a few at most;
 * - an answer is read up to a bound, within a deadline, and kept only if its bytes are an image's.
 */

/** What is no public host: this machine, a private network, a link's own, a carrier's, the reserved. */
const NOT_PUBLIC = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  NOT_PUBLIC.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  // Unspecified and loopback, then the forms that carry an IPv4 address inside them. A mapped
  // address (`::ffff:10.0.0.1`) needs no line: the list reads it as the IPv4 address it is.
  ["::", 127],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2002::", 16],
  ["2001::", 32],
  // Discard, documentation, unique local, link local, multicast.
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  NOT_PUBLIC.addSubnet(network, prefix, "ipv6");

/** Whether an address is one of the public internet's; anything that is no address is not. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return !NOT_PUBLIC.check(address, family === 6 ? "ipv6" : "ipv4");
}

const PUBLIC_NAME =
  /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * The host of what a person typed as a site, `pomelo.app` or `https://www.pomelo.app/tarifs`: a
 * dotted name, never an address, a port, credentials or another scheme. `null` for anything else.
 */
export function siteHostOf(typed: string): string | null {
  const text = typed.trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  return PUBLIC_NAME.test(url.hostname) ? url.hostname : null;
}

const attribute = (tag: string, name: string) => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(
    tag,
  );
  return found ? (found[1] ?? found[2] ?? found[3] ?? "").trim() : null;
};

/** The most of a `sizes` read: ten sizes, far more than a page names. */
const SIZES_READ = 200;

/** Each `<link …>` of a page, the text read once: one left open ends the reading, none after it closes. */
function* linkTags(html: string): Generator<string> {
  const opening = /<link\b/gi;
  for (let opened = opening.exec(html); opened; opened = opening.exec(html)) {
    const end = html.indexOf(">", opened.index) + 1;
    if (end === 0) return;
    yield html.slice(opened.index, end);
    opening.lastIndex = end;
  }
}

/**
 * The icons a page names, the best first: the touch icon, a square of 180px a logo reads well in,
 * then the others from the largest. A vector is left out, which no check here could trust, and so
 * is anything not served over `https`.
 */
export function iconLinksOf(html: string, base: URL): URL[] {
  const found: { url: URL; rank: number }[] = [];
  for (const tag of linkTags(html)) {
    const rel = attribute(tag, "rel")?.toLowerCase().split(/\s+/) ?? [];
    const href = attribute(tag, "href");
    const touch = rel.some((word) => word.startsWith("apple-touch-icon"));
    if (!href || !(touch || rel.includes("icon"))) continue;
    if ((attribute(tag, "type") ?? "").includes("svg")) continue;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || /\.svg$/i.test(url.pathname)) continue;
    const sizes = (attribute(tag, "sizes") ?? "").slice(0, SIZES_READ);
    const side = Number(/(\d+)x\d+/i.exec(sizes)?.[1] ?? 0);
    found.push({ url, rank: touch ? Number.MAX_SAFE_INTEGER : side });
  }
  return found.sort((a, b) => b.rank - a.rank).map(({ url }) => url);
}

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/x-icon"] as const;
type SiteIconType = (typeof IMAGE_TYPES)[number];

/** An image's type by its first bytes, whatever its server declared; `null` for anything else. */
export function imageTypeOf(bytes: Uint8Array): SiteIconType | null {
  const starts = (...signature: number[]) => signature.every((byte, at) => bytes[at] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP")
    return "image/webp";
  if (starts(0x00, 0x00, 0x01, 0x00)) return "image/x-icon";
  return null;
}

interface SiteIcon {
  bytes: Uint8Array;
  mediaType: SiteIconType;
}

interface Got {
  status: number;
  location: string | null;
  bytes: Uint8Array;
  /** The answer's `Content-Type` and `Access-Control-Allow-Origin`, which a page's browser reads. */
  mediaType?: string | null;
  allowOrigin?: string | null;
}

/** The two acts that reach the network, which a test stands in for. */
export interface SiteDoor {
  /** Every address a name resolves to; none for a name that does not. */
  resolve: (host: string) => Promise<readonly string[]>;
  /** One `GET` of `path`, sent to `address` alone under `host`'s name; `"oversized"` past the bound. */
  get: (
    address: string,
    host: string,
    path: string,
    maxBytes: number,
  ) => Promise<Got | "oversized">;
}

const TIMEOUT_MS = 4 * SECOND;
/** A page is read for its `<link>` tags alone, which stand in its head. */
const PAGE_BYTES = 512 * 1024;
const MAX_HOPS = 4;
/** The icons tried, the fallback included: a page may name a dozen. */
const MAX_ICONS = 4;

const network: SiteDoor = {
  resolve: async (host) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The name did not resolve in time")), TIMEOUT_MS);
    });
    try {
      const found = await Promise.race([lookup(host, { all: true, verbatim: true }), late]);
      return found.map((entry) => entry.address);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  },
  get: async (address, host, path, maxBytes) => {
    const init = {
      headers: { Host: host, Accept: "text/html,image/*;q=0.9,*/*;q=0.5" },
      redirect: "manual",
      // The certificate is the name's, the connection the checked address's (Bun's TLS options).
      tls: { serverName: host },
    } satisfies RequestInit & { tls: { serverName: string } };
    const target = `https://${isIP(address) === 6 ? `[${address}]` : address}${path}`;
    try {
      return await fetchWithin(TIMEOUT_MS, target, init, async (response) => ({
        status: response.status,
        location: response.headers.get("location"),
        mediaType: response.headers.get("content-type"),
        allowOrigin: response.headers.get("access-control-allow-origin"),
        bytes:
          response.status === 200
            ? new Uint8Array(await (await readAtMost(maxBytes)(response)).arrayBuffer())
            : new Uint8Array(),
      }));
    } catch (error) {
      if (error instanceof OversizedAnswer) return "oversized";
      if (error instanceof UnansweredError)
        return { status: 0, location: null, bytes: new Uint8Array() };
      throw error;
    }
  },
};

/** One address read, its redirects followed by hand: the bytes of a 200, `null` for anything else. */
async function read(start: URL, maxBytes: number, door: SiteDoor) {
  let url = start;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const host = url.protocol === "https:" ? siteHostOf(url.origin) : null;
    if (!host) return null;
    const addresses = await door.resolve(host);
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) return null;
    const address = addresses.find((candidate) => isIP(candidate) === 4) ?? addresses[0];
    if (!address) return null;
    const got = await door.get(address, host, `${url.pathname}${url.search}`, maxBytes);
    if (got === "oversized") return null;
    if (got.status === 200)
      return {
        url,
        bytes: got.bytes,
        mediaType: got.mediaType ?? null,
        allowOrigin: got.allowOrigin ?? null,
      };
    if (![301, 302, 303, 307, 308].includes(got.status) || !got.location) return null;
    try {
      url = new URL(got.location, url);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The icon of the site a person typed, up to `maxBytes`: the one its page names, else its
 * `/favicon.ico`. `null` when the address is no public site's, the site did not answer, or it
 * holds no image small enough.
 */
export async function siteIconOf(
  typed: string,
  maxBytes: number,
  door: SiteDoor = network,
): Promise<SiteIcon | null> {
  const host = siteHostOf(typed);
  if (!host) return null;
  const home = new URL(`https://${host}/`);
  const page = await read(home, PAGE_BYTES, door);
  const base = page?.url ?? home;
  const named = page ? iconLinksOf(new TextDecoder().decode(page.bytes), base) : [];
  for (const candidate of [...named, new URL("/favicon.ico", base)].slice(0, MAX_ICONS)) {
    const icon = await read(candidate, maxBytes, door);
    const mediaType = icon ? imageTypeOf(icon.bytes) : null;
    if (icon && mediaType) return { bytes: icon.bytes, mediaType };
  }
  return null;
}

export interface PublicFile {
  bytes: Uint8Array;
  /** As its site answered them, for the page that asked. */
  mediaType: string | null;
  allowOrigin: string | null;
}

/**
 * A file at an `https` address of the public web, up to `maxBytes`, held to everything the icon is:
 * a public name on its own port, every address it resolves to public, the request sent to the one
 * checked, each redirect held the same. `null` for any other address, and when nothing answered.
 */
export async function publicFile(
  address: string,
  maxBytes: number,
  door: SiteDoor = network,
): Promise<PublicFile | null> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  const file = await read(url, maxBytes, door);
  return file
    ? { bytes: file.bytes, mediaType: file.mediaType, allowOrigin: file.allowOrigin }
    : null;
}
