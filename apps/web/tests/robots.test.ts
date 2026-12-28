import { describe, expect, it } from "bun:test";
import { localePrefix } from "@app/types";
import robots from "@/app/robots";

/** None: the default locale's pages carry no prefix. */
const EN = localePrefix("en");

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
  it("closes what is behind a session", () => {
    for (const path of [
      `${EN}/dashboard`,
      `${EN}/account`,
      `${EN}/organization`,
      `${EN}/invitations/3f9a`,
      `${EN}/admin/users`,
      `${EN}/admin/notifications`,
      "/api/v1/me",
    ]) {
      expect({ path, closed: closed(path) }).toEqual({ path, closed: true });
    }
  });

  it("leaves open a public page whose address begins like a page behind a session", () => {
    // A rule for `/admin` under any first segment would also close these.
    for (const path of [
      EN || "/",
      `${EN}/login`,
      `${EN}/blog/admin-tips`,
      `${EN}/blog/dashboard-design`,
      `${EN}/pricing/account-types`,
    ]) {
      expect({ path, closed: closed(path) }).toEqual({ path, closed: false });
    }
  });
});
