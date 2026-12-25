import { describe, expect, it } from "bun:test";
import { accessLevel } from "../src/access-log";

describe("accessLevel", () => {
  it("writes a 5xx and a 429 at warn, so a drain can alert on them without counting faults twice", () => {
    for (const status of [500, 502, 503, 504, 429]) expect(accessLevel(status)).toBe("warn");
  });

  it("writes a success, a redirect and an earned refusal at info", () => {
    for (const status of [200, 204, 302, 400, 401, 403, 404, 409, 422, 499]) {
      expect(accessLevel(status)).toBe("info");
    }
  });
});
