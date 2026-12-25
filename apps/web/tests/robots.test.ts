import { describe, expect, it } from "bun:test";
import { localePrefix } from "@app/types";
import robots from "@/app/robots";

/** Each locale's prefix: none for the default's pages. */
const EN = localePrefix("en");
const FR = localePrefix("fr");

/** A robots.txt rule is a prefix, where `*` stands for any characters. */
function closes(rule: string, path: string): boolean {
  const pattern = rule
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}`).test(path);
}

function closed(path: string): boolean {
  const rules = robots().rules;
  const first = Array.isArray(rules) ? rules[0] : rules;
  const disallow = first?.disallow ?? [];
  return (Array.isArray(disallow) ? disallow : [disallow]).some((rule) => closes(rule, path));
}

describe("robots.txt", () => {
  it("closes what is behind a session, in each language", () => {
    for (const path of [
      `${EN}/dashboard`,
      `${FR}/dashboard`,
      `${EN}/account`,
      `${FR}/compte`,
      `${FR}/organisation`,
      `${EN}/invitations/3f9a`,
      `${EN}/admin/users`,
      `${FR}/admin/utilisateurs`,
      "/api/v1/me",
    ]) {
      expect({ path, closed: closed(path) }).toEqual({ path, closed: true });
    }
  });

  it("leaves open a public page whose address begins like a page behind a session", () => {
    // A rule for `/admin` under any first segment would also close these.
    for (const path of [
      EN || "/",
      FR || "/",
      `${EN}/login`,
      `${FR}/connexion`,
      `${EN}/blog/admin-tips`,
      `${FR}/blog/dashboard-design`,
      `${EN}/pricing/account-types`,
    ]) {
      expect({ path, closed: closed(path) }).toEqual({ path, closed: false });
    }
  });
});
