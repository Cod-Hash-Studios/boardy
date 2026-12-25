/**
 * The names RFC 2606 and RFC 6761 reserve, where no one receives mail. Read by the Resend sender,
 * a guest's placeholder address and the stores' review account.
 */
export type ReservedMailDomain = "example" | "test" | "invalid" | "localhost";

const RESERVED: readonly [ReservedMailDomain, readonly string[]][] = [
  ["example", ["example", "example.com", "example.net", "example.org"]],
  ["test", ["test"]],
  ["invalid", ["invalid"]],
  ["localhost", ["localhost"]],
];

/**
 * The domain as a mail client reads it: inside a display name's `<…>`, after the last `@`,
 * lowercased, trailing dots cut. `""` without an `@`.
 */
export function mailDomainOf(address: string): string {
  const inside = /<([^<>]*)>\s*$/.exec(address)?.[1] ?? address;
  const at = inside.lastIndexOf("@");
  if (at < 0) return "";
  return inside
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
}

/** The reserved name `address` is on, itself or under it, or `null` for a domain that receives mail. */
export function reservedMailDomain(address: string): ReservedMailDomain | null {
  const domain = mailDomainOf(address);
  const under = (name: string) => domain === name || domain.endsWith(`.${name}`);
  return RESERVED.find(([, names]) => names.some(under))?.[0] ?? null;
}
