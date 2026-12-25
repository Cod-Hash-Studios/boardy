import { type AgentCapability, NEW_LINK_CAPABILITIES } from "@app/types/modules/agents/enums";
import type { OrganizationRole } from "@app/types/modules/auth/enums";
/** A new module adds its own `createTestX`/`insertTestX` pair here, with only the fields its tests need. */

import { and, eq, inArray } from "drizzle-orm";
import { type ClientAddress, clientAddressOf } from "../../src/common/client-ip";
import {
  agentLinkScope,
  agentLinks,
  boardNodes,
  boards as boardsTable,
  member as memberTable,
  organization as organizationTable,
  user as userTable,
} from "../../src/db/schema";
import type { Grant } from "../../src/db/tenant";
import { personActor } from "../../src/modules/audit";
import type { Caller } from "../../src/modules/auth/context";
import { db } from "./db";

/** Better Auth's ids are UUIDs too (`advanced.database.generateId`). */
function uid(): string {
  return crypto.randomUUID();
}
function now(): Date {
  return new Date();
}

/** Built through the one function that makes an address. */
export function testAddress(text: string): ClientAddress {
  const address = clientAddressOf(new Headers({ "x-forwarded-for": text }));
  if (address === null) throw new Error(`${text} is no address the API would read`);
  return address;
}

export interface TestUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  role: string;
  banned: boolean;
  banReason: string | null;
  banExpires: Date | null;
  locale: string;
  /** A guest's account (`modules/auth/sign-in-options.ts`). */
  isAnonymous: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TestSession {
  id: string;
  token: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
  activeOrganizationId: string | null;
  impersonatedBy: string | null;
}

export interface TestOrganization {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  metadata: string | null;
  createdAt: Date;
}

export function createTestUser(overrides: Partial<TestUser> = {}): TestUser {
  const id = uid();
  return {
    id,
    name: `Test User ${id}`,
    email: `${id}@test.dev`,
    emailVerified: true,
    image: null,
    role: "user",
    banned: false,
    banReason: null,
    banExpires: null,
    locale: "fr",
    isAnonymous: false,
    createdAt: now(),
    updatedAt: now(),
    ...overrides,
  };
}

export async function insertTestUser(overrides: Partial<TestUser> = {}): Promise<TestUser> {
  const user = createTestUser(overrides);
  await db.insert(userTable).values(user);
  return user;
}

export function createTestSession(
  userId: string,
  overrides: Partial<TestSession> = {},
): TestSession {
  return {
    id: uid(),
    token: `tok-${uid()}`,
    userId,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    createdAt: now(),
    updatedAt: now(),
    ipAddress: "127.0.0.1",
    userAgent: "bun-test",
    activeOrganizationId: null,
    impersonatedBy: null,
    ...overrides,
  };
}

export function createTestOrganization(
  overrides: Partial<TestOrganization> = {},
): TestOrganization {
  const id = uid();
  return {
    id,
    name: `Org ${id}`,
    slug: `org-${id}`,
    logo: null,
    metadata: null,
    createdAt: now(),
    ...overrides,
  };
}

export async function addTestMember(
  organizationId: string,
  userId: string,
  role = "editor",
): Promise<void> {
  await db.insert(memberTable).values({
    id: uid(),
    organizationId,
    userId,
    role,
    createdAt: now(),
  });
}

/** Typed, so a misspelt role does not compile and silently test an unknown role's refusal instead. */
export type TestRole = OrganizationRole | readonly OrganizationRole[];

/** Several roles are stored joined by commas. */
export const roleColumn = (role: TestRole): string =>
  typeof role === "string" ? role : role.join(",");

export async function insertTestOrganization(
  userId: string,
  role: TestRole = "owner",
  overrides: Partial<TestOrganization> = {},
): Promise<TestOrganization> {
  const org = createTestOrganization(overrides);
  await db.insert(organizationTable).values(org);
  await db.insert(memberTable).values({
    id: uid(),
    organizationId: org.id,
    userId,
    role: roleColumn(role),
    createdAt: now(),
  });
  return org;
}

export async function removeMembership(userId: string, organizationId: string): Promise<void> {
  await db
    .delete(memberTable)
    .where(and(eq(memberTable.userId, userId), eq(memberTable.organizationId, organizationId)));
}

/** For a test that calls a query or service directly, standing in for `grantAccess()`'s callers. */
export function grantTo(organizationId: string): Grant {
  return Object.freeze({ organizationId }) as unknown as Grant;
}

/** As `requireCaller()` resolves one. */
export function testCaller(user: TestUser, organizationId: string): Caller {
  return {
    user: user as unknown as Caller["user"],
    grant: grantTo(organizationId),
    actor: personActor(user, null),
    agent: null,
  } as unknown as Caller;
}

/** A zone at its page's corner, whose id it answers. */
export async function insertTestZone(
  organizationId: string,
  pageId: string,
  zone: { name?: string; w?: number; h?: number } = {},
): Promise<string> {
  const id = uid();
  const place = { x: 0, y: 0, w: 2000, h: 2000 };
  const values = {
    id,
    organizationId,
    pageId,
    kind: "zone" as const,
    depth: 0,
    name: "Onboarding",
  };
  await db.insert(boardNodes).values({ ...values, ...place, ...zone });
  return id;
}

export interface TestAgentLink {
  id: string;
  /** `cb_` and 43 characters of base64url, as `POST /api/v1/agent-links` answers it once. */
  secret: string;
}

async function boardProjects(ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ boardId: boardsTable.id, projectId: boardsTable.projectId })
    .from(boardsTable)
    .where(inArray(boardsTable.id, [...ids]));
}

/** A token as the API makes one: 32 random bytes, base64url. */
export function testAgentSecret(): string {
  return `cb_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
}

/**
 * An agent link of a member, written as `agents` writes one: its secret's SHA-256 alone, the
 * person's current `member.id` unless `memberId` names another (or `null`).
 */
export async function insertTestAgentLink(
  userId: string,
  organizationId: string,
  {
    projects = [],
    boards = [],
    capabilities = NEW_LINK_CAPABILITIES,
    revokedAt = null,
    memberId,
    name = "Claude Code · MacBook",
    whole = false,
  }: {
    projects?: readonly string[];
    boards?: readonly string[];
    capabilities?: readonly AgentCapability[];
    revokedAt?: Date | null;
    memberId?: string | null;
    name?: string;
    /** Opened on its person's whole account, as the consent's one press makes it (AGT-03). */
    whole?: boolean;
  } = {},
): Promise<TestAgentLink> {
  const [held] = await db
    .select({ id: memberTable.id })
    .from(memberTable)
    .where(and(eq(memberTable.userId, userId), eq(memberTable.organizationId, organizationId)));
  const secret = testAgentSecret();
  const [link] = await db
    .insert(agentLinks)
    .values({
      organizationId,
      userId,
      memberId: memberId === undefined ? (held?.id ?? null) : memberId,
      kind: "folder",
      name,
      secretHash: new Bun.CryptoHasher("sha256").update(secret).digest("hex"),
      capabilities: [...capabilities],
      revokedAt,
      whole,
    })
    .returning({ id: agentLinks.id });
  if (!link) throw new Error("no agent link");
  const entries = [
    ...projects.map((projectId) => ({ organizationId, agentLinkId: link.id, projectId })),
    ...(await boardProjects(boards)).map(({ boardId, projectId }) => ({
      organizationId,
      agentLinkId: link.id,
      projectId,
      boardId,
    })),
  ];
  if (entries.length > 0) await db.insert(agentLinkScope).values(entries);
  return { id: link.id, secret };
}
