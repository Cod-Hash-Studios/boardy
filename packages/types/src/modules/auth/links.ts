import type { Locale } from "../../platform.ts";

// Types-only imports with extensions, since `app.config.ts` loads this on plain Node.
export const AUTH_APP_LINKS = {
  // Hands an account deletion asked from the app back to it.
  "/app/delete-account": "/app/delete-account",
} as const satisfies Record<string, string | Record<Locale, string>>;
