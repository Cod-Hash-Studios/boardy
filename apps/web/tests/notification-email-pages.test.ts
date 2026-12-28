import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import { metadata } from "@/app/[locale]/(email)/layout";
import { forgetPushKeys } from "@/lib/push/config";
import proxy from "@/proxy";
import { answerFetch } from "./helpers/fetch";

/** The email writes an internal path, and next-intl's routing redirects it to the locale's own pathname. */
describe("a notification email's links", () => {
  it("lead a product's path written behind a locale to that locale's own pathname", async () => {
    const id = "33333333-3333-4333-8333-333333333333";
    // The proxy's CSP reads the push configuration, here off.
    forgetPushKeys();
    answerFetch(async () => Response.json({ data: { push: { web: null } } }));
    const answer = await proxy(
      new NextRequest(`http://localhost:3000/en/admin/notifications/${id}`),
    );
    expect(answer.status).toBe(307);
    expect(new URL(answer.headers.get("location") ?? "").pathname).toBe(
      `/admin/notifications/${id}`,
    );
  });

  it("open pages that send no referrer, the token being in their address", () => {
    expect(metadata.referrer).toBe("no-referrer");
  });
});
