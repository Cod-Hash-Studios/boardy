import type { Access } from "@app/types/modules/access/enums";
import type { ProjectDTO, ProjectRulesDTO } from "@app/types/modules/projects/dto";
import type {
  CreateProjectInput,
  ProjectLogoInput,
  PutProjectRulesInput,
  UpdateProjectInput,
} from "@app/types/modules/projects/inputs";
import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";
import { AppError, forbidden, notFound } from "../../common/errors";
import { opensProject, type Reach } from "../../common/reach";
import { checkRevision, type IfMatch } from "../../common/revision";
import { type Executor, type Grant, withTransaction } from "../../db/tenant";
import { imageTypeOf, siteIconOf } from "../../integrations/site-icon";
import { type NameTargets, peopleOn, projectAccessesOf, type TargetState } from "../access";
import { type ArchivableKind, archiveSubject } from "../archives";
import { recordAudit } from "../audit";
import { type Caller, reachOf } from "../auth";
import { projectAgentsHook, projectBoardsHook } from "./figures";
import {
  countLiveProjects,
  deleteProjectRow,
  findProject,
  findRules,
  insertProject,
  liveProjects,
  lockProject,
  type ProjectRow,
  projectNamesOf,
  setProjectArchived,
  setRules,
  updateProjectRow,
} from "./queries";

const gone = () => notFound("No such project", "PROJECT_NOT_FOUND");

/** The figures of many projects as one person reads them: a few queries, whatever their number. */
async function figuresOf(grant: Grant, reach: Reach | null, ids: readonly string[]) {
  const [boardCounts, people, agentCounts] = await Promise.all([
    projectBoardsHook.get()(grant, reach, ids),
    peopleOn(grant, ids),
    projectAgentsHook.get()(grant, reach, ids),
  ]);
  return (id: string) => ({
    boards: boardCounts.get(id) ?? 0,
    people: people.get(id) ?? 0,
    agents: agentCounts.get(id) ?? 0,
  });
}

function toDTO(
  row: ProjectRow,
  figures: ProjectDTO["figures"],
  myAccess: Access | null,
): ProjectDTO {
  return {
    id: row.id,
    name: row.name,
    logo: { color: row.logoColor, image: row.logoImage },
    figures,
    myAccess,
    revision: row.revision,
  };
}

/**
 * The image a logo's input names, as its row keeps it: the one sent, once its bytes are the image
 * it declares; the own icon of the site typed, read from the public web, so before any transaction
 * opens; `null` to take it away, `undefined` when the input leaves the image as it is.
 */
async function logoImageOf(logo: ProjectLogoInput | undefined): Promise<string | null | undefined> {
  if (!logo) return undefined;
  if (logo.site !== undefined) {
    const icon = await siteIconOf(logo.site, PROJECT_LIMITS.logoImageBytes);
    if (!icon) throw new AppError("No icon could be read from this site", "SITE_ICON_NOT_FOUND");
    return `data:${icon.mediaType};base64,${Buffer.from(icon.bytes).toString("base64")}`;
  }
  if (!logo.image) return logo.image;
  const [, declared, data] = /^data:([^;]+);base64,(.*)$/.exec(logo.image) ?? [];
  const bytes = Buffer.from(data ?? "", "base64");
  if (bytes.byteLength > PROJECT_LIMITS.logoImageBytes || imageTypeOf(bytes) !== declared) {
    throw new AppError("The logo is not the image it declares", "LOGO_IMAGE_REFUSED");
  }
  return logo.image;
}

/** What the caller may open, by name (PRJ-01, PRJ-07): every live project to a member, a guest's own. */
export async function listProjects(caller: Caller): Promise<ProjectDTO[]> {
  const { grant } = caller;
  const rows = await liveProjects(grant);
  const accesses = await projectAccessesOf(
    grant,
    reachOf(caller),
    rows.map((row) => row.id),
  );
  const seen = rows.filter((row) => accesses.get(row.id)?.seen);
  const figures = await figuresOf(
    grant,
    reachOf(caller),
    seen.map((row) => row.id),
  );
  return seen.map((row) => toDTO(row, figures(row.id), accesses.get(row.id)?.access ?? null));
}

/** The organization's live projects, by id: `boards` searches its boards across them (BRD-45). */
export async function liveProjectIds(grant: Grant): Promise<string[]> {
  return (await liveProjects(grant)).map((row) => row.id);
}

/** The organization's live projects' names, by id: the recent boards say whose each is (BRD-49). */
export async function liveProjectNames(grant: Grant): Promise<Map<string, string>> {
  return new Map((await liveProjects(grant)).map((row) => [row.id, row.name]));
}

/** One project, as its home reads it; one the caller may not reach answers as none (0013). */
export async function getProject(caller: Caller, id: string): Promise<ProjectDTO> {
  const { grant } = caller;
  const row = await findProject(grant, id);
  if (!row || row.archivedAt) throw gone();
  const held = (await projectAccessesOf(grant, reachOf(caller), [id])).get(id);
  if (!held?.seen) throw gone();
  return toDTO(row, (await figuresOf(grant, reachOf(caller), [id]))(id), held.access);
}

/** PRJ-02: the act `createProject` was checked by the route. */
export async function createProject(
  caller: Caller,
  input: CreateProjectInput,
): Promise<ProjectDTO> {
  const { grant } = caller;
  // An agent makes a folder on its person's whole account alone: a link opened on some projects
  // would make one outside what it opens (14/12/2026).
  if (caller.agent && !caller.agent.scope.whole) {
    throw forbidden("A link opened on some projects makes no folder");
  }
  const logoImage = (await logoImageOf(input.logo)) ?? null;
  const row = await withTransaction(async (tx) => {
    // A bound, not a quota: two creations at once on the last place may both pass it.
    if ((await countLiveProjects(grant, tx)) >= PROJECT_LIMITS.perOrganization) {
      throw new AppError(
        "The organization holds as many projects as it may",
        "PROJECT_LIMIT_REACHED",
      );
    }
    const made = await insertProject(
      grant,
      {
        name: input.name,
        logoColor: input.logo.color,
        logoImage,
        createdByUserId: caller.user.id,
      },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "project.created",
        actor: caller.actor,
        targetType: "project",
        targetId: made.id,
        metadata: { name: made.name, logo: { color: made.logoColor, image: logoImage !== null } },
      },
      tx,
    );
    return made;
  });
  return getProject(caller, row.id);
}

/** The project's home opens it, its `edit` does the rest; neither, it answers as none (0013). */
async function requireEdit(caller: Caller, id: string): Promise<void> {
  const held = (await projectAccessesOf(caller.grant, reachOf(caller), [id])).get(id);
  const row = await findProject(caller.grant, id);
  if (!row || row.archivedAt || !held?.seen) throw gone();
  // A link opened on a board alone sees that board's project and changes nothing of it: to it, the
  // project its scope does not open is none.
  if (caller.agent && !opensProject(caller.agent.scope, id)) throw gone();
  if (held.access !== "edit") throw forbidden("Your access does not allow this");
}

/** PRJ-03: a new name or a new logo, against the revision read. */
export async function updateProject(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: UpdateProjectInput,
): Promise<ProjectDTO> {
  const { grant } = caller;
  await requireEdit(caller, id);
  const logoImage = await logoImageOf(input.logo);
  await withTransaction(async (tx) => {
    const before = await lockProject(grant, id, tx);
    if (!before) throw gone();
    checkRevision(ifMatch, before.revision);
    await updateProjectRow(
      grant,
      id,
      { name: input.name, logoColor: input.logo?.color, logoImage },
      tx,
    );
    const audit = { grant, actor: caller.actor, targetType: "project" as const, targetId: id };
    if (input.name !== undefined && input.name !== before.name) {
      await recordAudit(
        { ...audit, action: "project.renamed", metadata: { from: before.name, to: input.name } },
        tx,
      );
    }
    const image = logoImage === undefined ? before.logoImage : logoImage;
    if (input.logo && (input.logo.color !== before.logoColor || image !== before.logoImage)) {
      await recordAudit(
        {
          ...audit,
          action: "project.logo_changed",
          metadata: {
            from: { color: before.logoColor, image: before.logoImage !== null },
            to: { color: input.logo.color, image: image !== null },
          },
        },
        tx,
      );
    }
  });
  return getProject(caller, id);
}

const rulesDTO = (text: string | null): ProjectRulesDTO => ({
  path: "rules.md",
  text: text ?? "",
  sha256: text === null ? null : new Bun.CryptoHasher("sha256").update(text).digest("hex"),
});

/**
 * The project's design rules, to who the project itself is open to: a guest of one of its boards,
 * and a link opened on a board alone, read none.
 */
export async function readRules(caller: Caller, id: string): Promise<ProjectRulesDTO> {
  const { grant } = caller;
  const held = (await projectAccessesOf(grant, reachOf(caller), [id])).get(id);
  if (!held?.access) throw gone();
  const row = await findRules(grant, id);
  if (!row) throw gone();
  return rulesDTO(row.rules);
}

/** Written whole, by who may edit the project; against the text read when `base` says which. */
export async function writeRules(
  caller: Caller,
  id: string,
  input: PutProjectRulesInput,
): Promise<ProjectRulesDTO> {
  const { grant } = caller;
  await requireEdit(caller, id);
  const rules = input.text.trim() === "" ? null : input.text;
  await withTransaction(async (tx) => {
    const row = await lockProject(grant, id, tx);
    if (!row) throw gone();
    const before = (await findRules(grant, id, tx))?.rules ?? null;
    if (input.base !== undefined && rulesDTO(before).sha256 !== input.base)
      throw new AppError("The rules changed since they were read", "REVISION_CHANGED");
    if (before === rules) return;
    await setRules(grant, id, rules, tx);
    await recordAudit(
      {
        grant,
        action: "project.rules_written",
        actor: caller.actor,
        targetType: "project",
        targetId: id,
        metadata: { name: row.name },
      },
      tx,
    );
  });
  return rulesDTO(rules);
}

/** Into the archives with what it holds, 30 days (Deletion). */
export async function archiveProject(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  await requireEdit(caller, id);
  const holds = (await projectBoardsHook.get()(grant, null, [id])).get(id) ?? 0;
  await withTransaction(async (tx) => {
    const row = await lockProject(grant, id, tx);
    if (!row) throw gone();
    await setProjectArchived(grant, id, true, tx);
    await archiveSubject(
      grant,
      caller.user.id,
      { kind: "project", subjectId: id, label: row.name, place: null, holds, within: {} },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "project.archived",
        actor: caller.actor,
        targetType: "project",
        targetId: id,
        metadata: { name: row.name },
      },
      tx,
    );
  });
}

/** Filled into `access`' `targetsHook`: a project as a share sees it. */
export async function projectTarget(grant: Grant, id: string): Promise<TargetState | null> {
  const row = await findProject(grant, id);
  return row ? { projectId: row.id, name: row.name, archived: row.archivedAt !== null } : null;
}

/** Filled into `access`' `targetsHook.names`: many projects named in one read. */
export const projectNames: NameTargets = async (grant, ids) =>
  ids.length === 0
    ? new Map()
    : new Map((await projectNamesOf(grant, ids)).map((row) => [row.id, row.name]));

/** Filled into `archives`' `archivableHook`: the entry is locked, the row changed without a lock. */
export const ARCHIVABLE_PROJECT: ArchivableKind = {
  async restore(grant, entry, tx: Executor) {
    await setProjectArchived(grant, entry.subjectId, false, tx);
    return null;
  },
  async purge(grant, entry, _how, tx: Executor) {
    await deleteProjectRow(grant, entry.subjectId, tx);
  },
};
