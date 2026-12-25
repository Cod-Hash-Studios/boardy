/** URL params read the same way on server and client, so the prefetched key is the one the client builds. */

export type UrlParam = string | string[] | null | undefined;

/** Next gives the server an array for a repeated param while the browser's `get()` returns the first, so both take the first. */
export function firstParam(value: UrlParam): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/** Anything but a positive integer is `undefined`, so `?page=abc` shows the first page instead of reaching the API. */
export function pageParam(value: UrlParam, max = Number.MAX_SAFE_INTEGER): number | undefined {
  const page = Number(firstParam(value));
  return Number.isInteger(page) && page > 0 ? Math.min(page, max) : undefined;
}
