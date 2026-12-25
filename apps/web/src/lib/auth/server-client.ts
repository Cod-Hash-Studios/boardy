import "server-only";
import { fetchWithin } from "@app/utils/outbound";
import { createAuthClient } from "better-auth/client";
import { serverEnv } from "@/config/env";
import { SERVER_TIMEOUT_MS } from "@/lib/api/server";
import { AUTH_PLUGINS } from "./plugins";

/**
 * The Better Auth client a Server Component reads through, for the data Better Auth owns.
 * It shares the browser hooks' plugins, so a payload change reaches both sides at once.
 *
 * Build it per call, never at module scope: one process serves every user.
 * Pass `forwardedHeaders()` (`lib/api/server.ts`) as `fetchOptions.headers` on each call.
 */
export function createServerAuthClient() {
  return createAuthClient({
    baseURL: serverEnv().API_URL,
    basePath: "/api/auth",
    plugins: AUTH_PLUGINS,
    // Without a deadline, undici waits five minutes and the `(app)` layout blocks every page.
    fetchOptions: {
      customFetchImpl: (input, init) => fetchWithin(SERVER_TIMEOUT_MS, input, init),
    },
  });
}
