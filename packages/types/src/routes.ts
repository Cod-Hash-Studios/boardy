import { z } from "zod";
import type { ApiResponse, CursorPageResponse } from "./api";
import { ACCESS_ROUTES } from "./modules/access/routes";
import { AGENTS_ROUTES } from "./modules/agents/routes";
import { AI_ROUTES } from "./modules/ai/routes";
import { ARCHIVES_ROUTES } from "./modules/archives/routes";
import { AUDIT_ROUTES } from "./modules/audit/routes";
import { AUTH_ROUTES } from "./modules/auth/routes";
import { BOARDS_ROUTES } from "./modules/boards/routes";
import { BROADCASTS_ROUTES } from "./modules/broadcasts/routes";
import { COMMENTS_ROUTES } from "./modules/comments/routes";
import { DESIGN_ROUTES } from "./modules/design/routes";
import { HOSTED_ROUTES } from "./modules/hosted/routes";
import { LIBRARY_ROUTES } from "./modules/library/routes";
import { LIVE_ROUTES } from "./modules/live/routes";
import { NOTIFICATIONS_ROUTES } from "./modules/notifications/routes";
import { ORGANIZATIONS_ROUTES } from "./modules/organizations/routes";
import { PROJECTS_ROUTES } from "./modules/projects/routes";
import { PROPOSALS_ROUTES } from "./modules/proposals/routes";
import { REALTIME_ROUTES } from "./modules/realtime/routes";
import { SCREENS_ROUTES } from "./modules/screens/routes";
import { START_ROUTES } from "./modules/start/routes";
import { STATS_ROUTES } from "./modules/stats/routes";
import { USERS_ROUTES } from "./modules/users/routes";
import { VERSIONS_ROUTES } from "./modules/versions/routes";
import { ownersOf, registry } from "./registry";
import type { ApiMethod, RouteAnswer, Routes } from "./route-entries";

/** One line per module. Health probes and the document are mounted outside the contract. */
const ROUTE_PARTS = {
  auth: AUTH_ROUTES,
  users: USERS_ROUTES,
  organizations: ORGANIZATIONS_ROUTES,
  audit: AUDIT_ROUTES,
  ai: AI_ROUTES,
  stats: STATS_ROUTES,
  broadcasts: BROADCASTS_ROUTES,
  notifications: NOTIFICATIONS_ROUTES,
  realtime: REALTIME_ROUTES,
  access: ACCESS_ROUTES,
  archives: ARCHIVES_ROUTES,
  projects: PROJECTS_ROUTES,
  boards: BOARDS_ROUTES,
  screens: SCREENS_ROUTES,
  live: LIVE_ROUTES,
  agents: AGENTS_ROUTES,
  comments: COMMENTS_ROUTES,
  versions: VERSIONS_ROUTES,
  design: DESIGN_ROUTES,
  proposals: PROPOSALS_ROUTES,
  start: START_ROUTES,
  library: LIBRARY_ROUTES,
  hosted: HOSTED_ROUTES,
} as const;

/**
 * Every `/api/v1` operation, the one contract the API and the clients both read.
 * A path or DTO that disagrees fails to compile or fails a test instead of breaking a screen.
 */
export const API_ROUTES = registry("API_ROUTES", ROUTE_PARTS) satisfies Routes;

export type ApiRoute = keyof typeof API_ROUTES;

/** Read by the concurrency suite to ask each module with a write for its cases. */
export const ROUTE_OWNER = ownersOf(ROUTE_PARTS);

export type RouteModule = keyof typeof ROUTE_PARTS;

export type RouteOf<M extends RouteModule> = keyof (typeof ROUTE_PARTS)[M] & ApiRoute;

export type WriteRouteOf<M extends RouteModule> = Exclude<RouteOf<M>, `GET ${string}`>;

export type ResponseOf<K extends ApiRoute> = (typeof API_ROUTES)[K] extends {
  data: infer S extends z.ZodType;
}
  ? ApiResponse<z.infer<S>>
  : (typeof API_ROUTES)[K] extends { page: infer S extends z.ZodType }
    ? CursorPageResponse<z.infer<S>>
    : (typeof API_ROUTES)[K] extends { stream: z.ZodType }
      ? never
      : null;

type InputOf<K extends ApiRoute> = (typeof API_ROUTES)[K] extends { input: infer I } ? I : unknown;

/** A query string carries text, so a flag or a number is sent as itself and written out. */
type QueryValue<V> = unknown extends V
  ? string | number | boolean
  : V extends "true" | "false" | "1" | "0"
    ? V | boolean
    : V;

/** What a client sends in an operation's query, by the schema the API reads it with. `never` for none. */
export type QueryOf<K extends ApiRoute> =
  InputOf<K> extends { query: infer S extends z.ZodType }
    ? { [F in keyof z.input<S>]: QueryValue<z.input<S>[F]> }
    : never;

/** What a client sends as an operation's body, by the schema the API reads it with. `never` for none. */
export type BodyOf<K extends ApiRoute> =
  InputOf<K> extends { json: infer S extends z.ZodType } ? z.input<S> : never;

/** Read by a client through `callStream()`. */
export type StreamingRoute = {
  [K in ApiRoute]: (typeof API_ROUTES)[K] extends { stream: z.ZodType } ? K : never;
}[ApiRoute];

export type StreamEventOf<K extends StreamingRoute> = (typeof API_ROUTES)[K] extends {
  stream: infer S extends z.ZodType;
}
  ? z.infer<S>
  : never;

export type PathOf<K extends ApiRoute> = K extends `${ApiMethod} ${infer P}` ? P : never;

export function dataEnvelope(data: z.ZodType) {
  return z.object({ data });
}

export function pageEnvelope(row: z.ZodType) {
  return z.object({
    data: z.array(row),
    page: z.object({
      nextCursor: z.string().nullable(),
      limit: z.int().positive(),
    }),
  });
}

/**
 * Takes a plain `RouteAnswer` so it still types when no route streams. A `"stream" in` check on an
 * `API_ROUTES` entry would then narrow to no known type.
 */
export function eventSchemaOf(answer: RouteAnswer): z.ZodType | null {
  return "stream" in answer ? answer.stream : null;
}

/** For a stream, the schema of each event. `null` for a 204. */
export function successSchemaOf(answer: RouteAnswer): z.ZodType | null {
  if ("data" in answer) return dataEnvelope(answer.data);
  if ("page" in answer) return pageEnvelope(answer.page);
  if ("stream" in answer) return answer.stream;
  return null;
}
