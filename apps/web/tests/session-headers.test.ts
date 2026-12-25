import { describe, expect, it } from "bun:test";
import { SESSION_REFRESH_HEADER } from "@app/types";
import { sessionHeaders } from "@/lib/api/server";

describe("the headers of a server-side read", () => {
  it("act as the person, from their address, and ask the API not to refresh the session", () => {
    const incoming = new Headers({
      cookie: "session=abc",
      "accept-language": "fr",
      "x-forwarded-for": "6.6.6.6, 203.0.113.9",
      "x-request-id": "req-1",
    });
    expect(sessionHeaders(incoming)).toEqual({
      cookie: "session=abc",
      "accept-language": "fr",
      // A render cannot hand the renewed cookie back: the browser refreshes it.
      [SESSION_REFRESH_HEADER]: "off",
      "x-forwarded-for": "6.6.6.6, 203.0.113.9",
      "x-request-id": "req-1",
    });
  });

  it("are none without a session", () => {
    expect(sessionHeaders(new Headers({ "accept-language": "fr" }))).toBeNull();
  });
});
