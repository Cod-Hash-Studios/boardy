import { SESSION_REFRESH_HEADER } from "@app/types";
import type { DesktopExchange } from "@app/types/modules/auth/desktop";
import { type NotificationDTO, notificationSchema } from "@app/types/modules/notifications/dto";
import { SECOND } from "@app/utils/time";
import { z } from "zod";
import { ORIGIN } from "./config";
import { isSessionCookie } from "./guards";
import { documentsSession } from "./hardening";

/** What the shell itself asks the product, with the documents' own session cookie. */

function ask(path: string, init: { headers?: Record<string, string>; body?: unknown } = {}) {
  return documentsSession().fetch(ORIGIN + path, {
    method: init.body === undefined ? "GET" : "POST",
    // Without it a request of the main process neither sends nor keeps a cookie.
    credentials: "include",
    signal: AbortSignal.timeout(15 * SECOND),
    headers: {
      ...init.headers,
      ...(init.body === undefined ? {} : { origin: ORIGIN, "content-type": "application/json" }),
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
