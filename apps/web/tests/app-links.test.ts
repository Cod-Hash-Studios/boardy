import { describe, expect, it } from "bun:test";
import { APP_LINK_PATHS, type AppLinkPath, LOCALES } from "@app/types";
import { parseServerEnv } from "@/config/env";
import { routing } from "@/i18n/routing";
import {
  type AppLinkComponent,
  answerAppSiteAssociation,
  answerAssetLinks,
  appLinkComponents,
} from "@/lib/app-links";

/** Asks Next.js in a separate process (`helpers/proxy-matcher.ts`). */
function proxyMatches(paths: string[]): Record<string, boolean> {
  const run = Bun.spawnSync(
    [
      process.execPath,
      "--conditions=react-server",
      `${import.meta.dir}/helpers/proxy-matcher.ts`,
      ...paths,
    ],
    {
      cwd: `${import.meta.dir}/..`,
    },
  );
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString());
}

const sha = Array.from({ length: 32 }, (_, i) => (i + 16).toString(16).toUpperCase()).join(":");
const env = parseServerEnv({
  MOBILE_IOS_APP_IDS: "ABCDE12345.com.example.app",
  MOBILE_ANDROID_PACKAGE: "com.example.app",
  MOBILE_ANDROID_CERT_SHA256: sha,
});
const WELL_KNOWN = ["/.well-known/apple-app-site-association", "/.well-known/assetlinks.json"];

/** Apple and Android require a 200 JSON answer with no redirect. */
function expectServedAsIs(response: Response | null): asserts response is Response {
  expect(response).not.toBeNull();
  expect(response?.status).toBe(200);
  expect(response?.headers.get("location")).toBeNull();
  expect(response?.headers.get("content-type")).toBe("application/json");
}

/**
 * Apple's matching, from its `applinks` components reference.
 * The first matching component wins, and an `exclude` stops there.
 * `*` matches zero or more characters, `/` included, and `?` exactly one.
 */
type Component = {
  "/"?: string;
  "?"?: Record<string, string>;
  "#"?: string;
  exclude?: boolean;
};
const glob = (pattern: string) =>
  new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".")}$`,
  );
function opensApp(components: readonly Component[], url: string): boolean {
  const { pathname, searchParams, hash } = new URL(url, "https://www.example.com");
  for (const component of components) {
    const path = glob(component["/"] ?? "*").test(pathname);
    const query = Object.entries(component["?"] ?? {}).every(([name, value]) =>
      [...searchParams.getAll(name)].some((given) => glob(value).test(given)),
    );
    const fragment = glob(component["#"] ?? "*").test(hash.replace(/^#/, ""));
    if (path && query && fragment) return !component.exclude;
  }
  return false;
}

describe("Apple's matching, as its documents give it", () => {
  // Each case is quoted from Apple's "Supporting associated domains" and its components reference.
  const documented: Component[] = [
    { "#": "no_universal_links", exclude: true },
    { "/": "/buy/*" },
    { "/": "/help/website/*", exclude: true },
    { "/": "/help/*", "?": { articleNumber: "????" } },
  ];

  it("reads the documented example as Apple's comments say", () => {
    expect(opensApp(documented, "/buy/shoes")).toBe(true);
    expect(opensApp(documented, "/buy/shoes/red")).toBe(true);
    expect(opensApp(documented, "/buying")).toBe(false);
    expect(opensApp(documented, "/buy/shoes#no_universal_links")).toBe(false);
    expect(opensApp(documented, "/help/website/faq")).toBe(false);
    expect(opensApp(documented, "/help/app?articleNumber=1234")).toBe(true);
    expect(opensApp(documented, "/help/app?articleNumber=123")).toBe(false);
    expect(opensApp([{ "/": "abc", "?": { def: "*" }, "#": "*" }], "abc?def")).toBe(false);
  });

  it("lets the first match win, and takes ?* for one character or more", () => {
    expect(opensApp([{ "/": "/a/*", exclude: true }, { "/": "/a/b" }], "/a/b")).toBe(false);
    expect(opensApp([{ "/": "/a/b" }, { "/": "/a/*", exclude: true }], "/a/b")).toBe(true);
    expect(opensApp([{ "/": "/a/?*" }], "/a/")).toBe(false);
    expect(opensApp([{ "/": "/a/?*" }], "/a/x")).toBe(true);
  });
});

describe("the web's /.well-known files", () => {
  it("answers Apple's file from the environment, as is", async () => {
    const response = answerAppSiteAssociation(env);
    expectServedAsIs(response);
    expect(await response.json()).toEqual({
      applinks: {
        details: [{ appIDs: ["ABCDE12345.com.example.app"], components: appLinkComponents() }],
      },
    });
  });

  it("answers Android's statement from the environment, as is", async () => {
    const response = answerAssetLinks(env);
    expectServedAsIs(response);
    expect(await response.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.example.app",
          sha256_cert_fingerprints: [sha],
        },
        relation_extensions: {
          "delegate_permission/common.handle_all_urls": {
            dynamic_app_link_components: appLinkComponents(),
          },
        },
      },
    ]);
  });

  it("serves neither without its identifiers, each on its own", () => {
    expect(answerAppSiteAssociation(parseServerEnv({}))).toBeNull();
    expect(answerAssetLinks(parseServerEnv({}))).toBeNull();
    const ios = parseServerEnv({ MOBILE_IOS_APP_IDS: "ABCDE12345.com.example.app" });
    expect(answerAppSiteAssociation(ios)).not.toBeNull();
    expect(answerAssetLinks(ios)).toBeNull();
  });

  it("fails an answer that redirects (a plant)", () => {
    const planted = new Response("{}", {
      headers: { "content-type": "application/json", location: "https://www.example.com/" },
    });
    expect(() => expectServedAsIs(planted)).toThrow();
  });

  it("is never reached by the proxy, so no locale redirect nor CSP touches it", () => {
    // The control: a matcher that matched nothing would also answer false.
    expect(proxyMatches([...WELL_KNOWN, "/fr/connexion"])).toEqual({
      [WELL_KNOWN[0] as string]: false,
      [WELL_KNOWN[1] as string]: false,
      "/fr/connexion": true,
    });
  });

  it("stays far below Apple's 128 KB", () => {
    const body = JSON.stringify(appLinkComponents());
    expect(new TextEncoder().encode(body).length).toBeLessThan(128 * 1024);
  });
});

describe("the paths the app opens", () => {
  it("are the web's own pathnames, in every locale", () => {
    for (const path of Object.keys(APP_LINK_PATHS) as AppLinkPath[])
      expect({ path, localized: APP_LINK_PATHS[path] }).toEqual({
        path,
        localized: routing.pathnames[path] as never,
      });
  });

  const opened = (urls: string[]): Record<string, boolean> => {
    const components: AppLinkComponent[] = appLinkComponents();
    return Object.fromEntries(urls.map((url) => [url, opensApp(components, url)]));
  };
  const expectOpens = (cases: [string, boolean][]) =>
    expect(opened(cases.map(([url]) => url))).toEqual(Object.fromEntries(cases));

  it("open the app on each claimed page and nothing below it", () => {
    for (const locale of LOCALES)
      expectOpens([
        [`/${locale}/app/delete-account#token=t0k`, true],
        [`/${locale}/app/delete-account/more`, false],
        [`/${locale}/dashboard`, false],
        [`/${locale}`, false],
      ]);
  });

  it("open a page with a parameter, and its own page below, never deeper (planted pages)", () => {
    const planted = appLinkComponents({
      "/planted/[id]": "/planted/[id]",
      "/planted/[id]/edit": "/planted/[id]/edit",
    });
    for (const locale of LOCALES) {
      const cases: [string, boolean][] = [
        [`/${locale}/planted/abc`, true],
        [`/${locale}/planted/abc/edit`, true],
        [`/${locale}/planted/abc/xyz`, false],
        [`/${locale}/planted/abc/edit/more`, false],
        [`/${locale}/planted/`, false],
        [`/${locale}/planted`, false],
      ];
      expect(Object.fromEntries(cases.map(([url]) => [url, opensApp(planted, url)]))).toEqual(
        Object.fromEntries(cases),
      );
    }
  });
});
