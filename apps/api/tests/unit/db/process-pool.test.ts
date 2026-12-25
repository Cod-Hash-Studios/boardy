import { describe, expect, it } from "bun:test";
import { parseEnv } from "../../../src/config/env";
import { applicationPoolFor } from "../../../src/db/process-pool";

const env = { appName: "Shop", DATABASE_POOL_MAX: 10, WORKER_DB_POOL_MAX: 2 };

describe("applicationPoolFor", () => {
  it("gives the worker its own small pool, from the sources or the bundle", () => {
    for (const main of ["/repo/apps/api/src/jobs/worker.ts", "/app/dist/jobs/worker.js"]) {
      expect(applicationPoolFor(main, env)).toEqual({ applicationName: "Shop-worker", max: 2 });
    }
  });

  it("gives every other entry the API's pool", () => {
    for (const main of [
      "/app/dist/index.js",
      "/repo/apps/api/src/index.ts",
      "/app/dist/jobs/cleanup.js",
      "/repo/apps/api/tests/unit/db/process-pool.test.ts",
    ]) {
      expect(applicationPoolFor(main, env)).toEqual({ applicationName: "Shop-api", max: 10 });
    }
  });
});

describe("WORKER_DB_POOL_MAX", () => {
  const base = {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0000",
    BETTER_AUTH_URL: "http://localhost:3000",
  };

  it("defaults to two and refuses zero", () => {
    expect(parseEnv(base).WORKER_DB_POOL_MAX).toBe(2);
    expect(parseEnv({ ...base, WORKER_DB_POOL_MAX: "4" }).WORKER_DB_POOL_MAX).toBe(4);
    expect(() => parseEnv({ ...base, WORKER_DB_POOL_MAX: "0" })).toThrow("WORKER_DB_POOL_MAX");
  });
});
