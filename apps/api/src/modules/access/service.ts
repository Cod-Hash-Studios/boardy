import { LIMITS, type Locale } from "@app/types";
import type {
  EditRequestAnswerDTO,
  LandingDTO,
  LapsedInvitationDTO,
  OnboardingDTO,
  ShareDTO,
  SharesDTO,
  TargetPlaceDTO,
} from "@app/types/modules/access/dto";
import { type Access, SHARE_ACCESS, type TargetKind } from "@app/types/modules/access/enums";
import type {
  CreateShareInput,
  EditRequestInput,
  FinishOnboardingInput,
  UpdateShareInput,
} from "@app/types/modules/access/inputs";
import { GUEST_ROLE, type OrganizationRole } from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import { hasRole, organizationRoleOf } from "@app/utils/roles";
import { HOUR } from "@app/utils/time";
import { AppError, forbidden, notFound, rateLimited } from "../../common/errors";
import { reportError } from "../../common/observability";
import type { Reach } from "../../common/reach";
import { checkRevision, type IfMatch } from "../../common/revision";
import { afterCommit, type Grant, withTransaction } from "../../db/tenant";
import { personActor, recordAudit } from "../audit";
import {
  type Caller,
  finishOnboardingRow,
  limitInvitations,
  onboardingStateOf,
  reachOf,
  reachOfPerson,
  setSessionOrganization,
} from "../auth";
import { notify, sendShareEmail } from "../notifications";
import { createOwnedOrganization, initialOrganizationId, memberRole } from "../organizations";
import { consumeThrottle } from "../rate-limit";
import {
  acceptGuestInvitations,
  accessesOf,
  countedMembers,
  deleteGuestMembership,
  deleteShareRow,
  findShare,
  guestSharesOn,
  guestsOn,
  handOverShares,
  heldNonGuestOrganization,
  insertGuestInvitation,
  invitationAddress,
  invitationsWaitingFor,
  lapsedInvitationOf,
  lastShareOf,
  lockMembership,
  lockShare,
  membershipByEmail,
  membersOn,
  pendingInvitationTo,
  type ShareRow,
  setShareAccess,
  sharersOf,
  sharesHeldBy,
  sharesOfPersonIn,
  sharesOfTarget,
  sharesWaitingFor,
  upsertShare,
  withdrawGuestInvitation,
} from "./queries";
import { type TargetState, targetsHook } from "./targets";

export interface Target {
  kind: TargetKind;
  id: string;
}

/** What each role opens on every project of its organization; a guest's opens nothing (0027). */
const ROLE_ACCESS: Record<OrganizationRole, Access | null> = {
  owner: "edit",
  admin: "edit",
  editor: "edit",
  commenter: "comment",
  viewer: "view",
  guest: null,
};

/** Whether `held` allows `needed`: the accesses are ordered, the widest last. */
export function allows(held: Access, needed: Access): boolean {
  return SHARE_ACCESS.indexOf(held) >= SHARE_ACCESS.indexOf(needed);
}

function wider(a: Access | null, b: Access | null): Access | null {
  if (a === null) return b;
  if (b === null) return a;
  return allows(a, b) ? a : b;
}

async function resolve(grant: Grant, target: Target): Promise<TargetState | null> {
  return targetsHook.get()[target.kind](grant, target.id);
}

/**
 * What a person may do on a project or a board: the widest of their role and the shares naming it
 * or its project, `null` when it is gone, archived, or theirs to reach in no way (answered 404, 0013).
 * Every module serving a project or a board reads it; an agent's access is its person's, narrowed
 * to its scope: outside it, `null`, as a row of nowhere.
 */
export async function accessOf(grant: Grant, reach: Reach, target: Target): Promise<Access | null> {
  return accessOn(grant, reach, target, await resolve(grant, target));
}

/**
 * Whether a link's scope holds the target: a board by its own entry or its project's, a project by
 * its own alone (§2.5). A person's reach holds everything.
 */
function inScope(reach: Reach, target: Target, projectId: string): boolean {
  const { scope } = reach;
  if (!scope) return true;
  if (target.kind === "project") return scope.projectIds.has(target.id);
  return scope.boardIds.has(target.id) || scope.projectIds.has(projectId);
}

/**
 * `accessOf` as it stood before the target went into the archives: its project's shares and its own,
 * the archived flag ignored. `live` tells a guest of a board shared with them that it was deleted.
 */
export async function accessBeforeArchive(
  grant: Grant,
  reach: Reach,
  target: Target,
): Promise<Access | null> {
  const state = await resolve(grant, target);
  return accessOn(grant, reach, target, state && { ...state, archived: false });
}

/** `accessOf` on a target already resolved, so a caller holding its state reads it once. */
async function accessOn(
  grant: Grant,
  reach: Reach,
  target: Target,
  state: TargetState | null,
): Promise<Access | null> {
  if (!state || state.archived) return null;
  if (!inScope(reach, target, state.projectId)) return null;
  const { personId } = reach;
  const role = await memberRole(personId, grant.organizationId);
  if (role === null) return null;
  const known = organizationRoleOf(role);
  let access: Access | null = known === "unknown" ? null : ROLE_ACCESS[known];
  for (const shared of await accessesOf(
    grant,
    personId,
    state.projectId,
    target.kind === "board" ? target.id : null,
  )) {
    access = wider(access, shared);
  }
  return access;
}

/**
 * `accessOf` for one person on many live projects at once (PRJ-01, PRJ-07): their role read once, their
 * shares in one query. `seen` says whether the project's home opens to them: an access of their own on
 * it, or a board of it shared.
 */
export async function projectAccessesOf(
  grant: Grant,
  reach: Reach,
  projectIds: readonly string[],
): Promise<Map<string, { access: Access | null; seen: boolean }>> {
  const found = await personProjectAccesses(grant, reach.personId, projectIds);
  const { scope } = reach;
  if (!scope) return found;
  // A link opens a project by its own entry; a board's entry names its project, seen, never opened.
  for (const [id, held] of found) {
    if (scope.projectIds.has(id)) continue;
    held.access = null;
    held.seen &&= scope.projectsOfBoards.has(id);
  }
  return found;
}

async function personProjectAccesses(
  grant: Grant,
  personId: string,
  projectIds: readonly string[],
): Promise<Map<string, { access: Access | null; seen: boolean }>> {
  const role = await memberRole(personId, grant.organizationId);
  const known = role === null ? "unknown" : organizationRoleOf(role);
  const base = known === "unknown" ? null : ROLE_ACCESS[known];
  const found = new Map(projectIds.map((id) => [id, { access: base, seen: false }]));
  if (role === null) return found;
  for (const share of await sharesOfPersonIn(grant, personId, projectIds)) {
    const held = found.get(share.projectId);
    if (!held) continue;
    if (share.boardId === null) held.access = wider(held.access, share.access);
    held.seen = true;
  }
  for (const held of found.values()) held.seen ||= held.access !== null;
  return found;
}

/**
 * For many members at once, whether one opens a live project, by itself or through a board of it, or
 * the board given: as `accessOf` says of one person. `boards`: those projects' live ones.
 */
export async function membersReach(
  grant: Grant,
  memberIds: readonly string[],
  projectIds: readonly string[],
  boards: readonly { id: string }[],
): Promise<(memberId: string, projectId: string, boardId: string | null) => boolean> {
  const live = new Set(boards.map(({ id }) => id));
  const everywhere = new Set<string>();
  /** Each member beside what is shared with them; `seen`, beside the project it is or is of. */
  const opened = new Set<string>();
  const seen = new Set<string>();
  for (const row of await membersOn(grant, memberIds, projectIds)) {
    const { memberId, projectId, boardId } = row;
    const known = organizationRoleOf(row.role);
    if (known !== "unknown" && ROLE_ACCESS[known] !== null) everywhere.add(memberId);
    if (projectId === null || (boardId !== null && !live.has(boardId))) continue;
    opened.add(`${memberId} ${boardId ?? projectId}`);
    seen.add(`${memberId} ${projectId}`);
  }
  return (memberId, projectId, boardId) => {
    if (boardId !== null && !live.has(boardId)) return false;
    if (everywhere.has(memberId) || opened.has(`${memberId} ${projectId}`)) return true;
    return boardId === null
      ? seen.has(`${memberId} ${projectId}`)
      : opened.has(`${memberId} ${boardId}`);
  };
}

/**
 * `accessOf` for one person on many live boards at once (PRJ-05, PRJ-07, PRJ-08), the callers having
 * read them live with their projects: their role read once, their shares on those projects and their
 * boards in one query. A project's access is its own; a board's the widest of it and the board's share.
 */
export async function boardAccessesOf(
  grant: Grant,
  reach: Reach,
  projectIds: readonly string[],
  boards: readonly { id: string; projectId: string }[],
): Promise<{ projects: Map<string, Access | null>; boards: Map<string, Access | null> }> {
  const found = await personBoardAccesses(grant, reach.personId, projectIds, boards);
  const { scope } = reach;
  if (!scope) return found;
  for (const id of found.projects.keys())
    if (!scope.projectIds.has(id)) found.projects.set(id, null);
  for (const board of boards)
    if (!scope.boardIds.has(board.id) && !scope.projectIds.has(board.projectId))
      found.boards.set(board.id, null);
  return found;
}

async function personBoardAccesses(
  grant: Grant,
  personId: string,
  projectIds: readonly string[],
  boards: readonly { id: string; projectId: string }[],
): Promise<{ projects: Map<string, Access | null>; boards: Map<string, Access | null> }> {
  const role = await memberRole(personId, grant.organizationId);
  const known = role === null ? "unknown" : organizationRoleOf(role);
  const base = known === "unknown" ? null : ROLE_ACCESS[known];
  const projects = new Map<string, Access | null>(projectIds.map((id) => [id, base]));
  const onBoards = new Map<string, Access | null>();
  if (role !== null) {
    for (const share of await sharesOfPersonIn(grant, personId, projectIds)) {
      if (share.boardId === null) {
        projects.set(share.projectId, wider(projects.get(share.projectId) ?? null, share.access));
      } else {
        onBoards.set(share.boardId, wider(onBoards.get(share.boardId) ?? null, share.access));
      }
    }
  }
  return {
    projects,
    boards: new Map(
      boards.map((board) => [
        board.id,
        role === null
          ? null
          : wider(projects.get(board.projectId) ?? null, onBoards.get(board.id) ?? null),
      ]),
    ),
  };
}

/**
 * The people on each board of a project (PRJ-08): the organization's members, and the guests the project
 * or that board is shared with, each once.
 */
export async function boardPeopleOn(
  grant: Grant,
  projectId: string,
  boardIds: readonly string[],
): Promise<Map<string, number>> {
  if (boardIds.length === 0) return new Map();
  const [members, guests] = await Promise.all([
    countedMembers(grant),
    guestSharesOn(grant, projectId),
  ]);
  return new Map(
    boardIds.map((id) => [
      id,
      members +
        new Set(
          guests
            .filter((share) => share.boardId === null || share.boardId === id)
            .map((share) => share.memberId),
        ).size,
    ]),
  );
}

/** The people on each project: the organization's members, and the guests it or its boards are shared with. */
export async function peopleOn(
  grant: Grant,
  projectIds: readonly string[],
): Promise<Map<string, number>> {
  const [members, guests] = await Promise.all([countedMembers(grant), guestsOn(grant, projectIds)]);
  return new Map(projectIds.map((id) => [id, members + (guests.get(id) ?? 0)]));
}

async function requireAccess(caller: Caller, target: Target, needed: Access): Promise<TargetState> {
  const state = await resolve(caller.grant, target);
  const held = await accessOn(caller.grant, reachOf(caller), target, state);
  if (!state || held === null) throw notFound("No such project or board", "TARGET_NOT_FOUND");
  if (!allows(held, needed)) throw forbidden("Your access does not allow this");
  return state;
}

function initialsOf(name: string | null, email: string): string {
  const source = name?.trim() || email;
  const words = source.split(/[\s@._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}

function toShareDTO(
  row: ShareRow,
  target: { kind: TargetKind; id: string; name: string },
  addsNothing = false,
): ShareDTO {
  const email = row.personEmail ?? row.pendingEmail ?? "";
  return {
    id: row.id,
    target,
    person: { name: row.personName, email, initials: initialsOf(row.personName, email) },
    access: row.access,
    pending: row.memberId === null,
    addsNothing,
    revision: row.revision,
  };
}

export async function listShares(caller: Caller, target: Target): Promise<SharesDTO> {
  const state = await requireAccess(caller, target, "view");
  const rows = await sharesOfTarget(caller.grant, target.kind, target.id);
  // SHR-07: a guest reads their own share alone, to leave it (SHR-09), never the others' addresses.
  const role = await memberRole(caller.user.id, caller.grant.organizationId);
  const guest = role !== null && hasRole(role, GUEST_ROLE);
  const seen = guest ? rows.filter((row) => row.personUserId === caller.user.id) : rows;
  return {
    members: { count: await countedMembers(caller.grant) },
    guests: seen.map((row) => toShareDTO(row, { ...target, name: state.name })),
  };
}

/**
 * Shares a project or a board with an address (SHR-01 to SHR-04). An address that is no member gets
 * the one invitation it may have waiting, made if none is, and the share holds the address until it is
 * accepted; a member, a guest included, holds it at once. Either way `access`' own email says what.
 */
export async function createShare(caller: Caller, input: CreateShareInput): Promise<ShareDTO> {
  const { grant, user } = caller;
  const target = input.target;
  const state = await requireAccess(caller, target, "edit");
  const boardId = target.kind === "board" ? target.id : null;
  // A share to an address is an invitation's email: the template's budgets per inviter and per
  // mailbox hold (the API's own budget per client address already charged this request).
  await limitInvitations({
    organizationId: grant.organizationId,
    inviterId: user.id,
    headers: null,
    email: input.email,
  });
  const { id, addsNothing } = await withTransaction(async (tx) => {
    const held = await membershipByEmail(grant, input.email, tx);
    const known = held ? organizationRoleOf(held.role) : "unknown";
    const byRole = known === "unknown" ? null : ROLE_ACCESS[known];
    let link: { kind: TargetKind; id: string } | { invitationId: string } = target;
    let saved: { id: string; created: boolean };
    if (held) {
      saved = await upsertShare(
        grant,
        {
          memberId: held.memberId,
          projectId: state.projectId,
          boardId,
          access: input.access,
          sharedByUserId: user.id,
        },
        tx,
      );
    } else {
      const waiting = await pendingInvitationTo(grant, input.email, tx);
      const invitationId =
        waiting?.id ??
        (await insertGuestInvitation(
          grant,
          {
            email: input.email,
            inviterId: user.id,
            expiresAt: new Date(Date.now() + LIMITS.invitationHours * HOUR),
          },
          tx,
        ));
      link = { invitationId };
      saved = await upsertShare(
        grant,
        {
          pendingEmail: input.email,
          projectId: state.projectId,
          boardId,
          access: input.access,
          sharedByUserId: user.id,
        },
        tx,
      );
    }
    await recordAudit(
      {
        grant,
        action: saved.created ? "share.created" : "share.changed",
        actor: caller.actor,
        targetType: "share",
        targetId: saved.id,
        metadata: { target: { kind: target.kind, id: target.id }, access: input.access },
      },
      tx,
    );
    // Once committed, the request's own transaction included (an idempotency key defers this one
    // into it): a refused email is reported, never answered as a failed share.
    const sentTo = link;
    afterCommit(() =>
      sendShareEmail({
        to: input.email,
        by: user.name || user.email,
        kind: target.kind,
        name: state.name,
        access: input.access,
        target: sentTo,
        locale: localeOf(user),
      }).catch((error: unknown) => reportError("a share's email was not sent", error)),
    );
    return {
      id: saved.id,
      link,
      addsNothing: byRole !== null && wider(byRole, input.access) === byRole,
    };
  });
  const row = await findShare(grant, id);
  if (!row) throw notFound("No such share", "SHARE_NOT_FOUND");
  return toShareDTO(row, { ...target, name: state.name }, addsNothing);
}

function localeOf(user: { locale?: string | null }): Locale {
  return user.locale === "en" ? "en" : "fr";
}

function targetOf(row: ShareRow): Target {
  return row.boardId ? { kind: "board", id: row.boardId } : { kind: "project", id: row.projectId };
}

export async function updateShare(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: UpdateShareInput,
): Promise<ShareDTO> {
  const { grant } = caller;
  const before = await findShare(grant, id);
  if (!before) throw notFound("No such share", "SHARE_NOT_FOUND");
  const target = targetOf(before);
  refuseOwnShare(caller, before.personUserId);
  const state = await requireAccess(caller, target, "edit").catch(asNoShare);
  const mine = await accessOf(grant, reachOf(caller), target);
  if (wider(mine, input.access) !== mine) {
    throw new AppError("A share never gives more than its giver holds", "SHARE_WIDER_THAN_YOURS");
  }
  await withTransaction(async (tx) => {
    const locked = await lockShare(grant, id, tx);
    if (!locked) throw notFound("No such share", "SHARE_NOT_FOUND");
    checkRevision(ifMatch, locked.revision);
    await setShareAccess(grant, id, input.access, tx);
    await recordAudit(
      {
        grant,
        action: "share.changed",
        actor: caller.actor,
        targetType: "share",
        targetId: id,
        metadata: { target, access: input.access },
      },
      tx,
    );
  });
  const row = await findShare(grant, id);
  if (!row) throw notFound("No such share", "SHARE_NOT_FOUND");
  return toShareDTO(row, { ...target, name: state.name });
}

/**
 * A share named by its id, of a project or a board the caller does not reach, a link's scope
 * included: answered as no share, which is what was asked for, never as a target it would name.
 */
function asNoShare(error: unknown): never {
  if (error instanceof AppError && error.code === "TARGET_NOT_FOUND")
    throw notFound("No such share", "SHARE_NOT_FOUND");
  throw error;
}

/**
 * A link holding `invite` shares as its person does, but for the share that lets its own person
 * in: that one is theirs to change or to leave, never their agent's (AGT-05).
 */
function refuseOwnShare(caller: Caller, personUserId: string | null): void {
  if (caller.agent && personUserId === caller.user.id)
    throw forbidden("An agent leaves its own person's share to them");
}

/**
 * Withdraws a share (SHR-05), by who may share: an `edit` share lets its holder change the target,
 * never who has access. Anyone leaves one of their own (SHR-09). A guest's last share in the
 * organization ends their membership there (decision 0027).
 */
export async function withdrawShare(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const row = await findShare(grant, id);
  if (!row) throw notFound("No such share", "SHARE_NOT_FOUND");
  const target = targetOf(row);
  refuseOwnShare(caller, row.personUserId);
  const own = row.personUserId === caller.user.id;
  if (!own) {
    await requireAccess(caller, target, "edit").catch(asNoShare);
    if (!may("share", await memberRole(caller.user.id, grant.organizationId)))
      throw forbidden("Only who may share this may withdraw another's share");
  }
  await withTransaction(async (tx) => {
    // The membership first, as the lock order has it: two withdrawals of a guest's last two shares
    // count one after the other, so the second sees none left and ends the membership.
    const membership = row.memberId ? await lockMembership(grant, row.memberId, tx) : null;
    const locked = await lockShare(grant, id, tx);
    if (!locked) throw notFound("No such share", "SHARE_NOT_FOUND");
    await deleteShareRow(grant, id, tx);
    if (
      membership &&
      hasRole(membership.role, GUEST_ROLE) &&
      (await sharesHeldBy(grant, membership.id, tx)) === 0
    ) {
      await deleteGuestMembership(grant, membership.id, tx);
    }
    if (locked.pendingEmail) await withdrawGuestInvitation(grant, locked.pendingEmail, tx);
    await recordAudit(
      {
        grant,
        action: "share.withdrawn",
        actor: caller.actor,
        targetType: "share",
        targetId: id,
        metadata: { target, access: row.access },
      },
      tx,
    );
  });
}

/** Filled into `auth`'s `invitationAcceptedHook`: the shares waiting on the address open (decision 0027). */
export async function openWaitingShares(accepted: {
  organizationId: string;
  memberId: string;
  email: string;
}): Promise<void> {
  await handOverShares(accepted.organizationId, accepted.memberId, accepted.email);
}

/** AUTH-09: the address the followed link was mailed to, for the sign-in's field. */
export async function linkAddress(invitationId: string): Promise<{ email: string }> {
  const email = await invitationAddress(invitationId);
  if (!email) throw notFound("This link no longer holds", "LINK_NOT_FOUND");
  return { email };
}

/**
 * The invitation a refused link named, when it was the caller's own and ran out: the page says so
 * and what to ask, rather than leave them before a dead link (14/12/2026). Another's, a waiting one,
 * an answered or a cancelled one answer as a link that no longer holds.
 */
export async function lapsedInvitation(
  userId: string,
  invitationId: string,
): Promise<LapsedInvitationDTO> {
  const account = await onboardingStateOf(userId);
  if (!account) throw notFound("User not found", "USER_NOT_FOUND");
  const lapsed = await lapsedInvitationOf(invitationId, account.email);
  if (!lapsed) throw notFound("This link no longer holds", "LINK_NOT_FOUND");
  return { organizationName: lapsed.organizationName, expiresAt: lapsed.expiresAt.toISOString() };
}

/**
 * Where a project or a board is, told to whoever may open it (`accessOf`): a link names it alone, and
 * may be into another of the person's organizations than the one their session holds.
 */
export async function placeOf(user: { id: string }, target: Target): Promise<TargetPlaceDTO> {
  const grant = await targetsHook.get().holders[target.kind](user.id, target.id);
  if (!grant || !(await accessOf(grant, reachOfPerson(user), target)))
    throw notFound("No such project or board", "TARGET_NOT_FOUND");
  return { organizationId: grant.organizationId };
}

/** Where a person lands once signed in (AUTH-05, AUTH-10, AUTH-11, AUTH-14). */
export async function landingOf(
  userId: string,
  activeOrganizationId: string | null,
): Promise<LandingDTO> {
  const account = await onboardingStateOf(userId);
  if (!account) throw notFound("User not found", "USER_NOT_FOUND");
  if (account.onboardedAt === null) return { kind: "onboarding", id: null };
  const organizationId = await heldNonGuestOrganization(
    userId,
    activeOrganizationId ?? account.lastOrganizationId,
  );
  if (organizationId) return { kind: "organization", id: organizationId };
  const shared = await lastShareOf(userId);
  if (shared) {
    return shared.boardId
      ? { kind: "board", id: shared.boardId }
      : { kind: "project", id: shared.projectId };
  }
  return { kind: "nothing-open", id: null };
}

/**
 * Which form the onboarding shows, read from the account, never from the link alone (ONB-01, ONB-03,
 * ONB-06). The link followed picks among what waits for the address. What waits counts only for an
 * address its provider or a code verified, as Better Auth's accepting asks. A person who belongs
 * somewhere already, or whose shared item went in the meantime, gives a name alone (ONB-08).
 */
export async function readOnboarding(
  userId: string,
  invitationId?: string,
): Promise<OnboardingDTO> {
  const account = await onboardingStateOf(userId);
  if (!account) throw notFound("User not found", "USER_NOT_FOUND");
  const base = { email: account.email, name: account.name, share: null, invitation: null };
  if (await initialOrganizationId(userId)) return { ...base, form: "name" };
  if (!account.emailVerified) return { ...base, form: "maker" };
  const email = account.email.toLowerCase();
  const invitations = await invitationsWaitingFor(email);
  const followed = invitationId ? invitations.find((row) => row.id === invitationId) : undefined;
  const pointedToShare = followed?.role === GUEST_ROLE;
  const invitation =
    followed && !pointedToShare ? followed : invitations.find((row) => row.role !== GUEST_ROLE);
  if (invitation && !pointedToShare) {
    return {
      ...base,
      form: "invitation",
      invitation: { id: invitation.id, by: invitation.by, organization: invitation.organization },
    };
  }
  const waiting = await sharesWaitingFor(email);
  const share =
    (followed
      ? waiting.find((row) => row.organizationId === followed.organizationId)
      : undefined) ?? waiting[0];
  if (!share) return { ...base, form: "maker" };
  const target: Target = share.boardId
    ? { kind: "board", id: share.boardId }
    : { kind: "project", id: share.projectId };
  const state = await resolve(share.grant, target);
  if (!state || state.archived) return { ...base, form: "name" };
  return {
    ...base,
    form: "share",
    share: { by: share.by ?? "", target: { ...target, name: state.name }, access: share.access },
  };
}

/**
 * The onboarding's one write (ONB-01, ONB-03, ONB-06): the name, then the first organization for a
 * maker, the shares waiting for a guest, or nothing more for an invitation, whose page answers it.
 */
export async function finishOnboarding(
  person: { userId: string; sessionId: string },
  input: FinishOnboardingInput,
): Promise<LandingDTO> {
  const onboarding = await readOnboarding(person.userId, input.invitationId);
  if (onboarding.form === "maker" && !input.organizationName) {
    throw new AppError("Name the first organization", "ORGANIZATION_NAME_REQUIRED");
  }
  const landing = await withTransaction(async (tx): Promise<LandingDTO | null> => {
    if (!(await finishOnboardingRow(person.userId, input.name, tx))) {
      throw new AppError("The onboarding is done already", "ONBOARDING_DONE");
    }
    if (onboarding.form === "maker" && input.organizationName) {
      const created = await createOwnedOrganization(person.userId, input.organizationName, tx);
      await setSessionOrganization(person.sessionId, created.id, tx);
      return { kind: "organization", id: created.id };
    }
    if (onboarding.form === "invitation" && onboarding.invitation) {
      return { kind: "invitation", id: onboarding.invitation.id };
    }
    if (onboarding.form !== "share") return null;
    const joined = await acceptGuestInvitations(person.userId, onboarding.email.toLowerCase(), tx);
    const actor = personActor(
      { id: person.userId, name: input.name, email: onboarding.email },
      null,
    );
    for (const membership of joined.filter((row) => row.made)) {
      await recordAudit(
        {
          grant: membership.grant,
          action: "member.joined",
          actor,
          targetType: "member",
          targetId: membership.memberId,
          metadata: { role: GUEST_ROLE },
        },
        tx,
      );
    }
    const first = joined[0];
    if (first) await setSessionOrganization(person.sessionId, first.organizationId, tx);
    const target = onboarding.share?.target;
    return target && first ? { kind: target.kind, id: target.id } : null;
  });
  return landing ?? landingOf(person.userId, null);
}

/**
 * A day, as near as a throttle's counter holds one (`THROTTLE_KEPT_DAYS`, a day, which its window
 * must stay under).
 */
const ABOUT_A_DAY = 23 * 60 * 60;
/** What one person may ask to change in a day, whatever the boards (SHR, Refusals). */
const EDIT_REQUESTS = { policy: "edit-requests", limit: 20, windowSeconds: ABOUT_A_DAY };
/** One request per person and board a day: asked again, it says it was sent (SHR-13). */
const EDIT_REQUEST_ONCE = { policy: "edit-request", limit: 1, windowSeconds: ABOUT_A_DAY };

/**
 * SHR-10 to SHR-13: who reads a board by its public link, signed in, asks to change it. What they may
 * change already opens; an invitation waiting for their address into the board's organization is
 * offered first; else the request goes to who may share the board, once a day, the share sheet
 * named in its link with their address filled in.
 */
export async function askToEdit(
  caller: { user: { id: string; email: string; name: string } },
  input: EditRequestInput,
): Promise<EditRequestAnswerDTO> {
  const found = await targetsHook.get().byPublicLink(input.token);
  if (!found) throw notFound("No such board", "BOARD_NOT_FOUND");
  const userId = caller.user.id;
  const target = { kind: "board" as const, id: found.boardId };
  if ((await accessOf(found.grant, reachOfPerson(caller.user), target)) === "edit")
    return { status: "open", boardId: found.boardId };
  const email = caller.user.email.toLowerCase();
  const waiting = (await invitationsWaitingFor(email)).filter(
    (one) => one.organizationId === found.grant.organizationId,
  );
  if (waiting.length > 0)
    return {
      status: "invited",
      invitations: waiting.map((one) => ({ id: one.id, organization: one.organization })),
    };
  const budget = await consumeThrottle(`edit-requests:${userId}`, EDIT_REQUESTS);
  if (!budget.allowed) throw rateLimited("Too many requests", budget.throttled);
  const once = await consumeThrottle(`edit-request:${userId}:${found.boardId}`, EDIT_REQUEST_ONCE);
  if (!once.allowed) return { status: "requested", already: true };
  const text = (value: string) => value.slice(0, LIMITS.notificationTextParam);
  await withTransaction(async (tx) => {
    const to = await sharersOf(found.grant, LIMITS.notifyRecipients, tx);
    if (to.length === 0) return;
    await notify(
      "edit_request",
      {
        to,
        grant: found.grant,
        params: {
          boardId: found.boardId,
          person: text(caller.user.name || email),
          email: text(email),
          board: text(found.name),
        },
      },
      tx,
    );
  });
  return { status: "requested", already: false };
}
