import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { runAsJob } from "../../../src/common/job-context";
import { logContext, outsideAnyWork, withLogContext } from "../../../src/common/log-context";
import { log, logRecord } from "../../../src/common/logger";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Read back from the development format. */
const written: { msg: string; fields: Record<string, unknown> }[] = [];
const spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
  written.length = 0;
  for (const level of ["log", "warn", "error"] as const)
    spies.push(
      spyOn(console, level).mockImplementation((line: unknown) => {
        const text = String(line);
        const at = text.indexOf("{");
        written.push({
          msg: text
            .slice(0, at === -1 ? undefined : at)
            .split(/\s+/)
            .slice(2)
            .join(" ")
            .trim(),
          fields: at === -1 ? {} : JSON.parse(text.slice(at)),
        });
      }),
    );
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

/**
 * Run on the real `createApp()` with request logging on, so the middleware
 * order is proven: the access line a log store keys on is written inside the context.
 */
describe("the log context", () => {
  const app = createTestApp({ logger: true });
  // A route of the test's own that logs inside a request.
  app.get("/probe/lines", (c) => {
    log.info("inside the request");
    return c.json({ ok: true });
  });

  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  it("names the request on a line its handler writes", async () => {
    await app.request("/probe/lines", { headers: { "x-request-id": "req-1" } });
    expect(written.find(({ msg }) => msg === "inside the request")?.fields).toEqual({
      requestId: "req-1",
    });
  });

  it("writes one wide access line: the request, its person and organization, the route's pattern, the code", async () => {
    const { user, org } = await signInMember();
    await GET(app, "/api/v1/organization", withAuth({ headers: { "x-request-id": "req-2" } }));
    const access = written.find(({ msg }) => msg === "request");
    expect(access?.fields).toMatchObject({
      requestId: "req-2",
      userId: user.id,
      organizationId: org.id,
      method: "GET",
      route: "/api/v1/organization",
      status: 200,
    });
    expect(typeof access?.fields.durationMs).toBe("number");
  });

  it("lets a field the call site passes win over the context's", () => {
    const record = withLogContext(
      () => ({ requestId: "r", organizationId: "org-1" }),
      () => logRecord("info", "inside", { organizationId: "org-from-the-call" }),
    );
    expect(record).toMatchObject({ requestId: "r", organizationId: "org-from-the-call" });
  });

  it("names a job's run and attempt inside it, and nothing outside any unit of work", async () => {
    expect(logContext()).toEqual({});
    const inJob = await runAsJob("cleanup", async () => logRecord("info", "job step"), null, {
      jobId: "job-1",
      attempt: 2,
    });
    expect(inJob).toMatchObject({ job: "cleanup", jobId: "job-1", attempt: 2 });
    expect(withLogContext(() => ({ requestId: "r", userId: undefined }), logContext)).toEqual({
      requestId: "r",
    });
  });

  it("leaves every unit of work outside outsideAnyWork(), for what it starts too", async () => {
    const later = await withLogContext(
      () => ({ requestId: "r" }),
      () =>
        runAsJob("cleanup", async () =>
          outsideAnyWork(
            () =>
              new Promise<unknown>((resolve) => {
                const timer = setInterval(() => {
                  clearInterval(timer);
                  resolve(logContext());
                }, 1);
              }),
          ),
        ),
    );
    expect(later).toEqual({});
  });
});
