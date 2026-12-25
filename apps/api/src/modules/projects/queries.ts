import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { one, oneOrNull } from "../../db/returning";
import { member } from "../../db/schema/auth";
import {
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../db/tenant";
import type { FindTargetHolder } from "../access";
import { projects } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "project-link": "a link names a project alone: the one statement that finds its organization joins the person's own membership of it (projectHolder)";
  }
  interface TenantLookupReasons {
    "project-link": "a link names a project alone, whichever organization the person's session holds: found among their own live organizations";
  }
}

const PROJECT_COLUMNS = {
  id: projects.id,
  name: projects.name,
  logoColor: projects.logoColor,
  logoImage: projects.logoImage,
  archivedAt: projects.archivedAt,
  revision: projects.revision,
};
export type ProjectRow = {
  id: string;
  name: string;
  logoColor: string;
  logoImage: string | null;
  archivedAt: Date | null;
  revision: number;
};

/** The organization's live projects, by name (the drawer, PRJ-01). */
export async function liveProjects(grant: Grant, tx: Executor = executor()): Promise<ProjectRow[]> {
  return tx
    .select(PROJECT_COLUMNS)
    .from(projects)
    .where(scoped(projects, grant, isNull(projects.archivedAt)))
    .orderBy(asc(projects.name), asc(projects.id));
}

/** How many live projects the organization holds (the bound of `createProject`). */
export async function countLiveProjects(grant: Grant, tx: Executor = executor()): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(projects)
    .where(scoped(projects, grant, isNull(projects.archivedAt)));
  return row?.count ?? 0;
}

/** One project, archived or not: `null` for none of the organization's. */
export async function findProject(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<ProjectRow | null> {
  return oneOrNull(
    tx
      .select(PROJECT_COLUMNS)
      .from(projects)
      .where(scoped(projects, grant, eq(projects.id, id)))
      .limit(1),
  );
}

/** Filled into `access`' `targetsHook.holders`: where a project a link names is, among the person's. */
export const projectHolder: FindTargetHolder = async (personId, id) => {
  const row = await oneOrNull(
    executor()
      .select({ organizationId: projects.organizationId })
      .from(projects)
      .innerJoin(member, eq(member.organizationId, projects.organizationId))
      .where(tenantFrom("project-link", projects, eq(projects.id, id), eq(member.userId, personId)))
      .limit(1),
  );
  return row && grantAccess(row.organizationId, "project-link");
};

/** Each of `ids` in the grant's organization, id and name, in one read. */
export function projectNamesOf(grant: Grant, ids: readonly string[], tx: Executor = executor()) {
  return tx
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(scoped(projects, grant, inArray(projects.id, [...ids])));
}

export async function lockProject(grant: Grant, id: string, tx: Executor) {
  return oneOrNull(
    locked(
      projects,
      tx
        .select(PROJECT_COLUMNS)
        .from(projects)
        .where(scoped(projects, grant, eq(projects.id, id), isNull(projects.archivedAt)))
        .limit(1),
    ),
  );
}

export async function insertProject(
  grant: Grant,
  values: {
    name: string;
    logoColor: string;
    logoImage: string | null;
    createdByUserId: string;
  },
  tx: Executor = executor(),
): Promise<ProjectRow> {
  return one(
    tx.insert(projects).values(scopedValues(grant, values)).returning(PROJECT_COLUMNS),
    "the project inserted",
  );
}

export async function updateProjectRow(
  grant: Grant,
  id: string,
  values: { name?: string; logoColor?: string; logoImage?: string | null },
  tx: Executor,
): Promise<void> {
  await tx
    .update(projects)
    .set({ ...values, updatedAt: sql`now()`, revision: sql`${projects.revision} + 1` })
    .where(scoped(projects, grant, eq(projects.id, id)));
}

/** A live project's rules, `null` inside when none is written; `null` for no such project. */
export async function findRules(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<{ rules: string | null } | null> {
  return oneOrNull(
    tx
      .select({ rules: projects.rules })
      .from(projects)
      .where(scoped(projects, grant, eq(projects.id, id), isNull(projects.archivedAt)))
      .limit(1),
  );
}

/** The project locked. Its revision stays: a name or a logo being changed meanwhile is no conflict. */
export async function setRules(
  grant: Grant,
  id: string,
  rules: string | null,
  tx: Executor,
): Promise<void> {
  await tx
    .update(projects)
    .set({ rules })
    .where(scoped(projects, grant, eq(projects.id, id)));
}

/** Marks it archived, or clears the mark: a restore clears it with the entry locked (`archives`). */
export async function setProjectArchived(
  grant: Grant,
  id: string,
  archived: boolean,
  tx: Executor,
): Promise<void> {
  await tx
    .update(projects)
    .set({
      archivedAt: archived ? sql`now()` : null,
      updatedAt: sql`now()`,
      revision: sql`${projects.revision} + 1`,
    })
    .where(scoped(projects, grant, eq(projects.id, id)));
}

export async function deleteProjectRow(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(projects).where(scoped(projects, grant, eq(projects.id, id)));
}
