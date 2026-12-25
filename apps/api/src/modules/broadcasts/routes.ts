import { pathOf } from "@app/types";
import { localeOf } from "../notifications";
import { moduleRoutes } from "../routing";
import {
  broadcastAudience,
  cancelBroadcast,
  createBroadcast,
  getBroadcast,
  listBroadcasts,
  listSegments,
  previewBroadcast,
  scheduleBroadcast,
  testBroadcast,
  updateBroadcast,
} from "./service";

/** Anyone but a platform admin gets a plain 404, as for a path nothing serves. */
const { router, mount } = moduleRoutes("broadcasts");

const adminOf = (caller: { user: { id: string } }) => ({ userId: caller.user.id });

mount("GET /api/v1/admin/broadcasts", {
  summary: "List the broadcasts",
  description:
    "The history, newest first, a page at a time: pass the `nextCursor` a page answered as `cursor` for the next.",
  errors: ["VALIDATION_ERROR", "INVALID_CURSOR"],
  handler: async ({ input: { query } }) => {
    const { items: rows, nextCursor } = await listBroadcasts(query);
    return { data: rows, page: { nextCursor, limit: query.limit } };
  },
});

mount("POST /api/v1/admin/broadcasts", {
  summary: "Write a broadcast's draft",
  description:
    "Its words per locale, the default locale's required, its link, its channels and its target. A target naming an organization, a person or a segment that does not exist is refused on its field.",
  errors: ["VALIDATION_ERROR"],
  handler: async ({ caller, input: { json } }) => {
    const data = await createBroadcast(adminOf(caller), json);
    return { data, location: pathOf("/api/v1/admin/broadcasts/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/admin/broadcasts/{id}", {
  summary: "Read a broadcast, with its counts",
  description:
    "Its deliveries counted by channel, status and reason, live while its rows are kept, frozen after. Its revision is the answer's ETag.",
  errors: ["VALIDATION_ERROR", "BROADCAST_NOT_FOUND"],
  handler: ({ input: { param } }) => getBroadcast(param.id),
});

mount("PATCH /api/v1/admin/broadcasts/{id}", {
  summary: "Change a broadcast",
  description:
    "A draft or a scheduled one, which keeps its time, against the revision read in If-Match; one sending, sent or cancelled is refused 409 BROADCAST_LOCKED.",
  errors: ["VALIDATION_ERROR", "BROADCAST_NOT_FOUND", "BROADCAST_LOCKED"],
  handler: ({ caller, input: { param, json }, revision }) =>
    updateBroadcast(adminOf(caller), param.id, revision, json),
});

mount("POST /api/v1/admin/broadcasts/{id}/schedule", {
  summary: "Schedule a broadcast, or send it now",
  description:
    "At `at`, an instant with its offset, or now without one. To everyone or to `LIMITS.broadcastConfirmAudience` people or more, send the audience's count the admin confirmed as `confirmedAudience`, or it is refused 409 BROADCAST_UNCONFIRMED.",
  errors: ["VALIDATION_ERROR", "BROADCAST_NOT_FOUND", "BROADCAST_LOCKED", "BROADCAST_UNCONFIRMED"],
  handler: ({ caller, input: { param, json }, revision }) =>
    scheduleBroadcast(adminOf(caller), param.id, revision, json),
});

mount("POST /api/v1/admin/broadcasts/{id}/cancel", {
  summary: "Cancel a broadcast",
  description:
    "Its fan-out stops at its next batch and its deliveries still waiting are skipped; what was sent stays sent, and a delivery being sent ends as it ends. A sent one is cancelled while a delivery of its own still waits, keeping its sentAt; with none waiting, or cancelled already, it is refused 409 BROADCAST_LOCKED.",
  errors: ["VALIDATION_ERROR", "BROADCAST_NOT_FOUND", "BROADCAST_LOCKED"],
  handler: ({ caller, input: { param }, revision }) =>
    cancelBroadcast(adminOf(caller), param.id, revision),
});

mount("POST /api/v1/admin/broadcasts/{id}/test", {
  summary: "Send a broadcast to oneself",
  description:
    "To the calling admin alone, on the channels the broadcast takes whatever the admin chose; an address stopped, no address, quiet hours or a channel unconfigured still skip it, each delivery saying why. Answers the deliveries as planned; the drain sends them.",
  errors: ["VALIDATION_ERROR", "BROADCAST_NOT_FOUND", "BROADCAST_LOCKED"],
  handler: async ({ caller, input: { param } }) => {
    const data = await testBroadcast(adminOf(caller), param.id);
    return { data, location: pathOf("/api/v1/admin/broadcasts/{id}", { id: param.id }) };
  },
});

mount("GET /api/v1/admin/broadcasts/{id}/preview", {
  summary: "Preview a broadcast in one locale",
  description:
    "Its push, its inbox row and its email as each is sent, the email rendered by the template that sends it, without its unsubscribe link.",
  errors: ["VALIDATION_ERROR", "BROADCAST_NOT_FOUND"],
  handler: ({ input: { param, query } }) => previewBroadcast(param.id, query.locale),
});

mount("GET /api/v1/admin/broadcast-audience", {
  summary: "Count a target's audience",
  description:
    "How many people a target reaches, by locale; a segment is walked up to `LIMITS.broadcastAudienceScan` members, then answered `capped`. Writes nothing.",
  errors: ["VALIDATION_ERROR"],
  handler: ({ input: { query } }) => broadcastAudience(query),
});

mount("GET /api/v1/admin/broadcast-segments", {
  summary: "List the product's segments",
  description: "The segments the product defines, labelled in the admin's locale.",
  handler: ({ caller }) => listSegments(localeOf(caller.user.locale)),
});

export { router as broadcastsRoutes };
