import type { API_ROUTES, ApiRoute, PathOf } from "./routes";

// What a client needs of the contract as it runs. The table itself is every module's schemas: read by
// type alone here, or each page of the web would load them all.

export const EVENT_STREAM = "text/event-stream";

/** `"id"` for `/api/v1/invoices/{id}`. */
export type PathParamsOf<P extends string> = P extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PathParamsOf<Rest>
  : never;

/** Encodes each parameter as one segment, so an id holding `/`, `?` or `#` never reaches another route. */
export function pathOf<P extends string>(
  template: P,
  params: Record<PathParamsOf<P>, string>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = (params as Record<string, string>)[name];
    if (value === undefined) throw new Error(`${template} needs its ${name}`);
    return encodeURIComponent(value);
  });
}

type InsidePath = {
  [K in ApiRoute]: (typeof API_ROUTES)[K]["tenancy"] extends "organization" ? PathOf<K> : never;
}[ApiRoute];

/**
 * The paths that act in no organization: a person's own, an admin's, a visitor's. Every one of
 * `API_ROUTES`, and none of an organization's, or this does not compile.
 */
export const PATHS_OUTSIDE_ORGANIZATIONS = Object.keys({
  "/api/v1/admin/broadcast-audience": true,
  "/api/v1/admin/broadcast-segments": true,
  "/api/v1/admin/broadcasts": true,
  "/api/v1/admin/broadcasts/{id}": true,
  "/api/v1/admin/broadcasts/{id}/cancel": true,
  "/api/v1/admin/broadcasts/{id}/preview": true,
  "/api/v1/admin/broadcasts/{id}/schedule": true,
  "/api/v1/admin/broadcasts/{id}/test": true,
  "/api/v1/admin/stats": true,
  "/api/v1/boards/{id}/organization": true,
  "/api/v1/config": true,
  "/api/v1/connector-client": true,
  "/api/v1/devices/{installationId}": true,
  "/api/v1/edit-requests": true,
  "/api/v1/hosted-agent": true,
  "/api/v1/hosted-agent/runs": true,
  "/api/v1/hosted-agent/runs/{id}": true,
  "/api/v1/hosted-agent/sign-in": true,
  "/api/v1/hosted-agent/sign-in/code": true,
  "/api/v1/landing": true,
  "/api/v1/lapsed-invitations/{id}": true,
  "/api/v1/live/moves": true,
  "/api/v1/me": true,
  "/api/v1/notifications": true,
  "/api/v1/notifications/preferences": true,
  "/api/v1/notifications/read": true,
  "/api/v1/notifications/summary": true,
  "/api/v1/notifications/{id}/delivered": true,
  "/api/v1/notifications/{id}/opened": true,
  "/api/v1/onboarding": true,
  "/api/v1/projects/{id}/organization": true,
  "/api/v1/public/board": true,
  "/api/v1/public/board/moves": true,
  "/api/v1/public/board/presence": true,
  "/api/v1/public/invitation-address": true,
  "/api/v1/public/notifications/unsubscribe": true,
  "/api/v1/public/proposals": true,
  "/api/v1/public/proposals/opinions": true,
  "/api/v1/public/prototype": true,
  "/api/v1/start": true,
  "/api/v1/stats/events": true,
  "/api/v1/stats/views": true,
  "/api/v1/webhooks/assemblyai": true,
  "/api/v1/webhooks/resend": true,
} satisfies Record<Exclude<PathOf<ApiRoute>, InsidePath>, true>);
