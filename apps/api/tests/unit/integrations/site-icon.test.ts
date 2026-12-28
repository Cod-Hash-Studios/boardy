import { describe, expect, it } from "bun:test";
import { isPublicAddress } from "@app/utils/public-address";
import fc from "fast-check";
import {
  iconLinksOf,
  publicFile,
  type SiteDoor,
  siteHostOf,
  siteIconOf,
} from "../../../src/integrations/site-icon";
import { worked } from "../../helpers/work";

/** `integrations/site-icon`: the one place the API follows an address a person typed. */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16]);
const text = (value: string) => new TextEncoder().encode(value);

type Page = { status?: number; location?: string; bytes?: Uint8Array };

/** A web of a few hosts: where each resolves, and what each of its paths answers. */
function web(hosts: Record<string, { at: string[]; pages?: Record<string, Page> }>) {
  const asked: string[] = [];
  const door: SiteDoor = {
    resolve: async (host) => hosts[host]?.at ?? [],
    get: async (address, host, path, maxBytes) => {
      asked.push(`${host}${path} at ${address}`);
      const page = hosts[host]?.pages?.[path];
      const bytes = page?.bytes ?? new Uint8Array();
      if (bytes.byteLength > maxBytes) return "oversized";
      return {
        status: page ? (page.status ?? 200) : 404,
        location: page?.location ?? null,
        bytes,
      };
    },
  };
  return { door, asked };
}

describe("a file a screen names on another site", () => {
  const PUBLIC = "93.184.215.14";

  it("is read at a public https address, its redirect followed to another public one", async () => {
    const { door, asked } = web({
      "cdn.example.com": {
        at: [PUBLIC],
        pages: {
          "/lib.js?v=3": { bytes: text("let a = 1;") },
          "/moved.js": { status: 302, location: "https://files.example.org/lib.js" },
        },
      },
      "files.example.org": { at: [PUBLIC], pages: { "/lib.js": { bytes: text("let b = 2;") } } },
    });
    expect((await publicFile("https://cdn.example.com/lib.js?v=3", 1024, door))?.bytes).toEqual(
      text("let a = 1;"),
    );
    expect((await publicFile("https://cdn.example.com/moved.js", 1024, door))?.bytes).toEqual(
      text("let b = 2;"),
    );
    expect(asked).toContain(`cdn.example.com/lib.js?v=3 at ${PUBLIC}`);
  });

  it("is refused over http, with credentials, on a port, at an address, and past its bound, nothing asked", async () => {
    const { door, asked } = web({
      "cdn.example.com": { at: [PUBLIC], pages: { "/big.js": { bytes: new Uint8Array(2048) } } },
    });
    for (const address of [
      "http://cdn.example.com/lib.js",
      "https://user:pass@cdn.example.com/lib.js",
      "https://cdn.example.com:8443/lib.js",
      "https://127.0.0.1/lib.js",
      "https://[::1]/lib.js",
      "https://localhost/lib.js",
      "file:///etc/passwd",
      "not an address",
    ])
      expect(`${address}: ${await publicFile(address, 1024, door)}`).toBe(`${address}: null`);
    expect(asked).toEqual([]);
    expect(await publicFile("https://cdn.example.com/big.js", 1024, door)).toBeNull();
  });

  it("reaches no address of the server's own network, by its name or by a redirect", async () => {
    const { door, asked } = web({
      "inside.example.com": { at: ["10.0.0.7"], pages: { "/a.js": { bytes: text("x") } } },
      "mixed.example.com": {
        at: [PUBLIC, "169.254.169.254"],
        pages: { "/a.js": { bytes: text("x") } },
      },
      "cdn.example.com": {
        at: [PUBLIC],
        pages: { "/hop.js": { status: 302, location: "https://inside.example.com/a.js" } },
      },
    });
    expect(await publicFile("https://inside.example.com/a.js", 1024, door)).toBeNull();
    expect(await publicFile("https://mixed.example.com/a.js", 1024, door)).toBeNull();
    expect(await publicFile("https://cdn.example.com/hop.js", 1024, door)).toBeNull();
    expect(asked).toEqual([`cdn.example.com/hop.js at ${PUBLIC}`]);
  });
});

describe("an address is public or it is not followed", () => {
  it("lets a public address through, IPv4 or IPv6", () => {
    for (const address of ["93.184.215.14", "1.1.1.1", "2606:4700:4700::1111"])
      expect(`${address}: ${isPublicAddress(address)}`).toBe(`${address}: true`);
  });

  it("refuses this machine, a private network, a link's own, a carrier's and the reserved", () => {
    for (const address of [
      "127.0.0.1",
      "0.0.0.0",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "64:ff9b::a00:1",
      "2002:a00:1::1",
      "2001:db8::1",
      "not an address",
    ])
      expect(`${address}: ${isPublicAddress(address)}`).toBe(`${address}: false`);
  });

  it("refuses every IPv4 address of a private or reserved block, whatever its last bytes", () => {
    const inside = fc.oneof(
      fc.tuple(fc.constantFrom(0, 10, 127), fc.nat(255)),
      fc.tuple(fc.constant(169), fc.constant(254)),
      fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 })),
      fc.tuple(fc.constant(192), fc.constant(168)),
      fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 })),
      fc.tuple(fc.integer({ min: 224, max: 255 }), fc.nat(255)),
    );
    fc.assert(
      fc.property(inside, fc.nat(255), fc.nat(255), ([a, b], c, d) => {
        expect(isPublicAddress(`${a}.${b}.${c}.${d}`)).toBe(false);
        expect(isPublicAddress(`::ffff:${a}.${b}.${c}.${d}`)).toBe(false);
      }),
    );
  });
});

describe("what a person typed as a site", () => {
  it("reads a name, with or without its scheme and its path", () => {
    expect(siteHostOf("pomelo.app")).toBe("pomelo.app");
    expect(siteHostOf("  https://WWW.Pomelo.app/tarifs?x=1 ")).toBe("www.pomelo.app");
    expect(siteHostOf("http://pomelo.app")).toBe("pomelo.app");
  });

  it("refuses an address, a port, credentials, another scheme and a name with no dot", () => {
    for (const typed of [
      "127.0.0.1",
      "http://[::1]/",
      "localhost",
      "intranet",
      "pomelo.app:8080",
      "user:secret@pomelo.app",
      "ftp://pomelo.app",
      "file:///etc/passwd",
      "pomelo.app.",
      "0x7f.0.0.1",
      "2130706433",
      "",
    ])
      expect(`${typed}: ${siteHostOf(typed)}`).toBe(`${typed}: null`);
  });

  it("never names anything but a dotted public name, whatever is typed", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.webUrl(),
          fc.ipV4(),
          fc.ipV6().map((address) => `[${address}]`),
          fc.tuple(fc.domain(), fc.nat(65535)).map(([name, port]) => `${name}:${port}`),
        ),
        (typed) => {
          const host = siteHostOf(typed);
          if (host === null) return;
          expect(host).toMatch(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/);
          expect(isPublicAddress(host)).toBe(false);
        },
      ),
    );
  });
});

describe("a page's icons", () => {
  const base = new URL("https://pomelo.app/");

  it("lists the touch icon first, then the largest, and leaves a vector and another scheme out", () => {
    const html = `
      <link rel="stylesheet" href="/a.css">
      <link rel="icon" type="image/svg+xml" href="/icon.svg">
      <link rel="icon" sizes="32x32" href="/small.png">
      <link rel='shortcut icon' href=/favicon.ico>
      <link href="https://cdn.pomelo.app/touch.png" rel="apple-touch-icon">
      <link rel="icon" sizes="192x192" href="big.png">
      <link rel="icon" href="http://pomelo.app/plain.png">
      <link rel="icon" href="data:image/png;base64,AAAA">`;
    expect(iconLinksOf(html, base).map(String)).toEqual([
      "https://cdn.pomelo.app/touch.png",
      "https://pomelo.app/big.png",
      "https://pomelo.app/small.png",
      "https://pomelo.app/favicon.ico",
    ]);
  });

  it.each([
    ["links left open", "<link "],
    ["a size of digits alone", "1"],
  ])("are read in a time that grows as the page: %s", (_, written) => {
    const page = `<link rel="icon" href="/a.png" sizes="${written.repeat(Math.ceil(512_000 / written.length))}`;
    // The page as it is, left open, then closed: 512 KB, the most read of one.
    for (const html of [page, `${page}">`])
      expect(worked(() => iconLinksOf(html, base)).work).toBeLessThan(1500);
  });
});

describe("a site's icon", () => {
  it("is the page's own icon, read at the address the name resolved to", async () => {
    const { door, asked } = web({
      "pomelo.app": {
        at: ["93.184.215.14"],
        pages: {
          "/": { bytes: text('<link rel="apple-touch-icon" href="/touch.png">') },
          "/touch.png": { bytes: PNG },
        },
      },
    });
    expect(await siteIconOf("pomelo.app", 1024, door)).toEqual({
      bytes: PNG,
      mediaType: "image/png",
    });
    expect(asked).toEqual([
      "pomelo.app/ at 93.184.215.14",
      "pomelo.app/touch.png at 93.184.215.14",
    ]);
  });

  it("falls back on /favicon.ico when the page names none it may keep", async () => {
    const { door } = web({
      "pomelo.app": {
        at: ["93.184.215.14"],
        pages: {
          "/": { bytes: text('<link rel="icon" href="/icon.svg">') },
          "/favicon.ico": { bytes: ICO },
        },
      },
    });
    expect((await siteIconOf("https://pomelo.app", 1024, door))?.mediaType).toBe("image/x-icon");
  });

  it("asks nothing of a name that resolves to a private address, or to one among public ones", async () => {
    for (const at of [["10.0.0.5"], ["93.184.215.14", "127.0.0.1"], ["::ffff:192.168.0.1"], []]) {
      const { door, asked } = web({ "intranet.pomelo.app": { at, pages: { "/": {} } } });
      expect(await siteIconOf("intranet.pomelo.app", 1024, door)).toBeNull();
      expect(asked).toEqual([]);
    }
  });

  it("follows a redirect to another public site, and none to a private one, an address or http", async () => {
    const moved = web({
      "pomelo.app": {
        at: ["93.184.215.14"],
        pages: { "/": { status: 301, location: "https://www.pomelo.app/" } },
      },
      "www.pomelo.app": {
        at: ["93.184.215.15"],
        pages: { "/": { bytes: text("") }, "/favicon.ico": { bytes: ICO } },
      },
    });
    expect((await siteIconOf("pomelo.app", 1024, moved.door))?.mediaType).toBe("image/x-icon");

    for (const location of [
      "https://intranet.pomelo.app/",
      "https://169.254.169.254/latest/meta-data/",
      "http://www.pomelo.app/",
      "https://www.pomelo.app:8443/",
    ]) {
      const { door, asked } = web({
        "pomelo.app": {
          at: ["93.184.215.14"],
          pages: {
            "/": { status: 302, location },
            "/favicon.ico": { status: 302, location },
          },
        },
        "intranet.pomelo.app": { at: ["10.0.0.5"], pages: { "/": { bytes: PNG } } },
        "www.pomelo.app": { at: ["93.184.215.15"], pages: { "/": { bytes: PNG } } },
      });
      expect(await siteIconOf("pomelo.app", 1024, door)).toBeNull();
      expect(asked.filter((line) => !line.startsWith("pomelo.app/"))).toEqual([]);
    }
  });

  it("gives up on a chain of redirects rather than follow it for ever", async () => {
    const { door, asked } = web({
      "pomelo.app": {
        at: ["93.184.215.14"],
        pages: {
          "/": { status: 302, location: "/" },
          "/favicon.ico": { status: 302, location: "/favicon.ico" },
        },
      },
    });
    expect(await siteIconOf("pomelo.app", 1024, door)).toBeNull();
    expect(asked.length).toBeLessThanOrEqual(10);
  });

  it("keeps no icon past the size asked, nor bytes that are no image", async () => {
    const { door } = web({
      "pomelo.app": {
        at: ["93.184.215.14"],
        pages: {
          "/": {
            bytes: text(
              '<link rel="apple-touch-icon" href="/huge.png"><link rel="icon" href="/page.png">',
            ),
          },
          "/huge.png": { bytes: new Uint8Array(4096).fill(1) },
          "/page.png": { bytes: text("<html>not an image</html>") },
          "/favicon.ico": { bytes: text("404 as a page") },
        },
      },
    });
    expect(await siteIconOf("pomelo.app", 1024, door)).toBeNull();
  });
});
