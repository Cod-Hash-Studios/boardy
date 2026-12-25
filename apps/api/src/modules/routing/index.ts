import {
  type AnsweredCode,
  API_ROUTES,
  type ApiRoute,
  type ConsentChoice,
  consentCookieName,
  eventSchemaOf,
  type OrganizationAct,
  type ResponseOf,
  type RouteEntry,
} from "@app/types";
import { analyticsConsented, consentOf } from "@app/utils/consent";
import { type Context, Hono, type MiddlewareHandler, type ValidationTargets } from "hono";
import { streamSSE } from "hono/streaming";
import { describeRoute } from "hono-openapi";
import type { ZodType, z } from "zod";
import { type ClientAddress, clientAddressOf } from "../../common/client-ip";
import { forbidden } from "../../common/errors";
import { defineHook } from "../../common/hooks";
import { log } from "../../common/logger";
import { answers, documented, errorResponses, success } from "../../common/openapi";
import { created, respond } from "../../common/respond";
import { requireRevision } from "../../common/revision";
import { validate } from "../../common/validator";
import { env } from "../../config/env";
import type { AuthUser, HonoEnv } from "../../types";
import { admitAiRequest, type StreamedRequest, streamedRequest } from "../ai";
import {
  type AgentDoor,
  agentStandingOf,
  auth,
  authFor,
  type Caller,
  platformAdmin,
  requireCaller,
  requireCapability,
  requirePermission,
  requireSession,
  requireUser,
  type Standing,
  standingOf,
} from "../auth";
import { defineRoute } from "../idempotency";

/**
 * Turns an agent link's bearer into its person's caller. Set to
 * the refusing door by `registerModuleHooks()`, then filled by `agents`: a product without it
 * boots and refuses agents.
 */
export const AGENT_DOOR = defineHook<AgentDoor>("routing.agentDoor");

/**
 * The capability an entry asks of an agent's caller, checked after the person's act and before the
 * handler, whose access is the person's narrowed by the link's scope. A module never checks a
 * capability by hand, but for a batch one of whose changes asks for more than its route
 * (`requireCapability`); a person's caller passes.
 */
export function agentAllowed(entry: RouteEntry, caller: Caller): void {
  if (!caller.agent || entry.tenancy !== "organization") return;
  const asked = entry.agent;
  if (!asked || asked === "read" || asked === "never") return;
  requireCapability(caller.agent, asked);
}

const CONSENT_NAME = consentCookieName(env.isProduction);

/*
 * Mounts an operation of `API_ROUTES`. Everything its entry says is derived
 * here once, its input schemas included, so a module's `routes.ts` gives only
 * the words and the error codes.
 */

type Entry<K extends ApiRoute> = (typeof API_ROUTES)[K];

export interface PersonCaller {
  user: AuthUser;
  /** The session's value, which outlives a removal: confirm it before trusting it. */
  activeOrganizationId: string | null;
  impersonatedBy: string | null;
  /** Ending this session also ends the devices registered from it. */
  sessionId: string;
}

export interface PlatformAdminCaller {
  user: AuthUser;
}

interface Callers {
  organization: Caller;
  person: PersonCaller;
  public: undefined;
  platform: PlatformAdminCaller;
}

type CallerOf<K extends ApiRoute> = Callers[Entry<K>["tenancy"]];

type AnswerOf<K extends ApiRoute> =
  Entry<K> extends { stream: infer S extends ZodType }
    ? AsyncIterable<z.infer<S>>
    : Entry<K> extends { status: 201 }
      ? {
          data: NonNullable<ResponseOf<K>>["data" & keyof NonNullable<ResponseOf<K>>];
          location: string;
        }
      : Entry<K> extends { data: unknown }
        ? NonNullable<ResponseOf<K>>["data" & keyof NonNullable<ResponseOf<K>>]
        : Entry<K> extends { status: 204 }
          ? // biome-ignore lint/suspicious/noConfusingVoidType: a handler answering 204 returns nothing
            void
          : ResponseOf<K>;

type InputOf<K extends ApiRoute> = Entry<K> extends { input: infer I } ? I : Record<never, never>;

/** A vendor's body is signed over its exact text, so a raw operation gets it unparsed. */
export interface RawRequest {
  body: string;
  headers: Headers;
}

/**
 * A handler never gets Hono's context, so a service is called with values and
 * runs the same from a test or a job. A new need becomes a field here.
 */
export interface Handled<K extends ApiRoute> {
  caller: CallerOf<K>;
  /** Headers its answer carries beside the contract's: a `Server-Timing`, a policy of its own. */
  answerHeaders: Headers;
  clientAddress: ClientAddress | null;
  /** An analytics event names the person only when this is true (`analyticsConsented()`). */
  consentedToAnalytics: boolean;
  /** `null` when never asked, expired, or asked under another version. */
  consent: ConsentChoice | null;
  userAgent: string | null;
  input: {
    [T in keyof InputOf<K>]: InputOf<K>[T] extends ZodType ? z.infer<InputOf<K>[T]> : never;
  };
  revision: Entry<K> extends { contract: { ifMatch: true } }
    ? ReturnType<typeof requireRevision>
    : undefined;
  raw: Entry<K> extends { raw: true } ? RawRequest : undefined;
  /**
   * The signal aborts when the client leaves or stops reading a stream, and
   * a vendor call should stop on it. Only routing mints a `StreamedRequest`.
   */
  request: Entry<K> extends { live: true }
    ? LiveRequest
    : Entry<K> extends { stream: ZodType }
      ? StreamedRequest
      : { requestId: string; signal: AbortSignal };
}

/**
 * A live stream outlives the guards that let it in. `standing()` re-reads
 * the caller's role, and a bearer's scope, or `null` once the session, the
 * link or the membership is gone.
 */
export interface LiveRequest {
  requestId: string;
  signal: AbortSignal;
  standing: () => Promise<Standing | null>;
}

export interface Mounted<K extends ApiRoute> {
  summary: string;
  description?: string;
  /** The handler's and service's codes only: the guards document their own. */
  errors?: readonly AnsweredCode[];
  handler: (handled: Handled<K>) => Promise<AnswerOf<K>> | AnswerOf<K>;
}

const CALLERS: { [T in keyof Callers]: (c: Context<HonoEnv>) => Promise<Callers[T]> } = {
  organization: requireCaller,
  person: async (c) => ({
    user: requireUser(c),
    activeOrganizationId: requireSession(c).activeOrganizationId ?? null,
    impersonatedBy: requireSession(c).impersonatedBy ?? null,
    sessionId: requireSession(c).id,
  }),
  public: async () => undefined,
  platform: async (c) => ({ user: requireUser(c) }),
};

/**
 * `app.test.ts` reads these to prove every route goes through `mount()` and
 * every organization route through a membership guard. A former member is
 * then refused at one door, proven once.
 */
const MOUNTED = new WeakSet<object>();
const MEMBERSHIP_GUARDS = new WeakSet<object>();
const AGENT_GUARDS = new WeakSet<object>();

export function mountedHandler(handler: unknown): {
  mounted: boolean;
  membership: boolean;
  agent: boolean;
} {
  const known = typeof handler === "function";
  return {
    mounted: known && MOUNTED.has(handler),
    membership: known && MEMBERSHIP_GUARDS.has(handler),
    agent: known && AGENT_GUARDS.has(handler),
  };
}

function membershipGuard(guard: MiddlewareHandler<HonoEnv>): MiddlewareHandler<HonoEnv> {
  MEMBERSHIP_GUARDS.add(guard);
  return guard;
}

function mayPerform(act: OrganizationAct): MiddlewareHandler<HonoEnv> {
  return membershipGuard(
    documented(
      async (c, next) => {
        await requirePermission(c, act);
        await next();
      },
      answers(["NO_ACTIVE_ORGANIZATION", "FORBIDDEN"]),
    ),
  );
}

/**
 * An impersonation acts in the person's organizations, never on their own
 * account. Guarding here covers every future `ofPerson()` write.
 */
const ownAccountOnly: MiddlewareHandler<HonoEnv> = documented(
  async (c, next) => {
    if (requireSession(c).impersonatedBy) throw forbidden("Not while impersonating");
    await next();
  },
  answers(["FORBIDDEN"]),
);

/** Every organization route has one, so a capability an entry names is never left unchecked. */
function agentGuard(entry: RouteEntry): MiddlewareHandler<HonoEnv> {
  const guard: MiddlewareHandler<HonoEnv> = documented(
    async (c, next) => {
      agentAllowed(entry, await requireCaller(c));
      await next();
    },
    answers(["AGENT_CAPABILITY_MISSING"]),
  );
  AGENT_GUARDS.add(guard);
  return guard;
}

const inOrganization: MiddlewareHandler<HonoEnv> = membershipGuard(
  documented(
    async (c, next) => {
      await requireCaller(c);
      await next();
    },
    answers(["NO_ACTIVE_ORGANIZATION"]),
  ),
);

/** All run before the request is read, so a refused caller is refused whatever they sent. */
function guardsOf(key: string, entry: RouteEntry): MiddlewareHandler<HonoEnv>[] {
  if (entry.tenancy === "public") return [];
  if (entry.tenancy === "person")
    return key.startsWith("GET ") || entry.impersonationAllowed ? [auth] : [auth, ownAccountOnly];
  if (entry.tenancy === "platform") return [platformAdmin];
  return [
    authFor(entry.agent, () => AGENT_DOOR.get()),
    entry.act ? mayPerform(entry.act) : inOrganization,
    agentGuard(entry),
  ];
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ":$1");

const RAW_OPERATIONS = Object.entries(API_ROUTES as Readonly<Record<string, RouteEntry>>)
  .filter(([, entry]) => entry.raw)
  .map(([key]) => {
    const [method = "", path = ""] = key.split(" ");
    const pattern = path
      .split("/")
      .map((step) => (/^\{\w+\}$/.test(step) ? "[^/]+" : step.replace(/[.*+?^$()|[\]\\]/g, "\\$&")))
      .join("/");
    return { method, pattern: new RegExp(`^${pattern}$`) };
  });

/**
 * `app.ts`'s JSON and CSRF guards let a raw operation (a vendor callback)
 * through: its body is the vendor's format, and no browser sends it.
 */
export function isRawOperation(method: string, path: string): boolean {
  return RAW_OPERATIONS.some((raw) => raw.method === method && raw.pattern.test(path));
}

/**
 * Each event is parsed against the entry's schema. When the client stops
 * reading, `left` aborts so the handler stops too. The status is already
 * sent, so a handler reports its own failures as events.
 */
function streamOf(
  c: Context<HonoEnv>,
  schema: ZodType,
  events: AsyncIterable<unknown>,
  left: AbortController,
): Response {
  return streamSSE(
    c,
    async (stream) => {
      stream.onAbort(() => left.abort());
      for await (const event of events) {
        if (stream.aborted) break;
        await stream.writeSSE({ data: JSON.stringify(schema.parse(event)) });
      }
    },
    async (error) => {
      left.abort();
      log.error("a stream ended on a fault", { route: routeKeyOfStream(c), error });
    },
  );
}

function liveRequest(c: Context<HonoEnv>, caller: Caller, signal: AbortSignal): LiveRequest {
  const link = c.get("agent");
  const organizationId = caller.grant.organizationId;
  if (link)
    return {
      requestId: c.get("requestId"),
      signal,
      standing: () => agentStandingOf(AGENT_DOOR.get(), link.id, caller.user.id, organizationId),
    };
  const sessionId = requireSession(c).id;
  return {
    requestId: c.get("requestId"),
    signal,
    standing: async () => {
      const role = await standingOf(sessionId, caller.user.id, organizationId);
      return role === null ? null : { role, scope: null };
    },
  };
}

const routeKeyOfStream = (c: Context<HonoEnv>) => `${c.req.method} ${c.req.routePath}`;

/** `tag` groups the module's operations in the OpenAPI document. */
export function moduleRoutes(tag: string) {
  const router = new Hono<HonoEnv>();
  function mount<K extends ApiRoute>(key: K, route: Mounted<K>): void {
    const entry: RouteEntry = API_ROUTES[key];
    const inputs = Object.entries(entry.input ?? {}) as [keyof ValidationTargets, ZodType][];
    if (entry.raw && entry.input?.json)
      throw new Error(`${key} is raw: its handler reads the body itself, never through validate()`);
    const [method = "", path = ""] = key.split(" ");
    const handlers = [
      describeRoute({
        tags: [tag],
        summary: route.summary,
        ...(route.description === undefined ? {} : { description: route.description }),
        ...(entry.tenancy === "public" ? { security: [] } : {}),
        // An operation an agent may call names the bearer beside the session (§3).
        ...(entry.tenancy === "organization" && entry.agent && entry.agent !== "never"
          ? { security: [{ sessionCookie: [] }, { bearerAuth: [] }] }
          : {}),
        responses: {
          ...success(key),
          ...(route.errors && route.errors.length > 0 ? errorResponses(...route.errors) : {}),
        },
      }),
      ...guardsOf(key, entry),
      ...(entry.contract ? [defineRoute(entry.contract, entry.tenancy)] : []),
      ...inputs.map(([target, schema]) => validate(target, schema)),
    ] as MiddlewareHandler<HonoEnv>[];
    const handler: MiddlewareHandler<HonoEnv> = async (c) => {
      const left = new AbortController();
      const abort = () => left.abort();
      if (c.req.raw.signal.aborted) abort();
      else c.req.raw.signal.addEventListener("abort", abort, { once: true });
      const input = Object.fromEntries(
        inputs.map(([target]) => [target, c.req.valid(target as never)]),
      );
      const raw: RawRequest | undefined = entry.raw
        ? { body: await c.req.text(), headers: c.req.raw.headers }
        : undefined;
      // Every stream is in an organization. An AI stream spends one AI request
      // up front, so a refusal is a 429 before the stream starts. A live one spends none.
      const events = eventSchemaOf(entry);
      const streams = events !== null;
      const live = "live" in entry && entry.live === true;
      const streamer = streams ? await requireCaller(c) : null;
      if (streamer && !live) await admitAiRequest(streamer);
      const caller = (streamer ?? (await CALLERS[entry.tenancy](c))) as CallerOf<K>;
      const answerHeaders = new Headers();
      const answer = (await route.handler({
        caller,
        answerHeaders,
        clientAddress: clientAddressOf(c.req.raw.headers),
        consentedToAnalytics: analyticsConsented(c.req.header("cookie"), Date.now(), CONSENT_NAME),
        consent: consentOf(c.req.header("cookie"), Date.now(), CONSENT_NAME)?.choice ?? null,
        userAgent: c.req.header("user-agent") ?? null,
        raw: raw as Handled<K>["raw"],
        input: input as unknown as Handled<K>["input"],
        revision: (entry.contract?.ifMatch
          ? requireRevision(c)
          : undefined) as Handled<K>["revision"],
        request: (live && streamer
          ? liveRequest(c, streamer, left.signal)
          : streams
            ? streamedRequest(c.get("requestId"), left.signal)
            : { requestId: c.get("requestId"), signal: left.signal }) as Handled<K>["request"],
      })) as unknown;
      if (events) return streamOf(c, events, answer as AsyncIterable<unknown>, left);
      answerHeaders.forEach((value, name) => {
        c.header(name, value);
      });
      const answering = key as never;
      if (entry.status === 201) {
        const { data, location } = answer as { data: unknown; location: string };
        return created(c, answering, { data } as never, location);
      }
      if ("data" in entry) return respond(c, answering, { data: answer } as never);
      if (entry.status === 204) return respond(c, answering, null as never);
      return respond(c, answering, answer as never);
    };
    for (const registered of [...handlers, handler]) MOUNTED.add(registered);
    router.on([method], [honoPath(path)], ...handlers, handler);
  }
  return { router, mount };
}
