import { isNull } from "drizzle-orm";
import { one, oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import { organization } from "../../../db/schema/auth";
import { type Executor, executor, type Grant, locked, ownOrganization } from "../../../db/tenant";

// The active organization's settings: read, locked and renamed under its revision.

const SETTINGS = {
  id: organization.id,
  name: organization.name,
  slug: organization.slug,
  logo: organization.logo,
  revision: organization.revision,
};

// `organization.id` is the row's own tenant column. One marked deleted is no one's.
const ownRow = (grant: Grant) => ownOrganization(grant, isNull(organization.deletedAt));

export function findOrganizationSettings(grant: Grant, tx: Executor = executor()) {
  return oneOrNull(tx.select(SETTINGS).from(organization).where(ownRow(grant)).limit(1));
}

export function lockOrganizationSettings(grant: Grant, tx: Executor = executor()) {
  return oneOrNull(
    locked(organization, tx.select(SETTINGS).from(organization).where(ownRow(grant)).limit(1)),
  );
}

/** The caller must hold the row locked. `null` takes the logo away. */
export function setOrganizationLogoRow(
  grant: Grant,
  logo: string | null,
  tx: Executor = executor(),
) {
  return one(
    tx
      .update(organization)
      .set({ logo, revision: bumpRevision(organization.revision) })
      .where(ownRow(grant))
      .returning(SETTINGS),
    "the locked organization's logo was not written",
  );
}

/** The caller must hold the row locked. */
export function renameOrganizationRow(grant: Grant, name: string, tx: Executor = executor()) {
  return one(
    tx
      .update(organization)
      .set({ name, revision: bumpRevision(organization.revision) })
      .where(ownRow(grant))
      .returning(SETTINGS),
    "the locked organization was not renamed",
  );
}
