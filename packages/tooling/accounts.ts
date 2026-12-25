/**
 * Makes accounts through the API as a person would, for the seed. Each
 * session sends its own `x-forwarded-for`, so seeded accounts never share a
 * per-address budget.
 */

import { createHash } from "node:crypto";

export interface Session {
  email: string;
  userId: string;
  organizationId: string | null;
  /** Sent as `If-Match` by a rename. */
  revision: number;
  send: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<Response>;
}

/**
 * A /64 of IPv6's documentation prefix, since budgets key on the /64. It is
 * public because the API ignores private `x-forwarded-for` entries, and the
 * IPv4 documentation ranges are too small to keep tests apart.
 */
export function testClientAddress(seed: string): string {
  const digest = createHash("sha256").update(seed).digest();
  const group = (at: number) => ((digest[at] ?? 0) * 256 + (digest[at + 1] ?? 0)).toString(16);
  return `2001:db8:${group(0)}:${group(2)}::1`;
}

export function cookieJar() {
  const cookies = new Map<string, string>();
  return {
    keep(response: Response) {
      for (const line of response.headers.getSetCookie()) {
        const [pair = ""] = line.split(";");
        const at = pair.indexOf("=");
        if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
      }
    },
    header: () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
  };
}

export type Fetcher = (url: URL, init: RequestInit) => Promise<Response>;

/** An API test passes its own `fetcher`, so a contract change these steps rely on fails a suite. */
export async function signIn(
  origin: string,
  email: string,
  otp: string,
  fetcher: Fetcher = fetch,
): Promise<Session> {
  const jar = cookieJar();
  const address = testClientAddress(email);
  const send = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const response = await fetcher(new URL(path, origin), {
      method,
      headers: {
        origin,
        "x-forwarded-for": address,
        cookie: jar.header(),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
    jar.keep(response);
    return response;
  };
  await expectOk(
    send("POST", "/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" }),
  );
  await expectOk(send("POST", "/api/auth/sign-in/email-otp", { email, otp }));
  const me = (await (await expectOk(send("GET", "/api/v1/me"))).json()) as {
    data: { id: string; revision: number };
  };
  return { email, userId: me.data.id, organizationId: null, revision: me.data.revision, send };
}

/** An agent link's sender: its bearer, never a cookie, so one identity a call (§1.2). */
export interface AgentSession {
  linkId: string;
  send: Session["send"];
}

/**
 * Sends as an agent link: the bearer alone and no cookie jar, or
 * the API refuses both identities at once. The secret stays in this closure, for the run alone.
 */
export function agentSession(
  origin: string,
  linkId: string,
  secret: string,
  fetcher: Fetcher = fetch,
): AgentSession {
  const address = testClientAddress(`agent:${linkId}`);
  const send = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetcher(new URL(path, origin), {
      method,
      headers: {
        origin,
        "x-forwarded-for": address,
        authorization: `Bearer ${secret}`,
        // Always a type, a body-less POST's too: the CSRF guard reads a missing one as a form.
        "content-type": "application/json",
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
  return { linkId, send };
}

export async function expectOk(pending: Promise<Response>): Promise<Response> {
  const response = await pending;
  if (!response.ok) {
    const url = new URL(response.url || "http://unknown");
    throw new Error(`${url.pathname} answered ${response.status}: ${await response.text()}`);
  }
  return response;
}

/**
 * The onboarding, as a person finishes it (ONB-01): the name, and an organization of their own, the one
 * given or one named after them, since a person holds none until they make one (decision 0027).
 */
export async function setUp(
  session: Session,
  name: string,
  organization?: { name: string; slug: string },
): Promise<Session> {
  const landing = (await (
    await expectOk(
      session.send("POST", "/api/v1/onboarding", {
        name,
        organizationName: organization?.name ?? `Organisation de ${name}`,
      }),
    )
  ).json()) as { data: { id: string | null } };
  const me = (await (await expectOk(session.send("GET", "/api/v1/me"))).json()) as {
    data: { revision: number };
  };
  return { ...session, revision: me.data.revision, organizationId: landing.data.id };
}

export async function invite(
  owner: Session,
  member: Session,
  role: "admin" | "editor",
): Promise<Session> {
  if (!owner.organizationId) throw new Error(`${owner.email} has no organization to invite into`);
  const invitation = (await (
    await expectOk(
      owner.send("POST", "/api/auth/organization/invite-member", {
        email: member.email,
        role,
        organizationId: owner.organizationId,
      }),
    )
  ).json()) as { id: string };
  await expectOk(
    member.send("POST", "/api/auth/organization/accept-invitation", {
      invitationId: invitation.id,
    }),
  );
  await expectOk(
    member.send("POST", "/api/auth/organization/set-active", {
      organizationId: owner.organizationId,
    }),
  );
  return { ...member, organizationId: owner.organizationId };
}
