import { expect, it } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { carriesOrganization, organizationNamed } from "../src/lib/organization-address";
import { ORGANIZATION_A } from "./helpers/fixtures";

const SIGNED_IN = join(import.meta.dirname, "../src/app/[locale]/(app)");
/** Its address names the project, whose organization is asked of the API. */
const NAMES_ITS_OWN = ["projects"];

it("carries the organization on every signed-in page whose address names no project", () => {
  const folders = readdirSync(SIGNED_IN, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .map((entry) => entry.name);
  expect(folders.length).toBeGreaterThan(NAMES_ITS_OWN.length);
  // A folder added to `(app)` belongs in `ORGANIZATION_PAGES`, or a second tab reloads elsewhere.
  expect(folders.filter((folder) => !carriesOrganization(`/${folder}`))).toEqual(NAMES_ITS_OWN);
});

it("reads the organization an address names, on those pages alone, and only a well-formed one", () => {
  const search = (org: string) => new URLSearchParams({ org });
  expect(organizationNamed("/recents", search(ORGANIZATION_A))).toBe(ORGANIZATION_A);
  expect(organizationNamed("/settings/members", search(ORGANIZATION_A.toUpperCase()))).toBe(
    ORGANIZATION_A,
  );
  expect(organizationNamed("/recents", search("acme"))).toBeNull();
  expect(organizationNamed("/recents", new URLSearchParams())).toBeNull();
  // A project is where it is, whatever is added to its address.
  expect(organizationNamed("/projects/[projectId]", search(ORGANIZATION_A))).toBeNull();
  // `/recents` is no prefix of another page.
  expect(organizationNamed("/recents-of-mine", search(ORGANIZATION_A))).toBeNull();
});
