import { APP_LINK_PATHS, LOCALES, type Locale } from "@app/types";
import type { ServerEnv } from "@/config/env";

/**
 * The web's half of the native app links: `apple-app-site-association` and `assetlinks.json`.
 * Each is answered as is, never redirected. The proxy never sees `/.well-known/*`: its matcher skips dotted paths.
 */

/** One of Apple's `applinks` components. Android 15 reads the same as dynamic rules. */
export type AppLinkComponent = { "/": string; exclude?: true };

const segmentsOf = (path: string) => path.split("/").filter(Boolean).length;

/**
 * Every claimed path in every locale, a `[param]` written `?*`. Apple keeps the first match,
 * so deeper patterns come first and each pattern follows the exclude of what lies below it.
 */
export function appLinkComponents(
  paths: Readonly<Record<string, string | Record<Locale, string>>> = APP_LINK_PATHS,
): AppLinkComponent[] {
  const patterns = LOCALES.flatMap((locale) =>
    Object.values(paths).map((entry) => {
      const localized = typeof entry === "string" ? entry : entry[locale];
      return `/${locale}${localized.replace(/\[\w+\]/g, "?*")}`;
    }),
  ).sort((a, b) => segmentsOf(b) - segmentsOf(a));
  return patterns.flatMap((pattern) => [
    { "/": `${pattern}/*`, exclude: true as const },
    { "/": pattern },
  ]);
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

export function answerAppSiteAssociation(env: ServerEnv): Response | null {
  if (!env.MOBILE_IOS_APP_IDS) return null;
  return json({
    applinks: { details: [{ appIDs: env.MOBILE_IOS_APP_IDS, components: appLinkComponents() }] },
  });
}

const HANDLE_ALL_URLS = "delegate_permission/common.handle_all_urls";

/** Android 15's dynamic rules reuse Apple's components. They narrow the manifest's intent filters, never widen them. */
export function answerAssetLinks(env: ServerEnv): Response | null {
  if (!env.MOBILE_ANDROID_PACKAGE || !env.MOBILE_ANDROID_CERT_SHA256) return null;
  return json([
    {
      relation: [HANDLE_ALL_URLS],
      target: {
        namespace: "android_app",
        package_name: env.MOBILE_ANDROID_PACKAGE,
        sha256_cert_fingerprints: env.MOBILE_ANDROID_CERT_SHA256,
      },
      relation_extensions: {
        [HANDLE_ALL_URLS]: { dynamic_app_link_components: appLinkComponents() },
      },
    },
  ]);
}
