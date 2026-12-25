import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import {
  addressKey,
  cdnLayer,
  clientIpFrom,
  isOwnNetwork,
} from "../../../src/common/forwarded-for";

const NONE = cdnLayer();
const CLOUDFLARE = cdnLayer("cloudflare");
/** One of Cloudflare's edges, a Worker's address across zones, and the web server's peer. */
const CF_EDGE = "162.158.20.7";
const WORKER = "2a06:98c0:3600::103";
const WEB = "10.0.3.4";

describe("clientIpFrom", () => {
  it("answers the socket peer of a direct hit, whatever header it sent", () => {
    expect(clientIpFrom("6.6.6.6", "203.0.113.9", NONE)).toBe("203.0.113.9");
    expect(clientIpFrom("10.0.0.1, 6.6.6.6", "203.0.113.9", CLOUDFLARE)).toBe("203.0.113.9");
  });

  it("answers the address the edge appended, behind the web", () => {
    expect(clientIpFrom("6.6.6.6, 203.0.113.9", WEB, NONE)).toBe("203.0.113.9");
  });

  it("crosses Cloudflare's edge once, and only when it is the layer named", () => {
    const chain = `203.0.113.9, ${CF_EDGE}`;
    expect(clientIpFrom(chain, WEB, CLOUDFLARE)).toBe("203.0.113.9");
    expect(clientIpFrom(chain, WEB, NONE)).toBe(CF_EDGE);
    expect(clientIpFrom("2001:db8::7, 2400:cb00:2::1", WEB, CLOUDFLARE)).toBe("2001:db8::7");
  });

  it("answers a Cloudflare Worker as the client, never as another hop", () => {
    expect(clientIpFrom(`198.51.100.1, ${WORKER}, ${CF_EDGE}`, WEB, CLOUDFLARE)).toBe(WORKER);
  });

  it("believes no private entry of the header: a hop that appends nothing collapses, never spoofs", () => {
    expect(clientIpFrom("203.0.113.5, 10.0.0.9", WEB, NONE)).toBe("10.0.0.9");
    expect(clientIpFrom("203.0.113.5, 10.0.0.9", WEB, CLOUDFLARE)).toBe("10.0.0.9");
  });

  it("answers the peer when no proxy wrote a header: development, the web's own reads", () => {
    expect(clientIpFrom(null, "127.0.0.1", NONE)).toBe("127.0.0.1");
    expect(clientIpFrom("::1", "::ffff:127.0.0.1", NONE)).toBe("::1");
    expect(clientIpFrom(null, WEB, NONE)).toBe(WEB);
  });

  it("reads the header alone when no socket carried the request", () => {
    expect(clientIpFrom("6.6.6.6, 203.0.113.9", null, NONE)).toBe("203.0.113.9");
    expect(clientIpFrom(null, undefined, NONE)).toBeNull();
  });

  it("answers nothing for a hop read that is no bare address", () => {
    expect(clientIpFrom("203.0.113.9, unknown", WEB, NONE)).toBeNull();
    expect(clientIpFrom("203.0.113.9,", WEB, NONE)).toBeNull();
    expect(clientIpFrom("fe80::1%eth0", WEB, NONE)).toBeNull();
    expect(clientIpFrom(`junk, ${CF_EDGE}`, WEB, CLOUDFLARE)).toBeNull();
    expect(clientIpFrom("junk, 203.0.113.9", WEB, NONE)).toBe("203.0.113.9");
  });
});

describe("cdnLayer", () => {
  it("holds what it lists, and nothing of the private ranges", () => {
    const listed = cdnLayer("198.51.100.0/24, 2001:db8:1::/48, 192.0.2.1");
    for (const address of ["198.51.100.77", "192.0.2.1"])
      expect(listed.check(address, "ipv4")).toBe(true);
    expect(listed.check("2001:db8:1:ff::1", "ipv6")).toBe(true);
    expect(listed.check("192.0.2.2", "ipv4")).toBe(false);
    expect(listed.check("10.1.2.3", "ipv4")).toBe(false);
    expect(CLOUDFLARE.check(WORKER, "ipv6")).toBe(true);
    expect(NONE.check(CF_EDGE, "ipv4")).toBe(false);
  });

  it("refuses what is no address, range or keyword", () => {
    for (const spec of ["cloudfare", "10.0.0.0/33", "10.0.0.0/", "::/129", "10.0.0.0/8/1", "x"])
      expect(() => cdnLayer(spec)).toThrow(/no address, CIDR range or "cloudflare"/);
  });
});

describe("isOwnNetwork", () => {
  it("holds loopback, link-local and the private ranges, an IPv4-mapped one too", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "fd00::5", "::1"])
      expect(isOwnNetwork(address)).toBe(true);
    expect(isOwnNetwork("::ffff:10.0.0.5")).toBe(true);
    for (const address of ["203.0.113.9", CF_EDGE, "2001:db8::1"])
      expect(isOwnNetwork(address)).toBe(false);
  });
});

describe("clientIpFrom, by property", () => {
  const address = fc.oneof(fc.ipV4(), fc.ipV6());
  const isCloudflare = (value: string) =>
    CLOUDFLARE.check(value, value.includes(":") ? "ipv6" : "ipv4");
  const publicAddress = address.filter((value) => !isOwnNetwork(value));
  const cloudflareEdge = fc.constantFrom(CF_EDGE, "104.16.0.1", "2400:cb00:2::1", "2a06:98c0::5");
  // What a client may forge before the trusted hops, including the parser's own separators.
  const forged = fc.array(
    fc.oneof(
      address,
      cloudflareEdge,
      fc.constantFrom("", " ", ",", " , ", "unknown", "::", "1.2.3.4.5", "[::1]", "10.0.0.1"),
      fc.string({
        unit: fc.integer({ min: 0x20, max: 0x7e }).map((code) => String.fromCharCode(code)),
        maxLength: 30,
      }),
    ),
    { maxLength: 6 },
  );
  const peerOfOwnNetwork = fc.constantFrom(WEB, "127.0.0.1", "::1", "fd00::3", "172.18.0.4");
  const layer = fc.constantFrom(NONE, CLOUDFLARE);

  it("answers a public peer, whatever the caller wrote", () => {
    fc.assert(
      fc.property(forged, publicAddress, layer, (before, peer, cdn) => {
        expect(clientIpFrom(before.join(","), peer, cdn)).toBe(peer);
      }),
      { numRuns: 2000 },
    );
  });

  it("answers the entry the edge appended, whatever the client wrote before it", () => {
    fc.assert(
      fc.property(forged, address, peerOfOwnNetwork, (before, client, peer) => {
        const cdn = isCloudflare(client) ? NONE : CLOUDFLARE;
        expect(clientIpFrom([...before, client].join(", "), peer, cdn)).toBe(client);
      }),
      { numRuns: 2000 },
    );
  });

  it("answers the entry Cloudflare appended, a Worker's or a private one too, whatever was written before it", () => {
    fc.assert(
      fc.property(
        forged,
        fc.oneof(address, cloudflareEdge),
        cloudflareEdge,
        peerOfOwnNetwork,
        (before, client, edge, peer) => {
          const value = [...before, client, edge].join(", ");
          expect(clientIpFrom(value, peer, CLOUDFLARE)).toBe(client);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe("addressKey", () => {
  it("keys an IPv6 address on its /64, however it is spelled", () => {
    for (const spelled of [
      "2001:db8:12:3400::1",
      "2001:0DB8:0012:3400:ffff:ffff:ffff:ffff",
      "2001:db8:12:3400:1:2:3:4",
      "2001:db8:12:3400::203.0.113.9",
    ])
      expect(addressKey(spelled)).toBe("2001:db8:12:3400::/64");
    expect(addressKey("::1")).toBe("0:0:0:0::/64");
    expect(addressKey("::1:2:3:4:0.0.0.5")).toBe("0:0:1:2::/64");
    expect(addressKey("2001:db8::")).toBe("2001:db8:0:0::/64");
  });

  it("keeps an IPv4 address whole, and an IPv4-mapped one as that address", () => {
    expect(addressKey("203.0.113.9")).toBe("203.0.113.9");
    expect(addressKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(addressKey("::FFFF:cb00:7109")).toBe("203.0.113.9");
    expect(addressKey("0:0:0:0:0:ffff:203.0.113.9")).toBe("203.0.113.9");
  });
});

describe("addressKey, by property", () => {
  const group = fc.integer({ min: 0, max: 0xffff });
  const spelled = (value: number) =>
    fc.constantFrom(
      value.toString(16),
      value.toString(16).padStart(4, "0"),
      value.toString(16).toUpperCase(),
    );
  /** A non-zero first group keeps it from being IPv4-mapped. */
  const prefix = fc.tuple(fc.integer({ min: 1, max: 0xffff }), group, group, group);
  const suffix = fc.tuple(group, group, group, group);
  const written = (groups: readonly number[]) =>
    fc.tuple(...groups.map(spelled)).map((parts) => parts.join(":"));

  it("gives every address of one /64 the same key, and two /64s two keys", () => {
    fc.assert(
      fc.property(
        prefix.chain((network) =>
          fc.tuple(
            fc.constant(network),
            suffix.chain((host) => written([...network, ...host])),
            suffix.chain((host) => written([...network, ...host])),
          ),
        ),
        prefix.chain((network) => suffix.chain((host) => written([...network, ...host]))),
        ([network, first, second], other) => {
          expect(addressKey(first)).toBe(addressKey(second));
          expect(addressKey(first)).toBe(
            `${network.map((part) => part.toString(16)).join(":")}::/64`,
          );
          const otherNetwork = other
            .split(":")
            .slice(0, 4)
            .map((part) => Number.parseInt(part, 16));
          expect(addressKey(other) === addressKey(first)).toBe(
            otherNetwork.join() === network.join(),
          );
        },
      ),
      { numRuns: 3000 },
    );
  });

  // The URL parser is an independent reader that writes one canonical spelling.
  it("gives an address and its canonical spelling the same key", () => {
    fc.assert(
      fc.property(fc.ipV6(), (address) => {
        // Bun's parser refuses some spellings `isIP()` accepts, left to the examples above.
        fc.pre(URL.canParse(`http://[${address}]/`));
        const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
        expect(addressKey(address)).toBe(addressKey(canonical));
      }),
      { numRuns: 3000 },
    );
  });

  it("keeps every IPv4 address whole, plain or mapped", () => {
    fc.assert(
      fc.property(fc.ipV4(), (address) => {
        expect(addressKey(address)).toBe(address);
        expect(addressKey(`::ffff:${address}`)).toBe(address);
      }),
      { numRuns: 2000 },
    );
  });
});
