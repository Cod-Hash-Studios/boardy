/**
 * Prints, as JSON, where Next.js redirects each path argument: its status and its address, or null.
 * Runs in its own process, as `proxy-matcher.ts` does.
 */
import { AsyncLocalStorage } from "node:async_hooks";

Object.assign(globalThis, { AsyncLocalStorage });
const { unstable_getResponseFromNextConfig } = await import("next/experimental/testing/server");
const { DESKTOP_REDIRECTS } = await import("@/config/desktop-release");
const { FRENCH_REDIRECTS } = await import("@/config/french-addresses");

const nextConfig = { redirects: async () => [...DESKTOP_REDIRECTS, ...FRENCH_REDIRECTS] };
const answers: [string, { status: number; location: string } | null][] = [];
for (const path of process.argv.slice(2)) {
  const response = await unstable_getResponseFromNextConfig({
    url: new URL(path, "https://app.example").href,
    nextConfig,
  });
  const location = response.headers.get("location");
  answers.push([path, location === null ? null : { status: response.status, location }]);
}
console.log(JSON.stringify(Object.fromEntries(answers)));
