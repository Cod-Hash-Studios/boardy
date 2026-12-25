import { describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CANARY_RUNS,
  type Canary,
  canaries,
  canaryFault,
  leaked,
  type PersonalClass,
} from "@app/testing/canary";
import { MOBILE, MOBILE_APP } from "@app/testing/files";
import { standInTransport, trackerSends } from "@app/testing/tracker";
import { ROOT } from "@app/tooling/lib";
import { defaultStackParser, NodeClient } from "@sentry/nextjs";
import { scrubbedEvent } from "@/lib/analytics/scrub";
import { trackerOptions } from "@/lib/error-tracker";
import { reportError } from "@/lib/observability";

/**
 * Every third-party package of both apps is classed, egress or local.
 * Each exit handed free text runs the canaries (`packages/testing/canary.ts`).
 */

type Exit =
  | { carries: readonly PersonalClass[]; send: (canary: Canary) => unknown }
  | { typed: string }
  | { none: string };

/** A real SDK client, built from the options both sides use, sending to a stand-in. */
const vendor = standInTransport();
const options = trackerOptions(
  { side: "server", apiUrl: "http://api.internal:3001" },
  {
    dsn: "https://k@o.invalid/1",
    environment: "test",
    release: undefined,
    sampleRate: 1,
    tracesSampleRate: 0,
  },
);
const tracker =
  options &&
  new NodeClient({
    ...options,
    stackParser: defaultStackParser,
    transport: vendor.transport,
    integrations: [],
  });

/** Reads the reporter through the console. */
function reported({ record }: Canary): unknown {
  const written: unknown[] = [];
  const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    written.push(args);
  });
  try {
    const { error, fields } = canaryFault(record);
    reportError("a canary's fault", error, { where: "canary", ...fields } as never);
  } finally {
    spy.mockRestore();
  }
  return written;
}

export const EXITS: Record<string, Exit> = {
  "apps/web/src/lib/observability.ts": { carries: [], send: reported },
  "apps/web/src/lib/error-tracker.ts": {
    carries: [],
    send: (canary) => {
      if (!tracker) throw new Error("trackerOptions() built no options for a DSN");
      return trackerSends(tracker, vendor.sent, canary);
    },
  },
  "apps/web/src/lib/analytics/relay.ts": {
    carries: [],
    send: ({ record }) =>
      scrubbedEvent(
        { properties: { ...record, $current_url: record.search }, $set: { email: record.message } },
        { origin: "https://app.test", pattern: "/notes/[id]" },
        null,
      ),
  },
  "apps/web/src/lib/api/proxy.ts": { none: "forwards a browser's request to our API, its own" },
  "apps/web/src/lib/api/server.ts": { none: "the web server's reads of our API" },
  "apps/web/src/lib/auth/client.ts": { none: "the browser's Better Auth client, to our API" },
  "apps/web/src/lib/auth/server-client.ts": {
    none: "the web server's reads of Better Auth, our API",
  },
  "apps/web/src/lib/monitor-stats.ts": { none: "relays our API's counts, no id" },
  "apps/web/src/lib/fault-relay.ts": {
    typed:
      "the browser's tracker envelopes, redacted by trackerOptions()'s hooks before they leave it",
  },
  "apps/web/src/lib/metrics.ts": { none: "answers the monitor our process's counts" },
  "apps/web/src/lib/push/config.ts": { typed: "a device's push token, registered for its person" },
  "apps/mobile/src/lib/auth.ts": { none: "the phone's Better Auth client, to our API" },
};

export const PACKAGES: Record<string, "egress" | "local"> = {
  "@firebase/app": "egress",
  "@firebase/messaging": "egress",
  "@sentry/nextjs": "egress",
  "@sentry/react-native": "egress",
  "posthog-js": "egress",
  "@react-native-firebase/app": "egress",
  "@react-native-firebase/installations": "egress",
  "@react-native-firebase/messaging": "egress",
  "expo-notifications": "egress",
  "expo-updates": "egress",
  "@base-ui/react": "local",
  "better-auth": "local",
  "@better-auth/expo": "local",
  "@dev-plugins/react-query": "local",
  "@expo-google-fonts/inter": "local",
  "@formatjs/intl-locale": "local",
  "@formatjs/intl-pluralrules": "local",
  "@formatjs/intl-relativetimeformat": "local",
  "@hookform/resolvers": "local",
  "@shopify/flash-list": "local",
  "@tanstack/query-async-storage-persister": "local",
  "@tanstack/react-query": "local",
  "@tanstack/react-query-devtools": "local",
  "@tanstack/react-query-persist-client": "local",
  "@tanstack/react-table": "local",
  "class-variance-authority": "local",
  cn: "local",
  expo: "local",
  "expo-apple-authentication": "local",
  "expo-application": "local",
  "expo-build-properties": "local",
  "expo-constants": "local",
  "expo-crypto": "local",
  "expo-dev-client": "local",
  "expo-font": "local",
  "expo-haptics": "local",
  "expo-image": "local",
  "expo-image-manipulator": "local",
  "expo-image-picker": "local",
  "expo-linking": "local",
  "expo-localization": "local",
  "expo-network": "local",
  "expo-router": "local",
  "expo-secure-store": "local",
  "expo-symbols": "local",
  "expo-system-ui": "local",
  "expo-web-browser": "local",
  "lucide-react": "local",
  next: "local",
  "next-intl": "local",
  "next-themes": "local",
  react: "local",
  "react-day-picker": "local",
  "react-dom": "local",
  "react-hook-form": "local",
  "react-native": "local",
  "react-native-gesture-handler": "local",
  "react-native-keyboard-controller": "local",
  "react-native-mmkv": "local",
  "react-native-nitro-modules": "local",
  "react-native-reanimated": "local",
  "react-native-safe-area-context": "local",
  "react-native-screens": "local",
  "react-native-worklets": "local",
  recharts: "local",
  "server-only": "local",
  "use-intl": "local",
  zod: "local",
  zustand: "local",
};

/** Only own scopes match by prefix. A vendor prefix such as `react` would class `react-ga4` local. */
const OWN_SCOPES = ["@app/"];

export function unclassed(
  packages: readonly string[],
  classes: Record<string, "egress" | "local">,
): string[] {
  return packages
    .filter((name) => !(name in classes) && !OWN_SCOPES.some((scope) => name.startsWith(scope)))
    .map((name) => `${name}: unclassed`);
}

/** A fork may delete the native app. */
const APPS = MOBILE ? ["apps/web", MOBILE_APP] : ["apps/web"];

const PACKAGE_NAMES = APPS.flatMap((app) =>
  Object.keys(
    (
      JSON.parse(readFileSync(join(ROOT, app, "package.json"), "utf8")) as {
        dependencies?: Record<string, string>;
      }
    ).dependencies ?? {},
  ),
);

async function leaks(exit: Exit): Promise<string[]> {
  if (!("send" in exit)) return [];
  const found: string[] = [];
  for (const canary of canaries())
    for (const secret of leaked(await exit.send(canary), canary.secrets, exit.carries))
      found.push(`${secret.kind} ${secret.value}`);
  return found;
}

describe("every way out of the apps is classed, and lets out what it carries alone", () => {
  it("classes each third-party package", () => {
    expect(unclassed(PACKAGE_NAMES, PACKAGES)).toEqual([]);
  });

  it("refuses a package no class names", () => {
    expect(
      unclassed(
        [...PACKAGE_NAMES, "planted-sdk", "react-ga4", "next-plausible", "react-native-onesignal"],
        PACKAGES,
      ),
    ).toEqual([
      "planted-sdk: unclassed",
      "react-ga4: unclassed",
      "next-plausible: unclassed",
      "react-native-onesignal: unclassed",
    ]);
  });

  for (const [name, exit] of Object.entries(EXITS).filter(
    (entry): entry is [string, Extract<Exit, { send: unknown }>] => "send" in entry[1],
  ))
    it(`lets out of ${name} no value of a class it does not carry, over ${CANARY_RUNS} canaries`, async () => {
      expect(await leaks(exit)).toEqual([]);
    });

  it("refuses an exit that lets a record out whole", async () => {
    expect((await leaks({ carries: [], send: ({ record }) => record })).length).toBeGreaterThan(0);
  });
});
