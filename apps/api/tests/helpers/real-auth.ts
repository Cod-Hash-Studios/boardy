import type { Hono } from "hono";
import type { HonoEnv } from "../../src/types";

/**
 * A browser-like client for tests that run through the real Better Auth
 * (`useRealAuth()`): it keeps the cookies the API sets and sends the `Origin`
 * Better Auth requires on every non-GET request.
 */
export class RealAuthClient {
  private readonly cookies = new Map<string, string>();

  /** Sent on every request, as a browser sends its own (client address, `Accept-Language`, `Referer`). */
  readonly headers: Record<string, string> = {};

  private readonly app: Hono<HonoEnv>;
  private readonly origin: string;

  constructor(app: Hono<HonoEnv>, origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000") {
    this.app = app;
    this.origin = origin;
  }

  cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  /** For an answer that may not be JSON, such as a plain-text 404 or a redirect. */
  async send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers({ origin: this.origin, ...this.headers });
    new Headers(init.headers).forEach((value, key) => {
      headers.set(key, value);
    });
    if (this.cookies.size > 0) headers.set("cookie", this.cookieHeader());
    const response = await this.app.request(`http://localhost${path}`, { ...init, headers });
    this.keepCookies(response);
    return response;
  }

  private keepCookies(response: Response): void {
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0] ?? "";
      const separator = pair.indexOf("=");
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
  }

  /** GET without a body, POST with one. `extra` headers apply to this request only. */
  async call<T = unknown>(
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = body === undefined ? "GET" : "POST",
  ): Promise<{ status: number; json: T; headers: Headers }> {
    const headers: Record<string, string> = { origin: this.origin, ...this.headers, ...extra };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.cookies.size > 0) headers.cookie = this.cookieHeader();
    const response = await this.app.request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    this.keepCookies(response);
    const text = await response.text();
    return {
      status: response.status,
      json: (text ? JSON.parse(text) : null) as T,
      headers: response.headers,
    };
  }

  patch<T = unknown>(
    path: string,
    body: unknown,
    revision: number,
  ): Promise<{ status: number; json: T; headers: Headers }> {
    return this.call<T>(path, body, { "if-match": `"${revision}"` }, "PATCH");
  }

  /** Requests a code and signs in with `AUTH_TEST_OTP`, creating the account on first use. */
  async signIn(email: string): Promise<{ status: number; headers: Headers }> {
    await this.call("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    return this.call("/api/auth/sign-in/email-otp", { email, otp: testOtp() });
  }
}

/** A person signed in by their address, in no organization of their own yet. */
export async function signedIn(app: Hono<HonoEnv>, email: string): Promise<RealAuthClient> {
  const client = new RealAuthClient(app);
  const { status } = await client.signIn(email);
  if (status !== 200) throw new Error(`sign-in of ${email} answered ${status}`);
  return client;
}

/**
 * A signed-in person with an organization of their own active, as the onboarding leaves them, named
 * `organizationName` so a test reads it by its name.
 */
export async function signUpWithOrganization(
  app: Hono<HonoEnv>,
  email: string,
  organizationName: string,
): Promise<{ client: RealAuthClient; organizationId: string; userId: string }> {
  const client = new RealAuthClient(app);
  const signedIn = await client.signIn(email);
  if (signedIn.status !== 200) throw new Error(`sign-in answered ${signedIn.status}`);
  // A person holds no organization until they make one (decision 0027): this is the onboarding's.
  const created = await client.call<{ id: string }>("/api/auth/organization/create", {
    name: organizationName,
    slug: `${organizationName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${crypto.randomUUID().slice(0, 8)}`,
  });
  if (created.status !== 200) throw new Error(`organization/create answered ${created.status}`);
  const organizationId = created.json.id;
  const me = await client.call<{ data: { id: string } }>("/api/v1/me");
  return { client, organizationId, userId: me.json.data.id };
}

/** Another organization, the active one kept. */
export async function createSecondOrganization(
  client: RealAuthClient,
  name = "Second",
): Promise<string> {
  const created = await client.call<{ id: string }>("/api/auth/organization/create", {
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    keepCurrentActiveOrganization: true,
  });
  if (created.status !== 200) throw new Error(`organization/create answered ${created.status}`);
  return created.json.id;
}

export function testOtp(): string {
  const otp = process.env.AUTH_TEST_OTP;
  if (!otp) throw new Error("AUTH_TEST_OTP is not set in apps/api/.env.test");
  return otp;
}
