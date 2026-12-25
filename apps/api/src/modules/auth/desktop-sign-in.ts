import { createHash, randomBytes } from "node:crypto";
import { LIMITS } from "@app/types";
import {
  desktopExchangeSchema,
  desktopRequestSchema,
  desktopReturnAddress,
} from "@app/types/modules/auth/desktop";
import { sameInConstantTime } from "@app/utils/secrets";
import { MINUTE } from "@app/utils/time";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { authRefusal } from "./refusal";
import { refusalOf } from "./standing";

/**
 * The desktop app's sign-in by the system's browser (`docs/desktop.md`). The browser's
 * session agrees and is answered an address holding a one-time code; the app exchanges the code,
 * with the verifier only it holds, for a session of its own, sent in the cookie alone.
 *
 * Not `@better-auth/electron`: it signs in without asking the person, answers the session's token
 * in the body, keeps its code readable, and starts the session's absolute lifetime again.
 */

/** Of the code its hash alone, and of the person nothing but their browser's session. */
const agreementSchema = z.object({ sessionId: z.uuid(), codeChallenge: z.string() });

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");
const identifierOf = (code: string) => `desktop:${sha256(code)}`;

/** One answer for every refusal: whoever holds a code is told no more. */
const refused = () => authRefusal("UNAUTHORIZED", "This sign-in has ended: start again in the app");

const authorize = createAuthEndpoint(
  "/desktop/authorize",
  { method: "POST", body: desktopRequestSchema, use: [sessionMiddleware] },
  async (ctx) => {
    const code = randomBytes(32).toString("base64url");
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: identifierOf(code),
      value: JSON.stringify({
        sessionId: ctx.context.session.session.id,
        codeChallenge: ctx.body.codeChallenge,
      } satisfies z.infer<typeof agreementSchema>),
      expiresAt: new Date(Date.now() + LIMITS.desktopCodeMinutes * MINUTE),
    });
    return ctx.json({ redirectTo: desktopReturnAddress(code, ctx.body.state) });
  },
);

interface AgreeingSession {
  id: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  activeOrganizationId?: string | null;
}

const token = createAuthEndpoint(
  "/desktop/token",
  { method: "POST", body: desktopExchangeSchema },
  async (ctx) => {
    const { adapter, internalAdapter } = ctx.context;
    // Taken whatever follows, so a code answers once; an expired one answers `null`.
    const taken = await internalAdapter.consumeVerificationValue(identifierOf(ctx.body.code));
    if (!taken) throw refused();
    const agreement = agreementSchema.parse(JSON.parse(taken.value));
    const challenge = sha256(ctx.body.codeVerifier);
    if (!sameInConstantTime(Buffer.from(challenge), Buffer.from(agreement.codeChallenge)))
      throw refused();

    const agreeing = await adapter.findOne<AgreeingSession>({
      model: "session",
      where: [{ field: "id", value: agreement.sessionId }],
    });
    if (!agreeing || agreeing.expiresAt.getTime() <= Date.now()) throw refused();
    const user = await internalAdapter.findUserById(agreeing.userId);
    if (!user || (await refusalOf({ session: agreeing, user }))) throw refused();

    // Its start is the browser's sign-in, so a session handed on never outlives `sessionMaxDays`.
    const session = await internalAdapter.createSession(
      user.id,
      false,
      { createdAt: agreeing.createdAt, activeOrganizationId: agreeing.activeOrganizationId },
      true,
    );
    await setSessionCookie(ctx, { session, user });
    return ctx.json({ signedIn: true });
  },
);

export const desktopSignIn = {
  id: "desktop-sign-in",
  endpoints: { authorizeDesktop: authorize, exchangeDesktopCode: token },
} satisfies BetterAuthPlugin;
