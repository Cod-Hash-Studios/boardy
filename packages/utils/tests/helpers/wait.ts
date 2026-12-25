/**
 * Waits with a timer, never a `setImmediate` loop, because Bun's event-loop
 * sampler records nothing while a spinning loop starves its timer.
 *
 * Bounded by a count of reads, not the clock. A process stalled past a
 * deadline would wake to one read taken before the sampler records the stall.
 */
export async function readUntil<T>(
  value: () => T,
  holds: (read: T) => boolean,
  { everyMs = 10, reads = 300 }: { everyMs?: number; reads?: number } = {},
): Promise<T> {
  let read = value();
  for (let taken = 1; !holds(read) && taken < reads; taken++) {
    await new Promise<void>((resolve) => setTimeout(resolve, everyMs));
    read = value();
  }
  return read;
}
