import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import { routing } from "@/i18n/routing";
import { forgetPushKeys } from "@/lib/push/config";
import proxy from "@/proxy";
import { answerFetch } from "./helpers/fetch";

/**
 * A page asked with no cookie, as a crawler keeps none, is rewritten to its internal pathname,
 * never redirected to itself. What the served build adds on top (a rewrite proxied when the server
 * listens by a loopback name Next renames) is `tests/preview.test.ts`'s.
 */
describe("a page asked with no cookie", () => {
  const pages = Object.entries(routing.pathnames).flatMap(([internal, path]) =>
    internal.includes("[") ? [] : [[internal, typeof path === "string" ? path : path.en] as const],
  );

  for (const [internal, address] of pages) {
    it(`${address} is rewritten to ${internal}, or answered, never sent to itself`, async () => {
      forgetPushKeys();
      answerFetch(async () => Response.json({ data: { push: { web: null } } }));
      const answer = await proxy(new NextRequest(`http://localhost:3000${address}`));
      const location = answer.headers.get("location");
      if (location !== null) expect(new URL(location).pathname).not.toBe(address);
      const rewrite = answer.headers.get("x-middleware-rewrite");
      if (address !== internal)
        expect(new URL(rewrite ?? "http://none").pathname).toBe(`/en${internal}`);
    });
  }
});
