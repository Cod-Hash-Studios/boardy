import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { NextRequest } from "next/server";
import { buildCsp, PUSH_HOSTS } from "@/lib/csp";
import { forgetPushKeys, pushKeysRead, webPushKeys } from "@/lib/push/config";
import proxy from "@/proxy";
import { answerFetch } from "./helpers/fetch";

const WEB = {
  apiKey: "web-api-key",
  projectId: "app-push",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abc",
  vapidKey: "BPublicVapidKey",
};

async function policy(): Promise<string> {
  const answer = await proxy(new NextRequest("http://localhost:3000/fr"));
  return answer.headers.get("content-security-policy") ?? "";
}

// Cached per process, so it is forgotten before and after this file.
beforeEach(forgetPushKeys);
afterEach(forgetPushKeys);

describe("the proxy's CSP", () => {
  it("names Firebase's hosts while the API configures web push", async () => {
    answerFetch(async () => Response.json({ data: { push: { web: WEB } } }));
    const csp = await policy();
    for (const host of PUSH_HOSTS) expect(csp).toContain(host);
  });

  for (const [why, answer] of [
    ["the API configures none", () => Response.json({ data: { push: { web: null } } })],
    ["an older API sends no push", () => Response.json({ data: { auth: {} } })],
    ["the API does not answer", () => new Response(null, { status: 503 })],
  ] as const)
    it(`stays as it was when ${why}`, async () => {
      answerFetch(async () => answer());
      const csp = await policy();
      for (const host of PUSH_HOSTS) expect(csp).not.toContain(host);
    });
});

describe("the proxy's images", () => {
  it("allows the store's origin in img-src alone while the API names one", async () => {
    answerFetch(async () =>
      Response.json({
        data: { push: { web: null }, storage: { readOrigin: "https://store.example.test" } },
      }),
    );
    const csp = await policy();
    const images = csp.split("; ").find((part) => part.startsWith("img-src ")) ?? "";
    expect(images).toContain(" https://store.example.test");
    const connects = csp.split("; ").find((part) => part.startsWith("connect-src ")) ?? "";
    expect(connects).not.toContain("store.example.test");
  });

  for (const [why, answer] of [
    [
      "the API configures no store",
      () => Response.json({ data: { push: { web: null }, storage: { readOrigin: null } } }),
    ],
    ["an older API sends no storage", () => Response.json({ data: { push: { web: WEB } } })],
    ["the API does not answer", () => new Response(null, { status: 503 })],
  ] as const)
    it(`names no store when ${why}`, async () => {
      answerFetch(async () => answer());
      const csp = await policy();
      const images = csp.split("; ").find((part) => part.startsWith("img-src ")) ?? "";
      expect(images).toBe(
        buildCsp({ nonce: "n", isDev: false, httpsOnly: true })
          .split("; ")
          .find((part) => part.startsWith("img-src ")) ?? "no img-src",
      );
    });
});

describe("what is read, kept per process", () => {
  afterEach(() => setSystemTime());

  /** Each answer is held until the test releases it. */
  function api(...answers: (() => Response)[]) {
    let reads = 0;
    answerFetch(async () => {
      const answer = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      if (!answer) throw new Error("no answer left");
      return answer();
    });
    return () => reads;
  }
  const configured = () => Response.json({ data: { push: { web: WEB } } });
  const none = () => Response.json({ data: { push: { web: null } } });
  const down = () => new Response(null, { status: 503 });

  it("reads once for calls at once, on a cold start", async () => {
    const reads = api(configured);
    const answers = await Promise.all([webPushKeys(), webPushKeys(), webPushKeys()]);
    expect(answers).toEqual([WEB, WEB, WEB]);
    expect(reads()).toBe(1);
  });

  it("answers what it holds past a minute, reading again behind it", async () => {
    setSystemTime(new Date("2026-11-22T10:00:00Z"));
    const reads = api(configured, none);
    expect(await webPushKeys()).toEqual(WEB);
    setSystemTime(new Date("2026-11-22T10:01:01Z"));
    // Stale is answered at once: the proxy waits on the API only at a cold start.
    expect(await webPushKeys()).toEqual(WEB);
    await pushKeysRead();
    expect(reads()).toBe(2);
    expect(await webPushKeys()).toBeNull();
  });

  it("keeps the last value through a failed read, and tries again after ten seconds", async () => {
    setSystemTime(new Date("2026-11-22T10:00:00Z"));
    const reads = api(configured, down, configured);
    await webPushKeys();
    setSystemTime(new Date("2026-11-22T10:01:01Z"));
    await webPushKeys();
    await pushKeysRead();
    expect(reads()).toBe(2);
    setSystemTime(new Date("2026-11-22T10:01:09Z"));
    expect(await webPushKeys()).toEqual(WEB);
    expect(reads()).toBe(2);
    setSystemTime(new Date("2026-11-22T10:01:12Z"));
    expect(await webPushKeys()).toEqual(WEB);
    await pushKeysRead();
    expect(reads()).toBe(3);
  });
});
