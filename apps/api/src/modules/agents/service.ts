import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AgentLinkDTO, CreatedAgentLinkDTO } from "@app/types/modules/agents/dto";
import { NEW_LINK_CAPABILITIES } from "@app/types/modules/agents/enums";
import type { CreateAgentLinkInput, UpdateAgentLinkInput } from "@app/types/modules/agents/inputs";
import { AGENT_LINK_LIMITS } from "@app/types/modules/agents/limits";
import { may } from "@app/utils/permissions";
import { AppError, forbidden, notFound } from "../../common/errors";
import type { AgentScope } from "../../common/reach";
import { checkRevision, type IfMatch } from "../../common/revision";
import { type Grant, withTransaction } from "../../db/tenant";
import type { AuthUser } from "../../types";
import { accessOf, boardAccessesOf, membersReach, type Target, targetsHook } from "../access";
import { recordAudit } from "../audit";
import {
  type AgentDoor,
  type AgentIdentity,
  type AgentRefusal,
  type Caller,
  reachOf,
} from "../auth";
import { liveBoardsOf } from "../boards";
import { unhandThreadsOf } from "../comments";
import { memberRole } from "../organizations";
import type { ProjectFigure } from "../projects";
import { targetKey, toAgentLinkDTO } from "./mappers";
import {
  countLiveLinks,
  currentMemberId,
  holdPersonsLinks,
  insertLink,
  linkById,
  linkBySecretHash,
  linksOpenOn,
  liveLink,
  liveLinks,
  lockLink,
  markUsed,
  replaceScope,
  revokeLink,
  type ScopeRow,
  scopesOf,
  updateLink,
} from "./queries";

/** The hex SHA-256 of a token, which holds 256 random bits: no slow hash buys anything (§1.1). */
export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** `cb_` and 32 random bytes in base64url, 43 characters. */
const newSecret = () => `cb_${randomBytes(32).toString("base64url")}`;

function scopeOf(rows: readonly ScopeRow[], whole: boolean): AgentScope {
  return {
    whole,
    projectIds: new Set(rows.filter((row) => row.boardId === null).map((row) => row.projectId)),
    boardIds: new Set(rows.flatMap((row) => (row.boardId === null ? [] : [row.boardId]))),
    projectsOfBoards: new Set(
      rows.filter((row) => row.boardId !== null).map((row) => row.projectId),
    ),
  };
}

/**
 * `routing`'s `AGENT_DOOR`, filled here: the link read by its
 * token's hash on every call, with its person and their current membership, so a link withdrawn,
 * narrowed or of a former membership is refused at its next call. The ban is `auth`'s to judge.
 */
export const agentDoor: AgentDoor = {
  async resolve(token) {
    const row = await linkBySecretHash(hashOf(token));
    const held = await heldOf(row);
    if (row && !("refused" in held)) await markUsed(row.grant, row.id);
    return held;
  },
  async standing(linkId, organizationId) {
    return heldOf(await linkById(organizationId, linkId));
  },
};

type LinkRow = NonNullable<Awaited<ReturnType<typeof linkBySecretHash>>>;

/** A link found, judged: withdrawn, of a former membership, or held with its scope as it stands. */
async function heldOf(row: LinkRow | null): Promise<AgentIdentity | AgentRefusal> {
  if (!row) return { refused: "unknown" };
  if (row.revokedAt) return { refused: "revoked" };
  if (row.currentMemberId === null) return { refused: "not-member" };
  // A member removed then invited again holds a new id: their old links stay closed.
  if (row.memberId !== row.currentMemberId) return { refused: "revoked" };
  const scope = scopeOf(row.whole ? [] : await scopesOf(row.grant, [row.id]), row.whole);
  return {
    user: row.person as AuthUser,
    link: {
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      capabilities: row.capabilities,
      scope,
    },
  };
}

const linkGone = () => notFound("No such agent link", "AGENT_LINK_NOT_FOUND");

/** An operator acting as the person makes no door that outlives the impersonation (§1.6). */
function refuseImpersonation(caller: Caller): void {
  if (caller.actor.kind === "person" && caller.actor.impersonatedBy !== null)
    throw forbidden("Not while impersonating");
}

async function managesLinks(caller: Caller): Promise<boolean> {
  const role = await memberRole(caller.user.id, caller.grant.organizationId);
  return role !== null && may("manageAgentLinks", role);
}

/**
 * Each entry among the person's own projects and boards, never wider than their access (AGT-10):
 * one they may not reach answers as one of nowhere. A board's entry keeps its project.
 */
async function scopeEntries(
  caller: Caller,
  scope: CreateAgentLinkInput["scope"],
): Promise<{ projectId: string; boardId: string | null }[]> {
  const unique = [...new Map(scope.map((entry) => [`${entry.kind}:${entry.id}`, entry])).values()];
  const entries: { projectId: string; boardId: string | null }[] = [];
  for (const entry of unique) {
    const target: Target = { kind: entry.kind, id: entry.id };
    const state = await targetsHook.get()[entry.kind](caller.grant, entry.id);
    const access = state ? await accessOf(caller.grant, reachOf(caller), target) : null;
    if (!state || access === null) throw notFound("No such project or board", "TARGET_NOT_FOUND");
    entries.push({ projectId: state.projectId, boardId: entry.kind === "board" ? entry.id : null });
  }
  return entries;
}

/**
 * Each scope entry's project or board named as it is now, read through `access`' namers
 * (`agents` reads neither table), one read per kind however many links and entries there are. One
 * the caller no longer reaches is not named: a link outlives the share it was opened on.
 */
async function namesOf(caller: Caller, rows: readonly ScopeRow[]): Promise<Map<string, string>> {
  const { grant } = caller;
  if (rows.length === 0) return new Map();
  const onBoards = rows.flatMap(({ boardId, projectId }) =>
    boardId === null ? [] : [{ id: boardId, projectId }],
  );
  const held = await boardAccessesOf(
    grant,
    reachOf(caller),
    [...new Set(rows.map((row) => row.projectId))],
    onBoards,
  );
  const projectIds = rows.flatMap(({ boardId, projectId }) =>
    boardId === null && held.projects.get(projectId) ? [projectId] : [],
  );
  const boardIds = onBoards.flatMap(({ id }) => (held.boards.get(id) ? [id] : []));
  const { names } = targetsHook.get();
  const [projects, boards] = await Promise.all([
    names.project(grant, [...new Set(projectIds)]),
    names.board(grant, [...new Set(boardIds)]),
  ]);
  return new Map([
    ...[...projects].map(([id, name]) => [targetKey("project", id), name] as const),
    ...[...boards].map(([id, name]) => [targetKey("board", id), name] as const),
  ]);
}

async function linkDTO(caller: Caller, grant: Grant, id: string): Promise<AgentLinkDTO> {
  const row = await liveLink(grant, id);
  if (!row) throw linkGone();
  const scope = await scopesOf(grant, [id]);
  return toAgentLinkDTO(row, scope, await namesOf(caller, scope), caller.user.id);
}

/**
 * Filled into `projects`' figures: the agents linked to each project, whoever's they are, as its people
 * are counted. One goes no further than its person does (AGT-07).
 */
export const projectAgents: ProjectFigure = async (grant, _reach, projectIds) => {
  const links = await linksOpenOn(grant, projectIds);
  const memberIds = [...new Set(links.map((link) => link.memberId))];
  const opens = await membersReach(
    grant,
    memberIds,
    projectIds,
    links.length > 0 ? await liveBoardsOf(grant, projectIds) : [],
  );
  // A link opened on several places of a project is one agent there.
  const linked = new Map(projectIds.map((id) => [id, new Set<string>()]));
  for (const { id, memberId, projectId, boardId } of links)
    for (const at of projectId === null ? projectIds : [projectId])
      if (opens(memberId, at, boardId)) linked.get(at)?.add(id);
  return new Map([...linked].map(([id, agents]) => [id, agents.size]));
};

/** The person's own live links; `owner` and `admin` every one of the organization (AGT-01, AGT-04). */
export async function listAgentLinks(caller: Caller): Promise<AgentLinkDTO[]> {
  const { grant } = caller;
  const rows = await liveLinks(grant, (await managesLinks(caller)) ? null : caller.user.id);
  const scopes = await scopesOf(
    grant,
    rows.map((row) => row.id),
  );
  const names = await namesOf(caller, scopes);
  return rows.map((row) => toAgentLinkDTO(row, scopes, names, caller.user.id));
}

/** A folder's link, its secret answered once (AGT-02, AGT-05, AGT-10). */
export async function createAgentLink(
  caller: Caller,
  input: CreateAgentLinkInput,
  /** Its token when its maker derives it (a connector's, from its code), and the id it derives it from. */
  { secret = newSecret(), id: chosen = randomUUID() }: { secret?: string; id?: string } = {},
): Promise<CreatedAgentLinkDTO> {
  refuseImpersonation(caller);
  const { grant } = caller;
  const whole = input.whole === true;
  // Whole, it is on no project in particular: what it names is left aside.
  const entries = whole ? [] : await scopeEntries(caller, input.scope);
  const id = await withTransaction(async (tx) => {
    await holdPersonsLinks(grant, caller.user.id, tx);
    if ((await countLiveLinks(grant, caller.user.id, tx)) >= AGENT_LINK_LIMITS.perPerson)
      throw new AppError(
        `You hold ${AGENT_LINK_LIMITS.perPerson} linked agents in this organization: withdraw one first`,
        "AGENT_LINK_LIMIT_REACHED",
      );
    const memberId = await currentMemberId(grant, caller.user.id, tx);
    if (memberId === null)
      throw forbidden("Not a member of this organization", "NO_ACTIVE_ORGANIZATION");
    const made = await insertLink(
      grant,
      {
        id: chosen,
        userId: caller.user.id,
        memberId,
        kind: input.kind,
        name: input.name,
        secretHash: hashOf(secret),
        capabilities: [...new Set(input.capabilities ?? NEW_LINK_CAPABILITIES)],
        whole,
      },
      tx,
    );
    await replaceScope(grant, made, entries, tx);
    await recordAudit(
      {
        grant,
        action: "agent_link.created",
        actor: caller.actor,
        targetType: "agent_link",
        targetId: made,
        metadata: { name: input.name, kind: input.kind },
      },
      tx,
    );
    return made;
  });
  return { ...(await linkDTO(caller, grant, id)), secret };
}

/** Its person changes its name, capabilities or scope, held at the agent's next call (AGT-05, AGT-10). */
export async function updateAgentLink(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: UpdateAgentLinkInput,
): Promise<AgentLinkDTO> {
  refuseImpersonation(caller);
  const { grant } = caller;
  // Opened whole, its scope is emptied; narrowed, it takes the scope sent with it.
  const entries =
    input.whole === true
      ? []
      : input.scope === undefined
        ? null
        : await scopeEntries(caller, input.scope);
  const manages = await managesLinks(caller);
  await withTransaction(async (tx) => {
    const before = await lockLink(grant, id, tx);
    if (!before || (before.userId !== caller.user.id && !manages)) throw linkGone();
    if (before.userId !== caller.user.id) throw forbidden("A link is changed by its person alone");
    checkRevision(ifMatch, before.revision);
    await updateLink(
      grant,
      id,
      {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.capabilities === undefined
          ? {}
          : { capabilities: [...new Set(input.capabilities)] }),
        // A scope sent alone narrows a whole link too: it is on what it names from then on.
        ...(input.whole === undefined
          ? input.scope === undefined
            ? {}
            : { whole: false }
          : { whole: input.whole }),
      },
      tx,
    );
    if (entries) await replaceScope(grant, id, entries, tx);
    await recordAudit(
      {
        grant,
        action: "agent_link.changed",
        actor: caller.actor,
        targetType: "agent_link",
        targetId: id,
        metadata: { name: input.name ?? before.name },
      },
      tx,
    );
  });
  return linkDTO(caller, grant, id);
}

/** Withdrawn at once: its next call answers 401 (AGT-06). Its person's, or an `owner`'s or `admin`'s. */
export async function revokeAgentLink(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const manages = await managesLinks(caller);
  await withTransaction(async (tx) => {
    const before = await lockLink(grant, id, tx);
    if (!before || (before.userId !== caller.user.id && !manages)) throw linkGone();
    await revokeLink(grant, id, tx);
    // CMT-10: the threads it held are no longer handed.
    await unhandThreadsOf(grant, id, caller.actor, tx);
    await recordAudit(
      {
        grant,
        action: "agent_link.revoked",
        actor: caller.actor,
        targetType: "agent_link",
        targetId: id,
        metadata: { name: before.name },
      },
      tx,
    );
  });
}
