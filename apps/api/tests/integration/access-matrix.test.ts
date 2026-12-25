import { beforeEach, describe, expect, it } from "bun:test";
import {
  type AnsweredCode,
  API_ROUTES,
  type ApiError,
  ORGANIZATION_HEADER,
  type RouteEntry,
} from "@app/types";
import { AGENT_CAPABILITIES } from "@app/types/modules/agents/enums";
import {
  ORGANIZATION_ROLES,
  type OrganizationRole,
  PLATFORM_ADMIN_ROLE,
} from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import { clearTestUser, setTestUser } from "../helpers/auth-mock";
import { resetDb } from "../helpers/db";
import {
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
} from "../helpers/factories";
import {
  DELETE,
  GET,
  PATCH,
  POST,
  PUT,
  type RequestOptions,
  withAgent,
  withAuth,
} from "../helpers/request";
import { createTestApp } from "../helpers/test-app";

/**
 * Sends every operation to every kind of caller, with an id that names nothing
 * and an empty body, and holds the answer to its `API_ROUTES` entry alone.
 * A finer rule, such as an author's own row, is the module's to test.
 */
const app = createTestApp();

const SEND = { GET, POST, PATCH, PUT, DELETE } as const;
const NOWHERE = "00000000-0000-4000-8000-000000000000";

/** An owner's agent link: holding every capability, or none. */
const AGENTS = ["agent (owner, every capability)", "agent (owner, none)"] as const;
type Agent = (typeof AGENTS)[number];

/**
 * An owner in their own organization whose request names another (`ORGANIZATION_HEADER`): one more
 * of theirs, or one that is none of theirs, whose existence no answer tells (decision 0039).
 */
const NAMING = ["owner naming another of theirs", "owner naming another's"] as const;
type Naming = (typeof NAMING)[number];

type Caller = "nobody" | "person" | "platform admin" | OrganizationRole | Agent | Naming;

const isAgent = (caller: Caller): caller is Agent => (AGENTS as readonly string[]).includes(caller);
const isNaming = (caller: Caller): caller is Naming =>
  (NAMING as readonly string[]).includes(caller);

async function answerTo(key: string, caller: Caller) {
  const [method = "GET", template = ""] = key.split(" ");
  const path = template.replace(/\{\w+\}/g, NOWHERE);
  let options: RequestOptions = {};
  if (isAgent(caller)) {
    const user = await insertTestUser();
    const organization = await insertTestOrganization(user.id, "owner");
    const link = await insertTestAgentLink(user.id, organization.id, {
      capabilities: caller === "agent (owner, none)" ? [] : AGENT_CAPABILITIES,
    });
    options = withAgent(link.secret);
  } else if (isNaming(caller)) {
    const user = await insertTestUser();
    const own = await insertTestOrganization(user.id, "owner");
    const holder = caller === "owner naming another's" ? await insertTestUser() : user;
    const named = await insertTestOrganization(holder.id, "owner");
    await setTestUser(user, createTestSession(user.id, { activeOrganizationId: own.id }));
    options = withAuth({ headers: { [ORGANIZATION_HEADER]: named.id } });
  } else if (caller !== "nobody") {
    const outside = caller === "person" || caller === "platform admin";
    const user = await insertTestUser(
      caller === "platform admin" ? { role: PLATFORM_ADMIN_ROLE } : {},
    );
    const organization = outside ? null : await insertTestOrganization(user.id, caller);
    await setTestUser(
      user,
      createTestSession(user.id, { activeOrganizationId: organization?.id ?? null }),
    );
    options = withAuth();
  }
  const send = SEND[method as keyof typeof SEND];
  return method === "GET" || method === "DELETE"
    ? send<ApiError>(app, path, options)
    : (send as typeof POST)<ApiError>(app, path, {}, options);
}

function expected(entry: RouteEntry, caller: Caller): number | "through" {
  // The matrix signs nothing, so a vendor callback is always refused.
  if (entry.raw) return 401;
  if (entry.tenancy === "public") return "through";
  // Anyone but a platform admin gets a 404, as if nothing were served.
  if (entry.tenancy === "platform") return caller === "platform admin" ? "through" : 404;
  if (caller === "nobody") return 401;
  if (isAgent(caller)) {
    // The entry's field is read before the person's act: closed, absent or of a person, 401.
    if (entry.tenancy === "person" || !entry.agent || entry.agent === "never") return 401;
    if (entry.agent !== "read" && caller === "agent (owner, none)") return 403;
    return "through";
  }
  if (entry.tenancy === "person") return "through";
  if (caller === "person" || caller === "platform admin") return 403;
  if (isNaming(caller)) return caller === "owner naming another's" ? 403 : "through";
  if (entry.act && !may(entry.act, caller)) return 403;
  return "through";
}

function refusalOf(caller: Caller): AnsweredCode {
  if (isAgent(caller)) return "AGENT_CAPABILITY_MISSING";
  return caller === "person" || caller === "platform admin" || isNaming(caller)
    ? "NO_ACTIVE_ORGANIZATION"
    : "FORBIDDEN";
}

const CALLERS: Caller[] = [
  "nobody",
  "person",
  "platform admin",
  ...ORGANIZATION_ROLES,
  ...AGENTS,
  ...NAMING,
];

describe("the access matrix", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  for (const [key, entry] of Object.entries(API_ROUTES) as [string, RouteEntry][]) {
    for (const caller of CALLERS) {
      const verdict = expected(entry, caller);
      it(`${key} ${verdict === "through" ? "lets" : "refuses"} ${caller}`, async () => {
        const { status, json } = await answerTo(key, caller);
        if (verdict === "through") {
          expect(status).not.toBe(401);
          expect([json?.code]).not.toContainAnyValues(["FORBIDDEN", "NO_ACTIVE_ORGANIZATION"]);
        } else {
          expect(status).toBe(verdict);
          if (verdict === 404) expect(json?.code).toBe("NOT_FOUND");
          if (verdict === 403) expect(json?.code).toBe(refusalOf(caller));
        }
      });
    }
  }
});
