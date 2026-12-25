import { describe, expect, it } from "bun:test";
import { type Constant, logLine, logRecord } from "../src/log-record";

const BASE = { service: "api", env: "test", release: "abc123" };

function write<M extends string>(message: Constant<M>): string {
  return message;
}

describe("Constant", () => {
  it("takes a literal, or one of a closed set of them", () => {
    const channel = "push" as "push" | "email";
    expect(write("job succeeded")).toBe("job succeeded");
    expect(write(channel)).toBe("push");
  });

  it("refuses a string built at run time, by its type", () => {
    const job: string = "cleanup";
    const attempts: number = 3;
    // @ts-expect-error A template's pattern is no constant.
    write(`${job} succeeded`);
    // @ts-expect-error Nor a number's.
    write(`failed after ${attempts} attempts`);
    // @ts-expect-error Nor a string.
    write(job);
    // The refusal is the type's alone: at run time the value passes as is.
    expect(write(job as never)).toBe("cleanup");
  });
});

describe("logRecord", () => {
  it("carries the process's base, and no release the platform did not pass", () => {
    expect(logRecord("info", "ready", {}, BASE)).toMatchObject(BASE);
    expect(logRecord("info", "ready", {}, { service: "web", env: "test" })).not.toHaveProperty(
      "release",
    );
  });

  it("keeps its own keys over fields of the same name", () => {
    const record = logRecord("warn", "real", { msg: "forged", env: "prod", release: "x" }, BASE);
    expect(record).toMatchObject({ msg: "real", env: "test", release: "abc123" });
  });
});

describe("logLine", () => {
  it("writes JSON in production, a readable line without the base in development", () => {
    const record = logRecord("info", "job succeeded", { job: "cleanup" }, BASE);
    expect(JSON.parse(logLine(record, true))).toEqual(record);
    expect(logLine(record, false)).toBe(`${record.time} INFO  job succeeded {"job":"cleanup"}`);
  });
});
