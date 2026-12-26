import type { Context } from "hono";
import { Hono } from "hono";
import { AppError } from "../common/errors";
import { reportError } from "../common/observability";
import { authFor, requireUser } from "../modules/auth";
import { AGENT_DOOR } from "../modules/routing";
import type { HonoEnv } from "../types";
import { INSTRUCTIONS } from "./guide";
import { connectorChallenge, MCP_PATH, oauthRoutes } from "./oauth";
import { answer, RPC_ERRORS, rpcError } from "./protocol";
import { unbroken } from "./said";
import { type Api, FULL, ToolRefusal } from "./tool";
import { toolsFor } from "./tools";

/**
 * The connector (`docs/features/agents/agent-links.md`, "The connector", AGT-03): the Model Context Protocol served
 * to an agent link's bearer, under `/api` so the web origin's proxy carries it as it carries the
 * API. It holds no rule of its own: each tool calls our own routes as the caller's link, through
 * `dispatch`, the application itself, so a route's scope, capability, bounds, budget and audit entry
 * are the route's.
 */
type Dispatch = (request: Request, c: Context<HonoEnv>) => Response | Promise<Response>;

interface Problem {
  title?: string;
  detail?: string;
  code?: string;
  issues?: { pointer?: string; message?: string }[];
}

/**
 * A route's refusal as one sentence an agent reads: what it said, its code, the fields it names. It
 * may quote a file, so it stands on one line as whatever the connector quotes.
 */
function refusalOf(response: Response, problem: Problem | null): string {
  const said = problem?.detail ?? problem?.title ?? `Refused (${response.status})`;
  const issues = (problem?.issues ?? [])
    .map((issue) => `${issue.pointer ?? ""} ${issue.message ?? ""}`.trim())
    .filter(Boolean);
  const after = response.headers.get("retry-after");
  const sentence = [
    problem?.code ? `${said} (${problem.code})` : said,
    problem?.code === "ORGANIZATION_BOUNDS_REACHED" ? FULL : "",
    issues.length ? issues.join("; ") : "",
    after ? `Retry in ${after} s.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return unbroken(sentence);
}

function apiOf(c: Context<HonoEnv>, dispatch: Dispatch): Api {
  const call = async <T>(
    method: string,
    path: string,
    json?: unknown,
    options: { revision?: number } = {},
  ): Promise<T> => {
    const headers = new Headers({
      accept: "application/json",
      authorization: c.req.header("authorization") ?? "",
    });
    const address = c.req.header("x-forwarded-for");
    if (address) headers.set("x-forwarded-for", address);
    if (method !== "GET" && method !== "DELETE") {
      headers.set("content-type", "application/json");
      // One key a write: a tool's call is one attempt, never replayed by the connector itself.
      headers.set("idempotency-key", crypto.randomUUID());
    }
    if (options.revision !== undefined) headers.set("if-match", `"${options.revision}"`);
    const response = await dispatch(
      new Request(new URL(path, c.req.url), {
        method,
        headers,
        body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(json ?? {}),
      }),
      c,
    );
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
      const problem = body as Problem | null;
      throw new ToolRefusal(refusalOf(response, problem), {
        code: problem?.code,
        issues: problem?.issues,
      });
    }
    return (body as { data: T } | null)?.data as T;
  };
  return {
    person: requireUser(c).id,
    get: (path) => call("GET", path),
    send: (method, path, json, options) => call(method, path, json, options),
    remove: async (path) => {
      await call("DELETE", path);
    },
  };
}

const NOT_SERVED = { Allow: "POST" };

export function mcpRoutes(dispatch: Dispatch) {
  const routes = new Hono<HonoEnv>();
  // The agent door, as a route open to every link takes it. Called through a function of ours: the
  // connector is on the protocol's contract, not an operation of the API's document.
  const door = authFor("read", () => AGENT_DOOR.get());
  // A request the door does not let in is told where a client learns to sign in (RFC 9728): with
  // no token at all, a session being a person's and never the connector's, or with one refused.
  const refused = (c: Context<HonoEnv>, title: string) =>
    c.json({ title }, 401, { "WWW-Authenticate": connectorChallenge() });
  routes.post(
    MCP_PATH,
    async (c, next) => {
      if (!c.req.raw.headers.has("authorization"))
        return refused(c, "The connector takes an agent link's token: Authorization: Bearer cb_…");
      try {
        await door(c, next);
        return undefined;
      } catch (error) {
        if (error instanceof AppError && error.statusCode === 401) return refused(c, error.message);
        throw error;
      }
    },
    async (c) => {
      const link = c.get("agent");
      if (!link) return refused(c, "The connector takes an agent link's token");
      let message: unknown;
      try {
        message = await c.req.json();
      } catch {
        return c.json(rpcError(null, RPC_ERRORS.parse, "The body is not JSON"), 400);
      }
      if (Array.isArray(message)) {
        return c.json(
          rpcError(null, RPC_ERRORS.invalidRequest, "One message a request: no batch is served"),
          400,
        );
      }
      const api = apiOf(c, dispatch);
      const answered = await answer(
        {
          name: "boardy",
          title: "Boardy",
          version: "1",
          instructions: INSTRUCTIONS,
          tools: toolsFor(link.capabilities),
          call: (tool, input) => tool.run(input, api),
          fault: (tool, error) =>
            reportError("a connector's tool failed", error, { path: `${MCP_PATH}#${tool}` }),
        },
        message,
      );
      // A notification, or a client's own answer: taken, nothing to say.
      return answered ? c.json(answered) : c.body(null, 202);
    },
  );
  // No stream is kept open and no session to end: the transport's other methods are not served.
  routes.on(["GET", "DELETE"], MCP_PATH, (c) => c.body(null, 405, NOT_SERVED));
  routes.route("/", oauthRoutes());
  return routes;
}
