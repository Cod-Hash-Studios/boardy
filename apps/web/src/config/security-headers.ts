import { publicEnv } from "./env.public";

/**
 * HSTS here and the CSP's `upgrade-insecure-requests` (`lib/csp.ts`) need a production build whose
 * public origin is https. The preview and the end-to-end suite serve a production build over http
 * on the loopback: the CSP would upgrade their requests to an https port nothing serves, and a
 * browser that kept HSTS for localhost would refuse every other local server over http.
 */
export function holdsToHttps(appUrl: string, production: boolean): boolean {
  return production && new URL(appUrl).protocol === "https:";
}

/** Read by `next.config.ts` and `src/proxy.ts`. */
export const HTTPS_ONLY = holdsToHttps(publicEnv.appUrl, process.env.NODE_ENV === "production");

/** The CSP needs a nonce per request, so it lives in `src/proxy.ts`. */
export function securityHeaders(httpsOnly: boolean): { key: string; value: string }[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    // Safe because Google sign-in is a full-page redirect, not a popup.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // An asset meant for other sites, such as an email image, needs its own path with `cross-origin`.
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    ...(httpsOnly
      ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
      : []),
  ];
}
