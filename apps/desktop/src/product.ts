import { randomUUID } from "node:crypto";
import { ORGANIZATION_HEADER, SESSION_REFRESH_HEADER } from "@app/types";
import type { CreateAgentLinkInput } from "@app/types/modules/agents/inputs";
import type { LocalRunFault } from "@app/types/modules/agents/local";
import type { DesktopExchange } from "@app/types/modules/auth/desktop";
import { type NotificationDTO, notificationSchema } from "@app/types/modules/notifications/dto";
import { SECOND } from "@app/utils/time";
import { z } from "zod";
import { ORIGIN } from "./config";
import { isSessionCookie } from "./guards";
import { documentsSession } from "./hardening";

/** What the shell itself asks the product, with the documents' own session cookie. */

function ask(
  path: string,
  init: { method?: "DELETE"; headers?: Record<string, string>; body?: unknown } = {},
) {
  const writes = init.method !== undefined || init.body !== undefined;
  return documentsSession().fetch(ORIGIN + path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    // Without it a request of the main process neither sends nor keeps a cookie.
    credentials: "include",
    signal: AbortSignal.timeout(15 * SECOND),
    headers: {
      ...init.headers,
      ...(writes ? { origin: ORIGIN } : {}),
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

/** Which session the documents hold, `undefined` with none. */
export async function sessionCookie(): Promise<string | undefined> {
  const cookies = await documentsSession().cookies.get({ url: ORIGIN });
  return cookies.find((cookie) => isSessionCookie(cookie, ORIGIN))?.value;
}

/** Whether the session's cookie is now the documents'. */
export async function exchange(taken: DesktopExchange): Promise<boolean> {
  const answer = await ask("/api/auth/desktop/token", { body: taken }).catch(() => null);
  return answer?.ok ?? false;
}

const UNREAD_ASKED = 20;
const unreadSchema = z.object({ data: z.array(notificationSchema) });

/** `null` when the product does not answer, which says nothing of what is unread. */
export async function unread(): Promise<NotificationDTO[] | "signed-out" | null> {
  try {
    const asking = await sessionCookie();
    const answer = await ask(`/api/v1/notifications?unread=true&limit=${UNREAD_ASKED}`, {
      // Looking for news is no use of the session, which would otherwise never expire.
      headers: { [SESSION_REFRESH_HEADER]: "off" },
    });
    // Someone may have signed in since: the answer is then not about them. A 403 is an account suspended.
    if (answer.status === 401 || answer.status === 403)
      return (await sessionCookie()) === asking ? "signed-out" : null;
    return answer.ok ? unreadSchema.parse(await answer.json()).data : null;
  } catch {
    return null;
  }
}

/** The notification read, before its page opens in the organization its link leads to. */
export async function follow({ id }: NotificationDTO): Promise<void> {
  // The page says what is wrong if it fails.
  await ask(`/api/v1/notifications/${id}/opened`, { body: { channel: "push" } }).catch(() => {});
}

const linkMadeSchema = z.object({ id: z.uuid(), secret: z.string() });
export type LinkMade = z.infer<typeof linkMadeSchema>;

/** A link for an agent of this machine, on the person's whole account in one organization. */
export async function makeLink(
  organizationId: string,
  name: string,
): Promise<LinkMade | LocalRunFault> {
  const body: CreateAgentLinkInput = {
    kind: "connector",
    name,
    scope: [],
    whole: true,
    // Neither `delete` nor `invite`: it draws, and a person removes.
    capabilities: ["write_screens", "arrange", "manage", "comment"],
  };
  try {
    const answer = await ask("/api/v1/agent-links", {
      headers: { [ORGANIZATION_HEADER]: organizationId, "idempotency-key": randomUUID() },
      body,
    });
    if (!answer.ok) return "unknown";
    return z.object({ data: linkMadeSchema }).parse(await answer.json()).data;
  } catch (error) {
    return error instanceof z.ZodError ? "unknown" : "offline";
  }
}

/** Whether the connector still takes a link's secret; `null` when it does not answer. */
export async function linkHolds(secret: string): Promise<boolean | null> {
  try {
    const answer = await documentsSession().fetch(`${ORIGIN}/api/mcp`, {
      method: "POST",
      // The link's own right, never the session's.
      credentials: "omit",
      signal: AbortSignal.timeout(15 * SECOND),
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    if (answer.status === 401) return false;
    return answer.ok ? true : null;
  } catch {
    return null;
  }
}

/** Handed to the agent's link as to any of theirs, so that it answers in the thread. */
export async function handRemark(
  organizationId: string,
  thread: string,
  agentLinkId: string,
): Promise<LocalRunFault | null> {
  try {
    const answer = await ask(`/api/v1/threads/${thread}/hand`, {
      headers: { [ORGANIZATION_HEADER]: organizationId },
      body: { agentLinkId },
    });
    return answer.ok ? null : "unknown";
  } catch {
    return "offline";
  }
}

/** Not answered, the link stays among the person's agents, where they may remove it. */
export async function withdrawLink(organizationId: string, id: string): Promise<void> {
  await ask(`/api/v1/agent-links/${id}`, {
    method: "DELETE",
    headers: { [ORGANIZATION_HEADER]: organizationId },
  }).catch(() => {});
}
