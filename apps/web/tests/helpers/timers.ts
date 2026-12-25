/**
 * Resolves after every zero-delay timer set before it, since equal delays run in order.
 * It does not wait for longer delays.
 */
export function afterZeroDelayTimers(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
