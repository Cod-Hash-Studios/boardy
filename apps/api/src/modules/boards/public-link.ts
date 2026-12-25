import { randomBytes } from "node:crypto";
import type { PublicBoardDTO, PublicLinkDTO } from "@app/types/modules/boards/dto";
import { MINUTE, secondsOf } from "@app/utils/time";
import { addressBudgetKey, type ClientAddress } from "../../common/client-ip";
import { rateLimited } from "../../common/errors";
import { type Grant, withTransaction } from "../../db/tenant";
import { recordAudit } from "../audit";
import type { Caller } from "../auth";
import { projectTarget } from "../projects";
import { consumeThrottle } from "../rate-limit";
import { pageContentHook } from "./content";
import { flowsOf } from "./flows";
import { boardByPublicToken, livePagesOf, lockBoard, setBoardPublicToken } from "./queries";
import { boardGone, lookedAt, pageDTO, requireBoard, toTab } from "./service";

/** What one address may read of public boards in a minute: a person's visit, never a crawl. */
const READS = { policy: "public-board", limit: 120, windowSeconds: secondsOf(MINUTE) };

/** Spent before any work by each read a public address asks, a board's and a prototype's alike. */
export async function spendPublicRead(address: ClientAddress | null): Promise<void> {
  const budget = await consumeThrottle(`public-board:${addressBudgetKey(address)}`, READS);
  if (!budget.allowed) throw rateLimited("Too many requests", budget.throttled);
}

/** A token nobody guesses: 24 random bytes, 32 characters of an address. */
export const mint = () => randomBytes(24).toString("base64url");

/** BRD-41: the board's public link, for who may share it. */
export async function publicLinkOf(caller: Caller, id: string): Promise<PublicLinkDTO> {
  const { board } = await requireBoard(caller, id, "edit");
  return { token: board.publicToken };
}

/**
 * BRD-41: the public link made, or taken back. Made twice, it is the same link, which whoever holds
 * it keeps; taken back, its token is gone for good, and making it again mints another.
 */
export async function setPublicLink(
  caller: Caller,
  id: string,
  enabled: boolean,
): Promise<PublicLinkDTO> {
  const { grant } = caller;
  await requireBoard(caller, id, "edit");
  return withTransaction(async (tx) => {
    const before = await lockBoard(grant, id, tx);
    if (!before) throw boardGone();
    if (enabled === (before.publicToken !== null)) return { token: before.publicToken };
    const token = enabled ? mint() : null;
    await setBoardPublicToken(grant, id, token, tx);
    await recordAudit(
      {
        grant,
        action: enabled ? "board.made_public" : "board.made_private",
        actor: caller.actor,
        targetType: "board",
        targetId: id,
        boards: [before],
        metadata: { name: before.name },
      },
      tx,
    );
    return { token };
  });
}

/**
 * BRD-41: the board a token opens now. A project archived closes its boards' links as it closes the
 * boards, without touching their own rows, so its restore opens them again.
 */
async function boardOpenAt(token: string) {
  const found = await boardByPublicToken(token);
  if (!found) return null;
  const project = await projectTarget(found.grant, found.board.projectId);
  return project && !project.archived ? found : null;
}

/** BRD-41: the board a public link opens now, for `live`'s word of who reads it; `null` for a token that opens none. */
export async function boardOfPublicLink(
  token: string,
): Promise<{ grant: Grant; boardId: string } | null> {
  const found = await boardOpenAt(token);
  return found ? { grant: found.grant, boardId: found.board.id } : null;
}

/** SHR-10: the board a public link names, with its name, for `access`' request to change it. */
export async function boardOfPublicToken(
  token: string,
): Promise<{ grant: Grant; boardId: string; name: string } | null> {
  const found = await boardOpenAt(token);
  return found ? { grant: found.grant, boardId: found.board.id, name: found.board.name } : null;
}

/**
 * BRD-41: the board a public link names, for anyone: its name, its tabs and the page asked for,
 * else its first. A token that names no live board answers as no board, whatever it once named.
 */
export async function readPublicBoard(
  token: string,
  pageId: string | undefined,
  address: ClientAddress | null,
): Promise<PublicBoardDTO> {
  await spendPublicRead(address);
  const found = await boardOpenAt(token);
  if (!found) throw boardGone();
  const pages = await livePagesOf(found.grant, [found.board.id]);
  const open = pages.find((page) => page.id === pageId) ?? pages[0];
  if (!open) throw boardGone();
  const [page, prototype] = await Promise.all([
    pageDTO(found.grant, open),
    pageContentHook.get().prototype(found.grant, open.id),
  ]);
  return {
    name: found.board.name,
    pages: pages.map(toTab),
    page: lookedAt(page),
    prototype: { ...prototype, broken: [] },
    flows: flowsOf(
      page.nodes.filter((node) => node.kind !== "object"),
      page.screens,
    ),
    background: found.board.background,
  };
}
