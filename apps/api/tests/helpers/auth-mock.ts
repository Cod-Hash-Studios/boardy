/**
 * Stands in for Better Auth by faking `getSession()` only; the real `auth`
 * middleware runs. A request without `withAuth()` is anonymous even when a
 * user is set, so a forgotten credential gets a real 401.
 */

import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { env } from "../../src/config/env";
import { session as sessionTable, user as userTable } from "../../src/db/schema";
import type { HonoEnv } from "../../src/types";
import { db, isDbUnreachable } from "./db";
import {
  addTestMember,
  createTestSession,
  insertTestOrganization,
  insertTestUser,
  type TestOrganization,
  type TestRole,
  type TestSession,
  type TestUser,
} from "./factories";

/**
 * The stand-in's credential, a cookie named as the session's: an `Authorization` header on
 * `/api/v1` belongs to the agent door, never to a person.
 */
export const TEST_AUTH_COOKIE = `${env.sessionCookieName}=test-token`;

let currentToken: string | null = null;

/** Writes `session` (a fresh one by default) for an inserted `user`, and lets `withAuth()` carry its token. */
export async function setTestUser(user: TestUser, session?: TestSession): Promise<void> {
  const row = session ?? createTestSession(user.id);
  if (row.userId !== user.id)
    throw new Error(`setTestUser: the session belongs to ${row.userId}, not to ${user.id}`);
  await db.insert(sessionTable).values(row);
  currentToken = row.token;
}

/** Also switches back from the real instance. */
export function clearTestUser(): void {
  currentToken = null;
  realAuthActive = false;
}

type RealAuth = typeof import("../../src/modules/auth/config").auth;
let realAuth: RealAuth | null = null;
let realAuthActive = false;

export function registerRealAuth(instance: RealAuth): void {
  realAuth = instance;
}

/** Routes the current test's `/api/auth/*` and session lookups to the real Better Auth, until `clearTestUser()`. */
export function useRealAuth(): void {
  if (!realAuth) throw new Error("setup.ts did not register the real Better Auth instance");
  realAuthActive = true;
}

function hasCredential(headers?: Headers): boolean {
  return (headers?.get("cookie") ?? "").split(";").some((pair) => pair.trim() === TEST_AUTH_COOKIE);
}

type SessionPayload = { user: TestUser; session: TestSession } | null;

/**
 * As permissive as the real lookup: an unexpired session and its user, read now.
 * A ban is not checked, as Better Auth's `getSession` does not read `banned`.
 * Checking it here would hide the API's own ban check in `middleware.ts`.
 */
async function resolve(headers?: Headers): Promise<SessionPayload> {
  if (!currentToken || !hasCredential(headers)) return null;
  const [session] = await db
    .select()
    .from(sessionTable)
    .where(eq(sessionTable.token, currentToken));
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;
  const [user] = await db.select().from(userTable).where(eq(userTable.id, session.userId));
  if (!user) return null;
  return { user: user as TestUser, session: session as TestSession };
}

/**
 * The real `getSession` throws when its adapter fails. A double that only
 * returned `null` would leave the middleware's outage branch untested.
 */
function adapterFailure(): Error {
  const error = new Error("Failed to get session") as Error & { statusCode: number };
  error.name = "APIError";
  error.statusCode = 500;
  return error;
}

const mockAuth = {
  api: {
    getSession: async (opts?: { headers?: Headers; returnHeaders?: boolean }) => {
      if (realAuthActive && realAuth) {
        return realAuth.api.getSession(opts as Parameters<RealAuth["api"]["getSession"]>[0]);
      }
      // Without a token the real `getSession` returns `null` before touching the database.
      if (isDbUnreachable() && hasCredential(opts?.headers)) throw adapterFailure();
      const response = await resolve(opts?.headers);
      if (opts?.returnHeaders) return { headers: new Headers(), response };
      return response;
    },
  },
  /** Fails loudly, since the stand-in fakes no `/api/auth/*` endpoint. */
  handler: async (req: Request) => {
    if (realAuthActive && realAuth) return realAuth.handler(req);
    throw new Error(
      `${new URL(req.url).pathname} reached the Better Auth stand-in: call useRealAuth() in this test.`,
    );
  },
  $Infer: {} as {
    Session: { user: TestUser; session: TestSession };
  },
};

/** @public The name the instance it stands in for exports (`mock.module`, `setup.ts`). */
export const auth = mockAuth;

/** One more person of the organization, in place of whoever was signed in. */
export async function signInBeside(
  organizationId: string,
  role: "editor" | "commenter" | "viewer",
): Promise<TestUser> {
  const person = await insertTestUser();
  await addTestMember(organizationId, person.id, role);
  await setTestUser(person, createTestSession(person.id, { activeOrganizationId: organizationId }));
  return person;
}

/**
 * A new user with `role` in a new organization, signed in on it. `person`
 * overrides the user's own fields, their platform role among them.
 */
export async function signInMember(
  role: TestRole = "owner",
  { person = {} }: { person?: Partial<TestUser> } = {},
): Promise<{ user: TestUser; org: TestOrganization }> {
  const member = await insertTestUser(person);
  const org = await insertTestOrganization(member.id, role);
  await setTestUser(member, createTestSession(member.id, { activeOrganizationId: org.id }));
  return { user: member, org };
}

/**
 * Stands in for the membership guard `mount()` puts before `defineRoute()`, for a probe route that
 * is no operation of `API_ROUTES`: the session's organization, its membership unread.
 */
export const inSessionOrganization: MiddlewareHandler<HonoEnv> = async (c, next) => {
  c.set("organizationId", c.get("session")?.activeOrganizationId ?? undefined);
  await next();
};
