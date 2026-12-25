import "server-only";
import { ApiRequestError, type ApiRequestOptions, setApiClient } from "@app/data/api-client";
import { createApiClient } from "@app/data/transport";
import type { TargetKind } from "@app/types/modules/access/enums";
import { type DehydratedState, dehydrate, QueryClient } from "@tanstack/react-query";
import { notFound } from "next/navigation";
import { serverEnv } from "@/config/env";
import { getServerOrganization, getServerPlace } from "@/lib/auth/organization";
import { reportError, reportRefusal } from "@/lib/observability";
import { REQUEST_ID_HEADER } from "@/lib/request-headers";
import { type Failure, failureOf } from "./recovered";
import { forwardedHeaders, SERVER_TIMEOUT_MS } from "./server";

/**
 * Fills the query cache on the server, so a page arrives with its data.
 * The prefetch and the hook must share the key and the value shape, or the browser silently refetches.
 * So both come from the module's key factory and the hook's own service function.
 */

/**
 * The server's `@app/data` client. It is stateless: the session travels in each call's headers and
 * the organization in each read's options, from its key, which makes a module-level singleton safe in a
 * process that serves every user. A read whose organization the person left is refused, never answered in another.
 */
const serverApiClient = createApiClient({
  url: (path) => `${serverEnv().API_URL}${path}`,
  timeoutMs: SERVER_TIMEOUT_MS,
  // States intent only: Next 16 caches nothing by default here.
  init: { cache: "no-store" },
  // An anonymous fallback would hydrate one user's page with public data.
  refuse: (headers) =>
    headers.cookie ? null : { message: "No session forwarded", code: "UNAUTHORIZED" },
});

setApiClient(serverApiClient);

/**
 * An outage is a fault, at `error`. A refusal is the system working, at `warn`: a page that asks
 * what its reader may not stays in view without feeding an error alert. A recovered one is silent.
 */
function reportFill(
  error: unknown,
  where: "prefetch" | "prefetchRequired",
  requestHeaders: Record<string, string>,
): Failure {
  const failure = failureOf(error);
  const context = { where, requestId: requestHeaders[REQUEST_ID_HEADER] };
  if (failure === "outage")
    reportError("prefetch failed, the page will fall back to client fetching", error, context);
  else if (failure === "refusal" && error instanceof ApiRequestError)
    reportRefusal("prefetch refused, the page will fall back to client fetching", error, context);
  return failure;
}

/**
 * Fills a fresh per-request cache, since a shared one would mix users.
 * A prefetch never breaks a page: on API failure the state is empty and the client fetches on mount.
 */
export async function prefetch(
  fill: (queryClient: QueryClient, options: ApiRequestOptions) => Promise<unknown>,
): Promise<DehydratedState> {
  const queryClient = new QueryClient();
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return dehydrate(queryClient);

  try {
    await fill(queryClient, { headers: requestHeaders });
  } catch (error) {
    // `prefetchQuery` swallows its own errors, so most failures show only as the warning below.
    if (reportFill(error, "prefetch", requestHeaders) !== "outage") return dehydrate(queryClient);
  }

  return dehydrate(queryClient);
}

/**
 * For a page that means nothing without its resource: an API 404 becomes a 404 page.
 * Other failures degrade as in `prefetch()`. `fill` must use `fetchQuery`: `prefetchQuery` swallows the 404.
 */
export async function prefetchRequired(
  fill: (queryClient: QueryClient, options: ApiRequestOptions) => Promise<unknown>,
): Promise<DehydratedState> {
  const queryClient = new QueryClient();
  const requestHeaders = await forwardedHeaders();
  if (!requestHeaders) return dehydrate(queryClient);

  let missing = false;
  try {
    await fill(queryClient, { headers: requestHeaders });
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) missing = true;
    else reportFill(error, "prefetchRequired", requestHeaders);
  }
  // Outside the catch, which would swallow the control-flow error `notFound()` throws.
  if (missing) notFound();

  return dehydrate(queryClient);
}

type InOrganization = (
  queryClient: QueryClient,
  options: ApiRequestOptions,
  organizationId: string,
) => Promise<unknown>;

/**
 * `prefetch()` for a page of the organization its address shows (`getServerOrganization()`). `fill` gets
 * the organization id the keys carry. Without one it answers `undefined`: a placeholder key would seed
 * rows for the next reader.
 *
 *     prefetchInOrganization((queryClient, options, organizationId) =>
 *       queryClient.prefetchInfiniteQuery(invoicesListQuery(organizationId, input, options)));
 */
export async function prefetchInOrganization(
  fill: InOrganization,
): Promise<DehydratedState | undefined> {
  const organizationId = await getServerOrganization();
  if (!organizationId) return undefined;
  return prefetch((queryClient, options) => fill(queryClient, options, organizationId));
}

/**
 * `prefetchRequired()` for the page of a project or a board, in the organization it is in, which the
 * page then shows (`InOrganization`). One the person may not open is the page's 404, as one that does
 * not exist.
 */
export async function prefetchInPlace(
  { kind, id }: { kind: TargetKind; id: string },
  fill: InOrganization,
): Promise<{ organizationId: string; state: DehydratedState }> {
  const organizationId = await getServerPlace(kind, id);
  if (!organizationId) notFound();
  const state = await prefetchRequired((queryClient, options) =>
    fill(queryClient, options, organizationId),
  );
  return { organizationId, state };
}
