/**
 * Content Security Policy, nonce-based, applied to every page.
 *
 * Every page is rendered per request (the locale layout reads `headers()`, and
 * the route groups declare `force-dynamic`), so Next.js can attach the nonce to
 * the scripts it emits. A statically generated page would ship inline scripts
 * without a nonce and break under this policy.
 *
 * Styles: every `<style>` element carries the request's nonce
 * (`style-src-elem`, Base UI's through its `CSPProvider`, next-themes' too),
 * and the `style` attributes stay allowed (`style-src-attr 'unsafe-inline'`),
 * since none can carry a nonce: a popup's position, a chart's series colour.
 * Under CSP 3 a nonce in a source list makes the browser ignore
 * `'unsafe-inline'` there, so the two kinds of style cannot share one
 * directive; `style-src` repeats the elements' sources for a browser without
 * the split directives. In development Next's fast refresh injects `<style>`
 * elements with no nonce, so elements stay inline there, as `'unsafe-eval'`
 * does for scripts. Enforced after a report-only phase that met no violation
 * across the end-to-end suite.
 */

import { IMAGE_HOSTS } from "@/config/image-hosts";

export interface CspOptions {
  nonce: string;
  isDev: boolean;
  /** `HTTPS_ONLY` (`config/security-headers.ts`). */
  httpsOnly: boolean;
  /** Web push is configured (`PublicConfigDTO.push.web`). */
  push?: boolean;
  /**
   * The read origin of the store's signed URLs. `img-src` names it for uploaded images.
   * `connect-src` does not, since the web never sends to the store.
   */
  storeOrigin?: string | null;
  /**
   * The screens' own origin: `frame-src` names it for the board's live
   * screens and the prototype, `img-src` for their images, `media-src` for its videos. Never
   * `connect-src`.
   */
  screensOrigin?: string | null;
}

/**
 * The hosts Firebase messaging posts to as it registers a browser. They are the one exception to
 * `connect-src 'self'`, and only while web push is configured.
 */
export const PUSH_HOSTS = [
  "https://firebaseinstallations.googleapis.com",
  "https://fcmregistrations.googleapis.com",
] as const;

export function buildCsp({
  nonce,
  isDev,
  httpsOnly,
  push = false,
  storeOrigin = null,
  screensOrigin = null,
}: CspOptions): string {
  const elements = isDev ? "'self' 'unsafe-inline'" : `'self' 'nonce-${nonce}'`;
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src ${elements}`,
    `style-src-elem ${elements}`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' blob: data: ${IMAGE_HOSTS.join(" ")}${storeOrigin ? ` ${storeOrigin}` : ""}${screensOrigin ? ` ${screensOrigin}` : ""}`,
    `frame-src 'self'${screensOrigin ? ` ${screensOrigin}` : ""}`,
    // A board's videos, played from the screens' origin, and one read from its file as it is placed.
    `media-src 'self' blob:${screensOrigin ? ` ${screensOrigin}` : ""}`,
    "font-src 'self'",
    `connect-src 'self'${push ? ` ${PUSH_HOSTS.join(" ")}` : ""}${isDev ? " ws: wss:" : ""}`,
    // The push worker, and the board's, which reads the screens' images: loaded from an address, it
    // answers to its own response's policy, never to `connect-src` here. Said, since
    // `'strict-dynamic'` drops `'self'` from `script-src`, which `worker-src` falls back to.
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(httpsOnly ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ");
}

export function generateNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
