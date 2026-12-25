import { moduleRoutes } from "../routing";
import { localeOf } from "./mappers";
import {
  getPreferences,
  listInbox,
  markDelivered,
  markInboxRead,
  markOpened,
  receiveResendCallback,
  registerDevice,
  removeDevice,
  unsubscribe,
  updatePreferences,
} from "./service";
import { inboxSummary } from "./summary";

const { router, mount } = moduleRoutes("notifications");

mount("GET /api/v1/notifications", {
  summary: "List the signed-in person's notifications",
  description:
    "Their inbox, newest first, a page at a time, each in their language; `unread=true` for the unread alone. A notification of an organization they no longer belong to is not listed.",
  errors: ["VALIDATION_ERROR", "INVALID_CURSOR"],
  handler: async ({ caller, input: { query } }) => {
    const { items: rows, nextCursor } = await listInbox(
      caller.user.id,
      localeOf(caller.user.locale),
      query,
    );
    return { data: rows, page: { nextCursor, limit: query.limit } };
  },
});

mount("GET /api/v1/notifications/summary", {
  summary: "Count the unread notifications",
  description: "The badge's number, exact up to a cap, `capped` past it.",
  errors: [],
  handler: ({ caller }) => inboxSummary(caller.user.id),
});

mount("POST /api/v1/notifications/read", {
  summary: "Mark notifications read",
  description:
    "Those of `ids`, or with `all`, every one written up to `before` (now when absent). A notification of another person's is left as it is. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN"],
  handler: async ({ caller, input: { json } }) => {
    await markInboxRead({ userId: caller.user.id, impersonatedBy: caller.impersonatedBy }, json);
  },
});

mount("POST /api/v1/notifications/{id}/opened", {
  summary: "Record a notification opened",
  description:
    "Read, and its delivery by `channel` marked opened: the tap of a push, the click of an inbox row. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN", "NOTIFICATION_NOT_FOUND"],
  handler: async ({ caller, input: { param, json } }) => {
    await markOpened(
      { userId: caller.user.id, impersonatedBy: caller.impersonatedBy },
      param.id,
      json.channel,
      json.installationId,
    );
  },
});

mount("POST /api/v1/notifications/{id}/delivered", {
  summary: "Record a push shown on a device",
  description:
    "Its delivery to the device of `installationId` marked delivered, once the drain recorded it sent: a receipt that arrives before is lost, so the count is a lower bound, as it is since FCM says nothing once it took a message. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN", "NOTIFICATION_NOT_FOUND"],
  handler: async ({ caller, input: { param, json } }) => {
    await markDelivered(
      { userId: caller.user.id, impersonatedBy: caller.impersonatedBy },
      param.id,
      json.installationId,
    );
  },
});

mount("PUT /api/v1/devices/{installationId}", {
  summary: "Register the device push reaches",
  description:
    "At every start of a client with push on: its Firebase Installation ID, its platform, its app's version, by the installation identifier the client keeps. An address another installation or person held moves here. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN"],
  handler: ({ caller, input: { param, json } }) =>
    registerDevice(
      {
        userId: caller.user.id,
        impersonatedBy: caller.impersonatedBy,
        sessionId: caller.sessionId,
      },
      param.installationId,
      json,
    ),
});

mount("DELETE /api/v1/devices/{installationId}", {
  summary: "Remove the device push reaches",
  description:
    "Before the client signs out: the person's device of that installation, none answered the same. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN"],
  handler: async ({ caller, input: { param } }) => {
    await removeDevice(
      { userId: caller.user.id, impersonatedBy: caller.impersonatedBy },
      param.installationId,
    );
  },
});

mount("GET /api/v1/notifications/preferences", {
  summary: "Read the signed-in person's notification choices",
  description:
    "Each type by its channels, in their language, and their quiet hours in their zone. Its revision is the answer's ETag, which a change sends in If-Match.",
  errors: [],
  handler: ({ caller }) => getPreferences(caller.user.id, localeOf(caller.user.locale)),
});

mount("PATCH /api/v1/notifications/preferences", {
  summary: "Change the signed-in person's notification choices",
  description:
    "Against the revision read, sent in If-Match. A channel a type does not use, or one that cannot be turned off, is refused 400 on its field. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN"],
  handler: ({ caller, input: { json }, revision }) =>
    updatePreferences(
      { userId: caller.user.id, impersonatedBy: caller.impersonatedBy },
      localeOf(caller.user.locale),
      revision,
      json,
    ),
});

mount("POST /api/v1/public/notifications/unsubscribe", {
  summary: "Turn a notification type's emails off, in one click",
  description:
    "RFC 8058's one-click unsubscribe, which a mail client posts to the URL of a notification email's `List-Unsubscribe` header, without a session: its body (`List-Unsubscribe=One-Click`) is read as it comes. The token names one person's one type; one missing or that does not hold is refused 401. Each client address may post 10 a minute: past that, 429 RATE_LIMITED with Retry-After. A `GET` changes nothing.",
  errors: ["VALIDATION_ERROR", "UNAUTHORIZED", "RATE_LIMITED"],
  handler: ({ clientAddress, input: { query } }) => unsubscribe(clientAddress, query.token ?? ""),
});

mount("POST /api/v1/webhooks/resend", {
  summary: "Resend's events about a notification's email",
  description:
    "Signed through Svix as Standard Webhooks signs: `svix-id`, `svix-timestamp` and `svix-signature`, an HMAC-SHA256 of `<id>.<timestamp>.<body>` under `RESEND_WEBHOOK_SECRET`. An unsigned or stale callback is refused 401; an event already handled is acknowledged again with nothing more done. Unset, the route answers 404.",
  errors: ["NOT_FOUND", "UNAUTHORIZED", "VALIDATION_ERROR"],
  handler: ({ raw }) => receiveResendCallback(raw.body, raw.headers),
});

export { router as notificationRoutes };
