/**
 * Prints, as JSON, whether the proxy's matcher takes each path argument.
 * Runs in its own process: Next's server runtime would break every later test that renders or proxies.
 */
import { AsyncLocalStorage } from "node:async_hooks";

// Next's server sets this before its runtime loads.
// `server-only` is empty under the `react-server` condition the process starts with.
Object.assign(globalThis, { AsyncLocalStorage });
const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
const { config } = await import("@/proxy");

const paths = process.argv.slice(2);
console.log(
  JSON.stringify(
    Object.fromEntries(paths.map((url) => [url, unstable_doesMiddlewareMatch({ config, url })])),
  ),
);
