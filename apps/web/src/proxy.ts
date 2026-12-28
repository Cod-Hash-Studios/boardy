import { LOCALES } from "@app/types";
import { NextRequest, NextResponse } from "next/server";
import createMiddleware from "next-intl/middleware";
import { serverEnv } from "./config/env";
import { publicEnv } from "./config/env.public";
import { HTTPS_ONLY } from "./config/security-headers";
import { localizedPath } from "./i18n/paths";
import { routing } from "./i18n/routing";
import { buildCsp, generateNonce } from "./lib/csp";
import { movedTo } from "./lib/former-origin";
import { isMacApp } from "./lib/mac-app";
import { servesMetrics } from "./lib/metrics";
import { servesStats } from "./lib/monitor-stats";
import { screensOrigin, storeReadOrigin, webPushKeys } from "./lib/push/config";
import { PATHNAME_HEADER, REQUEST_ID_HEADER, resolveRequestId } from "./lib/request-headers";
import { DEFAULT_PRESET, PRESET_COOKIE, presetCookie } from "./lib/theme-preset";

const handleI18nRouting = createMiddleware(routing);

/**
 * No cache keeps a page, whose nonce is its own, and nothing on the way rewrites it: Cloudflare
 * replaced each address a page writes by a link of its own, and React, finding a text it had not
 * written, drew the whole page a second time. Written with capitals, the same to a proxy
 * (RFC 9111, 5.2): in small letters, Next.js's own compression reads it as said to itself, and the
 * page leaves five times its weight.
 */
const PAGE_CACHE_CONTROL = "private, no-cache, no-store, max-age=0, must-revalidate, No-Transform";

/** Next.js reads the nonce from the request's `Content-Security-Policy` header and applies it to every script. */
export default async function proxy(request: NextRequest) {
  // Only a request with the right token reaches the metrics and stats routes.
  // Any other gets a page 404, so none learns the route exists.
  if (servesMetrics(request, serverEnv()) || servesStats(request, serverEnv()))
    return NextResponse.next();
  const moved = movedTo(request, {
    appUrl: publicEnv.appUrl,
    former: serverEnv().FORMER_APP_ORIGINS ?? [],
  });
  if (moved) return NextResponse.redirect(moved, 308);
  const isDev = process.env.NODE_ENV === "development";
  const nonce = generateNonce();
  const csp = buildCsp({
    nonce,
    isDev,
    httpsOnly: HTTPS_ONLY,
    push: (await webPushKeys()) !== null,
    storeOrigin: await storeReadOrigin(),
    screensOrigin: await screensOrigin(),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  requestHeaders.set(REQUEST_ID_HEADER, requestId);
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set(PATHNAME_HEADER, request.nextUrl.pathname + request.nextUrl.search);

  // A locale's home is the app's own, which asks a visitor to sign in.
  const home = LOCALES.find((locale) => localizedPath(locale, "/") === request.nextUrl.pathname);
  const response = home
    ? NextResponse.redirect(new URL(localizedPath(home, "/dashboard"), request.url))
    : handleI18nRouting(new NextRequest(request, { headers: requestHeaders }));
  response.headers.set("content-security-policy", csp);
  response.headers.set("cache-control", PAGE_CACHE_CONTROL);
  // Echoed so a browser error report can be matched to the server log.
  response.headers.set(REQUEST_ID_HEADER, requestId);
  // The Mac app knows the theme by its cookie alone: without one its window stays opaque, white
  // under a page drawn to let the desktop through. So a person who chose none is written the default.
  if (isMacApp(request.headers) && !request.cookies.has(PRESET_COOKIE))
    response.headers.append(
      "set-cookie",
      presetCookie(DEFAULT_PRESET, HTTPS_ONLY ? "https:" : "http:"),
    );
  return response;
}

export const config = {
  // Pages only: /api is proxied by app/api/[...path]/route.ts, assets are served as-is.
  matcher: ["/", "/en/:path*", "/((?!api|_next|_vercel|.*\\..*).*)"],
};
