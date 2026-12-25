import { afterEach, describe, expect, it } from "bun:test";
import { CONSENT_COOKIE, CONSENT_VERSION, type ConsentChoice } from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { createVitalReporter } from "@/components/web-vitals";

/**
 * The door keeps its client for the page's life, and Bun shares modules between test files.
 * So each test loads its own door and real SDK, whose requests are the beacons counted.
 */
type Door = typeof import("@/lib/analytics/door");

const KEY = "phc_test_project_key";
const ORIGIN = "http://localhost:3000";

/** The module's `posthog` is shared, and another file's earlier `init()` would keep its `before_send`. */
type Sdk = Awaited<ReturnType<NonNullable<Parameters<Door["startAnalytics"]>[1]>>>;
const ownSdk = async () => {
  const { PostHog } = await import("posthog-js/dist/module.no-external");
  return { posthog: new PostHog() } as Sdk;
};

async function ownDoor(): Promise<Door> {
  return (await import(`../src/lib/analytics/door.ts?case=${crypto.randomUUID()}`)) as Door;
}

function decide(choice: ConsentChoice) {
  // biome-ignore lint/suspicious/noDocumentCookie: the test writes the consent the banner would.
  document.cookie = `${CONSENT_COOKIE}=${consentCookieValue({ choice, version: CONSENT_VERSION, decidedAt: Date.now() })}; Path=/`;
}

type Sent = { url: string; events: { event: string; properties: Record<string, unknown> }[] };

/** Decoded as the relay decodes them (`?compression=base64`, `lib/analytics/relay.ts`). */
function beacons() {
  const bodies: Promise<Sent>[] = [];
  const original = navigator.sendBeacon;
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, body: Blob | string) => {
      bodies.push(
        (async () => {
          const text = typeof body === "string" ? body : await body.text();
          const json =
            new URL(url).searchParams.get("compression") === "base64" ? atob(text) : text;
          const { batch } = JSON.parse(json) as { batch: Sent["events"] };
          return { url, events: batch };
        })(),
      );
      return true;
    },
  });
  return {
    sent: () => Promise.all(bodies),
    restore: () =>
      Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: original }),
  };
}

let restore = () => {};

afterEach(() => {
  restore();
  // biome-ignore lint/suspicious/noDocumentCookie: the test empties the consent it wrote.
  document.cookie = `${CONSENT_COOKIE}=; Path=/; Max-Age=0`;
  localStorage.clear();
});

const LCP = { name: "LCP", value: 1834.6, rating: "good" } as const;
const CLS = { name: "CLS", value: 0.1234, rating: "needs-improvement" } as const;

describe("a Web Vital", () => {
  it("leaves nothing before the consent, nor once refused", async () => {
    const door = await ownDoor();
    const seen = beacons();
    restore = seen.restore;
    door.setPage({ origin: ORIGIN, pattern: "/invoices" });
    const report = createVitalReporter({ share: 1, send: door.trackVital });
    report(LCP);
    expect(await door.startAnalytics(KEY, ownSdk)).toBeNull();
    decide("denied");
    report(CLS);
    expect(await seen.sent()).toEqual([]);
  });

  it("is sent once granted, by a beacon, under the route the document landed on", async () => {
    const door = await ownDoor();
    const seen = beacons();
    restore = seen.restore;
    decide("granted");
    door.setPage({ origin: ORIGIN, pattern: "/invoices" });
    expect(await door.startAnalytics(KEY, ownSdk)).not.toBeNull();
    // CLS and INP cover the whole document but are reported under the route current when the page hides.
    door.setPage({ origin: ORIGIN, pattern: "/invoices/[id]" });
    const report = createVitalReporter({ share: 1, send: door.trackVital });
    report(LCP);
    report(CLS);
    report({ name: "TTFB", value: 80, rating: "good" });
    const vitals = (await seen.sent()).flatMap(({ url, events }) =>
      events
        .filter(({ event }) => event === "web_vital_measured")
        .map(({ properties }) => ({
          relayed: new URL(url).pathname.startsWith("/api/usage/"),
          metric: properties.metric,
          value: properties.value,
          rating: properties.rating,
          pathname: properties.$pathname,
          url: properties.$current_url,
        })),
    );
    expect(vitals).toEqual([
      {
        relayed: true,
        metric: "LCP",
        value: 1835,
        rating: "good",
        pathname: "/invoices",
        url: `${ORIGIN}/invoices`,
      },
      {
        relayed: true,
        metric: "CLS",
        value: 123,
        rating: "needs-improvement",
        pathname: "/invoices",
        url: `${ORIGIN}/invoices`,
      },
    ]);
  });

  it("is not measured on a document load outside the share", async () => {
    const door = await ownDoor();
    const seen = beacons();
    restore = seen.restore;
    decide("granted");
    door.setPage({ origin: ORIGIN, pattern: "/invoices" });
    await door.startAnalytics(KEY, ownSdk);
    const report = createVitalReporter({ share: 0.5, random: () => 0.9, send: door.trackVital });
    report(LCP);
    expect(
      (await seen.sent())
        .flatMap(({ events }) => events)
        .filter(({ event }) => event === "web_vital_measured"),
    ).toEqual([]);
  });
});
