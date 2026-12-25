/**
 * The demo world's people, built into the app: a served build (the preview's copy, an image) holds
 * no document to read them from. The seed makes them and the dev sign-in offers them;
 * `tests/demo-world.test.ts` holds `docs/demo-world.md`'s People block equal to this.
 */
export const DEMO_PEOPLE = {
  owner: { email: "owner@example.com", name: "Olivia Owner" },
  admin: { email: "admin@example.com", name: "Adam Admin" },
  member: { email: "member@example.com", name: "Maya Member" },
  platformAdmin: { email: "platform@example.com", name: "Paul Platform" },
} as const satisfies Record<string, { email: string; name: string }>;

export type DemoPeople = typeof DEMO_PEOPLE;
export type DemoRole = keyof DemoPeople;
