import { fetchWithin } from "@app/utils/outbound";
import { MINUTE } from "@app/utils/time";

/** The one request that goes to another host than the API, so it calls `fetchWithin()` directly. */

/** A few megabytes on a slow link. */
const UPLOAD_TIMEOUT_MS = 2 * MINUTE;

/** @public A module's upload sends its bytes to the store through it (the example's image). */
export async function putUpload(
  upload: { url: string; headers: Record<string, string> },
  bytes: Uint8Array,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  const status = await fetchWithin(
    UPLOAD_TIMEOUT_MS,
    upload.url,
    {
      method: "PUT",
      headers: upload.headers,
      body: bytes as Uint8Array<ArrayBuffer>,
      signal: options.signal,
    },
    async (response) => {
      // The store's body may quote the request, so it is drained, never kept.
      await response.body?.cancel();
      return response.status;
    },
  );
  if (status < 200 || status >= 300) throw new Error(`The store refused the upload (${status})`);
}
