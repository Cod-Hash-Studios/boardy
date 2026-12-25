/// <reference types="bun-types" />

/**
 * Preloaded before every web test (see bunfig.toml).
 * Bun runs every test file in one process, so whatever a test installs must be undone here.
 */
import { afterEach, beforeEach, mock, setDefaultTimeout } from "bun:test";

// Set here so a direct `bun test <file>` gets it too.
setDefaultTimeout(15_000);

// `bun test` keeps an inherited `NODE_ENV`, and the root `.env`'s `development` would take the dev branches.
if (process.env.NODE_ENV !== "test")
  throw new Error(
    `The web suite runs with NODE_ENV=test, not ${process.env.NODE_ENV}: run it through bun run test, or unset NODE_ENV`,
  );

import { silenceConsole } from "@app/testing/console";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { resetApi } from "./helpers/api";
import { installFetchDelegate, resetFetch } from "./helpers/fetch";

// A failure is replayed with its logs by `TEST_LOGS=1 bun test --seed=<N> <file>`.
silenceConsole();

// `server-only` throws outside React Server Components, and tests import server modules directly.
mock.module("server-only", () => ({}));

// Next's request store exists only inside a render: a server read a test calls (`fetchApi()`)
// sees an empty request, the same in every file and order.
mock.module("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [],
    has: () => false,
  }),
}));

// A zone no test names, so a date read in the device's zone instead of the app's fails on every machine.
process.env.TZ = "Asia/Kolkata";

const RUNTIME = [
  "fetch",
  "Request",
  "Response",
  "Headers",
  "FormData",
  "Blob",
  "File",
  "AbortController",
  "AbortSignal",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "TextEncoder",
  "TextDecoder",
  "URL",
  "URLSearchParams",
] as const;
// The server code tested here runs on the runtime's fetch primitives.
// happy-dom's browser versions hide what a server sees, such as `Cookie` and `Set-Cookie`.
const kept = Object.fromEntries(RUNTIME.map((name) => [name, globalThis[name]]));
GlobalRegistrator.register({ url: "http://localhost:3000" });
Object.assign(globalThis, kept);
installFetchDelegate();

// Chrome answers every scroll with a promise, where happy-dom and TypeScript's DOM types answer
// nothing: an effect that returns one hands it to React as its clean-up, and the page falls when
// it leaves.
for (const name of ["scroll", "scrollBy", "scrollIntoView", "scrollTo"] as const) {
  const scroll: (...args: never[]) => void = Element.prototype[name];
  Object.defineProperty(Element.prototype, name, {
    configurable: true,
    writable: true,
    value(this: Element, ...args: never[]) {
      scroll.apply(this, args);
      return Promise.resolve();
    },
  });
}

// After the DOM exists: React DOM reads `window` once, on load.
const { cleanup, configure } = await import("@testing-library/react");
// Below the 15 s above, so the wait's message comes before Bun's.
// Every render under `<StrictMode>`, as `next dev` renders: an effect that is not idempotent fails.
configure({ asyncUtilTimeout: 10_000, reactStrictMode: true });
// The toasts' manager is module state: a toast from one test would still be
// queued when the next mounts its toaster.
const { toast } = await import("@/components/ui/toast");

/**
 * `mock.restore()` restores spies but not module mocks such as `server-only`.
 * The page reset covers what a test changes outside its tree (`tests/page-reset.test.ts`).
 */
export function undoTest(): void {
  resetFetch();
  mock.restore();
  cleanup();
  window.history.replaceState(null, "", "/");
  document.title = "";
  for (const element of [document.documentElement, document.body]) {
    for (const name of element.getAttributeNames()) element.removeAttribute(name);
  }
  toast.dismiss();
  resetApi();
}

afterEach(undoTest);
// Before too: a test file's imports can register the browser client before its first test.
beforeEach(resetApi);
