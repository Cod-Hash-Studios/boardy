import { describe, expect, it } from "bun:test";
import { IMAGE_SOURCES } from "@/config/image-hosts";
import { buildCsp, generateNonce } from "@/lib/csp";

describe("buildCsp", () => {
  /**
   * A substring check on the whole policy misses reordered sources.
   * A policy-wide ban is impossible because `style-src` carries `'unsafe-inline'` deliberately.
   */
  function directive(csp: string, name: string): string {
    const found = csp.split("; ").find((part) => part.startsWith(`${name} `));
    if (!found) throw new Error(`no ${name} directive in ${csp}`);
    return found;
  }

  it("uses the nonce with strict-dynamic and no unsafe-inline for scripts", () => {
    const csp = buildCsp({ nonce: "abc123", isDev: false, httpsOnly: true });
    const scripts = directive(csp, "script-src");
    expect(scripts).toContain("'nonce-abc123'");
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("still allows unsafe-inline for style attributes, which is deliberate", () => {
    // The control that makes the assertion above meaningful: a policy-wide
    // ban on `'unsafe-inline'` would satisfy it and break every positioned popup.
    expect(
      directive(buildCsp({ nonce: "n", isDev: false, httpsOnly: true }), "style-src-attr"),
    ).toBe("style-src-attr 'unsafe-inline'");
  });

  it("lets the page connect to its own origin alone: the error tracker and analytics go through relays of ours", () => {
    expect(directive(buildCsp({ nonce: "n", isDev: false, httpsOnly: true }), "connect-src")).toBe(
      "connect-src 'self'",
    );
  });

  it("names Firebase's two registration hosts only while web push is configured", () => {
    const off = buildCsp({ nonce: "n", isDev: false, httpsOnly: true, push: false });
    expect(off).toBe(buildCsp({ nonce: "n", isDev: false, httpsOnly: true }));
    expect(directive(off, "connect-src")).toBe("connect-src 'self'");
    const on = buildCsp({ nonce: "n", isDev: false, httpsOnly: true, push: true });
    expect(directive(on, "connect-src")).toBe(
      "connect-src 'self' https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com",
    );
  });

  it("starts our own workers alone, whether web push is configured or not", () => {
    // `'strict-dynamic'` drops `'self'` from script-src, which a worker falls back to.
    for (const push of [false, true]) {
      const csp = buildCsp({ nonce: "n", isDev: false, httpsOnly: true, push });
      expect(directive(csp, "worker-src")).toBe("worker-src 'self'");
    }
  });

  it("allows the store's origin in img-src only when one is given, and never in connect-src", () => {
    const none = buildCsp({ nonce: "n", isDev: false, httpsOnly: true });
    expect(buildCsp({ nonce: "n", isDev: false, httpsOnly: true, storeOrigin: null })).toBe(none);
    const store = buildCsp({
      nonce: "n",
      isDev: false,
      httpsOnly: true,
      storeOrigin: "https://store.example.test",
    });
    expect(directive(store, "img-src")).toBe(
      `${directive(none, "img-src")} https://store.example.test`,
    );
    expect(directive(store, "connect-src")).toBe("connect-src 'self'");
  });

  it("frames the screens' own origin alone beside ours, shows its images, and never connects to it", () => {
    const none = buildCsp({ nonce: "n", isDev: false, httpsOnly: true });
    expect(directive(none, "frame-src")).toBe("frame-src 'self'");
    const screens = buildCsp({
      nonce: "n",
      isDev: false,
      httpsOnly: true,
      screensOrigin: "https://screens.example.test",
    });
    expect(directive(screens, "frame-src")).toBe("frame-src 'self' https://screens.example.test");
    expect(directive(screens, "img-src")).toBe(
      `${directive(none, "img-src")} https://screens.example.test`,
    );
    // A board's videos play from it, and one placed is read from its file first.
    expect(directive(none, "media-src")).toBe("media-src 'self' blob:");
    expect(directive(screens, "media-src")).toBe(
      "media-src 'self' blob: https://screens.example.test",
    );
    expect(directive(screens, "connect-src")).toBe("connect-src 'self'");
  });

  it("asks the request's nonce of every style element, and never beside unsafe-inline", () => {
    const csp = buildCsp({ nonce: "n", isDev: false, httpsOnly: true });
    expect(directive(csp, "style-src-elem")).toBe("style-src-elem 'self' 'nonce-n'");
    expect(directive(csp, "style-src")).toBe("style-src 'self' 'nonce-n'");
    // A nonce beside 'unsafe-inline' makes the browser ignore the latter: never both.
    expect(directive(csp, "style-src-elem")).not.toContain("'unsafe-inline'");
  });

  it("keeps style elements inline in development, where fast refresh injects them with no nonce", () => {
    const dev = buildCsp({ nonce: "n", isDev: true, httpsOnly: false });
    expect(directive(dev, "style-src-elem")).toBe("style-src-elem 'self' 'unsafe-inline'");
    expect(directive(dev, "style-src-elem")).not.toContain("'nonce-");
  });

  it("allows eval and websockets in development only", () => {
    const dev = buildCsp({ nonce: "n", isDev: true, httpsOnly: false });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("connect-src 'self' ws: wss:");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });

  it("upgrades insecure requests on an https origin alone, never on a loopback one over http", () => {
    expect(buildCsp({ nonce: "n", isDev: false, httpsOnly: true })).toContain(
      "upgrade-insecure-requests",
    );
    expect(buildCsp({ nonce: "n", isDev: false, httpsOnly: false })).not.toContain(
      "upgrade-insecure-requests",
    );
  });
});

describe("image hosts", () => {
  it("allows every host of IMAGE_SOURCES in img-src", () => {
    const images = buildCsp({ nonce: "n", isDev: false, httpsOnly: true })
      .split("; ")
      .find((part) => part.startsWith("img-src "));
    for (const source of IMAGE_SOURCES) expect(images).toContain(`https://${source.hostname}`);
  });

  it("lets the optimizer fetch only under the paths named, from the hosts that name one", async () => {
    const config = (await import("../next.config")).default;
    const patterns = typeof config === "function" ? undefined : config.images?.remotePatterns;
    expect(patterns).toEqual(
      IMAGE_SOURCES.flatMap((source) =>
        source.path
          ? [{ protocol: "https", hostname: source.hostname, pathname: `${source.path}**` }]
          : [],
      ),
    );
  });
});

describe("the build's workers", () => {
  it("are the count NEXT_BUILD_CPUS asks for", async () => {
    const before = process.env.NEXT_BUILD_CPUS;
    process.env.NEXT_BUILD_CPUS = "3";
    const fresh = import(`../next.config.ts?cpus=${crypto.randomUUID()}`);
    const { default: config } = (await fresh.finally(() => {
      if (before === undefined) delete process.env.NEXT_BUILD_CPUS;
      else process.env.NEXT_BUILD_CPUS = before;
    })) as typeof import("../next.config");
    expect(config.experimental?.cpus).toBe(3);
  });
});

describe("generateNonce", () => {
  it("produces base64 values that differ per call", () => {
    const a = generateNonce();
    const b = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(a).not.toBe(b);
  });
});
