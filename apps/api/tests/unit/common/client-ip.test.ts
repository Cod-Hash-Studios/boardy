import { describe, expect, it, spyOn } from "bun:test";
import fc from "fast-check";
import { proxyClient, resolveClientIpHeaders, visitorHash } from "../../../src/common/client-ip";
import { cdnLayer } from "../../../src/common/forwarded-for";
import { testAddress } from "../../helpers/factories";

const HEADER = "x-forwarded-for";
const NONE = cdnLayer();
const WEB = "10.0.3.4";

describe("resolveClientIpHeaders", () => {
  it("leaves the one address decided under x-forwarded-for", () => {
    const headers = resolveClientIpHeaders(
      new Headers({ [HEADER]: "6.6.6.6, 198.51.100.4" }),
      WEB,
      NONE,
    );
    expect(headers.get(HEADER)).toBe("198.51.100.4");
  });

  it("writes the socket peer when no proxy wrote a header", () => {
    expect(resolveClientIpHeaders(new Headers(), "::1", NONE).get(HEADER)).toBe("::1");
  });

  it("drops every other client-address header, which nobody vouches for", () => {
    const headers = resolveClientIpHeaders(
      new Headers({
        "cf-connecting-ip": "198.51.100.4",
        "x-real-ip": "198.51.100.4",
        "true-client-ip": "198.51.100.4",
        forwarded: "for=198.51.100.4",
        [HEADER]: "198.51.100.5",
      }),
      WEB,
      NONE,
    );
    for (const name of ["cf-connecting-ip", "x-real-ip", "true-client-ip", "forwarded"])
      expect(headers.get(name)).toBeNull();
    expect(headers.get(HEADER)).toBe("198.51.100.5");
  });

  it("drops the header when no address is decided: a shared bucket beats a key the caller chose", () => {
    const headers = resolveClientIpHeaders(new Headers({ [HEADER]: "unknown" }), WEB, NONE);
    expect(headers.get(HEADER)).toBeNull();
  });
});

describe("resolveClientIpHeaders, by property", () => {
  // Header values a client can actually send: visible ASCII and spaces.
  const supplied = fc.string({
    unit: fc.integer({ min: 0x20, max: 0x7e }).map((code) => String.fromCharCode(code)),
    maxLength: 60,
  });
  const ADDRESS_HEADERS = [HEADER, "x-real-ip", "cf-connecting-ip", "true-client-ip", "forwarded"];
  const names = fc.constantFrom(...ADDRESS_HEADERS);

  it("leaves one address or none, under x-forwarded-for alone", () => {
    fc.assert(
      fc.property(
        fc.dictionary(names, supplied),
        fc.option(fc.oneof(fc.ipV4(), fc.ipV6()), { nil: null }),
        (sent, peer) => {
          const resolved = resolveClientIpHeaders(new Headers(sent), peer, NONE);
          const left = [...resolved.keys()].filter((name) => ADDRESS_HEADERS.includes(name));
          expect(left.every((name) => name === HEADER)).toBe(true);
          const value = resolved.get(HEADER);
          if (value !== null) expect(value).not.toContain(",");
        },
      ),
      { numRuns: 2000 },
    );
  });
});

/**
 * A hop before the edge that appends nothing makes every browser resolve to its private
 * address, so every client shares one address's budgets.
 */
describe("a browser's request resolved to a private address", () => {
  const warnings = (work: () => void): string[] => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    try {
      proxyClient.warned = false;
      work();
      return warned.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.includes("resolved to a private address"));
    } finally {
      warned.mockRestore();
    }
  };

  const browser = { cookie: "app.session_token=abc" };

  it("is warned of once a process, naming the address and what follows", () => {
    const lines = warnings(() => {
      resolveClientIpHeaders(new Headers(browser), WEB, NONE);
      resolveClientIpHeaders(new Headers({ origin: "https://app.example" }), WEB, NONE);
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(WEB);
    expect(lines[0]).toContain("one address");
  });

  it("is not warned of when the edge wrote the client, or in development, on loopback", () => {
    const lines = warnings(() => {
      resolveClientIpHeaders(new Headers({ ...browser, [HEADER]: "203.0.113.9" }), WEB, NONE);
      resolveClientIpHeaders(new Headers({ ...browser, [HEADER]: "::1" }), "127.0.0.1", NONE);
    });
    expect(lines).toEqual([]);
  });

  // A healthy deployment sends these every minute, and a warning there gets ignored.
  it("is not warned of for the web server's own read, a vendor's webhook or a probe", () => {
    const lines = warnings(() => {
      resolveClientIpHeaders(new Headers({ accept: "application/json" }), WEB, NONE);
      resolveClientIpHeaders(
        new Headers({ "webhook-id": "msg_1", "user-agent": "Svix-Webhooks/1.0" }),
        "198.51.100.7",
        NONE,
      );
      resolveClientIpHeaders(new Headers({ "user-agent": "kube-probe/1.30" }), "10.0.0.1", NONE);
    });
    expect(lines).toEqual([]);
  });
});

/** An edge that distrusts the CDN's ranges drops its `x-forwarded-for`, so every browser resolves to a CDN edge. */
describe("a browser's request resolved to the CDN's own address", () => {
  const CLOUDFLARE = cdnLayer("cloudflare");
  const CDN_EDGE = "162.158.1.1";
  const warnings = (work: () => void): string[] => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    try {
      proxyClient.warned = false;
      work();
      return warned.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.includes("resolved to the CDN's own address"));
    } finally {
      warned.mockRestore();
    }
  };

  it("is warned of once when nothing stands left of the CDN's entry", () => {
    const lines = warnings(() => {
      for (let i = 0; i < 2; i++)
        resolveClientIpHeaders(
          new Headers({ cookie: "app.session_token=abc", [HEADER]: CDN_EDGE }),
          WEB,
          CLOUDFLARE,
        );
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("trustedIPs");
    expect(lines[0]).toContain(CDN_EDGE);
  });

  // A Worker's address is Cloudflare's, appended by Cloudflare: a client like any other.
  it("is not warned of when the CDN appended the client, a Worker's address included", () => {
    const lines = warnings(() => {
      for (const client of ["203.0.113.9", "2a06:98c0:3600::103"])
        resolveClientIpHeaders(
          new Headers({ cookie: "app.session_token=abc", [HEADER]: `${client}, ${CDN_EDGE}` }),
          WEB,
          CLOUDFLARE,
        );
    });
    expect(lines).toEqual([]);
  });
});

describe("visitorHash", () => {
  it("answers a SHA-256 that holds no part of the address, so no budget can key on it", () => {
    const address = testAddress("2001:db8:0:1::7");
    const hash = visitorHash("salt", address, "agent");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash.includes("2001")).toBe(false);
    expect(visitorHash("salt", address, "agent")).toBe(hash);
    expect(visitorHash("other", address, "agent")).not.toBe(hash);
  });
});
