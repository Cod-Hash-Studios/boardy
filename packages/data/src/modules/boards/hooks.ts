"use client";

import type { PageChangesResultDTO } from "@app/types/modules/boards/dto";
import type {
  CreateBoardInput,
  CreatePageInput,
  CreatePublicationInput,
  PageChangesInput,
  SendThingsInput,
  UpdateBoardInput,
  UpdatePublicationInput,
} from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { useIsFetching } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError, isFinal } from "../../api-client";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { keepPreviousDataWithin } from "../../hooks/tenant";
import { useModuleWrite } from "../../hooks/write";
import { projectKeys } from "../projects/keys";
import { useOrganizationId } from "../users/hooks";
import { boardKeys } from "./keys";
import {
  boardQuery,
  boardSearchQuery,
  boardsQuery,
  publicationsQuery,
  publicLinkQuery,
  recentBoardsQuery,
} from "./queries";
import {
  archiveBoard,
  archivePage,
  changePage,
  createBoard,
  createPage,
  cutPublication,
  getPage,
  publishPrototype,
  sendThings,
  setPublicLink,
  updateBoard,
  updatePage,
  updatePublication,
} from "./service";

export function useBoards(projectId: string, q = "") {
  const organizationId = useOrganizationId();
  return useRead({
    ...boardsQuery(organizationId ?? "", projectId, q.trim()),
    enabled: !!organizationId,
  });
}

/** BRD-49: the boards the caller may open, whatever their project, the last changed first. */
export function useRecentBoards() {
  const organizationId = useOrganizationId();
  return useRead({ ...recentBoardsQuery(organizationId ?? ""), enabled: !!organizationId });
}

/**
 * BRD-45: the organization's boards whose name holds `q`, asked once `q` holds a letter; the
 * boards last found stay shown while the next words are asked.
 */
export function useSearchBoards(q: string) {
  const organizationId = useOrganizationId();
  const words = q.trim();
  return useRead({
    ...boardSearchQuery(organizationId ?? "", words),
    enabled: !!organizationId && words.length > 0,
    placeholderData: keepPreviousDataWithin(organizationId),
  });
}

/** The board archived, or closed to them, as the API alone says it: a release's own 404 is no such word. */
export const isBoardGone = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "BOARD_NOT_FOUND";

export function useBoard(id: string, pageId?: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...boardQuery(organizationId ?? "", id, pageId),
    // Gone, it is asked no more at each change heard.
    enabled: ({ state }) => !!organizationId && !isBoardGone(state.error),
  });
}

/**
 * A board's open page, as its board's read answers it (`BoardDTO.page`): the two are one answer, so
 * the page is never asked a second time beside its board, which on a page of a thousand screens is
 * a megabyte and more read twice. `pageId` is the page the board was asked with, as `useBoard`'s.
 */
export function usePage(boardId: string, pageId?: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...boardQuery(organizationId ?? "", boardId, pageId),
    select: (board) => board.page,
    enabled: ({ state }) => !!organizationId && !isBoardGone(state.error),
  });
}

/** Whether the page is being read again right now (a change heard, a refetch): an undo waits for it. */
export function usePageReading(boardId: string, pageId?: string): boolean {
  const organizationId = useOrganizationId();
  return (
    useIsFetching({ queryKey: boardQuery(organizationId ?? "", boardId, pageId).queryKey }) > 0
  );
}

export function useCreateBoard() {
  return useModuleWrite({
    mutationFn: (
      { projectId, input }: { projectId: string; input: CreateBoardInput },
      { key, organization },
    ) => createBoard(projectId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(boardKeys.all, projectKeys.all),
  });
}

export function useUpdateBoard() {
  return useModuleWrite({
    mutationFn: (
      { id, input, revision }: { id: string; input: UpdateBoardInput; revision: number },
      { organization },
    ) => updateBoard(id, input, { revision, organization }),
    stale: () => staleAfterWrite(boardKeys.all, projectKeys.all),
  });
}

/** BRD-41: the board's public link, read while its sharing is open. */
export function usePublicLink(id: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...publicLinkQuery(organizationId ?? "", id), enabled: !!organizationId });
}

/** BRD-41: the public link made, or taken back. */
export function useSetPublicLink() {
  return useModuleWrite({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }, { organization }) =>
      setPublicLink(id, enabled, { organization }),
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

/** BRD-70: the board's published prototypes, read while its sharing is open. */
export function usePublications(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...publicationsQuery(organizationId ?? "", boardId),
    enabled: !!organizationId,
  });
}

export function usePublishPrototype() {
  return useModuleWrite({
    mutationFn: (
      { boardId, input }: { boardId: string; input: CreatePublicationInput },
      { key, organization },
    ) => publishPrototype(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

export function useUpdatePublication() {
  return useModuleWrite({
    mutationFn: ({ id, input }: { id: string; input: UpdatePublicationInput }, { organization }) =>
      updatePublication(id, input, { organization }),
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

export function useCutPublication() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => cutPublication(id, { organization }),
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

export function useArchiveBoard() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => archiveBoard(id, { organization }),
    stale: () => staleAfterWrite(boardKeys.all, projectKeys.all),
  });
}

export function useCreatePage() {
  return useModuleWrite({
    mutationFn: (
      { boardId, input }: { boardId: string; input: CreatePageInput },
      { key, organization },
    ) => createPage(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

/**
 * BRD-51: a page renamed. Every gesture on it moves its revision, so a name written on a revision a
 * gesture passed is written again once on the page's own, the name being all this changes.
 */
export function useRenamePage() {
  return useModuleWrite({
    mutationFn: async (
      { id, name, revision }: { id: string; name: string; revision: number },
      { organization },
    ) => {
      try {
        return await updatePage(id, { name }, { revision, organization });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.code !== "REVISION_CHANGED") throw error;
        const page = await getPage(id, { organization });
        return updatePage(id, { name }, { revision: page.revision, organization });
      }
    },
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

/** BRD-51: a page into the archives with what it holds; a board keeps one. */
export function useArchivePage() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => archivePage(id, { organization }),
    stale: () => staleAfterWrite(boardKeys.all),
  });
}

export type PageChange = PageChangesInput["changes"][number];

/** How long after the last gesture its batch leaves: within the 2 seconds BRD-10 promises. */
export const PAGE_CHANGES_DELAY_MS = 800;

export type PageChangesStatus =
  | "idle"
  | "waiting"
  | "saving"
  | "saved"
  /** A network failure or a 5xx: the batch is kept, and sent again by `send()` or once back online. */
  | "failed"
  /** As `failed`, the browser saying it is offline. */
  | "offline";

interface Batch {
  pageId: string;
  changes: PageChange[];
}

/**
 * Whether a batch in flight reaches the server though its tab closes: `fetch`'s `keepalive`, whose body
 * a browser bounds at 64 KB, what rides beside the changes counted. A larger one dies with the page.
 */
const outlivesPage = (batch: Batch) =>
  typeof Request !== "undefined" &&
  "keepalive" in Request.prototype &&
  new TextEncoder().encode(JSON.stringify(batch)).byteLength < 64_000;

/** What a batch may weigh, in bytes: a request takes 64 KB (`BODY_LIMIT_BYTES` of the API). */
const BATCH_BYTES = 60_000;

/** The first of these changes one request takes, by their number and what they weigh: one at least. */
function fitting(changes: readonly PageChange[]): PageChange[] {
  let bytes = 0;
  const past = changes.findIndex((change) => {
    bytes += new TextEncoder().encode(JSON.stringify(change)).byteLength + 1;
    return bytes > BATCH_BYTES;
  });
  return changes.slice(0, past < 0 ? changes.length : Math.max(1, past));
}

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** BRD-72: things sent from a page to another of the board, whose pages are then read again. */
export function useSendThings(boardId: string) {
  const organizationId = useOrganizationId();
  return useModuleWrite({
    mutationFn: (
      { pageId, input }: { pageId: string; input: SendThingsInput },
      { key, organization },
    ) => sendThings(pageId, input, { idempotencyKey: key(), organization }),
    failsOffline: true,
    stale: () => staleAfterWrite(boardKeys.detail(organizationId ?? "", boardId)),
  });
}

/**
 * BRD-10: the editor's gestures, sent as one batch once it pauses. A batch lost to the network or a
 * 5xx is kept and sent again as it was, under the same idempotency key, so a lost answer never
 * applies it twice; the gestures made meanwhile wait behind it, and the screen keeps showing them. A
 * batch the server refuses (a 4xx) is final: it is dropped, `refused` counts it so the editor reads
 * the page again, and what waited behind it goes on.
 *
 * BRD-29: each change leaves with the base `withBase` gives it as its batch leaves `pending`, not as its
 * gesture was pushed: one pushed while the batch before flew was made on that batch's optimistic
 * result, and its base must hold that batch's answer, which `onAnswered` tells before the next batch
 * leaves. A kept batch is sent again as it was, its bases included.
 */
export function usePageChanges(
  boardId: string,
  pageId: string,
  options: {
    /** Each change's base, read as its batch leaves. */
    withBase?: (change: PageChange) => PageChange;
    /** Told each answer, before the next batch leaves. */
    onAnswered?: (batch: readonly PageChange[], answer: PageChangesResultDTO) => void;
  } = {},
) {
  const organizationId = useOrganizationId();
  const write = useModuleWrite({
    mutationFn: (batch: Batch, { key, organization }) =>
      changePage(
        batch.pageId,
        batch.changes,
        { idempotencyKey: key(), organization },
        { keepalive: outlivesPage(batch) },
      ),
    failsOffline: true,
    // The page is stale after a batch, read again with its board; the editor draws a read only
    // while no gesture waits.
    stale: () => staleAfterWrite(boardKeys.detail(organizationId ?? "", boardId)),
  });
  const { mutateAsync } = write;
  const pending = useRef<PageChange[]>([]);
  const inflight = useRef<Batch | null>(null);
  /** The batch in flight failed: kept, and not on its way. */
  const kept = useRef(false);
  /** Asked for while its batch was on its way: sent again at once, should that try be lost. */
  const asked = useRef(false);
  /** Those waiting for all of it to be written (`flush`). */
  const waiters = useRef<((written: boolean) => void)[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<PageChangesStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [last, setLast] = useState<PageChangesResultDTO | null>(null);
  const [refused, setRefused] = useState(0);
  const told = useRef(options);
  useEffect(() => {
    told.current = options;
  });

  const tell = useCallback((written: boolean) => {
    for (const waiter of waiters.current.splice(0)) waiter(written);
  }, []);

  const send = useCallback(async (): Promise<void> => {
    // On its way already: its answer sends what waits behind it.
    if (inflight.current && !kept.current) {
      asked.current = true;
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (inflight.current === null) {
      if (pending.current.length === 0) {
        // What waited cancelled itself out: nothing left to send.
        setStatus((now) => (now === "waiting" ? "saved" : now));
        tell(true);
        return;
      }
      // A batch takes so many: the rest leaves behind it, once it is answered.
      const { withBase } = told.current;
      const first = pending.current.slice(0, BOARD_LIMITS.changesPerBatch);
      const changes = fitting(withBase ? first.map(withBase) : first);
      pending.current.splice(0, changes.length);
      inflight.current = { pageId, changes };
    }
    const batch = inflight.current;
    kept.current = false;
    asked.current = false;
    setStatus("saving");
    try {
      const answer = await mutateAsync(batch);
      // Told before the next batch leaves, so its bases hold what this one wrote.
      told.current.onAnswered?.(batch.changes, answer);
      setLast(answer);
      inflight.current = null;
      setError(null);
      setSavedAt(new Date());
    } catch (failed) {
      setError(failed instanceof Error ? failed : new Error(String(failed)));
      if (!isFinal(failed)) {
        kept.current = true;
        setStatus(offline() ? "offline" : "failed");
        if (asked.current) await send();
        else tell(false);
        return;
      }
      inflight.current = null;
      setRefused((count) => count + 1);
    }
    setStatus(pending.current.length > 0 ? "waiting" : "saved");
    if (pending.current.length > 0) await send();
    else tell(true);
  }, [mutateAsync, pageId, tell]);

  const flush = useCallback((): Promise<boolean> => {
    if (kept.current) return Promise.resolve(false);
    if (!inflight.current && pending.current.length === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      waiters.current.push(resolve);
      if (!inflight.current) void send();
    });
  }, [send]);

  const push = useCallback(
    (...changes: PageChange[]) => {
      for (const change of changes) {
        // An undo of a removal still waiting, or a redo of a drawn container's undo (a remove with
        // `release`): neither leaves. Sent together, the restore would run
        // first and find no entry, and the zone would end archived. One whose
        // removal is in flight waits for the next batch, sent once that removal committed.
        const removal =
          change.op === "restore"
            ? pending.current.findIndex((one) => one.op === "remove" && one.id === change.id)
            : -1;
        if (removal >= 0) pending.current.splice(removal, 1);
        else pending.current.push(change);
      }
      if (inflight.current) return;
      setStatus("waiting");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void send(), PAGE_CHANGES_DELAY_MS);
    },
    [send],
  );

  // Back online, what was kept goes again.
  useEffect(() => {
    const again = () => {
      if (inflight.current) void send();
    };
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [send]);

  // The tab closed, reloaded or sent elsewhere: what waits leaves at once, and the browser asks first
  // only when something would be lost still: a batch kept after a failure, one too large to outlive
  // the page, gestures waiting behind the one in flight.
  useEffect(() => {
    const leave = () => {
      if (!inflight.current && pending.current.length > 0) void send();
    };
    const ask = (event: BeforeUnloadEvent) => {
      leave();
      const batch = inflight.current;
      const lost = batch !== null && (kept.current || offline() || !outlivesPage(batch));
      if (lost || pending.current.length > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    // A phone's browser tells this one alone.
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", ask);
      window.removeEventListener("pagehide", leave);
    };
  }, [send]);

  // The canvas leaving (a page tab, a link, the phone's layout) takes nothing with it: what waits,
  // and a batch kept after a failure, leave now, or once the network is back. The mutation runs on
  // after the unmount.
  const latest = useRef(send);
  useEffect(() => {
    latest.current = send;
  }, [send]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (!inflight.current && pending.current.length === 0) return;
      void latest.current();
      if (!offline()) return;
      const again = () => {
        if (inflight.current || pending.current.length > 0) void latest.current();
        else window.removeEventListener("online", again);
      };
      window.addEventListener("online", again);
    },
    [],
  );

  return {
    /** Queues gestures; their batch leaves once the editor pauses. */
    push,
    /** Sends what waits now: the failed batch first, as it was. */
    send,
    /**
     * Sends what waits, and answers once all of it is written; `false` when a batch is kept after a
     * failure. It goes on answering after the canvas left.
     */
    flush,
    status,
    /** "Enregistré à 14:02" */
    savedAt,
    error,
    /** The page's revision after the last batch, and what it passed over. */
    last,
    /** How many batches the server refused for good: each asks the editor to read the page again. */
    refused,
  };
}
