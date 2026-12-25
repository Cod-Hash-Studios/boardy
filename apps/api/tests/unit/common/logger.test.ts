import { describe, expect, it, spyOn } from "bun:test";
import { Hono } from "hono";
import { errorHandler } from "../../../src/common/error-handler";
import { logRecord, requestLogger, serviceOf } from "../../../src/common/logger";

/**
 * A 5xx's fault is reported at `error` by `reportError()`, so its request line is a `warn`
 * like a 429's. A fault counts once, and a flood of refusals stands out.
 */
describe("requestLogger", () => {
  const app = new Hono();
  app.use("*", requestLogger());
  app.get("/status/:code", (c) => c.body(null, Number(c.req.param("code")) as 200));

  async function levelOf(status: number): Promise<string | undefined> {
    const lines: { level: string; line: string }[] = [];
    const capture = (level: string) => (line: unknown) => {
      lines.push({ level, line: String(line) });
    };
    const spies = [
      spyOn(console, "log").mockImplementation(capture("info")),
      spyOn(console, "warn").mockImplementation(capture("warn")),
      spyOn(console, "error").mockImplementation(capture("error")),
    ];
    try {
      await app.request(`/status/${status}`);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    return lines.find(({ line }) => line.includes(" request ") || line.includes('"request"'))
      ?.level;
  }

  it("writes a 5xx and a 429 at warn, never at error", async () => {
    expect(await levelOf(500)).toBe("warn");
    expect(await levelOf(503)).toBe("warn");
    expect(await levelOf(429)).toBe("warn");
  });

  it("writes a success and an earned refusal at info", async () => {
    expect(await levelOf(200)).toBe("info");
    expect(await levelOf(404)).toBe("info");
  });
});

/** The handler fails quoting the query token and bearer credential, as an upstream error quotes them. */
describe("what a request leaves in the log", () => {
  const app = new Hono();
  app.use("*", requestLogger());
  app.onError(errorHandler);
  app.get("/unsubscribe", (c) => {
    throw new Error(
      `upstream refused GET ${c.req.url} (authorization: ${c.req.header("authorization")})`,
    );
  });

  it("writes neither the query's token nor the bearer credential", async () => {
    const lines: string[] = [];
    const capture = (...parts: unknown[]) => {
      lines.push(
        parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" "),
      );
    };
    const spies = [
      spyOn(console, "log").mockImplementation(capture),
      spyOn(console, "warn").mockImplementation(capture),
      spyOn(console, "error").mockImplementation(capture),
    ];
    try {
      const response = await app.request("/unsubscribe?token=tok-9f3a1c77e2&list=news", {
        headers: { authorization: "Bearer cred-51d0b8a4c3" },
      });
      expect(response.status).toBe(500);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const written = lines.join("\n");
    expect(written).toContain("upstream refused GET");
    expect(written).toContain("/unsubscribe");
    expect(written).not.toContain("tok-9f3a1c77e2");
    expect(written).not.toContain("cred-51d0b8a4c3");
  });
});

/** Decided at the sink, whatever a call site hands it. */
describe("logRecord", () => {
  it("redacts a field that names a credential or an address, and keeps a named field", () => {
    const record = logRecord("warn", "invitation sent", {
      authorization: "Bearer abc",
      headers: { cookie: "s=1", "set-cookie": "s=2" },
      email: "olive@example.test",
      invitationId: "inv-1",
      requestId: "req-1",
    });
    expect(record).toMatchObject({
      level: "warn",
      msg: "invitation sent",
      authorization: "[redacted]",
      headers: { cookie: "[redacted]", "set-cookie": "[redacted]" },
      email: "[redacted]",
      invitationId: "inv-1",
      requestId: "req-1",
    });
    expect(JSON.stringify(record)).not.toContain("olive@example.test");
  });

  it("keeps its own keys over fields of the same name, and names its process", () => {
    const record = logRecord("error", "the real message", {
      level: "debug",
      time: "1970-01-01T00:00:00.000Z",
      msg: "a forged message",
      service: "forged",
    });
    expect(record.level).toBe("error");
    expect(record.msg).toBe("the real message");
    expect(record.time).not.toBe("1970-01-01T00:00:00.000Z");
    expect(record.service).not.toBe("forged");
    expect(typeof record.env).toBe("string");
  });
});

describe("serviceOf", () => {
  it("names a process by the entrypoint Bun started", () => {
    expect(serviceOf("/app/dist/index.js")).toBe("api");
    expect(serviceOf("/app/dist/start.js")).toBe("api");
    expect(serviceOf("/app/dist/jobs/worker.js")).toBe("worker");
    expect(serviceOf("/repo/apps/api/src/db/migrate.ts")).toBe("migrate");
  });
});
