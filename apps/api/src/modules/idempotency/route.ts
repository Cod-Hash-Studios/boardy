import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  PROBLEM_CONTENT_TYPE,
  type RouteTenancy,
  type WriteContract,
} from "@app/types";
import type { Context, MiddlewareHandler } from "hono";
import { AppError, issueAt } from "../../common/errors";
import { reportError } from "../../common/observability";
import { documented, writeContractSpec } from "../../common/openapi";
import { ifMatchOf, tagRevision } from "../../common/revision";
import { answerSealed } from "../../common/seal";
import { isContention } from "../../db/sqlstate";
import { deferTransaction } from "../../db/tenant";
import type { HonoEnv } from "../../types";
import { requireUser } from "../auth";
import type { KeyScope } from "./queries";
import { fingerprintOf, freeKey, type RecordedAnswer, recordAnswer, reserveKey } from "./service";

/**
 * The one place an operation's `Idempotency-Key`, `If-Match` and `ETag` are
 * honoured and documented, so the document cannot promise a key the route
 * ignores. Mount it after `auth` and the membership guard, and before validation. The semantics are in
 *
 */
export function defineRoute(
  contract: WriteContract,
  tenancy: RouteTenancy = "organization",
): MiddlewareHandler<HonoEnv> {
  const honour: MiddlewareHandler<HonoEnv> = async (c, next) => {
    if (contract.ifMatch) c.set("ifMatch", ifMatchOf(c));
    const key = contract.idempotencyKey ? keyOf(c, contract.idempotencyKey) : null;
    if (key === null) {
      await next();
      if (!c.res.ok) return;
      // A sealed read's tag validates its body; any other's names its revision.
      if (contract.sealed) await answerSealed(c);
      else tagRevision(c.res, await jsonOf(c.res));
      return;
    }

    const operation = `${c.req.method} ${c.req.routePath}`;
    const scope: KeyScope = {
      // Not keyed to an organization for a person's own operation,
      // or a retry after a switch would redo the work.
      organizationId: tenancy === "organization" ? guardedOrganization(c) : null,
      userId: requireUser(c).id,
      // A link and its person never share a key: a replay is answered before the scope's check.
      agentLinkId: c.get("agent")?.id ?? null,
      operation,
      key,
    };
    const reserved = await reserveKey(scope, fingerprintOf(operation, await requestOf(c)));
    if ("replay" in reserved) {
      c.res = replayed(reserved.replay);
      return;
    }

    const { reservation } = reserved;
    // The work and its recorded answer commit together, so a crash between
    // them cannot leave work done while the key is still in flight.
    let body: unknown;
    try {
      body = await deferTransaction(async () => {
        await next();
        if (c.res.status >= 400) return { commit: false, value: undefined };
        const answer = await jsonOf(c.res);
        if (answer === undefined) {
          throw new Error("A route that takes an Idempotency-Key answers JSON");
        }
        await recordAnswer(reservation, {
          status: c.res.status,
          body: withoutSecrets(answer, contract.shownOnce ?? []),
          headers: replayedHeadersOf(c.res),
        });
        return { commit: true, value: answer };
      });
    } catch (error) {
      // Everything rolled back. A key that cannot be freed just expires.
      await freeKey(reservation).catch((fault: unknown) => {
        reportError("an idempotency key was not freed", fault, {
          method: c.req.method,
          path: c.req.routePath,
        });
      });
      throw error;
    }
    if (c.res.status < 400) {
      if (c.res.ok) tagRevision(c.res, body);
      return;
    }
    if (freesKey(c)) {
      await freeKey(reservation);
      return;
    }
    // A 5xx may follow an effect outside the database that no rollback undoes,
    // so it is recorded and replayed rather than run twice.
    const fault = await jsonOf(c.res);
    if (fault === undefined) {
      await freeKey(reservation);
      throw new Error("A route that takes an Idempotency-Key answers JSON");
    }
    await recordAnswer(reservation, {
      status: c.res.status,
      body: fault,
      headers: replayedHeadersOf(c.res),
    });
  };
  return documented(honour, writeContractSpec(contract));
}

/** The organization the membership guard admitted the caller into, the one the work writes in. */
function guardedOrganization(c: Context<HonoEnv>): string {
  const organizationId = c.get("organizationId");
  if (!organizationId) throw new Error("Mount a membership guard before defineRoute()");
  return organizationId;
}

const VISIBLE_ASCII = /^[\x21-\x7e]{1,255}$/;

function keyRefusal(message: string): AppError {
  return new AppError(message, "VALIDATION_ERROR", {
    issues: [issueAt("header", [IDEMPOTENCY_KEY_HEADER.toLowerCase()], message)],
  });
}

/** The draft's form is a quoted structured-field string, but many clients send it bare, so both are read. */
export function keyOf(c: Context, requirement: "optional" | "required"): string | null {
  const value = c.req.header(IDEMPOTENCY_KEY_HEADER);
  if (value === undefined) {
    if (requirement === "optional") return null;
    throw keyRefusal(`Send an ${IDEMPOTENCY_KEY_HEADER} with this request`);
  }
  const quoted = value.length >= 2 && value.startsWith('"') && value.endsWith('"');
  const key = quoted ? value.slice(1, -1) : value;
  // A quote inside the key, or a lone one, says the value was not one string.
  if (!VISIBLE_ASCII.test(key) || key.includes('"')) {
    throw keyRefusal(
      `${IDEMPOTENCY_KEY_HEADER} holds 1 to 255 visible ASCII characters, quoted or bare`,
    );
  }
  return key;
}

/**
 * A refusal below 500 is answered before any work, so the key is freed. Any
 * other fault may follow an effect outside the database, so the key keeps it.
 */
function freesKey(c: Context<HonoEnv>): boolean {
  if (c.res.status < 500) return true;
  // A lock or serialization abort rolled the work back, and a retry may pass.
  return isContention(c.error);
}

/** What the key's digest covers. */
async function requestOf(c: Context<HonoEnv>) {
  return {
    param: c.req.param() as Record<string, string>,
    query: c.req.queries(),
    body: await bodyOf(c),
  };
}

/** Unparsable text is kept as text, and the validation after refuses it. */
async function bodyOf(c: Context<HonoEnv>): Promise<unknown> {
  const text = await c.req.text();
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Reads a clone, so the response stays readable. */
async function jsonOf(response: Response): Promise<unknown> {
  if (!/json/.test(response.headers.get("content-type") ?? "")) return undefined;
  return response.clone().json();
}

/** Only headers that describe the answer. A cookie or a request id belongs to the first request. */
export const REPLAYED_HEADERS = ["Location", "ETag", "Retry-After"] as const;

function replayedHeadersOf(response: Response): Record<string, string> {
  return Object.fromEntries(
    REPLAYED_HEADERS.flatMap((name) => {
      const value = response.headers.get(name);
      return value === null ? [] : [[name, value]];
    }),
  );
}

function replayed(answer: RecordedAnswer): Response {
  const response = new Response(JSON.stringify(answer.body), {
    status: answer.status,
    headers: {
      ...answer.headers,
      "Content-Type": answer.status >= 400 ? PROBLEM_CONTENT_TYPE : "application/json",
      [IDEMPOTENT_REPLAYED_HEADER]: "true",
    },
  });
  if (response.ok) tagRevision(response, answer.body);
  return response;
}

/**
 * Nulls the fields shown once before the answer is stored. A path is like
 * `link.token`, with `*` for each array element.
 */
export function withoutSecrets(body: unknown, paths: readonly string[]): unknown {
  if (paths.length === 0 || typeof body !== "object" || body === null) return body;
  const { data, ...envelope } = body as { data?: unknown };
  return { ...envelope, data: paths.reduce((at, path) => cleared(at, path.split(".")), data) };
}

function cleared(value: unknown, path: readonly string[]): unknown {
  const [step, ...rest] = path;
  if (step === undefined || value === null || typeof value !== "object") return value;
  if (step === "*") {
    return Array.isArray(value) ? value.map((element) => cleared(element, rest)) : value;
  }
  if (!Object.hasOwn(value, step)) return value;
  const object = value as Record<string, unknown>;
  return { ...object, [step]: rest.length === 0 ? null : cleared(object[step], rest) };
}
