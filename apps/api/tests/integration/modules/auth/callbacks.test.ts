import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { like } from "drizzle-orm";
import { invitation, verification } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient, signUpWithOrganization } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * Better Auth calls some email callbacks inside its own `runWithTransaction`,
 * which `refuseInsideTransaction()` cannot see. It is safe only because the
 * Drizzle adapter opens no real transaction. Turning its transactions on
 * fails this test.
 */
const app = createTestApp();

/** Better Auth's own store, on the global it shares across copies (`@better-auth/core`, `context/global`). */
function betterAuthTransaction(): { open: boolean; real: boolean } {
  const global = (globalThis as Record<symbol, unknown>)[Symbol.for("better-auth:global")] as
    | {
        context: {
          adapterAsyncStorage?: {
            getStore():
              | { isTransactionActive: boolean; adapter: { options?: unknown } }
              | undefined;
          };
        };
      }
    | undefined;
  const store = global?.context.adapterAsyncStorage?.getStore();
  const options = store?.adapter.options as
    | { adapterConfig?: { transaction?: unknown } }
    | undefined;
  return {
    open: store?.isTransactionActive ?? false,
    real: options?.adapterConfig?.transaction !== false,
  };
}

/** Each email the dev sender logs (`[email:dev]`), with Better Auth's transaction as it was then. */
const sent: { to: string; open: boolean; real: boolean }[] = [];
/** The link each email carried, by its order: what a person follows. */
const links: string[] = [];
let spy: ReturnType<typeof spyOn> | null = null;

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  sent.length = 0;
  links.length = 0;
  spy = spyOn(console, "log").mockImplementation((line: unknown) => {
    const text = String(line);
    if (!text.startsWith("[email:dev]")) return;
    sent.push({ to: /to=(\S+)/.exec(text)?.[1] ?? text, ...betterAuthTransaction() });
    links.push(/url=(\S+)/.exec(text)?.[1] ?? "");
  });
});

afterEach(() => {
  spy?.mockRestore();
  spy = null;
});

describe("Better Auth's callbacks send outside any real transaction", () => {
  it("signs in, invites, deletes an account and changes an address, each email sent with nothing held open", async () => {
    const owner = await signUpWithOrganization(app, "owner@example.test", "Acme");
    await owner.client.call("/api/auth/organization/invite-member", {
      email: "guest@example.test",
      role: "editor",
    });
    expect(await db.select({ id: invitation.id }).from(invitation)).toHaveLength(1);

    const person = new RealAuthClient(app);
    await person.signIn("leaving@example.test");
    expect((await person.call("/api/auth/delete-user", {})).status).toBe(200);
    const [pending] = await db
      .select({ identifier: verification.identifier })
      .from(verification)
      .where(like(verification.identifier, "delete-account-%"));
    const token = pending?.identifier.slice("delete-account-".length);
    await person.call(`/api/auth/delete-user/callback?token=${token}`);

    // A change of address: its confirmation to the address held, then the
    // new address's proof, sent once the confirmation is followed.
    expect(
      (await owner.client.call("/api/auth/change-email", { newEmail: "moved@example.test" }))
        .status,
    ).toBe(200);
    const confirmation = new URL(links.at(-1) ?? "");
    expect((await owner.client.send(`${confirmation.pathname}${confirmation.search}`)).status).toBe(
      302,
    );

    // Every email, sent outside Better Auth's `runWithTransaction`.
    const outside = (to: string) => ({ to, open: false, real: false });
    expect(sent).toEqual([
      outside("owner@example.test"),
      outside("guest@example.test"),
      outside("leaving@example.test"),
      outside("leaving@example.test"),
      outside("leaving@example.test"),
      outside("owner@example.test"),
      outside("moved@example.test"),
    ]);
  });
});
