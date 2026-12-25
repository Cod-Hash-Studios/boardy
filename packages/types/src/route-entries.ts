import type { z } from "zod";
import type { AgentField } from "./modules/agents/enums";
import type { OrganizationAct } from "./permissions";

// A leaf that imports no registry, so module routes and the root import it without a cycle.

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** A stream is either AI drafting or, with `live`, an organization's changes, which spends no AI request. */
export type RouteAnswer =
  | { status: 200 | 201; data: z.ZodType; live?: never }
  | { status: 200; page: z.ZodType; live?: never }
  | { status: 200; stream: z.ZodType; live?: true }
  | { status: 204; live?: never };

/**
 * Whose rows an operation reaches. Every `organization` operation needs a case in the
 * isolation test, and a `platform` one answers 404 to anyone but a platform admin.
 */
export const ROUTE_TENANCIES = ["organization", "person", "public", "platform"] as const;
export type RouteTenancy = (typeof ROUTE_TENANCIES)[number];

/** `defineRoute()` both honours and documents it, so the document cannot promise what the route does not do. */
export interface WriteContract {
  /** `required` is for an effect outside the product that must never run twice. */
  idempotencyKey?: "optional" | "required";
  ifMatch?: true;
  etag?: true;
  /**
   * A read whose answer carries its seal (`data.seal`), what it says in a few characters: answered
   * as its `ETag`, a validator of the body, not the revision's. `If-None-Match` naming it answers
   * 304 with no body, so a client reads again a megabyte it holds for a few hundred bytes.
   */
  sealed?: true;
  /**
   * Paths of secrets shown once (`link.token`, `*` for array elements). The idempotency
   * record omits them, so a replay answers `null`, never the secret again.
   */
  shownOnce?: readonly string[];
}

/**
 * What a request carries besides its headers, each part the Zod schema the API validates
 * it with and documents, and a client's `call()` is typed by (`QueryOf` and `BodyOf`, `routes.ts`).
 */
export interface RouteInput {
  param?: z.ZodType;
  query?: z.ZodType;
  json?: z.ZodType;
}

export type RouteEntry = RouteAnswer &
  (
    | {
        tenancy: "public";
        /**
         * A vendor callback gets the exact bytes to check its signature, past the JSON and
         * CSRF guards. Public only, since the signature is the caller's identity.
         */
        raw?: true;
      }
    | { tenancy: Exclude<RouteTenancy, "public">; raw?: never }
  ) &
  (
    | {
        tenancy: "organization";
        /** Without it, any member may call. */
        act?: OrganizationAct;
        /**
         * What opens it to an agent link: a capability, `read`, or
         * `never`. Absent, a bearer is refused as by `never`, so a route is closed until it says so.
         */
        agent?: AgentField;
      }
    | {
        tenancy: Exclude<RouteTenancy, "organization">;
        act?: never;
        agent?: never;
      }
  ) & {
    input?: RouteInput;
    contract?: WriteContract;
    /** Why an impersonating operator may make this write. Every other `ofPerson()` write refuses them. */
    impersonationAllowed?: string;
  };

export function inOrganization<
  A extends RouteAnswer,
  const O extends OrganizationOptions = Record<never, never>,
>(answer: A, options: O = {} as O) {
  return { ...answer, ...options, tenancy: "organization" as const };
}

interface OrganizationOptions {
  act?: OrganizationAct;
  agent?: AgentField;
  input?: RouteInput;
  contract?: WriteContract;
}

/** A write is refused to an impersonating operator unless `impersonationAllowed` says why. */
export function ofPerson<
  A extends RouteAnswer,
  const O extends {
    input?: RouteInput;
    contract?: WriteContract;
    impersonationAllowed?: string;
  } = Record<never, never>,
>(answer: A, options: O = {} as O) {
  return { ...answer, ...options, tenancy: "person" as const };
}

export function forAnyone<
  A extends RouteAnswer,
  const O extends { input?: RouteInput } = Record<never, never>,
>(answer: A, options: O = {} as O) {
  return { ...answer, ...options, tenancy: "public" as const };
}

/** Each write must be recorded by `recordPlatformEvent()`. */
export function forPlatformAdmin<
  A extends RouteAnswer,
  const O extends { input?: RouteInput; contract?: WriteContract } = Record<never, never>,
>(answer: A, options: O = {} as O) {
  return { ...answer, ...options, tenancy: "platform" as const };
}

/** For `/api/v1/webhooks/<vendor>`: the handler checks the signature over the raw body. */
export function fromVendor<
  A extends RouteAnswer,
  const O extends { input?: Omit<RouteInput, "json"> } = Record<never, never>,
>(answer: A, options: O = {} as O) {
  return { ...answer, ...options, tenancy: "public" as const, raw: true as const };
}

export function answers<S extends z.ZodType, Status extends 200 | 201 = 200>(
  data: S,
  status: Status = 200 as Status,
) {
  return { status, data };
}

export function pages<S extends z.ZodType>(row: S) {
  return { status: 200 as const, page: row };
}

/** @public An AI stream's answer (the example's draft), kept while no route streams. */
export function streams<S extends z.ZodType>(event: S) {
  return { status: 200 as const, stream: event };
}

/** Open while the caller stays in the organization. It spends no AI request. */
export function listens<S extends z.ZodType>(event: S) {
  return { status: 200 as const, stream: event, live: true as const };
}

export const NO_CONTENT = { status: 204 as const };

/**
 * A secret shown once, answered `null` on an idempotent replay. A route taking an
 * `Idempotency-Key` must list its path in `shownOnce`, which the OpenAPI test enforces.
 */
export function shownOnce<S extends z.ZodType>(schema: S) {
  return schema.nullable().meta({ "x-shown-once": true });
}

/** A module's share of `API_ROUTES`. */
export type Routes = Record<`${ApiMethod} /api/v1/${string}`, RouteEntry>;
