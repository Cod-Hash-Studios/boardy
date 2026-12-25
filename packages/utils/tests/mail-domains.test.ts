import { describe, expect, test } from "bun:test";
import { mailDomainOf, reservedMailDomain } from "../src/mail-domains";

describe("reservedMailDomain()", () => {
  test("names the reserved name an address is on, under any subdomain and spelling", () => {
    for (const [address, name] of [
      ["owner@example.com", "example"],
      ["a@shop.EXAMPLE.org.", "example"],
      ["a@x.example", "example"],
      ["Olivia <a@app.test>", "test"],
      ["temp@anonymous.placeholder.invalid", "invalid"],
      ["a@dev.localhost", "localhost"],
      ["a@localhost", "localhost"],
    ] as const)
      expect({ address, name: reservedMailDomain(address) }).toEqual({ address, name });
  });

  test("answers null for a domain that only looks reserved", () => {
    for (const address of [
      "a@example.community",
      "a@example.com.fr",
      "a@notexample.com",
      "a@test.com",
      "a@invalid.io",
      '"a@example.com" <real@gmail.com>',
      "nobody",
    ])
      expect({ address, name: reservedMailDomain(address) }).toEqual({ address, name: null });
  });

  test("reads the domain inside a display name, trimmed and lowercased", () => {
    expect(mailDomainOf("  Olivia <O@Example.COM..>  ")).toBe("example.com");
    expect(mailDomainOf("nobody")).toBe("");
  });
});
