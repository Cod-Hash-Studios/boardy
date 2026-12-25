import { afterEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { CONSENT_COOKIE, CONSENT_VERSION, type ConsentChoice } from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { SECOND } from "@app/utils/time";

/**
 * The door keeps its client for the page's life, and Bun shares modules between test files.
 * So this file loads its own copy of the door, with an SDK load it resolves itself.
 */
type Door = typeof import("@/lib/analytics/door");
type Sdk = Awaited<ReturnType<NonNullable<Parameters<Door["startAnalytics"]>[1]>>>;

const KEY = "phc_test_project_key";
const VENDOR_STORE = `ph_${KEY}_posthog`;

async function ownDoor(): Promise<Door> {
  return (await import(`../src/lib/analytics/door.ts?case=${crypto.randomUUID()}`)) as Door;
}

function decide(choice: ConsentChoice) {
  // biome-ignore lint/suspicious/noDocumentCookie: the test writes the consent the banner would.
  document.cookie = `${CONSENT_COOKIE}=${consentCookieValue({ choice, version: CONSENT_VERSION, decidedAt: Date.now() })}; Path=/`;
}

function deferredSdk() {
  const seen = { initialised: 0 };
  const posthog = {
    init: () => {
      seen.initialised += 1;
      localStorage.setItem(VENDOR_STORE, "{}");
    },
  };
  const { promise, resolve } = Promise.withResolvers<Sdk>();
  return {
    seen,
    load: () => promise,
    arrive: () => resolve({ posthog } as unknown as Sdk),
  };
}

afterEach(() => {
  setSystemTime();
  // biome-ignore lint/suspicious/noDocumentCookie: the test empties the consent it wrote.
  document.cookie = `${CONSENT_COOKIE}=; Path=/; Max-Age=0`;
  localStorage.clear();
});

/**
 * posthog-js writes its cookie on the widest parent domain (`cross_subdomain_cookie`, on by default).
 * An expiry without `Domain` leaves that cookie.
 */
describe("the domains the vendor's cookies are expired on", () => {
  it("names the host and each parent domain, widest last", async () => {
    const { vendorCookieDomains } = await ownDoor();
    expect(vendorCookieDomains("app.eu.example.com")).toEqual([
      "app.eu.example.com",
      "eu.example.com",
      "example.com",
    ]);
    expect(vendorCookieDomains("example.com")).toEqual(["example.com"]);
  });

  it("names none for a host with no parent: a bare name, an address", async () => {
    const { vendorCookieDomains } = await ownDoor();
    for (const host of ["localhost", "127.0.0.1", "[::1]", ""])
      expect(vendorCookieDomains(host)).toEqual([]);
  });
});

describe("a refusal on a page that never loaded the SDK", () => {
  it("expires the vendor's cookie standing on a parent domain", async () => {
    const door = await ownDoor();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
      "https://app.eu.example.test/",
    );
    // biome-ignore lint/suspicious/noDocumentCookie: the cookie the SDK writes, where it writes it.
    document.cookie = `${VENDOR_STORE}=%7B%7D; Domain=.example.test; Path=/`;
    // happy-dom drops a cookie only once its expiry is past, so the clock moves on before each read.
    const later = () => setSystemTime(new Date(Date.now() + SECOND));
    // The control: an expiry with no `Domain` leaves the parent's cookie.
    // biome-ignore lint/suspicious/noDocumentCookie: the expiry the door made before.
    document.cookie = `${VENDOR_STORE}=; Path=/; Max-Age=0`;
    later();
    expect(document.cookie).toBe(`${VENDOR_STORE}=%7B%7D`);

    door.stopAnalytics();
    later();

    expect(document.cookie).toBe("");
  });
});

/** A chunk can fail to load after a deploy or a network cut. */
describe("an SDK that does not load", () => {
  it("starts nothing, throws nothing at the caller, reports it, and a later grant tries again", async () => {
    const reported = spyOn(console, "error").mockImplementation(() => {});
    try {
      const door = await ownDoor();
      const sdk = deferredSdk();
      decide("granted");

      const started = await door.startAnalytics(KEY, () =>
        Promise.reject(new Error("Loading chunk 42 failed")),
      );

      expect(started).toBeNull();
      expect(reported.mock.calls.map(([line]) => String(line))).toEqual([
        expect.stringContaining("the analytics did not start"),
      ]);
      sdk.arrive();
      expect(await door.startAnalytics(KEY, sdk.load)).not.toBeNull();
      expect(sdk.seen.initialised).toBe(1);
    } finally {
      reported.mockRestore();
    }
  });
});

describe("a refusal while the SDK is still loading", () => {
  it("initialises and stores nothing once the import arrives, and a later grant starts it", async () => {
    const door = await ownDoor();
    const sdk = deferredSdk();

    decide("granted");
    const started = door.startAnalytics(KEY, sdk.load);
    decide("denied");
    door.stopAnalytics();
    sdk.arrive();

    expect(await started).toBeNull();
    expect(sdk.seen.initialised).toBe(0);
    // Only the vendor's key: earlier test files leave the app's own keys in localStorage.
    expect(localStorage.getItem(VENDOR_STORE)).toBeNull();

    decide("granted");
    expect(await door.startAnalytics(KEY, sdk.load)).not.toBeNull();
    expect(sdk.seen.initialised).toBe(1);
  });
});
