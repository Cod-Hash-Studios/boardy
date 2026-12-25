/**
 * Gives a fresh preview its demo people and data. It has no command of its own, so no seed can reach `.env`'s database.
 * Everything goes through the API's routes, so the seed holds every rule the routes hold.
 */

import {
  type AgentSession,
  expectOk,
  invite,
  type Session,
  setUp,
  signIn,
} from "@app/tooling/accounts";
import { ROOT } from "@app/tooling/lib";
import { Glob } from "bun";
import { z } from "zod";
import { DEMO_PEOPLE } from "../apps/web/src/modules/auth/demo-people";
import { DEMO_WORLD, DemoWorldError, demoDataIn, demoSections, demoWorldPage } from "./demo-world";

export interface People {
  owner: Session;
  admin: Session;
  member: Session;
  platformAdmin: Session;
  /** The app's origin, which an agent's sender is made for. */
  origin: string;
  /**
   * The owner's synced folder, made by `scripts/seeds/agents.ts` for `screens`, which writes through
   * it: kept in memory for the run, never on disk nor printed.
   */
  folder: AgentSession | null;
}

export type Seed = (people: People) => Promise<void>;

/**
 * The web's dev sign-in builds the same cast in. `tests/demo-world.test.ts` holds it equal to
 * `docs/demo-world.md`, so a preview that does not seed reads no page.
 */
export const PEOPLE = DEMO_PEOPLE;

const person = z.strictObject({ email: z.email(), name: z.string().min(1) });
const PEOPLE_BLOCK = z.strictObject({
  owner: person,
  admin: person,
  member: person,
  platformAdmin: person,
});
const ORGANIZATION_BLOCK = z.strictObject({ name: z.string().min(1), slug: z.string().min(1) });

function demoBlock<T>(page: string, name: string, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(demoDataIn(page, name));
  if (!parsed.success)
    throw new DemoWorldError(
      `${DEMO_WORLD}, section "${name}": ${parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "the block"}: ${issue.message}`)
        .join("; ")}`,
    );
  return parsed.data;
}

type Cast = z.infer<typeof PEOPLE_BLOCK>;

async function people(
  web: string,
  otp: string,
  cast: Cast,
  organization: z.infer<typeof ORGANIZATION_BLOCK>,
): Promise<People> {
  const owner = await setUp(
    await signIn(web, cast.owner.email, otp),
    cast.owner.name,
    organization,
  );
  const admin = await invite(
    owner,
    await setUp(await signIn(web, cast.admin.email, otp), cast.admin.name),
    "admin",
  );
  const member = await invite(
    owner,
    await setUp(await signIn(web, cast.member.email, otp), cast.member.name),
    "editor",
  );
  const platformAdmin = await setUp(
    await signIn(web, cast.platformAdmin.email, otp),
    cast.platformAdmin.name,
  );
  const me = (await (await expectOk(platformAdmin.send("GET", "/api/v1/me"))).json()) as {
    data: { role: string };
  };
  if (me.data.role !== "admin")
    throw new Error(
      `${cast.platformAdmin.email} is not a platform admin: the app must run with it in ADMIN_EMAILS`,
    );
  return { owner, admin, member, platformAdmin, origin: web, folder: null };
}

/**
 * The seeds by name, a seed naming in `after` the modules whose rows it reads (`boards` reads the
 * projects) run after them.
 */
async function seedOrder(): Promise<string[]> {
  const files = [...new Glob("scripts/seeds/*.ts").scanSync({ cwd: ROOT })].sort();
  const nameOf = (file: string) => file.replace(/^.*\/|\.ts$/g, "");
  const after = new Map<string, readonly string[]>();
  for (const file of files) {
    const module = (await import(`${ROOT}/${file}`)) as { after?: readonly string[] };
    after.set(nameOf(file), module.after ?? []);
  }
  const ordered: string[] = [];
  const place = (file: string, path: readonly string[]) => {
    if (ordered.includes(file)) return;
    if (path.includes(file)) throw new Error(`the seeds wait on each other: ${path.join(" → ")}`);
    for (const name of after.get(nameOf(file)) ?? []) {
      const first = files.find((other) => nameOf(other) === name);
      if (!first) throw new Error(`${file} runs after ${name}, which has no seed`);
      place(first, [...path, file]);
    }
    ordered.push(file);
  };
  for (const file of files) place(file, []);
  return ordered;
}

export async function seedApp(
  web: string,
  otp: string,
  page: string = demoWorldPage(),
): Promise<number> {
  // Every block parses before any account is made. A module's rows are checked later by its routes.
  for (const name of demoSections(page)) demoDataIn(page, name);
  const cast = demoBlock(page, "People", PEOPLE_BLOCK);
  const organization = demoBlock(page, "Organization", ORGANIZATION_BLOCK);
  const everyone = await people(web, otp, cast, organization);
  for (const file of await seedOrder()) {
    const module = (await import(`${ROOT}/${file}`)) as { seed?: Seed };
    if (typeof module.seed !== "function") {
      console.error(`FAIL   ${file} exports no seed(people)`);
      return 1;
    }
    await module.seed(everyone);
    console.log(`OK     ${file}`);
  }
  console.log("\n       Sign in with any of these, the code is AUTH_TEST_OTP:");
  for (const [role, { email }] of Object.entries(cast))
    console.log(`       ${role.padEnd(14)} ${email}`);
  return 0;
}
