import { describe, expect, it } from "bun:test";
import { auth } from "../../../../src/modules/auth/config";
import {
  CLOSED_BY_HOOK,
  DISABLED_AUTH_PATHS,
  OPEN_AUTH_PATHS,
} from "../../../../src/modules/auth/endpoints";
import { IMPERSONATION_PATHS } from "../../../../src/modules/auth/policies";

/** A plugin or an upgrade that mounts a new endpoint fails here until `endpoints.ts` places it. */

/** The paths the router serves: an endpoint marked `SERVER_ONLY` is callable in-process only. */
const routed = [
  ...new Set(
    Object.values(auth.api)
      .filter(
        (endpoint) =>
          !(endpoint as { options?: { metadata?: { SERVER_ONLY?: boolean } } }).options?.metadata
            ?.SERVER_ONLY,
      )
      .map((endpoint) => (endpoint as { path?: string }).path)
      .filter((path): path is string => typeof path === "string"),
  ),
].sort();

const closed = [...DISABLED_AUTH_PATHS, ...CLOSED_BY_HOOK];
const open = Object.keys(OPEN_AUTH_PATHS);

describe("the endpoints of /api/auth/*", () => {
  it("are each closed or open for a named screen or flow", () => {
    const unplaced = routed.filter((path) => !closed.includes(path) && !open.includes(path));
    expect(unplaced).toEqual([]);
  });

  it("are never both closed and open", () => {
    expect(closed.filter((path) => open.includes(path))).toEqual([]);
  });

  it("name no endpoint the instance does not route", () => {
    // A path left behind after an upgrade renamed it would close nothing.
    expect([...closed, ...open].filter((path) => !routed.includes(path))).toEqual([]);
  });

  it("leave an impersonation only endpoints that are open", () => {
    expect([...IMPERSONATION_PATHS].filter((path) => !open.includes(path))).toEqual([]);
  });

  it("are read from the router itself", () => {
    // The control: an empty or truncated list would pass every test above.
    expect(routed).toContain("/sign-in/email-otp");
    expect(routed).toContain("/organization/create");
    expect(routed).toContain("/admin/list-users");
    expect(routed.length).toBeGreaterThan(50);
  });
});
