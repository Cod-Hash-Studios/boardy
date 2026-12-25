import type { PublicConfigDTO } from "@app/types/modules/auth/dto";

/** Outside the button's client file, so the sign-in page, a server component, can call it. */

export type SocialProvider = "google" | "apple" | "github";

/** The order the sign-in page offers them in. */
const SOCIAL_PROVIDERS = ["google", "apple", "github"] as const satisfies readonly SocialProvider[];

/** Each redirect flow the API has configured: Google's, Apple's web one and GitHub's. None without the config. */
export function offeredProviders(config: PublicConfigDTO | null): SocialProvider[] {
  if (!config) return [];
  const on: Record<SocialProvider, boolean> = {
    google: config.auth.google,
    // `apple` alone is the phone's sheet, which the web cannot open.
    apple: config.auth.appleWeb,
    github: config.auth.github,
  };
  return SOCIAL_PROVIDERS.filter((provider) => on[provider]);
}
