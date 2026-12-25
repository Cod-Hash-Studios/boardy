import { BlockList, isIP } from "node:net";

/**
 * The deployment's own network, where the web server stands. It is trusted
 * as a peer only, never as an `x-forwarded-for` entry, which a client can write.
 */
const OWN_NETWORK = blockOf([
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
]);

/** Copied from https://www.cloudflare.com/ips/ on 2026-11-27. */
const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

/** A zone index (`fe80::1%eth0`) names an interface, not a client, so it is refused. */
function bareAddress(value: string | undefined): string | null {
  const candidate = value?.trim() ?? "";
  return isIP(candidate) && !candidate.includes("%") ? candidate : null;
}

function family(address: string): "ipv4" | "ipv6" {
  return isIP(address) === 6 ? "ipv6" : "ipv4";
}

function blockOf(ranges: readonly string[]): BlockList {
  const block = new BlockList();
  for (const range of ranges) {
    const [address = "", bits, ...rest] = range.split("/");
    const base = bareAddress(address);
    const width = isIP(address) === 6 ? 128 : 32;
    const prefix = bits === undefined ? width : /^\d{1,3}$/.test(bits) ? Number(bits) : -1;
    if (base === null || rest.length > 0 || prefix < 0 || prefix > width)
      throw new Error(`"${range}" is no address, CIDR range or "cloudflare"`);
    block.addSubnet(base, prefix, family(base));
  }
  return block;
}

export function isOwnNetwork(address: string): boolean {
  return OWN_NETWORK.check(address, family(address));
}

/** `spec` is a comma list of addresses, CIDR ranges and the keyword `cloudflare`. */
export function cdnLayer(spec = ""): BlockList {
  return blockOf(
    spec
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "")
      .flatMap((entry) => (entry === "cloudflare" ? CLOUDFLARE_RANGES : [entry])),
  );
}

/**
 * Walks from the right one trusted hop at a time and never further, because
 * anything left of it is what the client wrote. See `docs/decisions/0026`.
 */
export function clientIpFrom(
  forwardedFor: string | null | undefined,
  peer: string | null | undefined,
  cdn: BlockList,
): string | null {
  const sent = forwardedFor ? forwardedFor.split(",") : [];
  if (peer) {
    const address = bareAddress(peer);
    if (address === null || !isOwnNetwork(address) || sent.length === 0) return address;
  }
  if (sent.length === 0) return null;
  const edge = bareAddress(sent.at(-1));
  if (edge === null || sent.length === 1 || !cdn.check(edge, family(edge))) return edge;
  return bareAddress(sent.at(-2));
}

function groupsOf(address: string): number[] {
  // An IPv4 tail (`::ffff:203.0.113.9`) is the last two groups.
  const tailAt = address.lastIndexOf(":") + 1;
  const tail = address.slice(tailAt);
  const [a = 0, b = 0, c = 0, d = 0] = tail.split(".").map(Number);
  const hex = tail.includes(".")
    ? `${address.slice(0, tailAt)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
    : address;
  const [head = "", rest] = hex.split("::");
  const left = head ? head.split(":") : [];
  const right = rest ? rest.split(":") : [];
  const zeros = rest === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(zeros).fill("0"), ...right].map((group) =>
    Number.parseInt(group, 16),
  );
}

/**
 * The key for a per-address budget. IPv6 is keyed by its /64, because a host
 * picks its low 64 bits itself and could rotate past any budget. Logs keep
 * the whole address.
 */
export function addressKey(address: string): string {
  if (isIP(address) !== 6) return address;
  const groups = groupsOf(address);
  const [high = 0, low = 0] = groups.slice(6);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}
