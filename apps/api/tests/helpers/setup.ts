/**
 * The suite's preload (`bunfig.toml`). It swaps the database client and the
 * Better Auth instance for test doubles, then fills every module's hooks as a boot does.
 *
 * It refuses any `NODE_ENV` but `test`, because `bun test` keeps an inherited
 * one and the root `.env` sets `development`.
 */

import { afterEach, mock, setDefaultTimeout } from "bun:test";
import { silenceConsole } from "@app/testing/console";

// Set here so a direct `bun test <file>` gets it too.
setDefaultTimeout(15_000);

if (process.env.NODE_ENV !== "test")
  throw new Error(
    `The API suite runs with NODE_ENV=test, not ${process.env.NODE_ENV}: run it through bun run test, or unset NODE_ENV`,
  );

// A failure is replayed with its logs by `TEST_LOGS=1 bun test --seed=<N> <file>`.
silenceConsole();

import * as authMock from "./auth-mock";
import * as testDb from "./db";

mock.module("../../src/db/client", () => testDb);
// Loaded after the client is mocked, so it runs on the test database. Import
// `./config`, not `./index`: a module already loaded can no longer be mocked.
const { auth: realAuth } = await import("../../src/modules/auth/config");
authMock.registerRealAuth(realAuth);
mock.module("../../src/modules/auth/instance", () => authMock);

await testDb.migrateTestDb();

// Filled here, after the mocks, so a file that never builds the app still has
// its hooks and does not depend on another file running first.
const { registerModuleHooks } = await import("../../src/hooks");
registerModuleHooks();

// A short stream lifetime, so a test that reads an answer whole does not hang on a stream.
const { setRealtimeTimings } = await import("../../src/modules/realtime");
await setRealtimeTimings({ lifetimeMs: 300, heartbeatMs: 100 });

// No font is read from the public web: a test that mirrors a family stands its own source in.
const { replaceFontSource } = await import("../../src/modules/screens/font-mirror");
replaceFontSource(null);
// Nor a file a screen names on another site: a drawing's test stands its own source in.
const { replaceOutsideSource } = await import("../../src/modules/screens/outside");
replaceOutsideSource(null);

// A test that runs one drawing has its image at the end of it, however loaded the machine is: a test
// of what is too long to be a quick drawing sets its own bound.
const { PAGE_LIFE } = await import("../../src/integrations/headless-browser");
PAGE_LIFE.quickMs = 60_000;

// A preload hook runs after every test of every file.
afterEach(() => authMock.clearTestUser());
