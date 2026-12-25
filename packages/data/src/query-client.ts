import { HOUR, SECOND } from "@app/utils/time";
import { QueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "./api-client";
import { TTL } from "./cache";
import { followUnseenWrites } from "./unseen-writes";

/** Past this `Retry-After`, a read fails at once instead of waiting behind a spinner. */
export const MAX_RETRY_WAIT_MS = 10 * SECOND;

const DEFAULT_RETRY_DELAY_MS = SECOND;

/** Reads any numeric `status`, since the Better Auth hooks throw their own `AuthCallError`. */
function statusOf(error: unknown): number | undefined {
  if (error instanceof ApiRequestError) return error.status;
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" ? status : undefined;
}

function askedWaitMs(error: unknown): number | undefined {
  if (!(error instanceof ApiRequestError) || error.status !== 503) return undefined;
  return error.retryAfterSeconds === undefined ? undefined : error.retryAfterSeconds * SECOND;
}

/** Retries once, network errors and 5xx only. Retrying a 401 would fire the unauthorized handler twice. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  const status = statusOf(error);
  if (status !== undefined && status < 500) return false;
  const asked = askedWaitMs(error);
  return asked === undefined || asked <= MAX_RETRY_WAIT_MS;
}

export function retryDelay(_failureCount: number, error: unknown): number {
  return askedWaitMs(error) ?? DEFAULT_RETRY_DELAY_MS;
}

/**
 * Never call this at module scope on the web server: the client would be shared across requests and leak data between users.
 * Use `useState(createQueryClient)` inside a client provider.
 */
export function createQueryClient(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: TTL.PRIVATE,
        gcTime: HOUR,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        retry: shouldRetry,
        retryDelay,
      },
      mutations: {
        retry: 0,
      },
    },
  });
  followUnseenWrites(queryClient);
  return queryClient;
}
