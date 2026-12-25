import { APP_PLATFORMS, type AppPlatform } from "@app/types";
import { parseAppVersion } from "@app/utils/app-version";
import { z } from "zod";

/** A native build's version, as `x-app-version` carries it (`@app/utils/app-version`). */
const appVersion = z.string().refine((value) => parseAppVersion(value) !== null, {
  message: "a version is MAJOR.MINOR.PATCH, three integers",
});

/** `https:` alone, which opens the store's app on a phone. */
const storeUrl = z.url({ protocol: /^https$/ });

/**
 * The oldest native build each platform serves, and the store page an older
 * build opens. Raise it once the store build is live.
 */
export const MOBILE_MINIMUM_FIELDS = {
  MOBILE_IOS_MINIMUM_VERSION: appVersion.optional(),
  MOBILE_ANDROID_MINIMUM_VERSION: appVersion.optional(),
  MOBILE_IOS_STORE_URL: storeUrl.optional(),
  MOBILE_ANDROID_STORE_URL: storeUrl.optional(),
};

type Parsed = { [K in keyof typeof MOBILE_MINIMUM_FIELDS]?: string };

export type MobileMinimums = Record<
  AppPlatform,
  { minimumVersion: string | null; storeUrl: string | null }
>;

/** `null` where unset. A minimum without a store page is a problem: it strands the builds it refuses. */
export function mobileMinimumsOf(parsed: Parsed, problems: string[]): MobileMinimums {
  const minimums: MobileMinimums = {
    ios: {
      minimumVersion: parsed.MOBILE_IOS_MINIMUM_VERSION ?? null,
      storeUrl: parsed.MOBILE_IOS_STORE_URL ?? null,
    },
    android: {
      minimumVersion: parsed.MOBILE_ANDROID_MINIMUM_VERSION ?? null,
      storeUrl: parsed.MOBILE_ANDROID_STORE_URL ?? null,
    },
  };
  const stranded = APP_PLATFORMS.filter(
    (platform) => minimums[platform].minimumVersion && !minimums[platform].storeUrl,
  ).map((platform) => {
    const name = platform.toUpperCase();
    return `MOBILE_${name}_MINIMUM_VERSION is set without MOBILE_${name}_STORE_URL: a build it refuses must be sent to its store.`;
  });
  problems.push(...stranded);
  return minimums;
}

/** The boot's line on the minimums in effect; none when no build is refused, which needs no saying. */
export function describeMinimums({ ios, android }: MobileMinimums): string | null {
  if (!ios.minimumVersion && !android.minimumVersion) return null;
  return `Native builds served from: iOS ${ios.minimumVersion ?? "any"}, Android ${android.minimumVersion ?? "any"}.`;
}
