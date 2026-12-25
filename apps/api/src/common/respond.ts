import {
  API_ROUTES,
  type ApiRoute,
  type ResponseOf,
  type RouteAnswer,
  successSchemaOf,
} from "@app/types";
import type { Context, MiddlewareHandler } from "hono";
import { z } from "zod";
import { isObject } from "./is-object";

/** The routed operation's `API_ROUTES` key, such as `GET /api/v1/invoices/{id}`. A `HEAD` maps to its `GET`. */
export function routeKeyOf(c: Context): string {
  const method = c.req.method === "HEAD" ? "GET" : c.req.method;
  return `${method} ${c.req.routePath.replace(/:(\w+)(\{[^}]*\})?\??/g, "{$1}")}`;
}

/** Operations answering 201, which go through `created()`, and the others. */
type CreatingRoute = {
  [K in ApiRoute]: (typeof API_ROUTES)[K]["status"] extends 201 ? K : never;
}[ApiRoute];
type AnsweringRoute = Exclude<ApiRoute, CreatingRoute>;

function ownKey(c: Context, key: ApiRoute): void {
  const routed = routeKeyOf(c);
  if (routed !== key) throw new Error(`The route ${routed} answers as ${key}`);
}

/**
 * The one way to answer a success, typed and statused by the operation's
 * `API_ROUTES` entry, which the document also reads.
 *
 * A key other than the route's own throws, since a key copied from a
 * neighbouring route would type the answer by the wrong DTO.
 */
export function respond<K extends AnsweringRoute>(
  c: Context,
  key: K,
  body: ResponseOf<K>,
): Response {
  ownKey(c, key);
  // Widened on purpose: narrowed to today's statuses, with no 204 among
  // them, the branch below would not compile.
  const status = API_ROUTES[key].status as RouteAnswer["status"];
  if (status === 204) return c.body(null, 204);
  return c.json(body, status);
}

/**
 * A 201 with `Location`. Build the location with `pathOf()`, such as
 * `pathOf("/api/v1/invoices/{id}", { id })`, so each value is encoded.
 */
export function created<K extends CreatingRoute>(
  c: Context,
  key: K,
  body: ResponseOf<K>,
  location: string,
): Response {
  ownKey(c, key);
  c.header("Location", location);
  return c.json(body, 201);
}

/**
 * For tests: a success body its schema refuses becomes a fault. This catches
 * shapes the types let through, such as a JSONB cast to its DTO, and unnamed
 * fields, which a mapper spreading `...row` would leak. Streams and 204s are skipped, and a sealed
 * read's 226 (`seal.ts`): what changed alone, in no schema of its own, held to its answer's once
 * laid over the one before.
 */
export const parsingAnswers: MiddlewareHandler = async (c, next) => {
  await next();
  const { status, headers } = c.res;
  if (status < 200 || status >= 300 || !headers.get("content-type")?.includes("application/json"))
    return;
  if (status === 226) return;
  const key = routeKeyOf(c);
  const entry = (API_ROUTES as Partial<Record<string, RouteAnswer>>)[key];
  const schema = entry && successSchemaOf(entry);
  if (!schema || "stream" in entry) return;
  const sent: unknown = await c.res.clone().json();
  const parsed = schema.safeParse(sent);
  if (!parsed.success)
    throw new Error(`${key} answered a body its schema refuses:\n${z.prettifyError(parsed.error)}`);
  const stray = strayFields(sent, parsed.data, "");
  if (stray.length > 0)
    throw new Error(`${key} answered fields its schema does not name: ${stray.join(", ")}`);
};

/** The paths of fields in `sent` that Zod stripped from `kept`. */
function strayFields(sent: unknown, kept: unknown, path: string): string[] {
  if (Array.isArray(sent) && Array.isArray(kept))
    return sent.flatMap((item, index) => strayFields(item, kept[index], `${path}[${index}]`));
  if (!isObject(sent) || !isObject(kept)) return [];
  return Object.keys(sent).flatMap((name) => {
    const at = path ? `${path}.${name}` : name;
    return name in kept ? strayFields(sent[name], kept[name], at) : [at];
  });
}
