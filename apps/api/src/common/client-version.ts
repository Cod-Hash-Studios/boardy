import {
  APP_PLATFORM_HEADER,
  APP_PLATFORMS,
  APP_VERSION_HEADER,
  type AppPlatform,
  LIMITS,
} from "@app/types";
import { compareAppVersions, parseAppVersion } from "@app/utils/app-version";
import type { MiddlewareHandler } from "hono";
import { env } from "../config/env";
import { AppError } from "./errors";
import { log } from "./logger";

/**
 * What a too-old build may still call: the public configuration, with its
 * store link, and account deletion and sign-out, so no refused build keeps
 * an account it cannot close (Apple 5.1.1(v), Google Play).
 */
const STILL_SERVED = new Set([
  "GET /api/v1/config",
  "HEAD /api/v1/config",
  "POST /api/auth/delete-user",
  "GET /api/auth/delete-user/callback",
  "POST /api/auth/sign-out",
  // A guest has no address to mail: it deletes itself here (`modules/auth/guest.ts`).
  "POST /api/auth/delete-anonymous-user",
]);

const minimums = Object.fromEntries(
  APP_PLATFORMS.map((platform) => {
    const minimum = env.mobileMinimums[platform].minimumVersion;
    return [platform, minimum === null ? null : parseAppVersion(minimum)];
  }),
) as Record<AppPlatform, ReturnType<typeof parseAppVersion>>;

const isPlatform = (value: string): value is AppPlatform =>
  (APP_PLATFORMS as readonly string[]).includes(value);

/**
 * Answers a native build under its minimum 426 `CLIENT_TOO_OLD`. A courtesy,
 * not a defence, since any client can send any version. A request missing a
 * header is never refused, nor one it cannot read, which is logged.
 */
export const clientVersionGuard: MiddlewareHandler = async (c, next) => {
  const written = c.req.header(APP_VERSION_HEADER);
  const platform = c.req.header(APP_PLATFORM_HEADER);
  if (written === undefined || platform === undefined) return next();
  if (STILL_SERVED.has(`${c.req.method} ${c.req.path}`)) return next();
  const version = parseAppVersion(written);
  if (!version || !isPlatform(platform)) {
    log.warn("A native build sent a version or a platform the API cannot read", {
      version: written.slice(0, LIMITS.appVersionLength),
      platform: platform.slice(0, LIMITS.appVersionLength),
    });
    return next();
  }
  const minimum = minimums[platform];
  if (minimum && compareAppVersions(version, minimum) < 0)
    throw new AppError(
      "This version of the app is too old: update it from the store",
      "CLIENT_TOO_OLD",
    );
  return next();
};
