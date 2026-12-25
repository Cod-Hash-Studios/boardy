import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import { routing } from "@/i18n/routing";
import { forgetPushKeys } from "@/lib/push/config";
import proxy from "@/proxy";
import { answerFetch } from "./helpers/fetch";

/**
 * A localized pathname reached with no cookie — a crawler keeps none — is
 * rewritten to its internal pathname, never redirected to itself. What the
 * served build adds on top (a rewrite proxied when the server listens by a
 * loopback name Next renames) is `tests/preview.test.ts`'s.
 */
describe("a localized pathname asked with no cookie", () => {
  const localized = Object.entries(routing.pathnames).flatMap(([internal, paths]) =>
    typeof paths === "string" || internal.includes("[") ? [] : [[internal, paths.fr] as const],
  );

  for (const [internal, french] of localized) {
    it(`/fr${french} is rewritten to /fr${internal}, or answered, never sent to itself`, async () => {
      forgetPushKeys();
      answerFetch(async () => Response.json({ data: { push: { web: null } } }));
      const answer = await proxy(new NextRequest(`http://localhost:3000/fr${french}`));
      const location = answer.headers.get("location");
      if (location !== null) expect(new URL(location).pathname).not.toBe(`/fr${french}`);
      const rewrite = answer.headers.get("x-middleware-rewrite");
      if (french !== internal) expect(new URL(rewrite ?? "").pathname).toBe(`/fr${internal}`);
    });
  }
});
