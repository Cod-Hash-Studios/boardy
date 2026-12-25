import { LIMITS } from "@app/types";
import type { Access } from "@app/types/modules/access/enums";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import type {
  CreateCommentInput,
  CreateThreadInput,
  HandledThreadInput,
  ThreadState,
} from "@app/types/modules/comments/inputs";
import { AppError, forbidden, notFound } from "../../common/errors";
import { enqueue } from "../../db/jobs";
import { type Executor, type Grant, type Tx, withTransaction } from "../../db/tenant";
import { accessOf } from "../access";
import { recordAudit } from "../audit";
import { type Caller, reachOf, reachOfPerson } from "../auth";
import { requireBoard } from "../boards";
import { notify } from "../notifications";
import { idsOfScreens, screensById } from "../screens";
import { attachThreadJob } from "./jobs";
import { agentLinksHook } from "./links";
import { toThreadDTO } from "./mappers";
import {
  commentsOf,
  findThread,
  insertComment,
  insertThread,
  lockThread,
  lockThreadsHandedTo,
  participantsOf,
  setHanded,
  setHandled,
  setResolved,
  type ThreadRow,
  threadsHandedTo,
  threadsOfBoard,
  unhandThreads,
} from "./queries";

const threadGone = () => notFound("No such thread", "THREAD_NOT_FOUND");
const screenGone = () => notFound("No such screen", "SCREEN_NOT_FOUND");

type Shown = { id: string; title: string; pageId: string; boardId: string };

/**
 * The threads as the caller reads them: each on a screen its board shows, so one whose screen is in
 * the archives, alone or with what holds it, is left out and comes back with it (CMT-11).
 */
async function threadDTOs(
  caller: Caller,
  rows: readonly ThreadRow[],
  tx?: Executor,
): Promise<ThreadDTO[]> {
  const { grant } = caller;
  const found = await screensById(grant, [...new Set(rows.map((row) => row.screenId))], tx);
  const screens = new Map(found.map((screen): [string, Shown] => [screen.id, screen]));
  const shown = rows.filter((row) => screens.has(row.screenId));
  const about = new Set(shown.flatMap((row) => (row.element ? [row.screenId] : [])));
  const ids = await idsOfScreens(
    grant,
    found.filter((screen) => about.has(screen.id)),
  );
  const remarks = await commentsOf(
    grant,
    shown.map((row) => row.id),
    tx,
  );
  const linkIds = new Set<string>();
  for (const row of shown) if (row.handedToAgentLinkId) linkIds.add(row.handedToAgentLinkId);
  for (const remark of remarks) if (remark.authorAgentLinkId) linkIds.add(remark.authorAgentLinkId);
  const links = await agentLinksHook.get().names(grant, [...linkIds], tx);
  return shown.flatMap((row) => {
    const screen = screens.get(row.screenId);
    return screen
      ? [
          toThreadDTO(
            row,
            screen,
            remarks.filter((remark) => remark.threadId === row.id),
            links,
            caller.user.id,
            ids.get(row.screenId) ?? null,
          ),
        ]
      : [];
  });
}

async function threadDTO(caller: Caller, id: string, tx?: Executor): Promise<ThreadDTO> {
  const row = await findThread(caller.grant, id, tx);
  const [dto] = row ? await threadDTOs(caller, [row], tx) : [];
  if (!dto) throw threadGone();
  return dto;
}

/** A thread on a screen shown, of a board the caller reaches with `needed`; else as none. */
async function requireThread(caller: Caller, id: string, needed: Access) {
  const row = await findThread(caller.grant, id);
  if (!row) throw threadGone();
  const { access, board } = await requireBoard(caller, row.boardId, needed, threadGone);
  const [screen] = await screensById(caller.grant, [row.screenId]);
  if (!screen) throw threadGone();
  return { row, screen, access, board };
}

/** The thread held for its change: gone meanwhile, it answers as none. */
async function held(grant: Grant, id: string, tx: Executor): Promise<ThreadRow> {
  const row = await lockThread(grant, id, tx);
  if (!row) throw threadGone();
  return row;
}

/** CMT-01, CMT-08: a board's open threads, or its resolved ones, for who may look. */
export async function listThreads(
  caller: Caller,
  boardId: string,
  state: ThreadState,
): Promise<ThreadDTO[]> {
  await requireBoard(caller, boardId, "view");
  return threadDTOs(caller, await threadsOfBoard(caller.grant, boardId, state));
}

/** CMT-02: a thread pinned on a screen, with its first remark. */
export async function createThread(
  caller: Caller,
  screenId: string,
  input: CreateThreadInput,
): Promise<ThreadDTO> {
  const { grant } = caller;
  const [screen] = await screensById(grant, [screenId]);
  if (!screen) throw screenGone();
  const { board } = await requireBoard(caller, screen.boardId, "comment", screenGone);
  return withTransaction(async (tx) => {
    const id = await insertThread(
      grant,
      {
        boardId: screen.boardId,
        screenId,
        x: input.x,
        y: input.y,
        createdByUserId: caller.user.id,
      },
      tx,
    );
    await insertComment(
      grant,
      {
        threadId: id,
        authorUserId: caller.user.id,
        authorAgentLinkId: caller.agent?.linkId ?? null,
        body: input.body,
      },
      tx,
    );
    // Found by the browser that draws the screen, so the pin waits on nothing.
    await enqueue(attachThreadJob, grant, [{ threadId: id }], tx);
    // Its screen archived meanwhile: the pin would sit on nothing anyone sees.
    if ((await screensById(grant, [screenId], tx)).length === 0) throw screenGone();
    await recordAudit(
      {
        grant,
        action: "thread.created",
        actor: caller.actor,
        targetType: "thread",
        targetId: id,
        boards: [board],
        metadata: { screen: screen.title },
      },
      tx,
    );
    return threadDTO(caller, id, tx);
  });
}

/** CMT-03: an answer in a thread, told to those who wrote in it before. */
export async function addComment(
  caller: Caller,
  id: string,
  input: CreateCommentInput,
): Promise<ThreadDTO> {
  const { grant } = caller;
  const { screen, board } = await requireThread(caller, id, "comment");
  return withTransaction(async (tx) => {
    const row = await held(grant, id, tx);
    const before = await participantsOf(grant, id, tx);
    await insertComment(
      grant,
      {
        threadId: id,
        authorUserId: caller.user.id,
        authorAgentLinkId: caller.agent?.linkId ?? null,
        body: input.body,
      },
      tx,
    );
    await recordAudit(
      {
        grant,
        action: "thread.replied",
        actor: caller.actor,
        targetType: "thread",
        targetId: id,
        boards: [board],
        metadata: { screen: screen.title },
      },
      tx,
    );
    // CMT-12: whoever may no longer open the board stays in the thread, and is told nothing of it.
    const others: string[] = [];
    for (const personId of before) {
      if (others.length === LIMITS.notifyRecipients) break;
      if (personId === caller.user.id) continue;
      const target = { kind: "board", id: row.boardId } as const;
      if (await accessOf(grant, reachOfPerson({ id: personId }), target)) others.push(personId);
    }
    if (others.length > 0)
      await notify(
        "comment_reply",
        {
          grant,
          to: others,
          params: {
            boardId: row.boardId,
            author: (caller.user.name || caller.user.email).slice(0, LIMITS.notificationTextParam),
            screen: screen.title.slice(0, LIMITS.notificationTextParam),
          },
        },
        tx,
      );
    return threadDTO(caller, id, tx);
  });
}

/** CMT-04: handed to one of the caller's own live links, which reads it at its next pass. */
export async function handThread(caller: Caller, id: string, linkId: string): Promise<ThreadDTO> {
  const { grant } = caller;
  const { screen, board } = await requireThread(caller, id, "comment");
  const link = await agentLinksHook.get().own(grant, caller.user.id, linkId);
  if (!link)
    throw new AppError("A thread is handed to one of your own agents", "AGENT_LINK_NOT_YOURS");
  return withTransaction(async (tx) => {
    await held(grant, id, tx);
    await setHanded(grant, id, { linkId, byUserId: caller.user.id }, tx);
    await recordAudit(
      {
        grant,
        action: "thread.handed",
        actor: caller.actor,
        targetType: "thread",
        targetId: id,
        boards: [board],
        metadata: { screen: screen.title, agent: link.name },
      },
      tx,
    );
    return threadDTO(caller, id, tx);
  });
}

/** CMT-09: taken back by who handed it, or by who may edit the board. */
export async function takeBackThread(caller: Caller, id: string): Promise<ThreadDTO> {
  const { grant } = caller;
  const { screen, access, board } = await requireThread(caller, id, "comment");
  return withTransaction(async (tx) => {
    const row = await held(grant, id, tx);
    if (row.handedToAgentLinkId === null) return threadDTO(caller, id, tx);
    if (row.handedByUserId !== caller.user.id && access !== "edit")
      throw forbidden("A thread is taken back by who handed it, or by who may edit the board");
    await setHanded(grant, id, null, tx);
    await recordAudit(
      {
        grant,
        action: "thread.taken_back",
        actor: caller.actor,
        targetType: "thread",
        targetId: id,
        boards: [board],
        metadata: { screen: screen.title },
      },
      tx,
    );
    return threadDTO(caller, id, tx);
  });
}

/**
 * CMT-06: the agent holding a thread says it is done, with what it did if it says so. Held under
 * the thread's lock, so one taken back or handed elsewhere meanwhile is refused; a person resolves.
 */
export async function markHandled(
  caller: Caller,
  id: string,
  input: HandledThreadInput,
): Promise<ThreadDTO> {
  const { grant } = caller;
  const { screen, board } = await requireThread(caller, id, "comment");
  const linkId = caller.agent?.linkId ?? null;
  const notYours = () =>
    new AppError("Only the agent holding a thread says it handled", "THREAD_NOT_HANDED_TO_YOU");
  if (linkId === null) throw notYours();
  return withTransaction(async (tx) => {
    const row = await held(grant, id, tx);
    if (row.handedToAgentLinkId !== linkId) throw notYours();
    if (input.comment !== undefined)
      await insertComment(
        grant,
        {
          threadId: id,
          authorUserId: caller.user.id,
          authorAgentLinkId: linkId,
          body: input.comment,
        },
        tx,
      );
    await setHandled(grant, id, tx);
    await recordAudit(
      {
        grant,
        action: "thread.handled",
        actor: caller.actor,
        targetType: "thread",
        targetId: id,
        boards: [board],
        metadata: { screen: screen.title },
      },
      tx,
    );
    return threadDTO(caller, id, tx);
  });
}

/** CMT-08: resolved, its pin leaves the board and it stays readable; reopened, it is back. */
export async function resolveThread(
  caller: Caller,
  id: string,
  resolved: boolean,
): Promise<ThreadDTO> {
  const { grant } = caller;
  const { screen, board } = await requireThread(caller, id, "comment");
  return withTransaction(async (tx) => {
    const row = await held(grant, id, tx);
    if ((row.resolvedAt !== null) === resolved) return threadDTO(caller, id, tx);
    await setResolved(grant, id, resolved, tx);
    await recordAudit(
      {
        grant,
        action: resolved ? "thread.resolved" : "thread.reopened",
        actor: caller.actor,
        targetType: "thread",
        targetId: id,
        boards: [board],
        metadata: { screen: screen.title },
      },
      tx,
    );
    return threadDTO(caller, id, tx);
  });
}

/**
 * CMT-04: an agent's queue, the threads handed to it that it has not handled, the oldest first; a
 * person's, their links'. Each on a board the caller still reaches: a link narrowed since it was
 * handed a thread no longer reads it.
 */
export async function handedThreads(caller: Caller): Promise<ThreadDTO[]> {
  const { grant } = caller;
  const links = caller.agent
    ? [caller.agent.linkId]
    : await agentLinksHook.get().heldBy(grant, caller.user.id);
  const rows = await threadsHandedTo(grant, links);
  const reach = reachOf(caller);
  const reached = new Set<string>();
  for (const boardId of new Set(rows.map((row) => row.boardId)))
    if ((await accessOf(grant, reach, { kind: "board", id: boardId })) !== null)
      reached.add(boardId);
  return threadDTOs(
    caller,
    rows.filter((row) => reached.has(row.boardId)),
  );
}

/**
 * CMT-10: a link withdrawn holds no thread any more. Called by `agents` in the transaction of the
 * withdrawal, after it locked the link: the threads are locked in their order, then taken back.
 */
export async function unhandThreadsOf(
  grant: Grant,
  linkId: string,
  actor: Caller["actor"],
  tx: Tx,
): Promise<void> {
  const rows = await lockThreadsHandedTo(grant, linkId, tx);
  if (rows.length === 0) return;
  const titles = new Map(
    (await screensById(grant, [...new Set(rows.map((row) => row.screenId))], tx)).map(
      (screen): [string, string] => [screen.id, screen.title],
    ),
  );
  await unhandThreads(
    grant,
    rows.map((row) => row.id),
    tx,
  );
  for (const row of rows)
    await recordAudit(
      {
        grant,
        action: "thread.taken_back",
        actor,
        targetType: "thread",
        targetId: row.id,
        // Each on a board of its own, for a link taken back once.
        boards: null,
        // A thread waiting in the archives with its screen is taken back too, its screen unnamed.
        metadata: { screen: titles.get(row.screenId) ?? "" },
      },
      tx,
    );
}
