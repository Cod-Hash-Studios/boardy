import { KEPT_NEAR_BYTES } from "@/lib/kept-pictures";

/** A page's pictures read ahead fill this much of the store at most: what other pages keep has the rest. */
const SHARE = 0.8;
/** And its sharp images this much, by far the heaviest: past it, its other screens keep their large one. */
const SHARP_SHARE = 0.5;
/** Left free in the browser's storage for the rest of the app. */
const ROOM_BYTES = 64 * 1024 * 1024;

/** Whether the person asked their browser to spend little: nothing is read ahead of what they look at. */
export function savesData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

/** Whether one more sharp image may be kept ahead, `bytes` of its page's pictures being kept. */
export const hasRoomForSharp = (bytes: number): boolean => bytes <= KEPT_NEAR_BYTES * SHARP_SHARE;

/** Whether one more picture may be kept ahead, `bytes` of its page's being kept: yes where the browser says nothing. */
export async function hasRoomAhead(bytes: number): Promise<boolean> {
  if (bytes > KEPT_NEAR_BYTES * SHARE) return false;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return usage === undefined || quota === undefined || quota - usage > ROOM_BYTES;
  } catch {
    return true;
  }
}
