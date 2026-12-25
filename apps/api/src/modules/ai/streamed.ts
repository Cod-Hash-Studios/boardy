declare const STREAMED: unique symbol;

/**
 * A brand only `mount()` mints, for a route that `streams()`, after spending the person's AI
 * request. So the one call outside a job is always a streaming route's, never a script's or a job's.
 * A cast to it is refused.
 */
export type StreamedRequest = {
  readonly requestId: string;
  readonly signal: AbortSignal;
} & { readonly [STREAMED]: true };

/** Only `mount()` calls this, as the import registry enforces. */
export function streamedRequest(requestId: string, signal: AbortSignal): StreamedRequest {
  return { requestId, signal } as StreamedRequest;
}
