import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { API_ROUTES, type AuditAction, type CodeOfStatus, type RouteEntry } from "@app/types";
import { AGENT_CAPABILITIES } from "@app/types/modules/agents/enums";
import { and, eq, isNull, sql } from "drizzle-orm";
import { auditLog, boardPages, boards, projects } from "../../src/db/schema";
import { expectFail } from "./assertions";
import { setTestUser } from "./auth-mock";
import { db } from "./db";
import {
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
  type TestOrganization,
  type TestUser,
} from "./factories";
import { sendAsBearer } from "./request";

/**
 * A module's cross-organization isolation block, built from a declaration.
 * Each case runs first as an outsider, who is refused or sees nothing and
 * changes nothing, then as the row's owner, who succeeds. The owner's run is
 * the control: without it, a request refused for another reason (a missing
 * `If-Match`, a bad body) would pass for isolation.
 *
 * A declaration lives in `<module>.isolation.ts`, so `isolation.test.ts` can
 * import them all without running them and refuse an operation no case covers.
 */

/** The outsider belongs to another organization, the insider to the row's. */
export type Sender = "outsider" | "insider";

/**
 * Alice owns A and is the insider, Bob owns B and is the outsider. A case's
 * `send()` signs in through `signInSender()`, so no copy gets the active organization wrong.
 */
export interface TwoOrganizations {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
}

export async function twoOrganizations(
  organizations: { a?: Partial<TestOrganization>; b?: Partial<TestOrganization> } = {},
): Promise<TwoOrganizations> {
  const alice = await insertTestUser();
  const orgA = await insertTestOrganization(alice.id, "owner", organizations.a);
  const bob = await insertTestUser();
  const orgB = await insertTestOrganization(bob.id, "owner", organizations.b);
  return { alice, orgA, bob, orgB };
}

/**
 * The agent pass of a case whose entry opens agents: its insider
 * sent again as an agent link of Alice's scoped to another project, then to a new board of each of
 * her projects, both kept out as the outsider is; then scoped to all her projects, let in.
 */
type AgentPass = "elsewhere" | "one-board" | "whole";
let agentPass: AgentPass | null = null;

async function liveProjectsOf(organizationId: string): Promise<string[]> {
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), isNull(projects.archivedAt)));
  return rows.map((row) => row.id);
}

async function newBoard(organizationId: string, projectId: string): Promise<string> {
  const [row] = await db
    .insert(boards)
    .values({ organizationId, projectId, name: "Autre tableau" })
    .returning({ id: boards.id });
  if (!row) throw new Error("no board");
  await db
    .insert(boardPages)
    .values({ organizationId, boardId: row.id, name: "Page 1", position: 0 });
  return row.id;
}

/** The pass judges a link's scope: its links hold every capability, `invite` included. */
const EVERY = AGENT_CAPABILITIES;

/** A link of the person, scoped as the pass says; `whole`: their whole account, as AGT-03 makes it. */
async function linkFor(user: TestUser, org: TestOrganization, pass: AgentPass): Promise<string> {
  const held = await liveProjectsOf(org.id);
  if (pass === "whole")
    return (await insertTestAgentLink(user.id, org.id, { whole: true, capabilities: EVERY }))
      .secret;
  if (pass === "one-board") {
    const each = await Promise.all(held.map((projectId) => newBoard(org.id, projectId)));
    return (await insertTestAgentLink(user.id, org.id, { boards: each, capabilities: EVERY }))
      .secret;
  }
  const [elsewhere] = await db
    .insert(projects)
    .values({ organizationId: org.id, name: "Ailleurs", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!elsewhere) throw new Error("no project");
  return (
    await insertTestAgentLink(user.id, org.id, { projects: [elsewhere.id], capabilities: EVERY })
  ).secret;
}

/**
 * Signs the sender in. `through: "agent"` sends as a link of theirs on their whole account, for a
 * write only an agent makes (a screen's); during the agent pass, the insider is the pass's link.
 */
export async function signInSender(
  world: TwoOrganizations,
  sender: Sender,
  { through }: { through?: "agent" } = {},
): Promise<void> {
  const [user, org] = sender === "insider" ? [world.alice, world.orgA] : [world.bob, world.orgB];
  await setTestUser(user, createTestSession(user.id, { activeOrganizationId: org.id }));
  if (agentPass && sender === "insider") sendAsBearer(await linkFor(user, org, agentPass));
  else sendAsBearer(through === "agent" ? await linkFor(user, org, "whole") : null);
}

export interface Answer {
  status: number;
  json: unknown;
}

/** Typed as 404 so a case weakened to 403 does not compile ("A row of another organization is a 404"). */
export interface NotFound {
  status: 404;
  code: CodeOfStatus<404>;
}

/**
 * Better Auth's refusals, which this API does not choose. Its 403 on another
 * person's invitation is earned by the id, so it does not leak existence.
 */
export type BetterAuthRefusal =
  | { status: 400; code: `${string}_NOT_FOUND` }
  | { status: 403; code: "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION" };

export type Expectation<World> =
  | { refuses: NotFound }
  | { refusedByBetterAuth: BetterAuthRefusal }
  /** A 2xx read without the row. `shows` tells whether an answer holds it. */
  | { hides: { shows: (json: unknown, world: World) => boolean } }
  /** A 2xx write that lands in the outsider's own organization. */
  | { confines: true };

export interface IsolationCase<World> {
  /** `METHOD /path` as `API_ROUTES` keys it, or a Better Auth `/api/auth/<path>`. */
  operation: string;
  variant?: string;
  /** Sends the same request for both senders. */
  send(world: World, sender: Sender): Promise<Answer>;
  expect: Expectation<World>;
  /**
   * Re-reads the rows the operation could change. The insider's write must
   * change it, which proves the read observes the write. Required of every write.
   */
  state?(world: World): Promise<unknown>;
  /**
   * The audit action the insider's write records in its transaction. While
   * audit inserts fail, the write must fail and change nothing. Required of every `/api/v1` write.
   */
  audits?: AuditAction;
  /** How many entries that write records, one when absent: a write on two pages tells each. */
  auditsTimes?: number;
  /**
   * A link scoped to a board of the row's project gets in (§2.5: a board's link reads its project's
   * variables sheet, which the board's address serves anyway); every other case keeps it out.
   */
  boardScopeReads?: true;
}

export interface IsolationSuite<World> {
  module: string;
  /** Empties the database and picks the auth mode, before `arrange`. */
  reset(): Promise<void>;
  arrange(): Promise<World>;
  cases: IsolationCase<World>[];
}

const succeeded = (status: number) => status >= 200 && status < 300;

export function titleOf(isolationCase: IsolationCase<unknown>): string {
  const variant = isolationCase.variant ? ` (${isolationCase.variant})` : "";
  return `${isolationCase.operation}${variant}: another organization is kept out, its own gets in`;
}

/** `more` holds what a declaration cannot say, such as a filter that must narrow within the tenant. */
export function describeIsolation<World>(suite: IsolationSuite<World>, more?: () => void): void {
  describe("cross-organization isolation", () => {
    beforeEach(async () => {
      agentPass = null;
      sendAsBearer(null);
      await suite.reset();
    });
    // A worker runs the next file in this process: no case's bearer outlives it.
    afterEach(() => {
      agentPass = null;
      sendAsBearer(null);
    });
    for (const isolationCase of suite.cases) {
      it(titleOf(isolationCase as IsolationCase<unknown>), async () => {
        const world = await suite.arrange();
        await expectIsolated(isolationCase, world);
      });
      if (!opensAgents(isolationCase.operation)) continue;
      it(`${isolationCase.operation}${isolationCase.variant ? ` (${isolationCase.variant})` : ""}: an agent scoped elsewhere is kept out, its scope's gets in`, async () => {
        const world = await suite.arrange();
        try {
          await expectAgentPass(isolationCase, world);
        } finally {
          agentPass = null;
          sendAsBearer(null);
        }
      });
    }
    more?.();
  });
}

/** An entry naming a capability or `read` (`RouteEntry.agent`): absent or `never` keeps every link out. */
export function opensAgents(operation: string): boolean {
  const entry = (API_ROUTES as Readonly<Record<string, RouteEntry>>)[operation];
  return entry !== undefined && entry.agent !== undefined && entry.agent !== "never";
}

async function expectAgentPass<World>(isolationCase: IsolationCase<World>, world: World) {
  const { expect: expectation, state } = isolationCase;
  const before = await state?.(world);
  for (const pass of ["elsewhere", "one-board"] as const) {
    agentPass = pass;
    const answer = await isolationCase.send(world, "insider");
    if (pass === "one-board" && isolationCase.boardScopeReads) {
      expect({ pass, status: answer.status }).toEqual({ pass, status: 200 });
      continue;
    }
    if ("refuses" in expectation) {
      expect({
        pass,
        status: answer.status,
        code: (answer.json as { code?: string })?.code,
      }).toEqual({ pass, ...expectation.refuses });
    } else if ("hides" in expectation) {
      expect(succeeded(answer.status)).toBe(true);
      expect(expectation.hides.shows(answer.json, world)).toBe(false);
    }
    if (state) expect(await state(world)).toEqual(before);
  }
  agentPass = "whole";
  const insider = await isolationCase.send(world, "insider");
  expect({ status: insider.status, succeeded: succeeded(insider.status) }).toMatchObject({
    succeeded: true,
  });
  if ("hides" in expectation) expect(expectation.hides.shows(insider.json, world)).toBe(true);
  if (state) expect(await state(world)).not.toEqual(before);
}

async function expectIsolated<World>(isolationCase: IsolationCase<World>, world: World) {
  const { expect: expectation, state } = isolationCase;
  // A write the case does not re-read could answer a refusal and still write.
  if (!isolationCase.operation.startsWith("GET ")) expect(state).toBeDefined();
  const before = await state?.(world);

  const outsider = await isolationCase.send(world, "outsider");
  const onApi = isolationCase.operation.includes(" /api/v1/");
  if ("refuses" in expectation || "refusedByBetterAuth" in expectation) {
    const refusal =
      "refuses" in expectation ? expectation.refuses : expectation.refusedByBetterAuth;
    // Each kind on its own surface: a 403 of Better Auth's is no excuse on `/api/v1`.
    expect({ onApi, kind: "refuses" in expectation }).toEqual({ onApi, kind: onApi });
    expect({ status: outsider.status, code: (outsider.json as { code?: string })?.code }).toEqual(
      refusal,
    );
    if (onApi) expectFail(outsider.json);
  } else {
    expect(succeeded(outsider.status)).toBe(true);
    if ("hides" in expectation) expect(expectation.hides.shows(outsider.json, world)).toBe(false);
  }
  if (state) expect(await state(world)).toEqual(before);

  // A former member's refusal is proven once on the membership guard (`app.test.ts`), not per route.

  const { audits, auditsTimes = 1 } = isolationCase;
  if (audits) {
    const refused = await whileAuditRefused(() => isolationCase.send(world, "insider"));
    expect(refused.status).toBe(500);
    if (state) expect(await state(world)).toEqual(before);
  }
  const recorded = audits ? await entriesOf(audits) : 0;

  const insider = await isolationCase.send(world, "insider");
  expect(succeeded(insider.status)).toBe(true);
  if (audits) expect(await entriesOf(audits)).toBe(recorded + auditsTimes);
  if ("hides" in expectation) expect(expectation.hides.shows(insider.json, world)).toBe(true);
  if (state) expect(await state(world)).not.toEqual(before);
}

async function entriesOf(action: AuditAction): Promise<number> {
  return (await db.select({ id: auditLog.id }).from(auditLog).where(eq(auditLog.action, action)))
    .length;
}

/**
 * Runs `work` while every audit insert fails, so a write that audits outside
 * its transaction leaves its change behind. It runs per write because no type
 * proves the write used the same transaction as `recordAudit`.
 */
async function whileAuditRefused<T>(work: () => Promise<T>): Promise<T> {
  await db.execute(sql`
    CREATE FUNCTION refuse_audit() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'audit unavailable'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER refuse_audit BEFORE INSERT ON audit_log
      FOR EACH ROW EXECUTE FUNCTION refuse_audit()
  `);
  try {
    return await work();
  } finally {
    await db.execute(sql`DROP TRIGGER refuse_audit ON audit_log`);
    await db.execute(sql`DROP FUNCTION refuse_audit()`);
  }
}
